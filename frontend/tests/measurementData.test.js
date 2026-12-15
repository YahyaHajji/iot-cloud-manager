import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Buffer } from 'node:buffer';
import {
  buildChartPoints, findAlertMarkers, normalizeMeasurement, normalizeMeasurementTypes, paginateRows,
  sampleChartPoints, unwrapRows,
} from '../src/utils/measurementData.js';

test('API measurement type DTO objects normalize to selectable string values and units', () => {
  assert.deepEqual(normalizeMeasurementTypes([
    { type: 'temperature', unit: '°C', enabled: true },
    { type: 'humidity', unit: '%' },
    'pressure', null,
  ]), [
    { type: 'temperature', unit: '°C' },
    { type: 'humidity', unit: '%' },
    { type: 'pressure', unit: '' },
  ]);
  assert.deepEqual(normalizeMeasurementTypes(null), []);
});

test('measurement response normalization accepts arrays and common API envelopes safely', () => {
  const rows = [{ value: '0', measuredAt: '2026-12-14T12:00:00' }];
  assert.deepEqual(unwrapRows(rows), rows);
  assert.deepEqual(unwrapRows({ content: rows }), rows);
  assert.deepEqual(unwrapRows({ measurements: rows }), rows);
  assert.throws(() => unwrapRows(null), /format de données inattendu/);
  assert.deepEqual(normalizeMeasurement({ value: 0, timestamp: '2026-12-14T12:00:00' }, 'sensor-business-id'), {
    value: 0, timestamp: '2026-12-14T12:00:00', measuredAt: '2026-12-14T12:00:00', deviceId: 'sensor-business-id',
  });
  assert.equal(normalizeMeasurement({ value: null, measuredAt: {} }, 'sensor-1').value, null);
});

test('chart preparation drops invalid values/timestamps and sampling retains extrema', () => {
  const rows = [
    { deviceId: 'sensor-1', measuredAt: '2026-12-14T12:00:00', value: 20 },
    { deviceId: 'sensor-1', measuredAt: '2026-12-14T12:00:01', value: 45 },
    { deviceId: 'sensor-1', measuredAt: '2026-12-14T12:00:02', value: null },
    { deviceId: 'sensor-1', measuredAt: 'bad-date', value: 30 },
  ];
  const normalizedRows = rows.map(row => normalizeMeasurement(row, row.deviceId));
  assert.deepEqual(buildChartPoints(normalizedRows).map(point => point['sensor-1']), [20, 45]);
  const points = Array.from({ length: 5000 }, (_, index) => ({
    time: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    'sensor-1': index === 2499 ? 45 : 20 + index % 5,
  }));
  const sampled = sampleChartPoints(points, ['sensor-1']);
  assert.ok(sampled.length <= 1200);
  assert.equal(sampled[0].time, points[0].time);
  assert.equal(sampled.at(-1).time, points.at(-1).time);
  assert.ok(sampled.some(point => point['sensor-1'] === 45), 'the high anomaly remains in the sampled chart');
  assert.equal(sampleChartPoints(points.slice(0, 1000), ['sensor-1']).length, 1000);
});

test('alert markers match the affected sensor, type, value and nearby measurement time', () => {
  const rows = [
    { deviceId: 'sensor-1', type: 'temperature', value: 45, measuredAt: '2026-12-14T12:00:00' },
    { deviceId: 'sensor-2', type: 'temperature', value: 45, measuredAt: '2026-12-14T12:00:00' },
  ];
  const alerts = [{ id: 4, deviceId: 'sensor-1', type: 'temperature', value: 45, triggeredAt: '2026-12-14T12:00:05' }];
  assert.deepEqual(findAlertMarkers(rows, alerts, 'temperature'), [
    { time: rows[0].measuredAt, value: 45, deviceId: 'sensor-1', alertId: 4 },
  ]);
  assert.deepEqual(findAlertMarkers(rows, alerts, 'humidity'), []);
});

test('frontend pagination handles empty, last partial and out-of-range pages', () => {
  assert.deepEqual(paginateRows([], 1, 25), { page: 1, pageCount: 1, start: 0, end: 0, rows: [] });
  const rows = Array.from({ length: 26 }, (_, index) => index);
  assert.equal(paginateRows(rows, 1, 25).rows.length, 25);
  assert.deepEqual(paginateRows(rows, 2, 25), { page: 2, pageCount: 2, start: 25, end: 26, rows: [25] });
  assert.equal(paginateRows(rows, 9, 25).page, 2);
});

test('fixture performance at requested measurement volumes', () => {
  const sizes = [0, 20, 1000, 5000, 10000, 50000];
  const results = [];
  for (const size of sizes) {
    const fixture = Array.from({ length: size }, (_, index) => {
      const sensor = index % 10;
      const sequence = Math.floor(index / 10);
      return {
        id: index + 1,
        deviceId: `sensor-${sensor}`,
        type: 'temperature',
        unit: '°C',
        measuredAt: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
        value: index === Math.floor(size / 2) ? 45 : 20 + (index % 7),
      };
    });
    const serialized = JSON.stringify(fixture);
    const responseBytes = Buffer.byteLength(serialized, 'utf8');
    const start = performance.now();
    const parsed = unwrapRows(JSON.parse(serialized)).map(row => normalizeMeasurement(row, row.deviceId));
    const keys = Array.from({ length: 10 }, (_, index) => `sensor-${index}`);
    const points = buildChartPoints(parsed);
    const sampled = sampleChartPoints(points, keys);
    const paged = paginateRows(parsed, 1, 25);
    const durationMs = performance.now() - start;
    assert.equal(paged.rows.length, Math.min(25, size));
    assert.ok(sampled.length <= 1200);
    if (size > 0) assert.ok(sampled.some(point => Object.values(point).includes(45)), `${size} measurements retain the anomaly`);
    results.push(`${size}: ${responseBytes} B fixture, ${durationMs.toFixed(2)} ms, chart ${sampled.length} points`);
  }
  console.log(`UI data fixture benchmark (chart preparation + extrema sampling + first-page slice): ${results.join(' | ')}`);
});
