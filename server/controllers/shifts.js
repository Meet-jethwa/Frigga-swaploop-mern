const Shift = require('../models/Shift');

async function listShifts(req, res, next) {
  try {
    const shifts = await Shift.find()
      .sort({ start: 1 })
      .populate('owner', 'name')
      .lean();
    res.json(shifts);
  } catch (err) {
    next(err);
  }
}

module.exports = { listShifts };
