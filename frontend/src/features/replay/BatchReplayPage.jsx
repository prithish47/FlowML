import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { replayAPI } from '../../utils/api';
import { downloadLedger } from './replayStore';
import './replay.css';

const inputs = [
    ['initial_stock', 'Starting stock per SKU', 0, 10000],
    ['baseline_target', 'Fixed target per SKU', 0, 10000],
    ['safety_stock', 'Safety stock per SKU', 0, 10000],
    ['lead_time', 'Lead time in weeks', 1, 12]
];

export default function BatchReplayPage() {
    const [csv, setCsv] = useState('');
    const [columns, setColumns] = useState({week: 'week_start', sku: 'sku', quantity: 'demand_units'});
    const [quantityKind, setQuantityKind] = useState('demand');
    const [settings, setSettings] = useState({initial_stock: 3, baseline_target: 3, safety_stock: 0, lead_time: 1});
    const [zeroInbound, setZeroInbound] = useState(false);
    const [busy, setBusy] = useState(false);
    const [total, setTotal] = useState(0);
    const [rows, setRows] = useState([]);
    const [status, setStatus] = useState('');
    const controller = useRef(null);
    useEffect(() => () => controller.current?.abort(), []);

    async function run(event) {
        event.preventDefault();
        const request = new AbortController();
        controller.current = request;
        setBusy(true);
        setRows([]);
        setTotal(0);
        setStatus('Reading SKU groups…');
        try {
            const { data } = await replayAPI.batchSource({csv, columns}, request.signal);
            setTotal(data.items.length);
            for (const item of data.items) {
                if (request.signal.aborted) break;
                setStatus('Replaying ' + item.sku);
                try {
                    const response = await replayAPI.csv({
                        ...settings, schema_version: 1, csv: item.csv, columns,
                        quantity_kind: quantityKind, confirm_no_inbound: zeroInbound,
                        holding_cost: null, shortage_cost: null
                    }, request.signal);
                    if (!request.signal.aborted) setRows(previous => [...previous, {sku: item.sku, result: response.data}]);
                } catch (error) {
                    if (request.signal.aborted) break;
                    setRows(previous => [...previous, {sku: item.sku, error: error.response?.data?.error || 'Replay failed.'}]);
                }
            }
            setStatus(request.signal.aborted ? 'Batch cancelled. Completed results are still available.' : 'Batch complete.');
        } catch (error) {
            setStatus(request.signal.aborted ? 'Batch cancelled.' : error.response?.data?.error || 'Could not prepare the batch.');
        } finally {
            controller.current = null;
            setBusy(false);
        }
    }

    return (
        <div className="replay-shell">
            <header className="replay-header"><strong>FlowML</strong><Link to="/replay/workspace">Single SKU workspace</Link></header>
            <main className="replay-main">
                <div className="replay-intro"><h1>Batch inventory replay</h1>
                    <p>Compare the same two policy settings across up to 25 SKUs. Each SKU gets its own inventory ledger.</p></div>
                <div className="replay-layout">
                    <form className="replay-controls" onSubmit={run}>
                        <fieldset disabled={busy} className="grid gap-3">
                            <label>CSV file<input type="file" accept=".csv,text/csv" onChange={async event => {
                                const file = event.target.files[0];
                                if (!file) return;
                                if (file.size > 250000) { setStatus('Choose a CSV smaller than 250 KB.'); return; }
                                try { setCsv(await file.text()); setStatus(''); }
                                catch { setStatus('Could not read the CSV.'); }
                            }} /></label>
                            <label>CSV data<textarea className="replay-input" rows={5} required maxLength={250000}
                                value={csv} onChange={event => setCsv(event.target.value)} /></label>
                            {Object.entries(columns).map(([key, value]) => <label key={key}>{key} column
                                <input required value={value} onChange={event => setColumns({...columns, [key]: event.target.value})} />
                            </label>)}
                            <label>Quantity represents<select value={quantityKind} onChange={event => setQuantityKind(event.target.value)}>
                                <option value="demand">Demand units</option><option value="sales">Units sold (proxy)</option>
                            </select></label>
                            {inputs.map(([key, label, min, max]) => <label key={key}>{label}
                                <input required type="number" min={min} max={max} value={settings[key]} onChange={event => setSettings({
                                    ...settings, [key]: event.target.value === '' ? '' : event.target.valueAsNumber
                                })} /></label>)}
                            <label className="replay-check"><input type="checkbox" required checked={zeroInbound}
                                onChange={event => setZeroInbound(event.target.checked)} /> All SKUs start with no inbound orders</label>
                            <button className="replay-run" type="submit">Run batch</button>
                        </fieldset>
                        {busy && <button className="replay-reset" type="button" onClick={() => controller.current?.abort()}>Cancel remaining work</button>}
                    </form>
                    <section className="replay-panel" aria-label="Batch results">
                        <p role="status">{status}</p>
                        {total > 0 && <label>Processed {rows.length} of {total} SKUs <progress value={rows.length} max={total} /></label>}
                        <div className="replay-table"><table>
                            <thead><tr><th scope="col">SKU</th><th scope="col">Fixed shortages</th>
                                <th scope="col">Forecast shortages</th><th scope="col">Ledger</th></tr></thead>
                            <tbody>{rows.map(({sku, result, error}) => <tr key={sku}><th scope="row">{sku}</th>
                                {result ? <><td>{result.baseline.summary.stockout_weeks}</td><td>{result.forecast.summary.stockout_weeks}</td>
                                    <td><button type="button" onClick={() => downloadLedger(result)}>Download</button></td></>
                                    : <td colSpan={3}>{error}</td>}
                            </tr>)}</tbody>
                        </table></div>
                    </section>
                </div>
            </main>
        </div>
    );
}
