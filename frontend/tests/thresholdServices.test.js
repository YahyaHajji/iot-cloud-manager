import { test } from 'vitest';
import assert from 'node:assert/strict';
import process from 'node:process';
import { createServer } from 'vite';

test('threshold CRUD works in mock mode without backend requests', async () => {
  const previous = process.env.VITE_DATA_MODE;
  process.env.VITE_DATA_MODE = 'mock';
  const vite = await createServer({ mode: 'mock', logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { api, thresholdsService } = await vite.ssrLoadModule('/src/servicesLayer.js');
    const calls = [];
    api.defaults.adapter = async config => { calls.push(config.url); throw new Error('Backend call in mock mode'); };
    const original = await thresholdsService.list('sensor-room-01');
    assert.ok(original.length);
    const created = await thresholdsService.create({ deviceId: 'sensor-room-01', type: 'humidity', minThreshold: null, maxThreshold: 75, enabled: true });
    assert.ok(created.id);
    await thresholdsService.update(created.id, { ...created, enabled: false });
    assert.equal((await thresholdsService.list('sensor-room-01')).find(row => row.id === created.id).enabled, false);
    await thresholdsService.remove(created.id);
    assert.equal((await thresholdsService.list('sensor-room-01')).some(row => row.id === created.id), false);
    assert.deepEqual(calls, []);
  } finally {
    await vite.close();
    if (previous === undefined) delete process.env.VITE_DATA_MODE;
    else process.env.VITE_DATA_MODE = previous;
  }
});

test('API threshold services use the specified routes, methods and payload', async () => {
  const previous = process.env.VITE_DATA_MODE;
  delete process.env.VITE_DATA_MODE;
  const vite = await createServer({ mode: 'test', logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { api, thresholdsService, apiErrorMessage } = await vite.ssrLoadModule('/src/servicesLayer.js');
    const calls = [];
    api.defaults.adapter = async config => {
      calls.push({ method: config.method.toUpperCase(), url: config.url, data: config.data });
      return { data: [], status: 200, statusText: 'OK', headers: {}, config };
    };
    await thresholdsService.list('sensor-room-01');
    const body = { deviceId: 'sensor-room-01', type: 'temperature', minThreshold: null, maxThreshold: 27, enabled: true };
    await thresholdsService.create(body);
    await thresholdsService.update(12, body);
    await thresholdsService.remove(12);
    assert.deepEqual(calls.map(({ method, url }) => [method, url]), [
      ['GET', '/api/alerts/thresholds/sensor-room-01'], ['POST', '/api/alerts/thresholds'],
      ['PUT', '/api/alerts/thresholds/12'], ['DELETE', '/api/alerts/thresholds/12'],
    ]);
    assert.deepEqual(JSON.parse(calls[1].data), body);
    assert.deepEqual(JSON.parse(calls[2].data), body);
    api.defaults.adapter = async config => { throw Object.assign(new Error('Bad request'), { config, response: { status: 400, data: 'Type de mesure inconnu' } }); };
    await assert.rejects(thresholdsService.create(body), error => apiErrorMessage(error) === 'Type de mesure inconnu');
    assert.equal(apiErrorMessage({ response: { status: 403 } }), 'Action réservée à l’administrateur');
  } finally {
    await vite.close();
    if (previous === undefined) delete process.env.VITE_DATA_MODE;
    else process.env.VITE_DATA_MODE = previous;
  }
});
