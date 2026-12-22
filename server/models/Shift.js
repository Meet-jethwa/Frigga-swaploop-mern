const mongoose = require('mongoose');

const shiftSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  start: { type: Date, required: true },
  end: {
    type: Date,
    required: true,
    validate: {
      validator(value) {
        return !this.start || value > this.start;
      },
      message: 'end must be after start',
    },
  },
});

module.exports = mongoose.model('Shift', shiftSchema);
