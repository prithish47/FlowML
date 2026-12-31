const express = require('express');
const axios = require('axios');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const ReplayRun = require('../models/ReplayRun');

const router = express.Router();
const engine = process.env.ML_ENGINE_URL || 'http://127.0.0.1:5001';
router.use(auth, (req, res, next) => {
    if (mongoose.connection.readyState !== 1) {
        return res.status(503).json({ error: 'Account history is unavailable. Browser history remains available.' });
    }
    next();
});

router.get('/', async (req, res, next) => {
    try {
        res.json(await ReplayRun.find({ owner: req.user.userId })
            .sort({ createdAt: -1 }).limit(100).select('runId sku fingerprint createdAt -_id').lean());
    } catch (error) {
        next(error);
    }
});

router.post('/', express.json({ limit: '1mb' }), async (req, res, next) => {
    try {
        const key = req.get('Idempotency-Key');
        if (!key || !/^[a-f0-9-]{36}$/.test(key)) {
            return res.status(400).json({ error: 'Use the replay ID as the idempotency key.' });
        }
        const owner = req.user.userId;
        const existing = await ReplayRun.findOne({ owner, runId: key }).lean();
        if (existing) return res.json({ runId: existing.runId });
        const reply = await axios.post(engine + '/replay/csv', req.body, { timeout: 5000 });
        await ReplayRun.updateOne({ owner, runId: key }, {
            $setOnInsert: {
                owner, runId: key, sku: reply.data.sample_label,
                fingerprint: reply.data.dataset_fingerprint, request: req.body,
                result: { ...reply.data, run_id: key },
                createdAt: new Date(), updatedAt: new Date()
            }
        }, { upsert: true, timestamps: false });
        res.status(201).json({ runId: key });
    } catch (error) {
        if (error.code === 11000) return res.json({ runId: req.get('Idempotency-Key') });
        next(error);
    }
});

router.get('/:id', async (req, res, next) => {
    try {
        const record = await ReplayRun.findOne({ owner: req.user.userId, runId: req.params.id }).lean();
        if (!record) return res.status(404).json({ error: 'Saved run not found.' });
        res.json({ id: record.runId, request: record.request, result: record.result });
    } catch (error) {
        next(error);
    }
});

router.delete('/:id', async (req, res, next) => {
    try {
        const removal = await ReplayRun.deleteOne({ owner: req.user.userId, runId: req.params.id });
        if (!removal.deletedCount) return res.status(404).json({ error: 'Saved run not found.' });
        res.sendStatus(204);
    } catch (error) {
        next(error);
    }
});

router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'CSV request is too large.' });
    if (error.response?.status === 422) return res.status(422).json({ error: 'The scenario no longer validates. Run it again before saving.' });
    res.status(503).json({ error: 'Account history could not be updated. Try again shortly.' });
});

module.exports = router;
