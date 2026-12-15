export function thresholdFieldErrors({ deviceId, type, minThreshold, maxThreshold }, types = []) {
  const errors = {};
  if (!deviceId) errors.deviceId = 'Sélectionnez un capteur.';
  if (!type || !types.some(item => (typeof item === 'string' ? item : item.type || item.name) === type)) errors.type = 'Sélectionnez un type de mesure valide.';
  const min = minThreshold == null || String(minThreshold).trim() === '' ? null : Number(minThreshold);
  const max = maxThreshold == null || String(maxThreshold).trim() === '' ? null : Number(maxThreshold);
  if (min !== null && !Number.isFinite(min)) errors.minThreshold = 'Saisissez une valeur numérique finie.';
  if (max !== null && !Number.isFinite(max)) errors.maxThreshold = 'Saisissez une valeur numérique finie.';
  if (min === null && max === null) errors.range = 'Définissez au moins un seuil minimum ou maximum.';
  else if (Number.isFinite(min) && Number.isFinite(max) && min >= max) errors.range = 'Le minimum doit être inférieur au maximum.';
  return errors;
}

export function validateThresholdForm(form, types = []) {
  return Object.values(thresholdFieldErrors(form, types))[0] ?? '';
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
