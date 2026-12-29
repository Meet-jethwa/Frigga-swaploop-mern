const mongoose = require('mongoose');
const User = require('../models/User');
const Shift = require('../models/Shift');
const Offer = require('../models/Offer');
const Proposal = require('../models/Proposal');
const { findLoops } = require('./matching');

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function isValidId(id) {
  return typeof id === 'string' && /^[a-f\d]{24}$/i.test(id);
}

async function saveMatchedProposals() {
  // An offer stays open after its shift starts, so leave those out of matching.
  const upcoming = await Shift.find({ start: { $gt: new Date() } }).distinct('_id');
  const openOffers = await Offer.find({ status: 'open', shift: { $in: upcoming } }).lean();
  const loops = findLoops(openOffers);
  if (loops.length === 0) return 0;

  const docs = loops.map((loop) => ({
    key: loop.key,
    legs: loop.legs,
    acceptedBy: [],
    status: 'pending',
  }));

  try {
    const inserted = await Proposal.insertMany(docs, { ordered: false });
    return inserted.length;
  } catch (err) {
    const writeErrors = err.writeErrors || [];
    const onlyDuplicates =
      err.code === 11000 ||
      (writeErrors.length > 0 && writeErrors.every((e) => e.code === 11000));
    if (!onlyDuplicates) throw err;
    return err.insertedDocs ? err.insertedDocs.length : err.result?.insertedCount || 0;
  }
}

async function createOffer(userId, { shiftId, wantedShiftIds }) {
  if (!isValidId(shiftId)) {
    throw httpError(400, 'Valid shiftId is required');
  }
  if (!Array.isArray(wantedShiftIds) || wantedShiftIds.length === 0) {
    throw httpError(400, 'wantedShiftIds must be a non-empty array');
  }
  if (!wantedShiftIds.every(isValidId)) {
    throw httpError(400, 'Every wantedShiftId must be a valid ID');
  }

  const uniqueWantedIds = [...new Set(wantedShiftIds)];
  const now = new Date();

  const shift = await Shift.findById(shiftId);
  if (!shift) {
    throw httpError(404, 'Offered shift not found');
  }
  if (String(shift.owner) !== String(userId)) {
    throw httpError(403, 'You can only offer your own shift');
  }
  if (shift.start <= now) {
    throw httpError(400, 'Offered shift must start in the future');
  }

  const wantedShifts = await Shift.find({ _id: { $in: uniqueWantedIds } });
  if (wantedShifts.length !== uniqueWantedIds.length) {
    throw httpError(404, 'One or more wanted shifts not found');
  }
  for (const wanted of wantedShifts) {
    if (String(wanted.owner) === String(userId)) {
      throw httpError(400, 'You cannot want your own shift');
    }
    if (wanted.start <= now) {
      throw httpError(400, 'Wanted shifts must start in the future');
    }
  }

  let offer;
  try {
    offer = await Offer.create({
      user: userId,
      shift: shiftId,
      wantedShifts: uniqueWantedIds,
      status: 'open',
    });
  } catch (err) {
    if (err.code === 11000) {
      throw httpError(409, 'An open offer already exists for this shift');
    }
    throw err;
  }

  // The offer is already saved. If matching fails, don't report the whole request
  // as failed. The next new offer runs matching again.
  try {
    const proposalsCreated = await saveMatchedProposals();
    return { offer, proposalsCreated };
  } catch (err) {
    console.error('Matching failed:', err);
    return { offer, proposalsCreated: 0, matchingFailed: true };
  }
}

async function cancelOffer(userId, offerId) {
  if (!isValidId(offerId)) {
    throw httpError(400, 'Valid offer ID is required');
  }

  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const offer = await Offer.findById(offerId).session(session);
      if (!offer) {
        throw httpError(404, 'Offer not found');
      }
      if (String(offer.user) !== String(userId)) {
        throw httpError(403, 'You can only cancel your own offer');
      }
      if (offer.status !== 'open') {
        throw httpError(409, 'Offer is not open');
      }

      const updated = await Offer.findOneAndUpdate(
        { _id: offer._id, status: 'open' },
        { $set: { status: 'cancelled' } },
        { session, returnDocument: 'after' }
      );
      if (!updated) {
        throw httpError(409, 'Offer is not open');
      }

      const cancelled = await Proposal.updateMany(
        { status: 'pending', 'legs.offer': offer._id },
        { $set: { status: 'cancelled' } },
        { session }
      );
      result = { offer: updated, cancelledProposals: cancelled.modifiedCount };
    });
  } finally {
    await session.endSession();
  }
  return result;
}

