const format = value => value?.toLocaleString('en', { maximumFractionDigits: 2 }) ?? 'N/A';

export default function ReplayLedger({ result, selected, onSelect }) {
    return (
        <div className="replay-table">
            <table>
                <caption className="sr-only">Weekly order and stock ledger. Choose a week to inspect its decisions.</caption>
                <thead><tr>
                    <th scope="col">Week</th><th scope="col">Demand</th>
                    {result.baseline && <><th scope="col">Fixed order</th><th scope="col">Fixed closing stock</th></>}
                    <th scope="col">Forecast order</th><th scope="col">Forecast closing stock</th>
                </tr></thead>
                <tbody>{result.forecast.ledger.map((row, index) => (
                    <tr key={row.week} data-selected={selected === index}>
                        <th scope="row"><button type="button" aria-pressed={selected === index}
                            onClick={() => onSelect(index)}>{row.week}</button></th>
                        <td>{format(row.demand)}</td>
                        {result.baseline && <>
                            <td>{format(result.baseline.ledger[index].ordered)}</td>
                            <td>{format(result.baseline.ledger[index].closing_stock)}</td>
                        </>}
                        <td>{format(row.ordered)}</td><td>{format(row.closing_stock)}</td>
                    </tr>
                ))}</tbody>
            </table>
        </div>
    );
}
