export function validateThresholdForm({ deviceId, type, minThreshold, maxThreshold }, types = []) {
  if (!deviceId) return 'Sélectionnez un capteur.';
  if (!type || !types.some(item => (typeof item === 'string' ? item : item.type || item.name) === type)) return 'Sélectionnez un type de mesure valide.';
  const min = minThreshold == null || String(minThreshold).trim() === '' ? null : Number(minThreshold);
  const max = maxThreshold == null || String(maxThreshold).trim() === '' ? null : Number(maxThreshold);
  if (min !== null && !Number.isFinite(min)) return 'Le seuil minimum doit être un nombre valide.';
  if (max !== null && !Number.isFinite(max)) return 'Le seuil maximum doit être un nombre valide.';
  if (min === null && max === null) return 'Définissez au moins un seuil minimum ou maximum.';
  if (min !== null && max !== null && min >= max) return 'Le seuil minimum doit être inférieur au seuil maximum.';
  return '';
}

export function thresholdPayload(form) {
  return {
    deviceId: form.deviceId,
    type: form.type,
    minThreshold: form.minThreshold == null || String(form.minThreshold).trim() === '' ? null : Number(form.minThreshold),
    maxThreshold: form.maxThreshold == null || String(form.maxThreshold).trim() === '' ? null : Number(form.maxThreshold),
    enabled: Boolean(form.enabled),
  };
}
