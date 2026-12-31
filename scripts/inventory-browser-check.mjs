// Requires Playwright and Chromium. Launch the app against a disposable database.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.FLOWML_PLAYWRIGHT || 'playwright');
const root = process.env.FLOWML_BROWSER_URL || 'http://127.0.0.1:3100';
assert.match(root, /^http:\/\/127\.0\.0\.1:\d+$/);
const demand = await readFile(new URL('../frontend/public/samples/weekly-demand.csv', import.meta.url), 'utf8');
const forecast = await readFile(new URL('../frontend/public/samples/weekly-forecast.csv', import.meta.url), 'utf8');

test('signed-in replay, immutable reviews, persistence, pipeline promotion and execution', async () => {
    const email = randomUUID() + '@example.test';
    const password = randomUUID();
    const signup = await fetch(root + '/api/auth/signup', {method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name:'Inventory browser check',email,password})});
    assert.equal(signup.status, 201);

    const browser = await chromium.launch({ executablePath: process.env.FLOWML_CHROMIUM, args:['--no-sandbox'] });
    try {
        const page = await browser.newPage({viewport:{width:1440,height:1050}});
        page.setDefaultTimeout(10000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(root + '/login');
        await page.getByPlaceholder('you@example.com').fill(email);
        await page.locator('input[type=password]').fill(password);
        await page.getByRole('button',{name:'Sign In'}).click();
        await page.getByRole('button',{name:'Create Blank Project'}).waitFor();
        await page.goto(root + '/replay/workspace');
        await page.getByLabel('CSV data',{exact:true}).fill(demand);
        await page.getByLabel('Forecast data',{exact:true}).fill(forecast);
        await page.getByLabel('Current stock for next order (optional)').fill('2');
        await page.getByRole('checkbox').check();
        await page.getByRole('button',{name:'Run replay',exact:true}).click();
        await page.getByRole('heading',{name:'Largest changes in order quantity'}).waitFor();
        await page.getByLabel('Units per pack').fill('6');
        await page.getByLabel('Override quantity').fill('7');
        await page.getByLabel('Reason for override').fill('Check pack handling');
        assert.equal(await page.getByRole('button',{name:'Save draft order'}).isDisabled(),true);
        await page.getByLabel('Override quantity').fill('12');
        await page.getByRole('button',{name:'Save draft order'}).click();
        await page.getByText('Draft revisions (1)',{exact:true}).waitFor();
        await page.getByLabel('Override quantity').fill('18');
        await page.getByRole('button',{name:'Save draft order'}).click();
        await page.getByText('Draft revisions (2)',{exact:true}).waitFor();
        await page.reload();
        await page.getByRole('button',{name:/SAMPLE-001 ·/}).click();
        await page.getByText('Draft revisions (2)',{exact:true}).click();
        await page.getByText(/12 units · Check pack handling/).waitFor();
        const order = page.waitForEvent('download');
        await page.getByRole('button',{name:'Export CSV',exact:true}).first().click();
        assert.equal((await order).suggestedFilename(),'flowml-draft-order.csv');

        await page.getByRole('button',{name:'Create visual pipeline'}).click();
        await page.getByRole('link',{name:'Open inventory pipeline'}).click();
        await page.locator('.react-flow__node').nth(1).waitFor();
        const execution = page.waitForResponse(response => response.url().endsWith('/api/execute') && response.request().method() === 'POST');
        await page.getByRole('button',{name:'Run Pipeline',exact:true}).click();
        assert.equal((await (await execution).json()).success,true);
        await page.getByRole('button',{name:'Evaluation',exact:true}).click();
        await page.getByRole('heading',{name:'SAMPLE-001 · Inventory Replay'}).waitFor();
        await page.getByRole('button',{name:'Download inventory ledger'}).waitFor();
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
});

test('batch workspace replays multiple SKUs and exports an individual ledger', async () => {
    const browser = await chromium.launch({ executablePath: process.env.FLOWML_CHROMIUM, args:['--no-sandbox'] });
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(10000);
        await page.goto(root + '/replay/batch');
        await page.getByLabel('CSV data',{exact:true}).fill(demand.trim() + '\n' +
            demand.trim().split('\n').slice(1).join('\n').replaceAll('SAMPLE-001','SAMPLE-002'));
        await page.getByRole('checkbox').check();
        await page.getByRole('button',{name:'Run batch',exact:true}).click();
        await page.getByText('Processed 2 of 2 SKUs').waitFor();
        assert.equal(await page.getByRole('button',{name:'Download',exact:true}).count(),2);
    } finally {
        await browser.close();
    }
});

test('cancelling a batch preserves completed rows and prevents queued requests', async () => {
    const browser = await chromium.launch({ executablePath: process.env.FLOWML_CHROMIUM, args:['--no-sandbox'] });
    let resume;
    try {
        const page = await browser.newPage();
        page.setDefaultTimeout(10000);
        let requested = 0;
        const hold = new Promise(resolve => { resume = resolve; });
        await page.route('**/api/replays/csv', async route => {
            requested += 1;
            if (requested !== 1) {
                await hold;
                await route.abort().catch(() => {});
                return;
            }
            await route.continue();
        });
        await page.goto(root + '/replay/batch');
        const data = demand.trim().split('\n');
        await page.getByLabel('CSV data',{exact:true}).fill([data[0], ...Array.from({length:8}, (_, index) =>
            data.slice(1).join('\n').replaceAll('SAMPLE-001', 'sku-' + index))].join('\n'));
        await page.getByRole('checkbox').check();
        await page.getByRole('button',{name:'Run batch',exact:true}).click();
        await page.getByText('Processed 1 of 8 SKUs').waitFor();
        await page.getByRole('button',{name:'Cancel remaining work'}).click();
        await page.getByText('Batch cancelled. Completed results are still available.').waitFor();
        assert.equal(await page.getByRole('button',{name:'Download',exact:true}).count(),1);
        assert.ok(requested <= 5, `Unexpected queued requests: ${requested}`);
    } finally {
        resume?.();
        await browser.close();
    }
});
