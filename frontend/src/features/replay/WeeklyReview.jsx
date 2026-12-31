import { useEffect, useState } from 'react';
import { loadReviews, saveReview, removeReview, downloadReview } from './replayStore';

export default function WeeklyReview({ result, stale }) {
    const [reviews, setReviews] = useState([]);
    const [choice, setChoice] = useState('rolling');
    const [override, setOverride] = useState('');
    const [reason, setReason] = useState('');
    const [status, setStatus] = useState('');
    const draft = result.draft;
    const imported = result.external_draft;
    const recommendation = choice === 'external' && imported ? imported : draft;
    const forecast = choice === 'external' && imported ? imported.forecast : draft.next_forecast;
    const scope = [result.sample_label, result.assumptions.quantity_kind];
    const id = JSON.stringify([...scope, draft.week]);

    useEffect(() => {
        let active = true;
        loadReviews().then(records => { if (active) setReviews(records); })
            .catch(() => { if (active) setStatus('Review history is unavailable in this browser.'); });
        return () => { active = false; };
    }, []);

    const saved = reviews.find(record => record.id === id);
    const previous = reviews.find(record => record.id === JSON.stringify([...scope, draft.previous_week]));
    const ordered = override === '' ? recommendation.ordered : Number(override);

    async function save(event) {
        event.preventDefault();
        if (stale || (ordered !== recommendation.ordered && !reason.trim())) return;
        const record = {
            id, sku: result.sample_label, week: draft.week,
            source: choice, forecast, recommendation: recommendation.ordered, ordered,
            reason: reason.trim(), updatedAt: new Date().toISOString()
        };
        try {
            await saveReview(record);
            setReviews(records => [...records.filter(item => item.id !== id), record]);
            setStatus('Draft saved in this browser.');
        } catch {
            setStatus('Could not save this draft.');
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
        <h3>Weekly reorder review · {draft.week}</h3>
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
            <p>Forecast {forecast} units per week. Target {recommendation.target} units. Suggested order <strong>{recommendation.ordered} units</strong>.</p>
            <label>Override quantity (optional)<input className="replay-input" type="number" min="0" max="13010000" step="1"
                value={override} onChange={event => setOverride(event.target.value)} /></label>
            <label>Reason for override<input className="replay-input" maxLength={500}
                required={ordered !== recommendation.ordered}
                value={reason} onChange={event => setReason(event.target.value)} /></label>
            <button className="replay-run" type="submit" disabled={stale}>Save draft order</button>
        </form>
        {saved && <p>Saved for {saved.week}: {saved.ordered} units. <button className="replay-reset" type="button" onClick={() => downloadReview(saved)}>Export draft CSV</button>
            <button className="replay-reset" type="button" onClick={() => remove(saved)}>Remove draft</button></p>}
        {status && <p role="status">{status}</p>}
    </section>;
}
