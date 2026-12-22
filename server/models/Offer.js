const mongoose = require('mongoose');

const offerSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  shift: { type: mongoose.Schema.Types.ObjectId, ref: 'Shift', required: true },
  wantedShifts: {
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Shift', required: true }],
    validate: {
      validator: (shifts) => shifts.length > 0,
      message: 'At least one wanted shift is required',
    },
  },
  status: {
    type: String,
    enum: ['open', 'closed', 'cancelled'],
    default: 'open',
    required: true,
  },
});

// One open offer per shift; closed and cancelled offers remain as history.
offerSchema.index(
  { shift: 1 },
  { unique: true, partialFilterExpression: { status: 'open' } }
);

module.exports = mongoose.model('Offer', offerSchema);
