import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { pipelineAPI, replayAPI, uploadAPI } from '../../utils/api';
import { PolicySummary, WeekDetail } from './ReplayPage';
import WeeklyReview from './WeeklyReview';
import ReplayLedger from './ReplayLedger';
import ReplayTimeline from './ReplayTimeline';
import { downloadLedger, downloadScenario, loadRuns, removeRun, saveRun } from './replayStore';

const defaults = {
    initial_stock: 3, baseline_target: 3, safety_stock: 0, lead_time: 1,
    holding_cost: null, shortage_cost: null, current_stock: null, current_inbound: 0
};
const fields = [
    ['initial_stock', 'Starting historical stock'], ['baseline_target', 'Fixed reorder target (optional)'],
    ['lead_time', 'Supplier lead time (weeks)'], ['safety_stock', 'Forecast safety stock'],
    ['holding_cost', 'Holding cost per unit (optional)'], ['shortage_cost', 'Shortage penalty per unit (optional)'],
    ['current_stock', 'Current stock for next order (optional)'], ['current_inbound', 'Current inbound units']
];
const mapping = { week: 'week_start', sku: 'sku', quantity: 'demand_units' };
const defaultPeriod = { evaluation_start: '', evaluation_end: '' };

export default function CsvReplayPage() {
    const { user } = useAuth();
    const [pipelineBusy, setPipelineBusy] = useState(false);
    const [createdPipeline, setCreatedPipeline] = useState(null);
    const [accountRuns, setAccountRuns] = useState([]);
    const [options, setOptions] = useState(defaults);
    const [columns, setColumns] = useState(mapping);
    const [period, setPeriod] = useState(defaultPeriod);
    const [csv, setCsv] = useState('');
    const [forecastCsv, setForecastCsv] = useState('');
    const [kind, setKind] = useState('demand');
    const [inbound, setInbound] = useState('');
    const [confirm, setConfirm] = useState(false);
    const [active, setActive] = useState(null);
    const [selected, setSelected] = useState(0);
    const [runs, setRuns] = useState([]);
    const [comparison, setComparison] = useState('');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState('');

    useEffect(() => {
        loadRuns().then(setRuns).catch(() => setMessage('Saved history is unavailable in this browser.'));
    }, []);

    const result = active?.result;
    const prior = runs.find(run => run.id === comparison)?.result;
    const sameDataset = result && prior && result.dataset_fingerprint === prior.dataset_fingerprint;
    const samePeriod = sameDataset && ['start', 'end'].every(key => result.evaluation_period?.[key] === prior.evaluation_period?.[key]);
    const sameCosts = samePeriod && ['holding_cost', 'shortage_cost'].every(
        field => result.assumptions[field] === prior.assumptions[field]
    );
    const formatInbound = records => (records || []).map(order => [order.arrival, order.units].join(',')).join('\n');
    const normalizedInbound = inbound.trim().split(/\r?\n/).filter(Boolean).map(row => {
        const parts = row.split(',').map(part => part.trim());
        return parts.length === 2 && /^\d+$/.test(parts[1]) ? [parts[0], Number(parts[1])].join(',') : row;
    }).join('\n');
    const stale = active && (active.request.csv !== csv || (active.request.forecast_csv || '') !== forecastCsv.trim() || active.request.quantity_kind !== kind ||
        active.request.confirm_no_inbound !== confirm || formatInbound(active.request.initial_inbound) !== normalizedInbound || Object.keys(columns).some(key => active.request.columns[key] !== columns[key]) ||
        Object.keys(period).some(key => (active.request[key] || '') !== period[key]) ||
        Object.keys(options).some(key => active.request[key] !== options[key]));

    async function readFile(file) {
        if (!file) return;
        if (file.size > 250000) return setMessage('Choose a CSV smaller than 250 KB.');
        try {
            setCsv(await file.text());
            setMessage('');
        } catch {
            setMessage('The CSV could not be read.');
        }
    }

    async function readScenario(file) {
        if (!file || file.size > 1024 * 1024) return setMessage('Choose a FlowML scenario smaller than 1 MB.');
        try {
            const request = JSON.parse(await file.text());
            if (request?.schema_version !== 1 || typeof request.csv !== 'string' ||
                request.csv.length > 250000 || !request.columns ||
                Object.keys(mapping).some(key => typeof request.columns[key] !== 'string') ||
                Object.entries(defaults).some(([key, value]) => (
                    typeof request[key] !== 'number' && !(request[key] === null && (value === null || key === 'baseline_target'))
                )) || !['demand', 'sales'].includes(request.quantity_kind) ||
                (request.initial_inbound !== undefined && (!Array.isArray(request.initial_inbound) ||
                    request.initial_inbound.some(order => !order || typeof order.arrival !== 'string' || !Number.isInteger(order.units))))) {
                throw new Error('Invalid scenario');
            }
            reopen({ result: null, request });
            setMessage('Scenario loaded. Review its inputs and run the replay.');
        } catch {
            setMessage('Choose a scenario JSON exported from FlowML.');
        }
    }

    async function run(event) {
        event.preventDefault();
        setBusy(true);
        setMessage('');
        const rows = inbound.trim().split(/\r?\n/).filter(Boolean);
        const initialInbound = [];
        for (const row of rows) {
            const parts = row.split(',').map(value => value.trim());
            if (parts.length !== 2 || !/^\d+$/.test(parts[1])) {
                setMessage('Enter each historical inbound order as YYYY-MM-DD,units.');
                setBusy(false);
                return;
            }
            initialInbound.push({ arrival: parts[0], units: Number(parts[1]) });
        }
        const request = {
            ...options, schema_version: 1, csv, forecast_csv: forecastCsv.trim() || null, columns, quantity_kind: kind,
            evaluation_start: period.evaluation_start || null, evaluation_end: period.evaluation_end || null,
            confirm_no_inbound: confirm, initial_inbound: initialInbound, parent_run_id: result?.run_id || null
        };
        try {
            const response = await replayAPI.csv(request);
            const record = { id: response.data.run_id, request, result: response.data };
            setActive(record);
            setSelected(0);
            try {
                await saveRun(record);
                setRuns(await loadRuns());
            } catch {
                setMessage('Replay finished. This browser could not save the run.');
            }
        } catch (error) {
            const failure = error.response?.data;
            setMessage(failure?.row ? `Row ${failure.row} — ${failure.error}` : failure?.error || 'Replay could not run.');
        } finally {
            setBusy(false);
        }
    }

    function reopen(record) {
        setActive(record.result ? record : null);
        setSelected(0);
        setCsv(record.request.csv);
        setForecastCsv(typeof record.request.forecast_csv === 'string' ? record.request.forecast_csv : '');
        setColumns(record.request.columns);
        setPeriod({ evaluation_start: record.request.evaluation_start || '', evaluation_end: record.request.evaluation_end || '' });
        setKind(record.request.quantity_kind);
        setConfirm(record.request.confirm_no_inbound);
        setInbound(formatInbound(record.request.initial_inbound));
        setOptions(Object.fromEntries(Object.keys(defaults).map(key => [key, record.request[key]])));
    }

    async function forget(id) {
        try {
            await removeRun(id);
            setRuns(await loadRuns());
            if (id === comparison) setComparison('');
        } catch {
            setMessage('This browser could not remove the saved run.');
        }
    }

    async function accountAction(action) {
        try {
            setMessage('');
            await action();
            setAccountRuns((await replayAPI.listSaved()).data);
        } catch (error) {
            setMessage(error.response?.data?.error || 'Account history is unavailable.');
        }
    }

    async function createPipeline() {
        if (!active || stale || pipelineBusy) return;
        setPipelineBusy(true);
        setMessage('');
        setCreatedPipeline(null);
        const { csv: source, columns: mapping, schema_version, parent_run_id,
            current_stock, current_inbound, ...scenario } = active.request;
        try {
            const upload = await uploadAPI.uploadCSV(new File([source], 'weekly-inventory.csv', { type: 'text/csv' }));
            const response = await pipelineAPI.create({
                name: `Inventory replay · ${result.sample_label}`,
                nodes: [
                    { id: 'weekly-data', type: 'custom', position: { x: 80, y: 120 }, data: {
                        nodeType: 'csv_upload', label: 'Weekly inventory CSV', category: 'input',
                        inputs: [], outputs: ['dataframe'], config: { fileId: upload.data.fileId }
                    } },
                    { id: 'inventory', type: 'custom', position: { x: 370, y: 120 }, data: {
                        nodeType: 'inventory_replay', label: 'Inventory Replay', category: 'eval',
                        inputs: ['dataframe'], outputs: ['inventory_result'], config: {
                            ...scenario, week_column: mapping.week, sku_column: mapping.sku,
                            quantity_column: mapping.quantity
                        }
                    } }
                ],
                edges: [{ id: 'weekly-inventory', source: 'weekly-data', target: 'inventory',
                    sourceHandle: 'dataframe', targetHandle: 'dataframe' }]
            });
            setCreatedPipeline(response.data.pipeline._id);
        } catch (error) {
            setMessage(error.response?.data?.error || 'Could not create the inventory pipeline.');
        } finally {
            setPipelineBusy(false);
        }
    }

    return (
        <div className="replay-shell">
            <header className="replay-header"><strong>FlowML</strong><Link to="/replay/batch">Batch replay</Link><Link to="/replay">Sample replay</Link></header>
            <main className="replay-main">
                <div className="replay-intro">
                    <h1>Inventory workspace</h1>
                    <p>Replay a weekly CSV and draft your next reorder. The server computes the replay and this browser stores your history.</p>
                </div>
                <div className="replay-layout">
                    <form className="replay-controls" onSubmit={run}>
                        <h2>Dataset and policy</h2>
                        <a className="replay-reset" href="/samples/weekly-demand.csv" download>Download starter CSV</a>
                        <label>Open CSV <input type="file" accept=".csv,text/csv" onChange={event => readFile(event.target.files[0])} /></label>
                        <label>Import scenario <input type="file" accept=".json,application/json" onChange={event => readScenario(event.target.files[0])} /></label>
                        <label>CSV data
                            <textarea className="replay-input" rows={5} required maxLength={250000}
                                value={csv} onChange={event => setCsv(event.target.value)} />
                        </label>
                        <a className="replay-reset" href="/samples/weekly-forecast.csv" download>Download matching forecast CSV</a>
                        <label>External forecast CSV (optional)
                            <input type="file" accept=".csv,text/csv" onChange={async event => {
                                const file = event.target.files[0];
                                if (!file) return;
                                try {
                                    if (file.size > 150000) throw new Error('Choose a forecast CSV smaller than 150 KB.');
                                    setForecastCsv(await file.text());
                                    setMessage('');
                                } catch (error) { setMessage(error.message || 'Could not read the forecast CSV.'); }
                            }} />
                        </label>
                        <label>Forecast data
                            <textarea className="replay-input" rows={3} maxLength={150000} value={forecastCsv}
                                placeholder="sku,issued_on,week_start,forecast_units"
                                onChange={event => setForecastCsv(event.target.value)} />
                        </label>
                        {Object.entries(columns).map(([key, value]) => <label key={key}>
                            {({ week: 'Week column', sku: 'SKU column', quantity: 'Quantity column' })[key]}
                            <input required type="text" value={value} onChange={event => setColumns({ ...columns, [key]: event.target.value })} />
                        </label>)}
                        <label>Quantity represents
                            <select value={kind} onChange={event => setKind(event.target.value)}>
                                <option value="demand">Demand units</option><option value="sales">Units sold (proxy)</option>
                            </select>
                        </label>
                        {Object.entries(period).map(([key, value]) => (
                            <label key={key}>{key === 'evaluation_start' ? 'Evaluation start' : 'Evaluation end'}
                                <input type="date" value={value} onChange={event => setPeriod({ ...period, [key]: event.target.value })} />
                            </label>
                        ))}
                        {fields.map(([key, label]) => <label key={key}>{label}
                            <input type="number" value={options[key] ?? ''} min={key === 'lead_time' ? 1 : 0}
                                max={key === 'lead_time' ? 12 : 10000} step="1"
                                required={defaults[key] !== null && key !== 'baseline_target'}
                                onChange={event => setOptions({ ...options, [key]: event.target.value === '' ? null : event.target.valueAsNumber })} />
                        </label>)}
                        <label>Historical inbound orders
                            <textarea className="replay-input" rows={2} placeholder="YYYY-MM-DD,units"
                                value={inbound} onChange={event => setInbound(event.target.value)} />
                        </label>
                        <label className="replay-check"><input type="checkbox" checked={confirm}
                            onChange={event => setConfirm(event.target.checked)} /> No orders were inbound at the historical start</label>
                        <button className="replay-run" disabled={busy}>{busy ? 'Running…' : result ? 'Run new scenario' : 'Run replay'}</button>
                    </form>
                    <section className="replay-results" aria-label="Inventory results" aria-busy={busy}>
                        {message && <p role="status" className="replay-notice">{message}</p>}
                        {stale && <p className="replay-notice">Results show the previous scenario.</p>}
                        {result ? <>
                            <div className="replay-result-heading"><h2>{result.sample_label}</h2>
                                {result.evaluation_period && <p>{result.evaluation_period.start} to {result.evaluation_period.end}</p>}
                                {result.warnings.map(warning => <p key={warning}>{warning}</p>)}
                                <button type="button" className="replay-reset" onClick={() => downloadLedger(result)}>Download ledger CSV</button>
                                {user && <button type="button" className="replay-reset" disabled={stale || pipelineBusy}
                                    onClick={createPipeline}>{pipelineBusy ? 'Creating pipeline…' : 'Create visual pipeline'}</button>}
                                {createdPipeline && <Link className="replay-reset" to={`/?pipeline=${createdPipeline}`}>Open inventory pipeline</Link>}
                                <button type="button" className="replay-reset" onClick={() => downloadScenario(active.request)}>Export scenario with source CSV</button>
                            </div>
                            <div className="replay-pair">
                                {result.baseline && <PolicySummary title="Fixed rule" summary={result.baseline.summary} />}
                                <PolicySummary title="Forecast rule" summary={result.forecast.summary} forecast />
                            </div>
                            <ReplayTimeline result={result} selected={selected} onSelect={setSelected} />
                            <div className="replay-panel">
                                <h3>Weekly ledger</h3>
                                <ReplayLedger result={result} selected={selected} onSelect={setSelected} />
                                <label>Inspect week <select className="replay-input" value={selected} onChange={event => setSelected(Number(event.target.value))}>
                                    {result.forecast.ledger.map((row, index) => <option key={row.week} value={index}>{row.week}</option>)}
                                </select></label>
                                <div className="replay-pair">
                                    {result.baseline && <WeekDetail title="Fixed rule" row={result.baseline.ledger[selected]} />}
                                    <WeekDetail title="Forecast rule" row={result.forecast.ledger[selected]} />
                                    {result.external_forecast && <WeekDetail title="Imported forecast rule"
                                        row={result.external_forecast.ledger[selected]} imported />}

                                </div>
                            </div>
                            {result.external_forecast && <div className="replay-panel">
                                <PolicySummary title="Imported forecast rule" summary={result.external_forecast.summary} forecast />
                                <h3 className="replay-inspect">Largest changes in order quantity</h3>
                                <ul>{result.external_forecast.ledger.map((row, index) => ({
                                    row, index, reference: (result.baseline || result.forecast).ledger[index].ordered
                                })).filter(({row, reference}) => row.ordered !== reference)
                                    .sort((a, b) => Math.abs(b.row.ordered - b.reference) - Math.abs(a.row.ordered - a.reference))
                                    .slice(0, 5).map(({row, index, reference}) => <li key={row.week}>
                                        <button className="replay-reset" type="button" onClick={() => setSelected(index)}>
                                            {row.week} · {reference} → {row.ordered} units
                                        </button>
                                    </li>)}</ul>
                                <p>Compared with {result.baseline ? 'the fixed rule' : 'the four-week mean rule'}. The draft assumes the weekly forecast applies throughout the lead and review window.</p>
                            </div>}
                            {result.draft && <WeeklyReview key={result.run_id} result={result} stale={stale} />}

                        </> : <div className="replay-panel">Use one SKU and consecutive Monday rows. The first four weeks are used for the forecast. Clear the fixed reorder target to run without a baseline.</div>}
                        {user && <div className="replay-panel">
                            <h3>Account history</h3>
                            <p>Save a copy of this scenario and its CSV to your account to reopen it on another device.</p>
                            {active && <button className="replay-reset" type="button"
                                onClick={() => accountAction(() => replayAPI.save(active))}>Save to account</button>}
                            <button className="replay-reset" type="button"
                                onClick={() => accountAction(async () => {})}>Load account history</button>
                            {accountRuns.map(record => <div className="replay-history-row" key={record.runId}>
                                <button type="button" className="replay-reset" onClick={() => accountAction(async () => {
                                    reopen((await replayAPI.getSaved(record.runId)).data);
                                    setComparison('');
                                })}>{record.sku} · {record.runId.slice(0, 8)}</button>
                                <button type="button" className="replay-reset"
                                    onClick={() => accountAction(() => replayAPI.removeSaved(record.runId))}>Remove from account</button>
                            </div>)}
                        </div>}
                        <div className="replay-panel">
                            <h3>Saved scenarios</h3>
                            {runs.length === 0 && <p>Completed CSV runs appear here.</p>}
                            {runs.length > 0 && <label>Compare with <select className="replay-input" value={comparison} onChange={event => setComparison(event.target.value)}>
                                <option value="">Select a saved run</option>
                                {runs.filter(record => record.id !== active?.id).map(record => <option key={record.id} value={record.id}>
                                    {record.result.sample_label} · stock {record.request.initial_stock} · {record.id.slice(0, 8)}
                                </option>)}
                            </select></label>}
                            {prior && result && <p>{samePeriod
                                ? `Forecast fill rate: ${prior.forecast.summary.fill_rate === null ? 'N/A' : (prior.forecast.summary.fill_rate * 100).toFixed(1) + '%'} → ${result.forecast.summary.fill_rate === null ? 'N/A' : (result.forecast.summary.fill_rate * 100).toFixed(1) + '%'}.${sameCosts && prior.forecast.summary.cost !== null && result.forecast.summary.cost !== null ? ` Modeled cost: ${prior.forecast.summary.cost} → ${result.forecast.summary.cost} credits.` : ''}`
                                : 'These runs use different data versions or evaluation weeks. Reopen either run to inspect it individually.'}</p>}
                            {runs.map(record => <div className="replay-history-row" key={record.id}>
                                <button type="button" className="replay-reset" onClick={() => { reopen(record); setComparison(''); }}>{record.result.sample_label} · {record.id.slice(0, 8)}</button>
                                <button type="button" className="replay-reset" onClick={() => forget(record.id)} aria-label={`Remove run ${record.id.slice(0, 8)}`}>Remove</button>
                            </div>)}
                        </div>
                    </section>
                </div>
            </main>
        </div>
    );
}
