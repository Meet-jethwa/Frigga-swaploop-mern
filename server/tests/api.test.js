const os = require('os');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const app = require('../app');
const User = require('../models/User');
const Shift = require('../models/Shift');
const Offer = require('../models/Offer');
const Proposal = require('../models/Proposal');

let replSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  // Pass os explicitly because Jest's VM sandbox blocks driver v7's dynamic import('os').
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
  if (replSet) {
    await replSet.stop();
  }
});

function utcAt(daysAhead, hour) {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysAhead, hour)
  );
}

async function createShift(owner, daysAhead, startHour = 9, endHour = 17) {
  return Shift.create({
    owner,
    start: utcAt(daysAhead, startHour),
    end: utcAt(daysAhead, endHour),
  });
}

function postOffer(userId, shiftId, wantedShiftIds) {
  return request(app)
    .post('/api/offers')
    .set('x-user-id', String(userId))
    .send({ shiftId: String(shiftId), wantedShiftIds: wantedShiftIds.map(String) });
}

function accept(userId, proposalId) {
  return request(app)
    .post(`/api/proposals/${proposalId}/accept`)
    .set('x-user-id', String(userId));
}

function reject(userId, proposalId) {
  return request(app)
    .post(`/api/proposals/${proposalId}/reject`)
    .set('x-user-id', String(userId));
}

