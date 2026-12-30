# SwapLoop

MERN app for swapping employee work shifts directly (2-way) or in 3-person loops. Built with the **Code0 VS Code extension**.

## Features

- Offer an upcoming shift and select one or more future shifts you want in return.
- Automatic matching of 2-way and 3-way swap loops (skipping offers whose shift has started).
- A swap completes only after every participant accepts, in a single MongoDB transaction.
- Rejects swaps that would create overlapping shifts or touch stale/started shifts.
- Cancel an open offer (cancelling its pending proposals) or reject a proposal.
- Disables **Accept** in the UI on pending proposals with started or missing shifts.

**Why 3-way matters:** Alice wants Carol's shift, Carol wants Dave's, and Dave wants Alice's. No two of them can swap directly because neither has what the other wants, but all three can swap in a single circle where everyone gets their preferred shift.

## Stack

- **Backend:** Node.js, Express 5, Mongoose 9, MongoDB (replica set required for transactions)
- **Frontend:** React 19 + Vite 6 (`fetch` and native form inputs, no UI or state libraries)
- **Tests:** Jest 30, Supertest 7, `mongodb-memory-server` (single-node replica set)

## Architecture

```text
+-----------------------+       /api (Vite dev proxy)       +-------------------------+
| React + Vite (client) | --------------------------------> | Express API (server)    |
|  App.jsx              |                                   |  routes/api.js          |
|  api.js / format.js   |                                   |  controllers/*.js       |
|  components/          |                                   |  services/swaps.js      |
|   MyShifts.jsx        |                                   |  services/matching.js   |
|   CreateOffer.jsx     |                                   +------------+------------+
|   Proposals.jsx       |                                                |
+-----------------------+                                      Mongoose (transactions)
                                                                         |
                                                                         v
                                                            +-------------------------+
                                                            | MongoDB Replica Set     |
                                                            |  users / shifts         |
                                                            |  offers / proposals     |
                                                            +-------------------------+
```

## Folder Structure

```text
server/
  models/       User, Shift, Offer, Proposal schemas & indexes
  services/     matching.js (pure loop finder), swaps.js (create/cancel/accept/reject logic)
  controllers/  HTTP handlers for users, shifts, offers, proposals
  routes/       Express router (/api) with x-user-id validation & lookup
  tests/        api.test.js, models.test.js, matching.test.js, edge.test.js
  app.js        Express app export (used by index.js and Supertest)
  index.js      Server entrypoint
  seed.js       Sample data generator (4 users, 8 shifts, 5 open offers, 2 proposals)
client/
  src/
    api.js      fetch wrapper sending x-user-id and JSON error handling
    format.js   UTC date/time and shift formatting helpers
    App.jsx     State, data loading, and mutation handlers
    components/ MyShifts.jsx, CreateOffer.jsx, Proposals.jsx
    index.css   Plain CSS layout, focus-visible rings, responsive rules
```

## Setup

### Prerequisites

- Node.js 20.19+ (verified with Node v24.21.0)
- A MongoDB **replica set** connection string in `MONGODB_URI`. Both `server/index.js` and `server/seed.js` default to `mongodb://127.0.0.1:27017/swaploop` (without `?replicaSet=rs0`), so pass `MONGODB_URI` explicitly for a local replica set. Standalone `mongod` will fail on offer cancellation and proposal acceptance because multi-document transactions require a replica set. MongoDB Atlas works out of the box; locally, start `mongod --replSet rs0 --dbpath <dir>` and run `rs.initiate()` once in `mongosh`.

### Install dependencies

```bash
npm ci
npm --prefix client ci
```

(`npm install` also works if you are updating lockfiles.)

### Seed sample data

`seed.js` wipes all four collections (`User`, `Shift`, `Offer`, `Proposal`) and inserts 4 users (`Alice`, `Bob`, `Carol`, `Dave`), 8 future UTC shifts on distinct days, 5 open offers forming one 2-way loop (`Alice <-> Bob`) and one 3-way loop (`Alice -> Carol -> Dave -> Alice`), and the 2 matching pending proposals.

Bash:

```bash
MONGODB_URI="mongodb://127.0.0.1:27017/swaploop?replicaSet=rs0" npm run seed
```

PowerShell:

```powershell
$env:MONGODB_URI="mongodb://127.0.0.1:27017/swaploop?replicaSet=rs0"; npm run seed
```

### Run the app

