const Proposal = require('../models/Proposal');
const { httpError, isValidId, acceptProposal, rejectProposal } = require('../services/swaps');

async function listProposals(req, res, next) {
  try {
    const userId = req.get('x-user-id');
    const filter = {};
    if (userId) {
      if (!isValidId(userId)) {
        return next(httpError(400, 'Valid x-user-id header is required'));
      }
      filter['legs.from'] = userId;
    }

    const proposals = await Proposal.find(filter)
      .populate('legs.from', 'name')
      .populate('legs.to', 'name')
      .populate('legs.shift', 'start end owner')
      .populate('acceptedBy', 'name')
      .lean();
    res.json(proposals);
  } catch (err) {
    next(err);
  }
}

async function acceptProposalHandler(req, res, next) {
  try {
    const proposal = await acceptProposal(req.userId, req.params.id);
    res.json(proposal);
  } catch (err) {
    next(err);
  }
}

async function rejectProposalHandler(req, res, next) {
  try {
    const proposal = await rejectProposal(req.userId, req.params.id);
    res.json(proposal);
  } catch (err) {
    next(err);
  }
}

module.exports = { listProposals, acceptProposalHandler, rejectProposalHandler };
