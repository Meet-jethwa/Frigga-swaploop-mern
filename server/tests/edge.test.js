const os = require('os');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const app = require('../app');
const User = require('../models/User');
const Shift = require('../models/Shift');
const Offer = require('../models/Offer');
const Proposal = require('../models/Proposal');
const { isValidId } = require('../services/swaps');

let replSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri(), { runtimeAdapters: { os } });
  await Promise.all([Offer.init(), Proposal.init()]);
});

beforeEach(async () => {
  await Promise.all([
    Proposal.deleteMany({}),
    Offer.deleteMany({}),
    Shift.deleteMany({}),
    User.deleteMany({}),
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

const inDays = (days) => new Date(Date.now() + days * 86400000);

async function makeShift(owner, daysAhead) {
  return Shift.create({
    owner,
    start: inDays(daysAhead),
    end: inDays(daysAhead + 0.3),
  });
}

test('does not propose a loop that includes a started shift', async () => {
  const users = await User.insertMany([{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
  const [a, b, c] = await Promise.all([
    makeShift(users[0]._id, 1),
    makeShift(users[1]._id, 2),
    makeShift(users[2]._id, -1),
  ]);
  await Offer.create({ user: users[1]._id, shift: b._id, wantedShifts: [c._id] });
  await Offer.create({ user: users[2]._id, shift: c._id, wantedShifts: [a._id] });

  const res = await request(app)
    .post('/api/offers')
    .set('x-user-id', String(users[0]._id))
    .send({ shiftId: String(a._id), wantedShiftIds: [String(b._id)] });

  expect(res.status).toBe(201);
  expect(res.body.proposalsCreated).toBe(0);
  expect(await Proposal.countDocuments()).toBe(0);
});

test('accepts only 24-character hex strings as IDs', async () => {
  const validHex = new mongoose.Types.ObjectId().toHexString();
  expect(isValidId(validHex)).toBe(true);
  expect(isValidId(validHex.toUpperCase())).toBe(true);
  expect(isValidId('abcdefghijkl')).toBe(false);
  expect(isValidId(validHex.slice(0, 23))).toBe(false);
  expect(isValidId(`${validHex}0`)).toBe(false);
  expect(isValidId(`${validHex.slice(0, 23)}g`)).toBe(false);
  expect(isValidId(new mongoose.Types.ObjectId())).toBe(false);

  const [alice, bob] = await User.insertMany([{ name: 'Alice' }, { name: 'Bob' }]);
  const sB = await makeShift(bob._id, 2);

  expect((await request(app).post('/api/offers').set('x-user-id', 'abcdefghijkl').send({})).status).toBe(400);
  expect((await request(app).get('/api/proposals').set('x-user-id', 'abcdefghijkl')).status).toBe(400);
  expect(
    (
      await request(app)
        .post('/api/offers')
        .set('x-user-id', String(alice._id))
        .send({ shiftId: 'abcdefghijkl', wantedShiftIds: [String(sB._id)] })
    ).status
  ).toBe(400);
  expect(
    (
      await request(app)
        .post('/api/offers')
        .set('x-user-id', String(alice._id))
        .send({ shiftId: String(sB._id), wantedShiftIds: ['abcdefghijkl'] })
    ).status
  ).toBe(400);
  expect((await request(app).delete('/api/offers/abcdefghijkl').set('x-user-id', String(alice._id))).status).toBe(400);
  expect((await request(app).post('/api/proposals/abcdefghijkl/accept').set('x-user-id', String(alice._id))).status).toBe(400);
  expect((await request(app).post('/api/proposals/abcdefghijkl/reject').set('x-user-id', String(alice._id))).status).toBe(400);
});

test('rejects invalid request bodies and malformed JSON', async () => {
  const [alice] = await User.insertMany([{ name: 'Alice' }]);
  const sA = await makeShift(alice._id, 1);

  const emptyWanted = await request(app)
    .post('/api/offers')
    .set('x-user-id', String(alice._id))
    .send({ shiftId: String(sA._id), wantedShiftIds: [] });
  expect(emptyWanted.status).toBe(400);

  const nonArrayWanted = await request(app)
    .post('/api/offers')
    .set('x-user-id', String(alice._id))
    .send({ shiftId: String(sA._id), wantedShiftIds: String(sA._id) });
  expect(nonArrayWanted.status).toBe(400);

  const badJson = await request(app)
    .post('/api/offers')
    .set('x-user-id', String(alice._id))
    .set('Content-Type', 'application/json')
    .send('{bad json');
  expect(badJson.status).toBe(400);
});

test('wrong user cannot mutate offers or proposals and leaves state unchanged', async () => {
  const [alice, bob, carol] = await User.insertMany([
    { name: 'Alice' },
    { name: 'Bob' },
    { name: 'Carol' },
  ]);
  const [sA, sB] = await Promise.all([makeShift(alice._id, 1), makeShift(bob._id, 2)]);

  const offerA = await request(app)
    .post('/api/offers')
    .set('x-user-id', String(alice._id))
    .send({ shiftId: String(sA._id), wantedShiftIds: [String(sB._id)] })
    .expect(201);
  await request(app)
    .post('/api/offers')
    .set('x-user-id', String(bob._id))
    .send({ shiftId: String(sB._id), wantedShiftIds: [String(sA._id)] })
    .expect(201);

  const proposal = await Proposal.findOne().lean();

  expect(
    (await request(app).delete(`/api/offers/${offerA.body.offer._id}`).set('x-user-id', String(carol._id))).status
  ).toBe(403);
  expect(
    (await request(app).post(`/api/proposals/${proposal._id}/accept`).set('x-user-id', String(carol._id))).status
  ).toBe(403);
  expect(
    (await request(app).post(`/api/proposals/${proposal._id}/reject`).set('x-user-id', String(carol._id))).status
  ).toBe(403);

  expect((await Offer.findById(offerA.body.offer._id)).status).toBe('open');
  const unchanged = await Proposal.findById(proposal._id).lean();
  expect(unchanged.status).toBe('pending');
  expect(unchanged.acceptedBy).toHaveLength(0);
});

test('returns 409 on stale offers, changed ownership, and non-pending proposals', async () => {
  const [alice, bob, carol] = await User.insertMany([
    { name: 'Alice' },
    { name: 'Bob' },
    { name: 'Carol' },
  ]);
  const [sA, sB, sC, sD] = await Promise.all([
    makeShift(alice._id, 1),
    makeShift(bob._id, 2),
    makeShift(alice._id, 3),
    makeShift(bob._id, 4),
  ]);

  // Completed swap: offer cannot be cancelled and proposal cannot be rejected afterwards.
  const offerA = await request(app)
    .post('/api/offers')
    .set('x-user-id', String(alice._id))
    .send({ shiftId: String(sA._id), wantedShiftIds: [String(sB._id)] })
    .expect(201);
  await request(app)
    .post('/api/offers')
    .set('x-user-id', String(bob._id))
    .send({ shiftId: String(sB._id), wantedShiftIds: [String(sA._id)] })
    .expect(201);

  const p1 = await Proposal.findOne({ 'legs.shift': sA._id }).lean();
  await request(app).post(`/api/proposals/${p1._id}/accept`).set('x-user-id', String(alice._id)).expect(200);
  await request(app).post(`/api/proposals/${p1._id}/accept`).set('x-user-id', String(bob._id)).expect(200);

  expect(
    (await request(app).delete(`/api/offers/${offerA.body.offer._id}`).set('x-user-id', String(alice._id))).status
  ).toBe(409);
  expect(
    (await request(app).post(`/api/proposals/${p1._id}/reject`).set('x-user-id', String(alice._id))).status
  ).toBe(409);

  // Stale ownership before final accept.
  await request(app)
    .post('/api/offers')
    .set('x-user-id', String(alice._id))
    .send({ shiftId: String(sC._id), wantedShiftIds: [String(sD._id)] })
    .expect(201);
  await request(app)
    .post('/api/offers')
    .set('x-user-id', String(bob._id))
    .send({ shiftId: String(sD._id), wantedShiftIds: [String(sC._id)] })
    .expect(201);

  const p2 = await Proposal.findOne({ 'legs.shift': sC._id }).lean();
  await request(app).post(`/api/proposals/${p2._id}/accept`).set('x-user-id', String(alice._id)).expect(200);
  await Shift.updateOne({ _id: sC._id }, { $set: { owner: carol._id } });

  const staleOwnerRes = await request(app)
    .post(`/api/proposals/${p2._id}/accept`)
    .set('x-user-id', String(bob._id));
  expect(staleOwnerRes.status).toBe(409);
  expect(staleOwnerRes.body.error).toMatch(/ownership/i);

  // Restore ownership and cancel offer out-of-band to verify stale offer check.
  await Shift.updateOne({ _id: sC._id }, { $set: { owner: alice._id } });
  await Offer.updateOne({ shift: sC._id }, { $set: { status: 'cancelled' } });

  const staleOfferRes = await request(app)
    .post(`/api/proposals/${p2._id}/accept`)
    .set('x-user-id', String(bob._id));
  expect(staleOfferRes.status).toBe(409);
  expect(staleOfferRes.body.error).toMatch(/no longer open/i);
});

test('keeps offer saved and flags matchingFailed when matching throws, then recovers on next offer', async () => {
  const [alice, bob, carol] = await User.insertMany([
    { name: 'Alice' },
    { name: 'Bob' },
    { name: 'Carol' },
  ]);
  const [sA, sB, sC] = await Promise.all([
    makeShift(alice._id, 1),
    makeShift(bob._id, 2),
    makeShift(carol._id, 3),
  ]);

  await request(app)
    .post('/api/offers')
    .set('x-user-id', String(alice._id))
    .send({ shiftId: String(sA._id), wantedShiftIds: [String(sB._id)] })
    .expect(201);

  const insertSpy = jest.spyOn(Proposal, 'insertMany').mockRejectedValueOnce(new Error('DB write failed'));
  const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  let bobRes;
  try {
    bobRes = await request(app)
      .post('/api/offers')
      .set('x-user-id', String(bob._id))
      .send({ shiftId: String(sB._id), wantedShiftIds: [String(sA._id)] });
  } finally {
    insertSpy.mockRestore();
    errorSpy.mockRestore();
  }

  expect(bobRes.status).toBe(201);
  expect(bobRes.body.matchingFailed).toBe(true);
  expect(bobRes.body.proposalsCreated).toBe(0);
  expect(await Offer.countDocuments({ shift: sB._id, status: 'open' })).toBe(1);
  expect(await Proposal.countDocuments()).toBe(0);

  // Next offer runs matching again and picks up the missed Alice<->Bob loop.
  const carolRes = await request(app)
    .post('/api/offers')
    .set('x-user-id', String(carol._id))
    .send({ shiftId: String(sC._id), wantedShiftIds: [String(sA._id)] })
    .expect(201);
  expect(carolRes.body.proposalsCreated).toBe(1);
  expect(await Proposal.countDocuments()).toBe(1);
});
