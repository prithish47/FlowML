import { useEffect, useState } from 'react';
import { latestRevision, MAX_ORDER_UNITS, orderPolicy, parseQuantity } from './reviewPolicy';
import { loadReviews, saveReview, removeReview, downloadReview } from './replayStore';

export default function WeeklyReview({ result, stale }) {
    const [reviews, setReviews] = useState([]);
    const [choice, setChoice] = useState('rolling');
    const [override, setOverride] = useState('');
    const [reason, setReason] = useState('');
    const [limits, setLimits] = useState({pack: '1', minimum: '0', maximum: String(MAX_ORDER_UNITS)});
    const [saving, setSaving] = useState(false);
    const [status, setStatus] = useState('');
    const draft = result.draft;
    const imported = result.external_draft;
    const recommendation = choice === 'external' && imported ? imported : draft;
    const forecast = choice === 'external' && imported ? imported.forecast : draft.next_forecast;
    const scope = [result.sample_label, result.assumptions.quantity_kind];
    const scopeId = JSON.stringify([...scope, draft.week]);

    useEffect(() => {
        let active = true;
        loadReviews().then(records => { if (active) setReviews(records); })
            .catch(() => { if (active) setStatus('Review history is unavailable in this browser.'); });
        return () => { active = false; };
    }, []);

    const saved = latestRevision(reviews, scopeId);
    const previous = latestRevision(reviews, JSON.stringify([...scope, draft.previous_week]),
        draft.previous_week + 'T00:00:00.000Z');
    const revisions = reviews.filter(record => (record.scopeId || record.id) === scopeId)
        .sort((left, right) => (right.updatedAt || '').localeCompare(left.updatedAt || ''));
    const pack = parseQuantity(limits.pack, 1);
    const minimum = parseQuantity(limits.minimum);
    const cap = parseQuantity(limits.maximum);
    const policy = orderPolicy(recommendation.ordered, pack, minimum, cap);
    const ordered = override === '' ? policy.ordered : parseQuantity(override);
    const validation = policy.error || (ordered === null || ordered === undefined ||
        (ordered !== 0 && (ordered < minimum || ordered > policy.ceiling || ordered % pack !== 0))
        ? 'Enter zero or an order in whole packs within the supplier minimum and maximum.' : '');
    const requiresReason = ordered !== policy.ordered;

    async function save(event) {
        event.preventDefault();
        if (stale || saving || validation || (requiresReason && !reason.trim())) return;
        setSaving(true);
        const record = {
            id: crypto.randomUUID(), scopeId, runId: result.run_id,
            sku: result.sample_label, week: draft.week, source: choice, forecast,
            recommendation: policy.ordered, rawRecommendation: recommendation.ordered,
            ordered, pack, minimum, cap, reason: reason.trim(), updatedAt: new Date().toISOString()
        };
        try {
            await saveReview(record);
            setReviews(records => [...records, record]);
            setStatus('Draft revision saved in this browser.');
        } catch {
            setStatus('Could not save this draft.');
        } finally {
            setSaving(false);
        }
    }

    async function remove(record) {
        try {
            await removeReview(record.id);
            setReviews(records => records.filter(item => item.id !== record.id));
            setStatus('Draft removed.');
        } catch {
            setStatus('Could not remove this draft.');
        }
    }

    return <section className="replay-panel">
        <h3>{draft.review_mode === 'retrospective' ? 'Historical reorder review' : 'Weekly reorder review'} · {draft.week}</h3>
        <p>Current inventory position is {draft.on_hand + draft.inbound} units. Draft quantities are for review.</p>
        {previous && <p>
            Week of {previous.week}: observed {draft.previous_actual} {result.assumptions.quantity_kind === 'sales' ? 'sales' : 'demand'} units versus the recorded forecast of {previous.forecast}. Difference: {Number((draft.previous_actual - previous.forecast).toFixed(2))} units.
            The draft recorded {previous.ordered} units against a recommendation of {previous.recommendation}.
            {previous.reason && ` Reason: ${previous.reason}`}
        </p>}
        <form className="grid gap-2 mt-3" onSubmit={save}>
            <label>Forecast for this draft
                <select className="replay-input" value={choice} onChange={event => setChoice(event.target.value)}>
                    <option value="rolling">Four-week mean</option>
                    {imported && <option value="external">Imported forecast issued {imported.issued}</option>}
                </select>
            </label>
            <p>Forecast {forecast} units per week. Target {recommendation.target} units. Order before supplier limits: {recommendation.ordered} units.</p>
            {Object.entries({pack: 'Units per pack', minimum: 'Minimum order units', maximum: 'Maximum order units'}).map(([key, label]) =>
                <label key={key}>{label}<input className="replay-input" inputMode="numeric" value={limits[key]}
                    onChange={event => setLimits({...limits, [key]: event.target.value})} /></label>)}
            {!policy.error && <p>Order after supplier limits: <strong>{policy.ordered} units</strong>. {policy.capped && 'The cap leaves some of the target uncovered.'}</p>}
            {validation && <p role="status">{validation}</p>}
            <label>Override quantity (optional)<input className="replay-input" type="number" min="0" max={MAX_ORDER_UNITS} step="1"
                value={override} onChange={event => setOverride(event.target.value)} /></label>
            <label>Reason for override<input className="replay-input" maxLength={500}
                required={requiresReason}
                value={reason} onChange={event => setReason(event.target.value)} /></label>
            <button className="replay-run" type="submit" disabled={stale || saving || !!validation}>Save draft order</button>
        </form>
        {saved && <p>Latest draft: {saved.ordered} units.</p>}
        {revisions.length > 0 && <details>
            <summary>Draft revisions ({revisions.length})</summary>
            <ul>{revisions.map(record => <li key={record.id}>
                {record.updatedAt} · {record.ordered} units{record.reason && ` · ${record.reason}`}
                <button className="replay-reset" type="button" onClick={() => downloadReview(record)}>Export CSV</button>
                <button className="replay-reset" type="button" onClick={() => remove(record)}>Remove revision</button>
            </li>)}</ul>
        </details>}
        {status && <p role="status">{status}</p>}
    </section>;
}
