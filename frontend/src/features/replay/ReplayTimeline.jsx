import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export default function ReplayTimeline({ result, selected, onSelect }) {
    const data = result.forecast.ledger.map((row, index) => ({
        week: row.week, demand: row.demand, fixedOrder: result.baseline?.ledger[index].ordered,
        forecastOrder: row.ordered, forecastStock: row.closing_stock,
        fixedStock: result.baseline?.ledger[index].closing_stock,
    }));
    const row = data[selected];
    return (
        <div className="replay-panel">
            <h3>Demand, orders and closing stock</h3>
            <div className="replay-chart" aria-hidden="true">
                <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data} onClick={event => {
                        const index = data.findIndex(item => item.week === event?.activeLabel);
                        if (index !== -1) onSelect(index);
                    }}>
                        <CartesianGrid stroke="#d4ded4" vertical={false} />
                        <XAxis dataKey="week" tickFormatter={week => week.slice(5)} />
                        <YAxis allowDecimals={false} width={45} />
                        <Tooltip />
                        <Legend />
                        <Line name="Demand" type="linear" dataKey="demand" stroke="#182720" strokeWidth={2} />
                        {result.baseline && <Line name="Fixed orders" type="linear" dataKey="fixedOrder" stroke="#80522d" strokeDasharray="5 3" />}
                        <Line name="Forecast orders" type="linear" dataKey="forecastOrder" stroke="#235c8b" strokeWidth={2} />
                        {result.baseline && <Line name="Fixed closing stock" type="linear" dataKey="fixedStock" stroke="#954c72" strokeDasharray="2 3" />}
                        <Line name="Forecast closing stock" type="linear" dataKey="forecastStock" stroke="#22734f" strokeDasharray="7 3" />
                    </LineChart>
                </ResponsiveContainer>
            </div>
            <p>Week of {row.week} · Demand {row.demand} · Forecast order {row.forecastOrder} · Forecast closing stock {row.forecastStock}
                {row.fixedOrder !== undefined && ` · Fixed order ${row.fixedOrder} · Fixed closing stock ${row.fixedStock}`}
            </p>
        </div>
    );
}