describe('SwapLoop API', () => {
  test('lists users, shifts, offers, and filters proposals by x-user-id', async () => {
    const [alice, bob, carol] = await User.insertMany([
      { name: 'Alice' },
      { name: 'Bob' },
      { name: 'Carol' },
    ]);
    const [s1, s2] = await Promise.all([createShift(alice._id, 1), createShift(bob._id, 2)]);

    expect((await postOffer(alice._id, s1._id, [s2._id])).status).toBe(201);
    const second = await postOffer(bob._id, s2._id, [s1._id]);
    expect(second.status).toBe(201);
    expect(second.body.proposalsCreated).toBe(1);

    const usersRes = await request(app).get('/api/users');
    expect(usersRes.status).toBe(200);
    expect(usersRes.body.map((u) => u.name)).toEqual(['Alice', 'Bob', 'Carol']);

    const shiftsRes = await request(app).get('/api/shifts');
    expect(shiftsRes.status).toBe(200);
    expect(shiftsRes.body).toHaveLength(2);

    const offersRes = await request(app).get('/api/offers');
    expect(offersRes.status).toBe(200);
    expect(offersRes.body).toHaveLength(2);

    const aliceProposals = await request(app)
      .get('/api/proposals')
      .set('x-user-id', String(alice._id));
    expect(aliceProposals.status).toBe(200);
    expect(aliceProposals.body).toHaveLength(1);

    const carolProposals = await request(app)
      .get('/api/proposals')
      .set('x-user-id', String(carol._id));
    expect(carolProposals.status).toBe(200);
    expect(carolProposals.body).toHaveLength(0);

    const badHeader = await request(app).get('/api/proposals').set('x-user-id', 'not-an-id');
    expect(badHeader.status).toBe(400);
  });

  test('completes a 2-way swap and cancels conflicting offers and pending proposals', async () => {
    const [alice, bob, carol] = await User.insertMany([
      { name: 'Alice' },
      { name: 'Bob' },
      { name: 'Carol' },
    ]);
    const [sA, sB, sC] = await Promise.all([
      createShift(alice._id, 1),
      createShift(bob._id, 2),
      createShift(carol._id, 3),
    ]);

    await postOffer(alice._id, sA._id, [sB._id, sC._id]).expect(201);
    await postOffer(bob._id, sB._id, [sA._id]).expect(201);
    await postOffer(carol._id, sC._id, [sA._id]).expect(201);

    const proposals = await Proposal.find().lean();
    expect(proposals).toHaveLength(2);
    const aliceBob = proposals.find((p) =>
      p.legs.every((l) => [String(alice._id), String(bob._id)].includes(String(l.from)))
    );
    const aliceCarol = proposals.find((p) => p._id.toString() !== aliceBob._id.toString());

    // Duplicate accept by Alice stays idempotent and keeps status pending.
    const a1 = await accept(alice._id, aliceBob._id);
    expect(a1.status).toBe(200);
    expect(a1.body.status).toBe('pending');
    expect(a1.body.acceptedBy).toHaveLength(1);

    const a2 = await accept(alice._id, aliceBob._id);
    expect(a2.status).toBe(200);
    expect(a2.body.acceptedBy).toHaveLength(1);

    const b1 = await accept(bob._id, aliceBob._id);
    expect(b1.status).toBe(200);
    expect(b1.body.status).toBe('completed');

    expect(String((await Shift.findById(sA._id)).owner)).toBe(String(bob._id));
    expect(String((await Shift.findById(sB._id)).owner)).toBe(String(alice._id));
    expect((await Proposal.findById(aliceCarol._id)).status).toBe('cancelled');
    expect((await Offer.findOne({ shift: sA._id })).status).toBe('closed');
    expect((await Offer.findOne({ shift: sB._id })).status).toBe('closed');
    expect((await Offer.findOne({ shift: sC._id })).status).toBe('cancelled');
  });

  test('completes a 3-way swap', async () => {
    const [alice, bob, carol] = await User.insertMany([
      { name: 'Alice' },
      { name: 'Bob' },
      { name: 'Carol' },
    ]);
    const [sA, sB, sC] = await Promise.all([
      createShift(alice._id, 1),
      createShift(bob._id, 2),
      createShift(carol._id, 3),
    ]);

    await postOffer(alice._id, sA._id, [sB._id]).expect(201);
    await postOffer(bob._id, sB._id, [sC._id]).expect(201);
    await postOffer(carol._id, sC._id, [sA._id]).expect(201);

    const proposal = await Proposal.findOne().lean();
    expect(proposal.legs).toHaveLength(3);

    expect((await accept(alice._id, proposal._id)).body.status).toBe('pending');
    expect((await accept(bob._id, proposal._id)).body.status).toBe('pending');
    expect((await accept(carol._id, proposal._id)).body.status).toBe('completed');

    expect(String((await Shift.findById(sA._id)).owner)).toBe(String(carol._id));
    expect(String((await Shift.findById(sB._id)).owner)).toBe(String(alice._id));
    expect(String((await Shift.findById(sC._id)).owner)).toBe(String(bob._id));
  });

  test('creates both directions of a 3-way loop and avoids duplicates', async () => {
    const [alice, bob, carol, dave] = await User.insertMany([
      { name: 'Alice' },
      { name: 'Bob' },
      { name: 'Carol' },
      { name: 'Dave' },
    ]);
    const [sA, sB, sC, sD] = await Promise.all([
      createShift(alice._id, 1),
      createShift(bob._id, 2),
      createShift(carol._id, 3),
      createShift(dave._id, 4),
    ]);

    await postOffer(alice._id, sA._id, [sB._id, sC._id]).expect(201);
    await postOffer(bob._id, sB._id, [sC._id, sA._id]).expect(201);
    const third = await postOffer(carol._id, sC._id, [sA._id, sB._id]).expect(201);
    // 1 two-way loop (Alice<->Bob) already existed from step 2; Carol's offer adds 4 more.
    expect(third.body.proposalsCreated).toBe(4);

    const allProposals = await Proposal.find().lean();
    const threeWay = allProposals.filter((p) => p.legs.length === 3);
    expect(threeWay).toHaveLength(2);
    expect(threeWay[0].key).not.toBe(threeWay[1].key);

    // Reject one direction, then create an unrelated offer: rejected proposal must stay rejected and not duplicate.
    await reject(alice._id, threeWay[0]._id).expect(200);
    const unrelated = await postOffer(dave._id, sD._id, [sA._id]).expect(201);
    expect(unrelated.body.proposalsCreated).toBe(0);
    expect(await Proposal.countDocuments()).toBe(5);
    expect((await Proposal.findById(threeWay[0]._id)).status).toBe('rejected');

    // Completing the other 3-way direction cancels the remaining pending proposals.
    const target = threeWay[1];
    await accept(alice._id, target._id).expect(200);
    await accept(bob._id, target._id).expect(200);
    const done = await accept(carol._id, target._id).expect(200);
    expect(done.body.status).toBe('completed');
    expect((await Proposal.findById(threeWay[0]._id)).status).toBe('rejected');
    expect(await Proposal.countDocuments({ status: 'pending' })).toBe(0);
  });

  test('enforces ownership, future-time, conflict, and auth-header errors', async () => {
    const [alice, bob, carol] = await User.insertMany([
      { name: 'Alice' },
      { name: 'Bob' },
      { name: 'Carol' },
    ]);
    const [sA, sB, sC] = await Promise.all([
      createShift(alice._id, 1),
      createShift(bob._id, 2),
      createShift(carol._id, 3),
    ]);
    const pastShift = await createShift(alice._id, -2);
    const missingId = new mongoose.Types.ObjectId();

    expect((await request(app).post('/api/offers').send({ shiftId: sA._id, wantedShiftIds: [sB._id] })).status).toBe(400);
    expect((await postOffer(missingId, sA._id, [sB._id])).status).toBe(404);
    expect((await postOffer(alice._id, sB._id, [sC._id])).status).toBe(403);
    expect((await postOffer(alice._id, sA._id, [sA._id])).status).toBe(400);
    expect((await postOffer(alice._id, pastShift._id, [sB._id])).status).toBe(400);
    expect((await postOffer(bob._id, sB._id, [pastShift._id])).status).toBe(400);
    expect((await postOffer(alice._id, missingId, [sB._id])).status).toBe(404);
    expect((await postOffer(alice._id, sA._id, [missingId])).status).toBe(404);

    const created = await postOffer(alice._id, sA._id, [sB._id]).expect(201);
    const offerId = created.body.offer._id;
    expect((await postOffer(alice._id, sA._id, [sB._id])).status).toBe(409);

    await postOffer(bob._id, sB._id, [sA._id]).expect(201);
    const proposal = await Proposal.findOne().lean();

    expect((await accept(carol._id, proposal._id)).status).toBe(403);
    expect((await reject(carol._id, proposal._id)).status).toBe(403);
    expect((await request(app).delete(`/api/offers/${offerId}`).set('x-user-id', String(bob._id))).status).toBe(403);

    const del = await request(app)
      .delete(`/api/offers/${offerId}`)
      .set('x-user-id', String(alice._id));
    expect(del.status).toBe(200);
    expect(del.body.offer.status).toBe('cancelled');
    expect(del.body.cancelledProposals).toBe(1);
    expect((await Proposal.findById(proposal._id)).status).toBe('cancelled');

    expect((await request(app).delete(`/api/offers/${offerId}`).set('x-user-id', String(alice._id))).status).toBe(409);
    expect((await accept(bob._id, proposal._id)).status).toBe(409);
  });

  test('rejects a proposal and blocks subsequent accepts', async () => {
    const [alice, bob] = await User.insertMany([{ name: 'Alice' }, { name: 'Bob' }]);
    const [sA, sB] = await Promise.all([createShift(alice._id, 1), createShift(bob._id, 2)]);

    await postOffer(alice._id, sA._id, [sB._id]).expect(201);
    await postOffer(bob._id, sB._id, [sA._id]).expect(201);
    const proposal = await Proposal.findOne().lean();

    await accept(alice._id, proposal._id).expect(200);
    const rej = await reject(bob._id, proposal._id);
    expect(rej.status).toBe(200);
    expect(rej.body.status).toBe('rejected');

    expect((await accept(bob._id, proposal._id)).status).toBe(409);
    expect(String((await Shift.findById(sA._id)).owner)).toBe(String(alice._id));
  });

  test('aborts with 409 when swap creates overlapping shifts, but allows back-to-back shifts', async () => {
    const [alice, bob] = await User.insertMany([{ name: 'Alice' }, { name: 'Bob' }]);
    const [sA, sB, sAliceConflict] = await Promise.all([
      createShift(alice._id, 1, 9, 17),
      createShift(bob._id, 2, 9, 17),
      createShift(alice._id, 2, 13, 21),
    ]);

    await postOffer(alice._id, sA._id, [sB._id]).expect(201);
    await postOffer(bob._id, sB._id, [sA._id]).expect(201);
    const overlapProposal = await Proposal.findOne().lean();

    await accept(alice._id, overlapProposal._id).expect(200);
    const conflict = await accept(bob._id, overlapProposal._id);
    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toMatch(/overlapping/i);

    const refreshed = await Proposal.findById(overlapProposal._id).lean();
    expect(refreshed.status).toBe('pending');
    expect(refreshed.acceptedBy.map(String)).toEqual([String(alice._id)]);
    expect(String((await Shift.findById(sA._id)).owner)).toBe(String(alice._id));
    expect(String((await Shift.findById(sB._id)).owner)).toBe(String(bob._id));

    // Back-to-back shift (09:00-17:00 and 17:00-21:00) must succeed.
    await Shift.deleteOne({ _id: sAliceConflict._id });
    const [sA2, sB2] = await Promise.all([
      createShift(alice._id, 5, 9, 17),
      createShift(bob._id, 6, 9, 17),
      createShift(alice._id, 6, 17, 21),
    ]);
    await postOffer(alice._id, sA2._id, [sB2._id]).expect(201);
    await postOffer(bob._id, sB2._id, [sA2._id]).expect(201);
    const adjacentProposal = await Proposal.findOne({ 'legs.shift': sA2._id }).lean();

    await accept(alice._id, adjacentProposal._id).expect(200);
    const ok = await accept(bob._id, adjacentProposal._id);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('completed');
  });

  test('aborts with 409 if a shift has already started before final accept', async () => {
    const [alice, bob] = await User.insertMany([{ name: 'Alice' }, { name: 'Bob' }]);
    const [sA, sB] = await Promise.all([createShift(alice._id, 1), createShift(bob._id, 2)]);

    await postOffer(alice._id, sA._id, [sB._id]).expect(201);
    await postOffer(bob._id, sB._id, [sA._id]).expect(201);
    const proposal = await Proposal.findOne().lean();

    await accept(alice._id, proposal._id).expect(200);
    await Shift.updateOne(
      { _id: sA._id },
      { $set: { start: utcAt(-2, 9), end: utcAt(-2, 17) } }
    );

    const res = await accept(bob._id, proposal._id);
    expect(res.status).toBe(409);
    expect(String((await Shift.findById(sA._id)).owner)).toBe(String(alice._id));
  });

  test('concurrent final accepts change ownership exactly once', async () => {
    const [alice, bob] = await User.insertMany([{ name: 'Alice' }, { name: 'Bob' }]);
    const [sA, sB] = await Promise.all([createShift(alice._id, 1), createShift(bob._id, 2)]);

    await postOffer(alice._id, sA._id, [sB._id]).expect(201);
    await postOffer(bob._id, sB._id, [sA._id]).expect(201);
    const proposal = await Proposal.findOne().lean();

    await accept(alice._id, proposal._id).expect(200);

    const [r1, r2] = await Promise.all([
      accept(bob._id, proposal._id),
      accept(bob._id, proposal._id),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);

    expect((await Proposal.findById(proposal._id)).status).toBe('completed');
    expect(String((await Shift.findById(sA._id)).owner)).toBe(String(bob._id));
    expect(String((await Shift.findById(sB._id)).owner)).toBe(String(alice._id));
  });

  test('concurrent final accepts on competing proposals sharing a shift complete only one', async () => {
    const [alice, bob, carol] = await User.insertMany([
      { name: 'Alice' },
      { name: 'Bob' },
      { name: 'Carol' },
    ]);
    const [sA, sB, sC] = await Promise.all([
      createShift(alice._id, 1),
      createShift(bob._id, 2),
      createShift(carol._id, 3),
    ]);

    await postOffer(alice._id, sA._id, [sB._id, sC._id]).expect(201);
    await postOffer(bob._id, sB._id, [sA._id]).expect(201);
    await postOffer(carol._id, sC._id, [sA._id]).expect(201);

    const proposals = await Proposal.find().lean();
    const pAB = proposals.find((p) =>
      p.legs.some((l) => String(l.from) === String(bob._id))
    );
    const pAC = proposals.find((p) =>
      p.legs.some((l) => String(l.from) === String(carol._id))
    );

    await accept(bob._id, pAB._id).expect(200);
    await accept(carol._id, pAC._id).expect(200);

    const [r1, r2] = await Promise.all([
      accept(alice._id, pAB._id),
      accept(alice._id, pAC._id),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);

    const after = await Proposal.find().lean();
    expect(after.filter((p) => p.status === 'completed')).toHaveLength(1);
    expect(after.filter((p) => p.status === 'cancelled')).toHaveLength(1);

    const shiftA = await Shift.findById(sA._id).lean();
    expect([String(bob._id), String(carol._id)]).toContain(String(shiftA.owner));
  });

  test('concurrent swaps cannot give one person overlapping shifts', async () => {
    const [alice, bob, carol] = await User.insertMany([
      { name: 'Alice' },
      { name: 'Bob' },
      { name: 'Carol' },
    ]);
    const [a1, a2, b, c] = await Promise.all([
      createShift(alice._id, 1),
      createShift(alice._id, 2),
      createShift(bob._id, 10),
      createShift(carol._id, 10),
    ]);

    await postOffer(alice._id, a1._id, [b._id]).expect(201);
    await postOffer(bob._id, b._id, [a1._id]).expect(201);
    await postOffer(alice._id, a2._id, [c._id]).expect(201);
    await postOffer(carol._id, c._id, [a2._id]).expect(201);

    const withBob = await Proposal.findOne({ 'legs.shift': b._id }).lean();
    const withCarol = await Proposal.findOne({ 'legs.shift': c._id }).lean();
    await accept(bob._id, withBob._id).expect(200);
    await accept(carol._id, withCarol._id).expect(200);

    const results = await Promise.all([
      accept(alice._id, withBob._id),
      accept(alice._id, withCarol._id),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});
