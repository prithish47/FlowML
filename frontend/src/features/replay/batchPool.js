export async function runBatchPool(items, { signal, execute, onComplete, concurrency = 4 }) {
    let next = 0;
    async function worker() {
        while (!signal.aborted && next < items.length) {
            const index = next++;
            const item = items[index];
            let row;
            try {
                row = { sku: item.sku, result: await execute(item, signal) };
            } catch (error) {
                row = { sku: item.sku, error: error.response?.data?.error || 'Replay failed.' };
            }
            if (!signal.aborted) onComplete({ ...row, index });
        }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
}
