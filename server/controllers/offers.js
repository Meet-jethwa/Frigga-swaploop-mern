const Offer = require('../models/Offer');
const { createOffer, cancelOffer } = require('../services/swaps');

async function listOffers(req, res, next) {
  try {
    const offers = await Offer.find()
      .populate('user', 'name')
      .populate({ path: 'shift', populate: { path: 'owner', select: 'name' } })
      .populate({ path: 'wantedShifts', populate: { path: 'owner', select: 'name' } })
      .lean();
    res.json(offers);
  } catch (err) {
    next(err);
  }
}

async function createOfferHandler(req, res, next) {
  try {
    const result = await createOffer(req.userId, req.body || {});
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

async function deleteOfferHandler(req, res, next) {
  try {
    const result = await cancelOffer(req.userId, req.params.id);
    res.json(result);
  } catch (err) {
    next(err);
  }
}

module.exports = { listOffers, createOfferHandler, deleteOfferHandler };