async function acceptProposal(userId, proposalId) {
  if (!isValidId(proposalId)) {
    throw httpError(400, 'Valid proposal ID is required');
  }

  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      const proposal = await Proposal.findById(proposalId).session(session);
      if (!proposal) {
        throw httpError(404, 'Proposal not found');
      }

      const participants = [...new Set(proposal.legs.map((leg) => String(leg.from)))];
      if (!participants.includes(String(userId))) {
        throw httpError(403, 'You are not a participant in this proposal');
      }
      if (proposal.status !== 'pending') {
        throw httpError(409, 'Proposal is no longer pending');
      }

      const updated = await Proposal.findOneAndUpdate(
        { _id: proposal._id, status: 'pending' },
        { $addToSet: { acceptedBy: userId } },
        { session, returnDocument: 'after' }
      );
      if (!updated) {
        throw httpError(409, 'Proposal is no longer pending');
      }

      const acceptedSet = new Set(updated.acceptedBy.map(String));
      const allAccepted = participants.every((id) => acceptedSet.has(id));
      if (!allAccepted) {
        result = updated;
        return;
      }

      // Write to every participant so that concurrent swaps involving the same person
      // conflict and retry. Without this, two swaps could each pass the overlap check.
      await User.updateMany(
        { _id: { $in: participants } },
        { $inc: { swapVersion: 1 } },
        { session }
      );

      const offerIds = updated.legs.map((leg) => leg.offer);
      const shiftIds = updated.legs.map((leg) => leg.shift);

      const offers = await Offer.find({ _id: { $in: offerIds } }).session(session);
      if (
        offers.length !== offerIds.length ||
        offers.some((offer) => offer.status !== 'open')
      ) {
        throw httpError(409, 'One or more offers are no longer open');
      }

      const shifts = await Shift.find({ _id: { $in: shiftIds } }).session(session);
      const shiftById = new Map(shifts.map((shift) => [String(shift._id), shift]));
      const now = new Date();
      for (const leg of updated.legs) {
        const shift = shiftById.get(String(leg.shift));
        if (!shift) {
          throw httpError(409, 'Shift no longer exists');
        }
        if (String(shift.owner) !== String(leg.from)) {
          throw httpError(409, 'Shift ownership has changed');
        }
        if (shift.start <= now) {
          throw httpError(409, 'One or more shifts have already started');
        }
      }

      const participantShifts = await Shift.find({
        owner: { $in: participants },
      }).session(session);
      const outgoingByUser = new Map(
        updated.legs.map((leg) => [String(leg.from), String(leg.shift)])
      );
      const incomingByUser = new Map(
        updated.legs.map((leg) => [String(leg.to), shiftById.get(String(leg.shift))])
      );

      for (const participantId of participants) {
        const outgoingId = outgoingByUser.get(participantId);
        const incoming = incomingByUser.get(participantId);
        const kept = participantShifts.filter(
          (shift) => String(shift.owner) === participantId && String(shift._id) !== outgoingId
        );
        const overlaps = kept.some(
          (shift) => shift.start < incoming.end && incoming.start < shift.end
        );
        if (overlaps) {
          throw httpError(409, 'Swap would create overlapping shifts');
        }
      }

      for (const leg of updated.legs) {
        const shiftUpdate = await Shift.updateOne(
          { _id: leg.shift, owner: leg.from },
          { $set: { owner: leg.to } },
          { session }
        );
        if (shiftUpdate.modifiedCount !== 1) {
          throw httpError(409, 'Shift ownership changed during swap');
        }
      }

      const offerUpdate = await Offer.updateMany(
        { _id: { $in: offerIds }, status: 'open' },
        { $set: { status: 'closed' } },
        { session }
      );
      if (offerUpdate.modifiedCount !== offerIds.length) {
        throw httpError(409, 'One or more offers are no longer open');
      }

      const completed = await Proposal.findOneAndUpdate(
        { _id: updated._id, status: 'pending' },
        { $set: { status: 'completed' } },
        { session, returnDocument: 'after' }
      );
      if (!completed) {
        throw httpError(409, 'Proposal is no longer pending');
      }

      await Offer.updateMany(
        {
          _id: { $nin: offerIds },
          status: 'open',
          $or: [{ shift: { $in: shiftIds } }, { wantedShifts: { $in: shiftIds } }],
        },
        { $set: { status: 'cancelled' } },
        { session }
      );

      await Proposal.updateMany(
        {
          _id: { $ne: updated._id },
          status: 'pending',
          $or: [{ 'legs.shift': { $in: shiftIds } }, { 'legs.offer': { $in: offerIds } }],
        },
        { $set: { status: 'cancelled' } },
        { session }
      );

      result = completed;
    });
  } finally {
    await session.endSession();
  }
  return result;
}

async function rejectProposal(userId, proposalId) {
  if (!isValidId(proposalId)) {
    throw httpError(400, 'Valid proposal ID is required');
  }

  const proposal = await Proposal.findById(proposalId);
  if (!proposal) {
    throw httpError(404, 'Proposal not found');
  }

  const isParticipant = proposal.legs.some((leg) => String(leg.from) === String(userId));
  if (!isParticipant) {
    throw httpError(403, 'You are not a participant in this proposal');
  }
  if (proposal.status !== 'pending') {
    throw httpError(409, 'Proposal is no longer pending');
  }

  const rejected = await Proposal.findOneAndUpdate(
    { _id: proposalId, status: 'pending', 'legs.from': userId },
    { $set: { status: 'rejected' } },
    { returnDocument: 'after' }
  );
  if (!rejected) {
    throw httpError(409, 'Proposal is no longer pending');
  }
  return rejected;
}

module.exports = {
  httpError,
  isValidId,
  createOffer,
  cancelOffer,
  acceptProposal,
  rejectProposal,
};
