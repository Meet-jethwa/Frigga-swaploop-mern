# SwapLoop

MERN app for swapping employee work shifts directly (2-way) or in 3-person loops. Built using **CodeZero AI IDE**.

## Stack

- **Backend:** Node.js, Express, Mongoose, MongoDB (replica set required for transactions)
- **Frontend:** React + Vite (`fetch` and native form inputs, no UI or state libraries)
- **Tests:** Jest, Supertest, `mongodb-memory-server` (single-node replica set)

## Folder Structure

```text
server/
  models/       User, Shift, Offer, Proposal schemas & indexes
  services/     matching.js (pure loop finder), swaps.js (create/cancel/accept/reject logic)
  controllers/  HTTP handlers for users, shifts, offers, proposals
  routes/       Express router (/api) with x-user-id lookup
  tests/        Unit and integration tests
  app.js        Express app export (used by index.js and Supertest)
  index.js      Server entrypoint
  seed.js       Sample data generator (4 users, 8 shifts, 5 open offers, 2 proposals)
client/
  src/          Single-page React UI
```

## Setup

### Prerequisites

- Node.js 20.19+ (tested with Node 24)
- A MongoDB **replica set** connection string in `MONGODB_URI` (defaults to `mongodb://127.0.0.1:27017/swaploop`). Multi-document transactions require a replica set — standalone `mongod` will fail on offer cancellation and proposal acceptance. MongoDB Atlas works out of the box; for local MongoDB, start `mongod --replSet rs0` and run `rs.initiate()` once in `mongosh`.

### Install dependencies

```bash
npm install
npm --prefix client install
```

### Seed sample data

`seed.js` wipes all four collections (`User`, `Shift`, `Offer`, `Proposal`) and inserts 4 users (`Alice`, `Bob`, `Carol`, `Dave`), 8 future UTC shifts on distinct days, 5 open offers forming one 2-way loop (`Alice <-> Bob`) and one 3-way loop (`Alice -> Carol -> Dave -> Alice`), and the 2 matching pending proposals.

```bash
MONGODB_URI="mongodb://127.0.0.1:27017/swaploop?replicaSet=rs0" npm run seed
```

### Run the app

In one terminal, start the API (port `5000`, override with `PORT`):

```bash
MONGODB_URI="mongodb://127.0.0.1:27017/swaploop?replicaSet=rs0" npm start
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

> Note: Tests pass `{ runtimeAdapters: { os } }` to `mongoose.connect()` because Jest's VM sandbox blocks MongoDB Node driver v7's dynamic `import('os')`.

## Architecture

### Data Models

- **User:** `name`
- **Shift:** `owner`, `start`, `end` (UTC; validator enforces `end > start`)
- **Offer:** `user`, `shift`, `wantedShifts[]` (non-empty), `status` (`open`, `closed`, `cancelled`). Partial unique index ensures at most one `open` offer per shift while preserving closed/cancelled history.
- **Proposal:** unique `key`, 2–3 `legs[{ offer, from, to, shift }]`, `acceptedBy[]`, `status` (`pending`, `completed`, `rejected`, `cancelled`).

### Matching (`server/services/matching.js`)

`findLoops(offers)` is a pure function over open offers:

- Edge `X -> Y` exists when offer `X` wants offer `Y`'s shift (`X`'s owner receives `Y`'s shift).
- Finds directed cycles of length 2 or 3 where each user appears once.
- Builds `key` from offer IDs in loop order, rotated so the smallest ID comes first while preserving direction (so both directions of a 3-way loop have distinct keys).
- After `POST /api/offers` creates an offer, matching runs and saves new proposals with `insertMany(..., { ordered: false })`, ignoring duplicate-key (`11000`) errors so existing pending/rejected/completed/cancelled proposals are never overwritten.

### Accepting & Cancelling (`server/services/swaps.js`)

`acceptProposal` runs inside `session.withTransaction`:

1. Confirms the proposal exists (`404`), the caller is a participant (`403`), and status is `pending` (`409`).
2. Adds the caller to `acceptedBy` with `$addToSet`.
3. If every participant has accepted:
   - Verifies all offers are still `open`.
   - Verifies every shift still exists, has its expected `owner`, and starts in the future.
   - Checks that each participant's kept shifts do not overlap their incoming shift (`startA < endB && startB < endA`; back-to-back shifts are allowed).
   - Conditionally updates each shift's owner (`{ _id, owner: from }`), closes the offers (`status: 'open' -> 'closed'`), completes the proposal (`status: 'pending' -> 'completed'`), and cancels other open offers and pending proposals touching those shifts.
   - Aborts and returns `409` if any check fails.

`cancelOffer` also runs in `session.withTransaction`, marking an open offer `cancelled` and cancelling all `pending` proposals referencing it.

### API

Write endpoints require the `x-user-id` header (`400` if missing/invalid, `404` if user does not exist). `GET /api/proposals` filters to the caller's proposals when `x-user-id` is sent.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/users` | List users sorted by name |
| `GET` | `/api/shifts` | List all shifts (populated with `owner`) |
| `GET` | `/api/offers` | List all offers (populated with `user`, `shift`, `wantedShifts`) |
| `POST` | `/api/offers` | Create an offer (`{ shiftId, wantedShiftIds }`) and generate matching proposals |
| `DELETE` | `/api/offers/:id` | Cancel caller's open offer and its pending proposals |
| `GET` | `/api/proposals` | List proposals (filtered by `x-user-id` when provided) |
| `POST` | `/api/proposals/:id/accept` | Record caller's acceptance and execute swap once all accept |
| `POST` | `/api/proposals/:id/reject` | Mark a pending proposal `rejected` |

