import { test } from 'vitest';
import assert from 'node:assert/strict';
import { thresholdPayload, validateThresholdForm } from '../src/utils/thresholdValidation.js';

const types = [{ type: 'temperature', unit: '°C' }];
const valid = { deviceId: 'sensor-room-01', type: 'temperature', minThreshold: '', maxThreshold: '27', enabled: true };

test('threshold validation handles optional bounds, ordering and numeric values', () => {
  assert.equal(validateThresholdForm(valid, types), '');
  assert.equal(validateThresholdForm({ ...valid, minThreshold: '10', maxThreshold: '' }, types), '');
  assert.equal(validateThresholdForm({ ...valid, minThreshold: '', maxThreshold: '' }, types), 'Définissez au moins un seuil minimum ou maximum.');
  assert.match(validateThresholdForm({ ...valid, minThreshold: '30', maxThreshold: '20' }, types), /inférieur/);
  assert.match(validateThresholdForm({ ...valid, minThreshold: '27', maxThreshold: '27' }, types), /inférieur/);
  assert.equal(validateThresholdForm({ ...valid, minThreshold: '0', maxThreshold: '' }, types), '');
  assert.equal(validateThresholdForm({ ...valid, minThreshold: '   ', maxThreshold: '' }, types), 'Définissez au moins un seuil minimum ou maximum.');
  assert.equal(validateThresholdForm({ ...valid, minThreshold: '-2.5' }, types), '');
  assert.match(validateThresholdForm({ ...valid, minThreshold: 'NaN' }, types), /valeur numérique finie/);
  assert.match(validateThresholdForm({ ...valid, type: '' }, types), /type de mesure/);
  assert.match(validateThresholdForm({ ...valid, deviceId: '' }, types), /capteur/);
});

test('threshold payload keeps empty bounds null and serializes numeric bounds', () => {
  assert.deepEqual(thresholdPayload({ ...valid, minThreshold: '   ', maxThreshold: '27.5' }), {
    deviceId: 'sensor-room-01', type: 'temperature', minThreshold: null, maxThreshold: 27.5, enabled: true,
  });
});
