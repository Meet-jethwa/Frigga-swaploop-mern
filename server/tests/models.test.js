const os = require('os');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const User = require('../models/User');
const Shift = require('../models/Shift');
const Offer = require('../models/Offer');
const Proposal = require('../models/Proposal');
const { seedDatabase } = require('../seed');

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

function futureShift(owner, daysAhead) {
  const now = new Date();
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysAhead, 9)
  );
  const end = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysAhead, 17)
  );
  return Shift.create({ owner, start, end });
}

describe('models', () => {
  test('Shift requires end to be after start', async () => {
    const user = await User.create({ name: 'Alice' });
    const start = new Date('2030-01-01T09:00:00Z');

    await expect(
      Shift.create({ owner: user._id, start, end: start })
    ).rejects.toThrow('end must be after start');

    const valid = await Shift.create({
      owner: user._id,
      start,
      end: new Date('2030-01-01T17:00:00Z'),
    });
    expect(valid.end.getTime()).toBeGreaterThan(valid.start.getTime());
  });

  test('Offer enforces wantedShifts and valid status', async () => {
    const alice = await User.create({ name: 'Alice' });
    const shift = await futureShift(alice._id, 1);

    await expect(
      Offer.create({ user: alice._id, shift: shift._id, wantedShifts: [] })
    ).rejects.toThrow('At least one wanted shift is required');

    await expect(
      Offer.create({
        user: alice._id,
        shift: shift._id,
        wantedShifts: [shift._id],
        status: 'invalid',
      })
    ).rejects.toThrow();
  });

  test('Offer allows only one open offer per shift, plus closed/cancelled history', async () => {
    const [alice, bob] = await User.insertMany([{ name: 'Alice' }, { name: 'Bob' }]);
    const [s1, s2] = await Promise.all([
      futureShift(alice._id, 1),
      futureShift(bob._id, 2),
    ]);

    const first = await Offer.create({ user: alice._id, shift: s1._id, wantedShifts: [s2._id] });

    await expect(
      Offer.create({ user: alice._id, shift: s1._id, wantedShifts: [s2._id] })
    ).rejects.toMatchObject({ code: 11000 });

    first.status = 'cancelled';
    await first.save();

    const second = await Offer.create({ user: alice._id, shift: s1._id, wantedShifts: [s2._id] });
    second.status = 'closed';
    await second.save();

    const third = await Offer.create({ user: alice._id, shift: s1._id, wantedShifts: [s2._id] });
    expect(third.status).toBe('open');
  });

  test('Proposal enforces unique key, leg count, and valid status', async () => {
    const [alice, bob] = await User.insertMany([{ name: 'Alice' }, { name: 'Bob' }]);
    const [s1, s2] = await Promise.all([
      futureShift(alice._id, 1),
      futureShift(bob._id, 2),
    ]);
    const [o1, o2] = await Offer.insertMany([
      { user: alice._id, shift: s1._id, wantedShifts: [s2._id] },
      { user: bob._id, shift: s2._id, wantedShifts: [s1._id] },
    ]);

    const leg1 = { offer: o1._id, from: alice._id, to: bob._id, shift: s1._id };
    const leg2 = { offer: o2._id, from: bob._id, to: alice._id, shift: s2._id };

    await expect(Proposal.create({ key: 'one-leg', legs: [leg1] })).rejects.toThrow(
      'Proposal must have 2 or 3 legs'
    );

    await expect(
      Proposal.create({ key: 'bad-status', legs: [leg1, leg2], status: 'approved' })
    ).rejects.toThrow();

    await Proposal.create({ key: `${o1._id}:${o2._id}`, legs: [leg1, leg2] });

    await expect(
      Proposal.create({ key: `${o1._id}:${o2._id}`, legs: [leg1, leg2] })
    ).rejects.toMatchObject({ code: 11000 });
  });
});

describe('seedDatabase', () => {
  test('seeds 4 users, future shifts, a 2-way example, and a 3-way example cleanly on re-run', async () => {
    await seedDatabase();
    await seedDatabase();

    const now = Date.now();
    const users = await User.find().lean();
    const shifts = await Shift.find().lean();
    const offers = await Offer.find({ status: 'open' }).lean();
    const proposals = await Proposal.find({ status: 'pending' }).lean();

    expect(users).toHaveLength(4);
    expect(shifts).toHaveLength(8);
    expect(offers).toHaveLength(5);
    expect(proposals).toHaveLength(2);

    for (const shift of shifts) {
      expect(shift.start.getTime()).toBeGreaterThan(now);
      expect(shift.end.getTime()).toBeGreaterThan(shift.start.getTime());
    }

    const offerByShift = new Map(offers.map((o) => [String(o.shift), o]));
    const nextShift = (offer) => String(offer.wantedShifts[0]);

    const cycleLengths = new Set();
    for (const start of offers) {
      const visited = [];
      let current = start;
      while (current && !visited.includes(String(current._id))) {
        visited.push(String(current._id));
        current = offerByShift.get(nextShift(current));
      }
      if (current && String(current._id) === String(start._id)) {
        cycleLengths.add(visited.length);
      }
    }

    expect(cycleLengths).toEqual(new Set([2, 3]));
  });
});
