function openHistory() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('flowml-replay', 2);
        request.onupgradeneeded = () => {
            for (const name of ['runs', 'reviews']) {
                if (!request.result.objectStoreNames.contains(name)) {
                    request.result.createObjectStore(name, { keyPath: 'id' });
                }
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function transact(mode, operation, storeName = 'runs') {
    const db = await openHistory();
    try {
        return await new Promise((resolve, reject) => {
            const transaction = db.transaction(storeName, mode);
            const request = operation(transaction.objectStore(storeName));
            transaction.oncomplete = () => resolve(request.result);
            transaction.onabort = () => reject(transaction.error || request.error);
            transaction.onerror = () => reject(transaction.error || request.error);
        });
    } finally {
        db.close();
    }
}

export const loadRuns = () => transact('readonly', store => store.getAll());
export const saveRun = record => transact('readwrite', store => store.put(record));
export const removeRun = id => transact('readwrite', store => store.delete(id));

export const loadReviews = () => transact('readonly', store => store.getAll(), 'reviews');
export const saveReview = record => transact('readwrite', store => store.add(record), 'reviews');
export const removeReview = id => transact('readwrite', store => store.delete(id), 'reviews');

export function downloadReview(record) {
    const cell = value => {
        const text = String(value);
        const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
        return '"' + safe.replaceAll('"', '""') + '"';
    };
    const fields = ['week', 'sku', 'source', 'forecast', 'recommendation', 'ordered', 'reason'];
    downloadFile(fields.join(',') + '\n' + fields.map(key => cell(record[key])).join(','), 'text/csv', 'flowml-draft-order.csv');
}

export function downloadLedger(result) {
    const headers = ['week', 'policy', 'opening_stock', 'received', 'position', 'target',
        'forecast_cutoff', 'forecast', 'outstanding_before_order', 'ordered', 'arrival', 'demand',
        'fulfilled', 'lost', 'closing_stock', 'holding_cost', 'shortage_cost', 'cost'];
    const rows = [['fixed', result.baseline], ['forecast', result.forecast], ['external_forecast', result.external_forecast]].flatMap(([policy, data]) => (
        (data?.ledger || []).map(row => headers.map(key => key === 'policy' ? policy : row[key]).join(','))
    ));
    downloadFile([headers.join(','), ...rows].join('\n'), 'text/csv', 'flowml-replay.csv');
}

export function downloadScenario(request) {
    downloadFile(JSON.stringify(request, null, 2), 'application/json', 'flowml-scenario.json');
}

function downloadFile(content, type, filename) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
