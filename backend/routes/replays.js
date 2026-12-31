const express = require('express');
const axios = require('axios');

const router = express.Router();
const engine = process.env.ML_ENGINE_URL || 'http://127.0.0.1:5001';

function forward(endpoint) {
    return async (req, res) => {
        try {
            const controller = new AbortController();
            const abort = () => controller.abort();
            res.once('close', abort);
            const reply = await axios.post(engine + endpoint, req.body ?? {}, {
                timeout: 5000, signal: controller.signal
            }).finally(() => res.off('close', abort));
            return res.json(reply.data);
        } catch (error) {
            if (res.destroyed) return;
            if (error.response?.status === 422) {
                const issue = error.response.data.detail?.[0];
                return res.status(422).json({
                    code: 'invalid_scenario',
                    field: issue?.loc?.slice(1).join('.'),
                    row: issue?.row,
                    error: issue?.msg || 'Check the scenario settings and try again.'
                });
            }
            const timedOut = error.code === 'ECONNABORTED';
            return res.status(timedOut ? 504 : 503).json({
                code: timedOut ? 'replay_timeout' : 'engine_unavailable',
                error: timedOut ? 'Replay timed out. Try again.' : 'The replay engine is unavailable. Try again shortly.'
            });
        }
    };
}

router.post('/demo', express.json({ limit: '4kb' }), forward('/replay'));
router.post('/batch-source', express.json({ limit: '1mb' }), forward('/replay/batch-source'));
router.post('/csv', express.json({ limit: '1mb' }), forward('/replay/csv'));
router.use((error, req, res, next) => {
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'CSV request is too large.' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON request.' });
    next(error);
});

module.exports = router;
