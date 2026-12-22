const mongoose = require('mongoose');

const legSchema = new mongoose.Schema(
  {
    offer: { type: mongoose.Schema.Types.ObjectId, ref: 'Offer', required: true },
    from: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    to: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    shift: { type: mongoose.Schema.Types.ObjectId, ref: 'Shift', required: true },
  },
  { _id: false }
);

const proposalSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  legs: {
    type: [legSchema],
    validate: {
      validator: (legs) => legs.length === 2 || legs.length === 3,
      message: 'Proposal must have 2 or 3 legs',
    },
  },
  acceptedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  status: {
    type: String,
    enum: ['pending', 'completed', 'rejected', 'cancelled'],
    default: 'pending',
    required: true,
  },
});

module.exports = mongoose.model('Proposal', proposalSchema);
