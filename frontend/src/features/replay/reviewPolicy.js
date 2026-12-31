// Matches the replay engine's max weekly forecast, lead time and safety stock.
export const MAX_ORDER_UNITS = 13_010_000;

export function parseQuantity(value, min = 0, max = MAX_ORDER_UNITS) {
    if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
}

export function orderPolicy(raw, pack, minimum, cap) {
    if ([pack, minimum, cap].some(value => value === null)) return { error: 'Enter valid whole-unit limits.' };
    const ceiling = Math.floor(cap / pack) * pack;
    const preferred = raw > 0 ? Math.ceil(Math.max(raw, minimum) / pack) * pack : 0;
    if (minimum > ceiling) return { error: 'The maximum must fit the minimum in whole packs.' };
    return { ordered: Math.min(preferred, ceiling), capped: preferred > ceiling, ceiling };
}

export function latestRevision(records, scopeId, cutoff) {
    return records.filter(record => (record.scopeId ?? record.id) === scopeId &&
        (!cutoff || (record.updatedAt && record.updatedAt < cutoff)))
        .sort((left, right) => (right.updatedAt || '').localeCompare(left.updatedAt || '') ||
            right.id.localeCompare(left.id))[0];
}
