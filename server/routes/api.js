const express = require('express');
const User = require('../models/User');
const { httpError, isValidId } = require('../services/swaps');
const { listUsers } = require('../controllers/users');
const { listShifts } = require('../controllers/shifts');
const { listOffers, createOfferHandler, deleteOfferHandler } = require('../controllers/offers');
const {
  listProposals,
  acceptProposalHandler,
  rejectProposalHandler,
} = require('../controllers/proposals');

const router = express.Router();

async function requireUser(req, res, next) {
  try {
    const userId = req.get('x-user-id');
    if (!isValidId(userId)) {
      return next(httpError(400, 'Valid x-user-id header is required'));
    }
    const exists = await User.exists({ _id: userId });
    if (!exists) {
      return next(httpError(404, 'User not found'));
    }
    req.userId = userId;
    next();
  } catch (err) {
    next(err);
  }
}

router.get('/users', listUsers);
router.get('/shifts', listShifts);
router.get('/offers', listOffers);
router.post('/offers', requireUser, createOfferHandler);
router.delete('/offers/:id', requireUser, deleteOfferHandler);
router.get('/proposals', listProposals);
router.post('/proposals/:id/accept', requireUser, acceptProposalHandler);
router.post('/proposals/:id/reject', requireUser, rejectProposalHandler);

module.exports = router;
