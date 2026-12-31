import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, Package, Play } from 'lucide-react';
import { replayAPI } from '../../utils/api';
import './replay.css';

const defaults = {
    sample_id: 'demand-spike',
    initial_stock: 3,
    baseline_target: 3,
    safety_stock: 0,
    lead_time: 1,
    holding_cost: 1,
    shortage_cost: 5
};

const fields = [
    ['initial_stock', 'Starting stock', 'units'],
    ['baseline_target', 'Fixed reorder target', 'units'],
    ['safety_stock', 'Forecast safety stock', 'units'],
    ['lead_time', 'Supplier lead time', 'weeks'],
    ['holding_cost', 'Holding cost per unit per week', 'credits'],
    ['shortage_cost', 'Penalty per unfilled unit', 'credits']
];

const percent = value => value === null ? 'N/A' : new Intl.NumberFormat('en', {
    style: 'percent', maximumFractionDigits: 1
}).format(value);
const number = value => value === null ? 'N/A' : new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(value);
const dateLabel = value => new Intl.DateTimeFormat('en', {
    month: 'short', day: 'numeric', timeZone: 'UTC'
}).format(new Date(value));

export function PolicySummary({ title, summary, forecast }) {
    return (
        <article className={forecast ? 'replay-policy replay-forecast' : 'replay-policy'}>
            <h3>{title}</h3>
            <p className="replay-cost">{number(summary.cost)} <small>credits</small></p>
            <dl>
                <div><dt>Demand filled</dt><dd>{percent(summary.fill_rate)}</dd></div>
                <div><dt>Weeks with shortages</dt><dd>{summary.stockout_weeks}</dd></div>
                <div><dt>Holding cost / shortage penalty</dt><dd>{number(summary.holding_cost)} / {number(summary.shortage_cost)}</dd></div>
                <div><dt>Mean closing stock</dt><dd>{number(summary.mean_closing_stock)}</dd></div>
                <div><dt>Ending stock / inbound units</dt><dd>{number(summary.ending_stock)} / {number(summary.ending_inbound)}</dd></div>
                {forecast && <div><dt>Mean forecast error</dt><dd>{number(summary.forecast_mae)} units</dd></div>}
            </dl>
        </article>
    );
}

export function WeekDetail({ title, row, imported = false }) {
    return (
        <article className="replay-week-detail">
            <h4>{title}</h4>
            {row.forecast !== null && (imported
                ? <p>Forecast issued {dateLabel(row.forecast_cutoff)} · {number(row.forecast)} units per week.</p>
                : <p>Through {dateLabel(row.forecast_cutoff)} · Four weekly observations ({row.forecast_inputs.map(input => number(input.demand)).join(', ')}) average {number(row.forecast)} units.</p>)}
            <p>Target {number(row.target)} − position {number(row.position)} → ordered <strong>{number(row.ordered)} units</strong>{row.arrival ? ` for ${dateLabel(row.arrival)}` : ''}.</p>
            <p>Position included {number(row.opening_stock)} opening, {number(row.received)} received and {number(row.outstanding_before_order)} still inbound.</p>
            <p>{number(row.fulfilled)} filled, {number(row.lost)} unfilled and {number(row.closing_stock)} on hand at close.</p>
            <p hidden={row.cost === null}>Holding {number(row.holding_cost)} + shortage {number(row.shortage_cost)} = <strong>{number(row.cost)} credits</strong>.</p>
        </article>
    );
}