Status codes: `400` invalid input, `403` not yours / not a participant, `404` missing resource, `409` stale or conflicting state.

## Known Limitations

- **No authentication:** The UI dropdown selects any user and sends `x-user-id` as a trusted header.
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

This project was built in **CodeZero AI IDE** (Code0). Key activities performed:

1. **Models and seed (Stage 1):** Code0 generated the four Mongoose schemas (`User`, `Shift`, `Offer` partial unique index, `Proposal` unique key) and `server/seed.js`, plus Jest tests. When Jest's VM sandbox blocked MongoDB Node driver v7's dynamic `import('os')` (causing `beforeAll` timeouts), we diagnosed the socket/heartbeat logs, verified the standalone repro outside Jest, and added `runtimeAdapters: { os }` to the test connection. **Outcome:** all model and seed tests pass on `mongodb-memory-server` as a replica set.
2. **Loop matching (Stage 2):** Code0 implemented the pure `findLoops(offers)` function in `server/services/matching.js` and unit tests covering 2-way, 3-way, both directions of a 3-way loop, duplicate filtering, length-4 exclusion, and repeated-user exclusion. **Outcome:** unit tests pass and `seed.js` generates the 2 matching pending proposals automatically.
3. **API and transactional swap logic (Stage 3):** Code0 built the Express routes, controllers, `server/services/swaps.js`, and Supertest integration suite (including concurrent final-accept races). We caught and fixed a test assertion (`proposalsCreated` is 4 new on Carol's offer, not 5 total), and added a fix that increments `User.swapVersion` on participants inside `acceptProposal`'s transaction to prevent write-skew between concurrent disjoint swaps. **Outcome:** 21/21 Jest tests pass, including the concurrent disjoint-swap overlap test.
4. **React UI and review fixes (Stage 4):** Code0 built the single-page React + Vite UI using `fetch` and native inputs, and updated it to disable user switching while a request is in flight and reload data in mutation `catch` blocks. **Outcome:** `npm --prefix client run build` succeeds cleanly.
5. **Live run and screenshots (Stage 5):** Because no MongoDB Atlas `MONGODB_URI` was provided, Code0 started the cached local `mongod` 8.3.16 binary as a single-node replica set (`rs0`) with an empty database directory, ran `npm run seed`, started the API (`:5000`) and Vite dev server (`:5173`), exercised creating an offer and completing the Alice/Bob 2-way swap in headless Chrome, and visually inspected all three captured screenshots (only a harmless `/favicon.ico` 404 appeared in the console). **Outcome:** end-to-end UI flow verified and documented with real screenshots.
