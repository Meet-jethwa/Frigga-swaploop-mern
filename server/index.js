const mongoose = require('mongoose');
const app = require('./app');
const Offer = require('./models/Offer');
const Proposal = require('./models/Proposal');

const port = Number(process.env.PORT) || 5000;
const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/swaploop';

mongoose
  .connect(uri)
  .then(async () => {
    await Promise.all([Offer.init(), Proposal.init()]);
    app.listen(port, () => {
      console.log(`SwapLoop API listening on http://localhost:${port}`);
    });
  })
  .catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
