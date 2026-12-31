import assert from 'node:assert/strict';
import test from 'node:test';
import { latestRevision, orderPolicy, parseQuantity } from '../src/features/replay/reviewPolicy.js';
import { runBatchPool } from '../src/features/replay/batchPool.js';

test('order quantities reject fractions, negative, exponential and beyond-max inputs', () => {
    for (const value of ['-1', '2.5', '1e3', 'Infinity', '13010001', '', ' ']) {
        assert.equal(parseQuantity(value), null);
    }
    assert.equal(parseQuantity('0'), 0);
    assert.equal(parseQuantity('10'), 10);
});

test('pack policy rounds to packs, respects caps and detects incompatible limits', () => {
    assert.deepEqual(orderPolicy(25, 12, 20, 33), { ordered: 24, capped: true, ceiling: 24 });
    assert.equal(orderPolicy(1, 12, 20, 50).ordered, 24);
    assert.equal(orderPolicy(0, 12, 20, 50).ordered, 0);
    assert.ok(orderPolicy(1, 12, 25, 33).error);
});

test('scoring selects an eligible revision and ignores retrospective changes', () => {
    const records = [
        {id:'legacy', updatedAt:'2025-01-01T00:00:00Z'},
        {id:'first', scopeId:'legacy', updatedAt:'2025-01-03T00:00:00Z'},
        {id:'late', scopeId:'legacy', updatedAt:'2025-01-08T00:00:00Z'}
    ];
    assert.equal(latestRevision(records, 'legacy').id, 'late');
    assert.equal(latestRevision(records, 'legacy', '2025-01-06T00:00:00Z').id, 'first');
});

test('batch runs in parallel within its cap and stops after cancellation', async () => {
    const controller = new AbortController();
    const started = [];
    const completed = [];
    const releases = [];
    const run = runBatchPool(Array.from({length: 8}, (_, sku) => ({sku})), {
        signal:controller.signal, concurrency:2,
        execute(item, signal) {
            started.push(item.sku);
            return new Promise(resolve => {
                releases.push(resolve);
                signal.addEventListener('abort', () => resolve(), { once:true });
            });
        },
        onComplete(row) { completed.push(row.sku); controller.abort(); }
    });
    assert.deepEqual(started, [0, 1]);
    releases[0]('complete');
    await run;
    assert.deepEqual(started, [0, 1]);
    assert.deepEqual(completed, [0]);
});
