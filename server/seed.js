const mongoose = require('mongoose');
const User = require('./models/User');
const Shift = require('./models/Shift');
const Offer = require('./models/Offer');
const Proposal = require('./models/Proposal');
const { findLoops } = require('./services/matching');

function utcTime(daysAhead, hour) {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysAhead, hour)
  );
}

async function seedDatabase() {
  await Promise.all([
    Proposal.deleteMany({}),
    Offer.deleteMany({}),
    Shift.deleteMany({}),
    User.deleteMany({}),
  ]);

  const [alice, bob, carol, dave] = await User.insertMany([
    { name: 'Alice' },
    { name: 'Bob' },
    { name: 'Carol' },
    { name: 'Dave' },
  ]);

  // Distinct days prevent unintended shift overlaps in either seeded swap.
  const [
    aliceTwoWay,
    bobTwoWay,
    aliceThreeWay,
    carolThreeWay,
    daveThreeWay,
    bobExtra,
    carolExtra,
    daveExtra,
  ] = await Shift.insertMany([
    { owner: alice._id, start: utcTime(1, 9), end: utcTime(1, 17) },
    { owner: bob._id, start: utcTime(2, 9), end: utcTime(2, 17) },
    { owner: alice._id, start: utcTime(3, 9), end: utcTime(3, 17) },
    { owner: carol._id, start: utcTime(4, 9), end: utcTime(4, 17) },
    { owner: dave._id, start: utcTime(5, 9), end: utcTime(5, 17) },
    { owner: bob._id, start: utcTime(6, 9), end: utcTime(6, 17) },
    { owner: carol._id, start: utcTime(7, 9), end: utcTime(7, 17) },
    { owner: dave._id, start: utcTime(8, 9), end: utcTime(8, 17) },
  ]);

  const offers = await Offer.insertMany([
    // 2-way example: Alice <-> Bob
    { user: alice._id, shift: aliceTwoWay._id, wantedShifts: [bobTwoWay._id] },
    { user: bob._id, shift: bobTwoWay._id, wantedShifts: [aliceTwoWay._id] },
    // 3-way example: Alice wants Carol's, Carol wants Dave's, Dave wants Alice's
    { user: alice._id, shift: aliceThreeWay._id, wantedShifts: [carolThreeWay._id] },
    { user: carol._id, shift: carolThreeWay._id, wantedShifts: [daveThreeWay._id] },
    { user: dave._id, shift: daveThreeWay._id, wantedShifts: [aliceThreeWay._id] },
  ]);

  const matchedLoops = findLoops(offers);
  const proposals =
    matchedLoops.length > 0
      ? await Proposal.insertMany(
          matchedLoops.map((loop) => ({ ...loop, acceptedBy: [], status: 'pending' }))
        )
      : [];

  return {
    users: [alice, bob, carol, dave],
    shifts: [
      aliceTwoWay,
      bobTwoWay,
      aliceThreeWay,
      carolThreeWay,
      daveThreeWay,
      bobExtra,
      carolExtra,
      daveExtra,
    ],
    offers,
    proposals,
  };
}

if (require.main === module) {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/swaploop';
  mongoose
    .connect(uri)
    .then(async () => {
      await Offer.init();
      await Proposal.init();
      const { users, shifts, offers, proposals } = await seedDatabase();
      console.log(
        `Seeded ${users.length} users, ${shifts.length} shifts, ${offers.length} open offers, ${proposals.length} proposals.`
      );
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}

module.exports = { seedDatabase };