In one terminal, start the API (port `5000`, override with `PORT`):

Bash:

```bash
MONGODB_URI="mongodb://127.0.0.1:27017/swaploop?replicaSet=rs0" npm start
```

PowerShell:

```powershell
$env:MONGODB_URI="mongodb://127.0.0.1:27017/swaploop?replicaSet=rs0"; npm start
```

In a second terminal, start the React dev server (proxies `/api` to `http://127.0.0.1:5000`):

```bash
npm --prefix client run dev
```

Open the URL printed by Vite (default `http://localhost:5173`). To build the frontend bundle:

```bash
npm --prefix client run build
```

## Running Tests

Tests start an in-memory MongoDB replica set via `mongodb-memory-server`, so no local MongoDB server is needed:

```bash
npm test
```

Current suite: **27/27 tests passing across 4 suites** (`api.test.js`, `models.test.js`, `matching.test.js`, `edge.test.js`).

> Note: Tests pass `{ runtimeAdapters: { os } }` to `mongoose.connect()` because Jest's VM sandbox blocks MongoDB Node driver v7's dynamic `import('os')`.

## Design Details

### Data Models

- **User:** `name`, `swapVersion` (incremented per participant inside `acceptProposal`'s transaction to prevent write-skew between concurrent swaps)
- **Shift:** `owner`, `start`, `end` (UTC; validator enforces `end > start`)
- **Offer:** `user`, `shift`, `wantedShifts[]` (non-empty), `status` (`open`, `closed`, `cancelled`). Partial unique index ensures at most one `open` offer per shift while preserving closed/cancelled history.
- **Proposal:** unique `key`, 2–3 `legs[{ offer, from, to, shift }]`, `acceptedBy[]`, `status` (`pending`, `completed`, `rejected`, `cancelled`).

### Matching (`server/services/matching.js`)

`findLoops(offers)` is a pure function over open offers:

- Edge `X -> Y` exists when offer `X` wants offer `Y`'s shift (`X`'s owner receives `Y`'s shift).
- Finds directed cycles of length 2 or 3 where each user appears once.
- Builds `key` from offer IDs in loop order, rotated so the smallest ID comes first while preserving direction (so both directions of a 3-way loop have distinct keys).
- After `POST /api/offers` creates an offer, `saveMatchedProposals()` filters to open offers whose shift starts in the future (`start > now`), runs `findLoops`, and inserts new proposals with `insertMany(..., { ordered: false })`, ignoring duplicate-key (`11000`) errors so existing pending/rejected/completed/cancelled proposals are never overwritten.
- If matching fails after the offer is saved, `POST /api/offers` still returns `201` with `{ offer, proposalsCreated: 0, matchingFailed: true }` so the UI can report truthfully that the offer exists; the next offer triggers matching again.

### Accepting & Cancelling (`server/services/swaps.js`)

`acceptProposal` runs inside `session.withTransaction`:

1. Confirms the proposal exists (`404`), the caller is a participant (`403`), and status is `pending` (`409`).
2. Adds the caller to `acceptedBy` with `$addToSet`.
3. If every participant has accepted:
   - Increments `swapVersion` on every participant so concurrent swaps sharing a user conflict and retry (preventing write-skew on the overlap check).
   - Verifies all offers are still `open`.
   - Verifies every shift still exists, has its expected `owner`, and starts in the future.
   - Checks that each participant's kept shifts do not overlap their incoming shift (`startA < endB && startB < endA`; back-to-back shifts are allowed).
   - Conditionally updates each shift's owner (`{ _id, owner: from }`), closes the offers (`status: 'open' -> 'closed'`), completes the proposal (`status: 'pending' -> 'completed'`), and cancels other open offers and pending proposals touching those shifts.
   - Aborts and returns `409` if any check fails.

`cancelOffer` also runs in `session.withTransaction`, marking an open offer `cancelled` and cancelling all `pending` proposals referencing it.

### API

All IDs (`x-user-id`, route `:id`, `shiftId`, `wantedShiftIds`) must be 24-character hex strings (`400` otherwise). Write endpoints require `x-user-id` (`404` if user does not exist). `GET /api/proposals` filters to the caller's proposals when `x-user-id` is sent.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/users` | List users sorted by name |
| `GET` | `/api/shifts` | List all shifts (populated with `owner`) |
| `GET` | `/api/offers` | List all offers (populated with `user`, `shift`, `wantedShifts`) |
| `POST` | `/api/offers` | Create an offer (`{ shiftId, wantedShiftIds }`) and generate proposals (`matchingFailed: true` if matching throws) |
| `DELETE` | `/api/offers/:id` | Cancel caller's open offer and its pending proposals |
| `GET` | `/api/proposals` | List proposals (filtered by `x-user-id` when provided) |
| `POST` | `/api/proposals/:id/accept` | Record caller's acceptance and execute swap once all accept |
| `POST` | `/api/proposals/:id/reject` | Mark a pending proposal `rejected` |

Status codes: `400` invalid input, `403` not yours / not a participant, `404` missing resource, `409` stale or conflicting state.

## Known Limitations

- **No authentication:** The UI dropdown selects any user and sends `x-user-id` as a trusted header.
- **No frontend tests:** Automated tests cover the models, matching, API, and edge cases; the React UI is verified manually and via `vite build`.
- **Matching is not retried automatically:** If matching fails after an offer is saved, it runs again when the next offer is created.
- **Started offers stay `open`:** Offers whose shift has started are excluded from new matching and cannot be accepted in the UI (Reject remains available) or on final backend accept (`409`), though their DB status stays `open` until cancelled.
- **Replica set required:** MongoDB transactions fail on a standalone server without replica set mode enabled.
- **UTC only:** Shift times are stored and rendered in UTC rather than local timezones.
- **Loop size cap:** Only 2-way and 3-way loops are matched.
- **No offer editing or live updates:** To change an offer's wanted shifts, cancel and recreate it; other users must refresh to see new proposals.
- **Destructive seed:** `npm run seed` deletes all documents in all four collections before inserting sample data.
- **No proposal re-opening:** A rejected proposal keeps its unique `key`, so matching will not re-create that exact loop while those same offers remain open.
- **Production static hosting:** The Express server only serves `/api`; in development Vite serves the UI and proxies `/api`.

## Screenshots

### Pending proposals (Alice — 2-way and 3-way)
![Pending 2-way and 3-way proposals](docs/pending-proposal.png)

### Creating an offer (Bob offering an available shift for Carol's shift)
![Creating a shift swap offer](docs/create-offer.png)

### Completed swap (2-way swap finished and shift ownership updated)
![Completed 2-way swap with updated shifts](docs/completed-swap.png)

## Code0 Usage

This project was built and refined with the **Code0 VS Code extension**.

| Task | How Code0 helped | What I verified | Outcome |
| --- | --- | --- | --- |
| Models, seed, and test setup | Generated `User`, `Shift`, `Offer` (partial unique index), `Proposal` (unique `key`), `server/seed.js`, and Jest model tests using `mongodb-memory-server` as a replica set. | I ran the seed and confirmed 4 users, 8 shifts, 5 offers and 2 proposals in MongoDB. | Schema constraints and seed script pass in `server/tests/models.test.js`. |
| 2-way and 3-way loop matching | Implemented the pure `findLoops(offers)` function and unit tests for loop rotation, both 3-way directions, duplicates, length-4 exclusion, and repeated users. | I traced the seeded 3-way loop through matching.js and matched it to the proposal in the UI. | Pure matching tests pass in `server/tests/matching.test.js` and power `seed.js`. |
| Transactional swap API and concurrency | Built the Express API, `server/services/swaps.js` transactions, `User.swapVersion` write-skew guard, and Supertest concurrency tests. | I completed a 3-way swap and confirmed all three shifts changed owners. | 2-way/3-way swaps and race-condition tests pass in `server/tests/api.test.js`. |
| Started-shift fix and backend robustness | Excluded started shifts in `saveMatchedProposals()`, tightened `isValidId()` to strict 24-hex strings, added `matchingFailed` handling in `createOffer()`, and added edge-case tests. | I read the future-shift filter and ran edge.test.js; its tests passed. | Regression test fails before the fix and passes after; all 27/27 Jest tests pass across 4 suites. |
| Frontend modularization and UX polish | Split `App.jsx` into `api.js`, `format.js`, `MyShifts.jsx`, `CreateOffer.jsx`, and `Proposals.jsx`; disabled Accept on started/missing shifts; locked action buttons while busy; added `:focus-visible` and flex-wrap mobile CSS. | I created, cancelled, accepted and rejected in the browser and checked the screen updated. | `npm --prefix client run build` succeeds cleanly. |