export default function ReplayPage() {
    const [form, setForm] = useState(defaults);
    const [result, setResult] = useState(null);
    const [selected, setSelected] = useState(0);
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');

    async function run(scenario, signal) {
        setBusy(true);
        setError('');
        try {
            const response = await replayAPI.demo({ schema_version: 1, ...scenario }, signal);
            const replay = response.data;
            const divergentWeek = replay.baseline.ledger.findIndex((row, index) => (
                row.ordered !== replay.forecast.ledger[index].ordered
            ));
            setSelected(Math.max(0, divergentWeek));
            setResult(replay);
        } catch (failure) {
            if (!signal?.aborted) {
                const response = failure.response?.data;
                const field = fields.find(([key]) => key === response?.field)?.[1];
                setError(response?.error ? [field, response.error].filter(Boolean).join(' — ') : 'Replay could not load. Try running the comparison again.');
            }
        } finally {
            if (!signal?.aborted) setBusy(false);
        }
    }

    useEffect(() => {
        const controller = new AbortController();
        run(defaults, controller.signal);
        return () => controller.abort();
    }, []);

    const stale = result && Object.keys(defaults).some(key => form[key] !== result.assumptions[key]);
    const costChange = result?.delta.cost;
    return (
        <div className="replay-shell">
            <header className="replay-header">
                <span><Package size={20} aria-hidden="true" /> <strong>FlowML</strong></span>
                <Link to="/replay/workspace">Use your CSV <ArrowRight size={16} aria-hidden="true" /></Link>
                <Link to="/">Open pipeline editor <ArrowRight size={16} aria-hidden="true" /></Link>
            </header>
            <main className="replay-main">
                <div className="replay-intro">
                    <h1>Inventory replay</h1>
                    <p>Compare a fixed reorder rule with a forecast and inspect the decisions week by week.</p>
                </div>
                <div className="replay-layout">
                    <form className="replay-controls" onSubmit={event => { event.preventDefault(); run(form); }}>
                        <h2>Scenario</h2>
                        <label>Sample demand
                            <select value={form.sample_id} onChange={event => setForm({ ...form, sample_id: event.target.value })}>
                                <option value="demand-spike">Demand spike</option>
                                <option value="demand-drop">Demand drop</option>
                            </select>
                        </label>
                        {fields.map(([key, label, unit]) => (
                            <label key={key}>{label} <span className="replay-unit">({unit})</span>
                                <input type="number" min={key === 'lead_time' ? 1 : 0}
                                    max={key === 'lead_time' ? 12 : 10000} step="1" required
                                    value={form[key]} onChange={event => setForm({
                                        ...form, [key]: event.target.value === '' ? '' : event.target.valueAsNumber
                                    })} />
                                {key === 'lead_time' && <input type="range" min="1" max="12" step="1"
                                    aria-label="Supplier lead time slider" value={form[key] || 1}
                                    onChange={event => setForm({ ...form, [key]: event.target.valueAsNumber })} />}
                            </label>
                        ))}
                        <button className="replay-run" type="submit" disabled={busy}>
                            <Play size={16} aria-hidden="true" /> {busy ? 'Running…' : 'Run comparison'}
                        </button>
                        <button className="replay-reset" type="button" onClick={() => setForm(defaults)}>Reset inputs</button>
                    </form>
                    <section className="replay-results" aria-label="Replay results" aria-busy={busy}>
                        {error && <p className="replay-notice replay-error" role="alert">{error}</p>}
                        {stale && <p className="replay-notice" role="status">Inputs changed. Results show the previous run.</p>}
                        {result ? <>
                            <div className="replay-result-heading">
                                <h2>{result.sample_label}</h2>
                                <p>{costChange === 0 ? 'Both rules have the same modeled cost.' :
                                    `Forecast rule costs ${number(Math.abs(costChange))} credits ${costChange < 0 ? 'less' : 'more'} than the fixed rule.`}</p>
                            </div>
                            <div className="replay-pair">
                                <PolicySummary title="Fixed rule" summary={result.baseline.summary} />
                                <PolicySummary title="Forecast rule" summary={result.forecast.summary} forecast />
                            </div>
                            <div className="replay-panel">
                                <h3><CalendarDays size={19} aria-hidden="true" /> Weekly ledger</h3>
                                <div className="replay-table">
                                    <table>
                                        <caption className="sr-only">Select a week to inspect the two ordering decisions</caption>
                                        <thead><tr><th scope="col">Week</th><th scope="col">Demand</th><th scope="col">Fixed order</th><th scope="col">Forecast order</th><th scope="col">Fixed stock at close</th><th scope="col">Forecast stock at close</th></tr></thead>
                                        <tbody>{result.baseline.ledger.map((row, index) => (
                                            <tr key={row.week} data-selected={selected === index}>
                                                <th scope="row"><button type="button" onClick={() => setSelected(index)}
                                                    aria-pressed={selected === index}>{dateLabel(row.week)}</button></th>
                                                <td>{number(row.demand)}</td><td>{number(row.ordered)}</td>
                                                <td>{number(result.forecast.ledger[index].ordered)}</td>
                                                <td>{number(row.closing_stock)}</td>
                                                <td>{number(result.forecast.ledger[index].closing_stock)}</td>
                                            </tr>
                                        ))}</tbody>
                                    </table>
                                </div>
                                <h3 className="replay-inspect">Decision on {dateLabel(result.baseline.ledger[selected].week)}</h3>
                                <div className="replay-pair" aria-live="polite">
                                    <WeekDetail title="Fixed rule" row={result.baseline.ledger[selected]} />
                                    <WeekDetail title="Forecast rule" row={result.forecast.ledger[selected]} />
                                </div>
                            </div>
                            <details className="replay-panel">
                                <summary>Replay assumptions</summary>
                                <p>Synthetic demand for one SKU. Orders start with zero inbound units. Lead time is {result.assumptions.lead_time} week(s), with unlimited supply and no returns. Unfilled demand is lost. The forecast rule uses only the previous four weeks. Credits represent modeled holding and shortage costs.</p>
                            </details>
                        </> : busy && <p role="status">Running the sample replay…</p>}
                    </section>
                </div>
            </main>
        </div>
    );
}
