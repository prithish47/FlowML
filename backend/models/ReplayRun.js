const mongoose = require('mongoose');

const replayRunSchema = new mongoose.Schema({
    owner: { type: mongoose.Schema.Types.ObjectId, required: true },
    runId: { type: String, required: true },
    sku: { type: String, required: true },
    fingerprint: { type: String, required: true },
    request: { type: mongoose.Schema.Types.Mixed, required: true },
    result: { type: mongoose.Schema.Types.Mixed, required: true }
}, { timestamps: true });

replayRunSchema.index({ owner: 1, runId: 1 }, { unique: true });
replayRunSchema.index({ owner: 1, createdAt: -1 });
module.exports = mongoose.model('ReplayRun', replayRunSchema);
