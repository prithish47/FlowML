// Run against a disposable database and backend. Do not use a production URL.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const base = process.env.FLOWML_TEST_URL || 'http://127.0.0.1:5100';
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const csv = await readFile(new URL('../frontend/public/samples/weekly-demand.csv', import.meta.url), 'utf8');
const forecasts = await readFile(new URL('../frontend/public/samples/weekly-forecast.csv', import.meta.url), 'utf8');
const scenario = {
    schema_version: 1, csv, forecast_csv: forecasts, quantity_kind: 'demand',
    columns: { week: 'week_start', sku: 'sku', quantity: 'demand_units' },
    confirm_no_inbound: true, current_stock: 3
};

async function call(path, { method = 'GET', token, data, key } = {}) {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (key) headers['Idempotency-Key'] = key;
    if (data && !(data instanceof FormData)) headers['Content-Type'] = 'application/json';
    return fetch(base + '/api' + path, {
        method, headers, body: data instanceof FormData ? data : data ? JSON.stringify(data) : undefined
    });
}

async function account() {
    const response = await call('/auth/signup', { method: 'POST', data: {
        name: 'Inventory integration', email: randomUUID() + '@example.test', password: randomUUID()
    }});
    assert.equal(response.status, 201);
    return (await response.json()).token;
}

test('isolated MongoDB is connected and guest replay validates imported dates', async () => {
    assert.equal((await (await call('/health')).json()).database, 'connected');
    const response = await call('/replays/csv', {method:'POST', data:scenario});
    assert.equal(response.status, 200);
    const replay = await response.json();
    assert.equal(replay.external_forecast.ledger.length, replay.forecast.ledger.length);
    assert.equal(replay.external_draft.forecast, 12);
    const invalid = await call('/replays/csv', {
        method:'POST', data:{...scenario, forecast_csv: forecasts.replace('2025-02-02','2025-02-03')}
    });
    assert.equal(invalid.status, 422);
    assert.equal((await invalid.json()).field, 'forecast_csv');
});

test('batch source separates SKUs and rejects malformed quantities in replay', async () => {
    const response = await call('/replays/batch-source',{method:'POST', data:{
        csv: csv.trim() + '\n' + csv.trim().split('\n').slice(1).join('\n').replaceAll('SAMPLE-001','SAMPLE-002'),
        columns:scenario.columns
    }});
    assert.equal(response.status, 200);
    assert.equal((await response.json()).items.length, 2);
    const invalid = await call('/replays/csv',{method:'POST', data:{...scenario, initial_stock: 0.5}});
    assert.equal(invalid.status, 422);
});

test('account history is immutable and inventory pipelines use private uploads', async () => {
    const [owner, stranger] = await Promise.all([account(), account()]);
    const id = randomUUID();
    const save = await call('/replays/runs',{method:'POST',token:owner,data:scenario,key:id});
    assert.equal(save.status, 201);
    assert.equal((await call('/replays/runs',{method:'POST',token:owner,data:{...scenario,current_stock:9},key:id})).status, 200);
    const stored = await (await call('/replays/runs/' + id,{token:owner})).json();
    assert.equal(stored.request.current_stock, 3);
    assert.equal((await call('/replays/runs/' + id,{token:stranger})).status, 404);

    const file = new FormData();
    file.append('file', new Blob([csv], {type:'text/csv'}), 'weekly.csv');
    const upload = await call('/upload',{method:'POST',token:owner,data:file});
    assert.equal(upload.status, 200);
    const {fileId, path} = await upload.json();
    assert.equal(path, undefined);
    const graph = {
        name:'Inventory parity',
        nodes:[
            {id:'data',data:{nodeType:'csv_upload',config:{fileId}}},
            {id:'inventory',data:{nodeType:'inventory_replay',config:{forecast_csv:forecasts}}}
        ],
        edges:[{id:'edge',source:'data',target:'inventory',sourceHandle:'dataframe',targetHandle:'dataframe'}]
    };
    const pipeline = await call('/pipelines',{method:'POST',token:owner,data:graph});
    assert.equal(pipeline.status, 201);
    const created = (await pipeline.json()).pipeline;
    assert.equal((await call('/execute',{method:'POST',token:stranger,data:{...graph,pipelineId:created._id}})).status, 404);
    assert.equal((await call('/execute',{method:'POST',token:stranger,data:graph})).status, 400);
    const ran = await call('/execute',{method:'POST',token:owner,data:{...graph,pipelineId:created._id}});
    assert.equal(ran.status, 200);
    const result = await ran.json();
    assert.equal(result.success, true, result.error);
    assert.equal(result.results.inventory_inventory.dataset_fingerprint, stored.result.dataset_fingerprint);
    assert.equal(result.results.inventory_inventory.external_forecast.summary.fill_rate,
        stored.result.external_forecast.summary.fill_rate);
});
