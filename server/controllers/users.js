const User = require('../models/User');

async function listUsers(req, res, next) {
  try {
    const users = await User.find().sort({ name: 1 }).lean();
    res.json(users);
  } catch (err) {
    next(err);
  }
}

module.exports = { listUsers };
