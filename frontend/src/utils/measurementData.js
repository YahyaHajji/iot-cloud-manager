export function unwrapRows(payload, keys = ['content', 'measurements', 'data']) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    for (const key of keys) {
      if (Array.isArray(payload[key])) return payload[key];
    }
  }
  throw new Error('Le serveur a renvoyé un format de données inattendu.');
}

export function normalizeMeasurementTypes(types) {
  if (!Array.isArray(types)) return [];
  return types.map(item => ({
    type: typeof item === 'string' ? item : item?.type || item?.name || '',
    unit: typeof item === 'string' ? '' : item?.unit || '',
  })).filter(item => item.type);
}

export function normalizeMeasurement(row, deviceId) {
  if (!row || typeof row !== 'object') return null;
  const rawTimestamp = row.measuredAt ?? row.timestamp ?? row.measured_at ?? null;
  const measuredAt = typeof rawTimestamp === 'string' || typeof rawTimestamp === 'number'
    ? String(rawTimestamp)
    : null;
  const numericValue = row.value !== null && row.value !== '' && Number.isFinite(Number(row.value))
    ? Number(row.value)
    : null;
  return {
    ...row,
    deviceId: row.deviceId ?? deviceId ?? '',
    measuredAt,
    value: numericValue,
  };
}

export function compareMeasurementTime(left, right) {
  const leftTime = Date.parse(left.measuredAt ?? '');
  const rightTime = Date.parse(right.measuredAt ?? '');
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime)) return leftTime - rightTime;
  return String(left.measuredAt ?? '').localeCompare(String(right.measuredAt ?? ''));
}

export function buildChartPoints(rows) {
  const grouped = new Map();
  for (const row of rows) {
    if (!row.measuredAt || !Number.isFinite(Date.parse(row.measuredAt)) || !Number.isFinite(row.value)) continue;
    const point = grouped.get(row.measuredAt) ?? { time: row.measuredAt };
    point[row.deviceId] = row.value;
    grouped.set(row.measuredAt, point);
  }
  return [...grouped.values()].sort((left, right) => compareMeasurementTime(left, right));
}

export function findAlertMarkers(rows, alerts, type, limit = 100) {
  const alertsByReading = new Map();
  for (const alert of Array.isArray(alerts) ? alerts : []) {
    if (alert?.type !== type || !alert.deviceId || alert.value == null || !alert.triggeredAt) continue;
    const value = Number(alert.value);
    const time = Date.parse(alert.triggeredAt);
    if (!Number.isFinite(value) || !Number.isFinite(time)) continue;
    const key = `${alert.deviceId}\u0000${type}\u0000${value}`;
    const candidates = alertsByReading.get(key) ?? [];
    candidates.push({ ...alert, _time: time });
    alertsByReading.set(key, candidates);
  }
  const markers = [];
  for (const row of rows) {
    if (row.type !== type || !row.deviceId || row.value == null || !row.measuredAt) continue;
    const time = Date.parse(row.measuredAt);
    if (!Number.isFinite(time)) continue;
    const key = `${row.deviceId}\u0000${type}\u0000${Number(row.value)}`;
    const match = (alertsByReading.get(key) ?? []).find(alert => Math.abs(alert._time - time) <= 30_000);
    if (match) markers.push({ time: row.measuredAt, value: row.value, deviceId: row.deviceId, alertId: match.id });
  }
  return markers.slice(-limit);
}

// Min/max sampling keeps local spikes and dips in the visible trend.
export function sampleChartPoints(points, seriesKeys, limit = 1200) {
  if (points.length <= limit || limit < 3) return points;
  const keyCount = Math.max(1, seriesKeys.length);
  const bucketCount = Math.max(1, Math.floor((limit - 2) / (2 * keyCount)));
  const bucketSize = Math.max(1, Math.ceil((points.length - 2) / bucketCount));
  const selected = new Set([0, points.length - 1]);

  for (let start = 1; start < points.length - 1; start += bucketSize) {
    const end = Math.min(points.length - 1, start + bucketSize);
    for (const key of seriesKeys) {
      let minIndex = -1;
      let maxIndex = -1;
      for (let index = start; index < end; index += 1) {
        const value = points[index][key];
        if (!Number.isFinite(value)) continue;
        if (minIndex < 0 || value < points[minIndex][key]) minIndex = index;
        if (maxIndex < 0 || value > points[maxIndex][key]) maxIndex = index;
      }
      if (minIndex >= 0) selected.add(minIndex);
      if (maxIndex >= 0) selected.add(maxIndex);
    }
  }

  return [...selected].sort((left, right) => left - right).map(index => points[index]);
}

export function paginateRows(rows, page, pageSize) {
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(Math.max(1, page), pageCount);
  const start = (currentPage - 1) * pageSize;
  return {
    page: currentPage,
    pageCount,
    start,
    end: Math.min(start + pageSize, rows.length),
    rows: rows.slice(start, start + pageSize),
  };
}

export function toLocalDateTimeInput(date) {
  const offsetDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return offsetDate.toISOString().slice(0, 16);
}
