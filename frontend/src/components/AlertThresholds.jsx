import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { thresholdsService, apiErrorMessage } from '../servicesLayer';
import { thresholdFieldErrors, thresholdPayload } from '../utils/thresholdValidation';

const emptyForm = deviceId => ({ deviceId, type: '', minThreshold: '', maxThreshold: '', enabled: true });
const typeLabels = {
  temperature: 'Température', humidity: 'Humidité', pressure: 'Pression',
  co2: 'CO₂', water_volume: 'Volume d’eau', presence: 'Présence',
};

export default function AlertThresholds({ devices, types, typesError, onRetryTypes }) {
  const initialDeviceId = devices[0]?.deviceId ?? '';
  const [deviceId, setDeviceId] = useState(initialDeviceId);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(Boolean(initialDeviceId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(() => emptyForm(initialDeviceId));
  const generation = useRef(0);
  const formRef = useRef(null);

  useEffect(() => {
    if (!deviceId) return undefined;
    const current = ++generation.current;
    const aborter = new AbortController();
    let active = true;
    thresholdsService.list(deviceId, { signal: aborter.signal }).then(result => {
      if (active && current === generation.current) {
        setRows(result);
        setError('');
        setLoading(false);
      }
    }).catch(reason => {
      if (active && current === generation.current) {
        setError(apiErrorMessage(reason));
        setLoading(false);
      }
    });
    return () => { active = false; aborter.abort(); };
  }, [deviceId]);

  const fieldErrors = thresholdFieldErrors(form, types);
  const invalid = Object.keys(fieldErrors).length > 0;
  const selectedType = types.find(item => typeof item !== 'string' && (item.type || item.name) === form.type);

  const reload = async () => {
    const result = await thresholdsService.list(deviceId);
    setRows(result);
  };
  const retry = async () => {
    setLoading(true);
    setBusy(true);
    setError('');
    try { await reload(); }
    catch (reason) { setError(apiErrorMessage(reason)); }
    finally { setLoading(false); setBusy(false); }
  };
  const startEdit = row => {
    setEditingId(row.id);
    setNotice('');
    setError('');
    setForm({
      deviceId: row.deviceId,
      type: row.type,
      minThreshold: row.minThreshold ?? '',
      maxThreshold: row.maxThreshold ?? '',
      enabled: row.enabled,
    });
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  const cancelEdit = () => {
    setEditingId(null);
    setForm(emptyForm(deviceId));
    setNotice('Modification annulée.');
  };
  const submit = async event => {
    event.preventDefault();
    if (invalid || busy || loading) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = thresholdPayload(form);
      if (editingId == null) {
        const saved = await thresholdsService.create(payload);
        setRows(current => [saved, ...current]);
        setNotice('Seuil ajouté avec succès.');
      } else {
        const saved = await thresholdsService.update(editingId, payload);
        setRows(current => current.map(row => row.id === editingId ? saved : row));
        setNotice('Seuil modifié avec succès.');
      }
      setEditingId(null);
      setForm(emptyForm(deviceId));
      try { await reload(); }
      catch (reason) { setError(`Le seuil a été enregistré, mais la liste n’a pas pu être actualisée : ${apiErrorMessage(reason)}`); }
    } catch (reason) { setError(apiErrorMessage(reason)); }
    finally { setBusy(false); }
  };
  const remove = async row => {
    if (!window.confirm(`Supprimer le seuil ${typeLabels[row.type] || row.type} pour ${row.deviceName || row.deviceId} ?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await thresholdsService.remove(row.id);
      setRows(current => current.filter(item => item.id !== row.id));
      setNotice('Seuil supprimé avec succès.');
      if (editingId === row.id) {
        setEditingId(null);
        setForm(emptyForm(deviceId));
      }
      try { await reload(); }
      catch (reason) { setError(`Seuil supprimé, mais la liste n’a pas pu être actualisée : ${apiErrorMessage(reason)}`); }
    } catch (reason) { setError(apiErrorMessage(reason)); }
    finally { setBusy(false); }
  };
  const toggle = async row => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await thresholdsService.update(row.id, {
        deviceId: row.deviceId,
        type: row.type,
        minThreshold: row.minThreshold,
        maxThreshold: row.maxThreshold,
        enabled: !row.enabled,
      });
      setRows(current => current.map(item => item.id === row.id ? saved : item));
      setNotice(`Seuil ${row.enabled ? 'désactivé' : 'activé'} avec succès.`);
      try { await reload(); }
      catch (reason) { setError(`Seuil mis à jour, mais la liste n’a pas pu être actualisée : ${apiErrorMessage(reason)}`); }
    } catch (reason) { setError(apiErrorMessage(reason)); }
    finally { setBusy(false); }
  };

  return (
    <section className="card threshold-manager" aria-labelledby="threshold-title" aria-busy={loading || busy}>
      <header className="threshold-header">
        <div className="threshold-title-block">
          <span className="eyebrow">CONFIGURATION</span>
          <h2 id="threshold-title">Seuils d’alerte</h2>
          <p>Définissez les limites qui déclenchent une alerte pour chaque capteur.</p>
        </div>
        <label className="threshold-device" htmlFor="threshold-device">
          <span>Capteur sélectionné</span>
          <select
            id="threshold-device"
            disabled={busy || devices.length === 0}
            value={deviceId}
            onChange={event => {
              const nextDeviceId = event.target.value;
              setDeviceId(nextDeviceId);
              setLoading(Boolean(nextDeviceId));
              setRows([]);
              setError('');
              setEditingId(null);
              setForm(emptyForm(nextDeviceId));
              setNotice('');
            }}
          >
            {devices.map(device => <option key={device.deviceId} value={device.deviceId}>{device.name} · {device.deviceId}</option>)}
          </select>
        </label>
      </header>

      {error && <div className="threshold-message error-state" role="alert"><AlertTriangle size={18} aria-hidden="true"/><span>{error}</span><button className="button secondary" disabled={loading || busy} onClick={retry}>Réessayer</button></div>}
      {typesError && <div className="threshold-message error-state" role="alert"><AlertTriangle size={18} aria-hidden="true"/><span>{typesError}</span><button className="button secondary" disabled={busy} onClick={onRetryTypes}>Recharger les types</button></div>}
      {notice && <p className="threshold-notice" role="status" aria-live="polite">{notice}</p>}

      <section className="threshold-table-section" aria-labelledby="threshold-list-title">
        <div className="threshold-section-heading">
          <div><h3 id="threshold-list-title">Seuils configurés</h3><p>{loading ? 'Chargement…' : `${rows.length} seuil${rows.length === 1 ? '' : 's'} pour ce capteur`}</p></div>
          {loading && <RefreshCw className="spin threshold-loading-icon" size={18} aria-label="Chargement des seuils"/>}
        </div>
        {loading ? (
          <div className="threshold-loading" role="status">Chargement des seuils…</div>
        ) : error ? (
          <div className="threshold-empty"><AlertTriangle size={22} aria-hidden="true"/><strong>Impossible de charger les seuils</strong><span>Vérifiez la connexion puis réessayez.</span></div>
        ) : rows.length === 0 ? (
          <div className="threshold-empty"><span className="threshold-empty-icon"><Plus size={20} aria-hidden="true"/></span><strong>Aucun seuil pour ce capteur</strong><span>Ajoutez une limite pour commencer à surveiller ses mesures.</span></div>
        ) : (
          <>
            <div className="threshold-table-wrap">
              <table className="threshold-table">
                <caption className="sr-only">Seuils de mesure du capteur sélectionné</caption>
                <thead><tr><th scope="col">Type de mesure</th><th scope="col">Minimum</th><th scope="col">Maximum</th><th scope="col">Unité</th><th scope="col">Statut</th><th scope="col">Actions</th></tr></thead>
                <tbody>{rows.map(row => {
                  const typeRow = types.find(item => typeof item !== 'string' && (item.type || item.name) === row.type);
                  const unit = typeRow?.unit || '—';
                  return <tr key={row.id}>
                    <th scope="row"><span className="threshold-type-name">{typeLabels[row.type] || row.type}</span><small>{row.type}</small></th>
                    <td className="threshold-number">{row.minThreshold ?? '—'}</td>
                    <td className="threshold-number">{row.maxThreshold ?? '—'}</td>
                    <td>{unit}</td>
                    <td><span className={`threshold-status ${row.enabled ? 'is-enabled' : 'is-disabled'}`}><i aria-hidden="true"/>{row.enabled ? 'Activé' : 'Désactivé'}</span></td>
                    <td><div className="threshold-row-actions">
                      <button className="threshold-action-button" type="button" disabled={busy} onClick={() => startEdit(row)} aria-label={`Modifier le seuil ${typeLabels[row.type] || row.type}`} title="Modifier"><Pencil size={16} aria-hidden="true"/><span>Modifier</span></button>
                      <button className="threshold-action-button is-danger" type="button" disabled={busy} onClick={() => remove(row)} aria-label={`Supprimer le seuil ${typeLabels[row.type] || row.type}`} title="Supprimer"><Trash2 size={16} aria-hidden="true"/><span>Supprimer</span></button>
                      <button className="threshold-toggle" type="button" disabled={busy} aria-pressed={row.enabled} onClick={() => toggle(row)}>{row.enabled ? 'Désactiver' : 'Activer'}</button>
                    </div></td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
            <div className="threshold-mobile-list">{rows.map(row => {
              const typeRow = types.find(item => typeof item !== 'string' && (item.type || item.name) === row.type);
              return <article className="threshold-mobile-card" key={row.id}>
                <div className="threshold-mobile-card-head"><div><strong>{typeLabels[row.type] || row.type}</strong><small>{row.type}</small></div><span className={`threshold-status ${row.enabled ? 'is-enabled' : 'is-disabled'}`}><i aria-hidden="true"/>{row.enabled ? 'Activé' : 'Désactivé'}</span></div>
                <dl><div><dt>Minimum</dt><dd>{row.minThreshold ?? '—'}</dd></div><div><dt>Maximum</dt><dd>{row.maxThreshold ?? '—'}</dd></div><div><dt>Unité</dt><dd>{typeRow?.unit || '—'}</dd></div></dl>
                <div className="threshold-row-actions">
                  <button className="threshold-action-button" type="button" disabled={busy} onClick={() => startEdit(row)} aria-label={`Modifier le seuil ${typeLabels[row.type] || row.type}`}><Pencil size={16} aria-hidden="true"/><span>Modifier</span></button>
                  <button className="threshold-action-button is-danger" type="button" disabled={busy} onClick={() => remove(row)} aria-label={`Supprimer le seuil ${typeLabels[row.type] || row.type}`}><Trash2 size={16} aria-hidden="true"/><span>Supprimer</span></button>
                  <button className="threshold-toggle" type="button" disabled={busy} aria-pressed={row.enabled} onClick={() => toggle(row)}>{row.enabled ? 'Désactiver' : 'Activer'}</button>
                </div>
              </article>;
            })}</div>
          </>
        )}
      </section>

      <form className="threshold-form" ref={formRef} onSubmit={submit} noValidate>
        <div className="threshold-form-heading"><div><span className="eyebrow">RÈGLE DE SURVEILLANCE</span><h3>{editingId == null ? 'Ajouter un seuil' : 'Modifier le seuil'}</h3><p>Renseignez au moins une limite. Laissez l’autre borne vide si elle ne s’applique pas.</p></div></div>
        <div className="threshold-form-grid">
          <div className="threshold-field threshold-field-type">
            <label htmlFor="threshold-type">Type de mesure <span aria-hidden="true">*</span></label>
            <select id="threshold-type" required value={form.type} aria-invalid={Boolean(fieldErrors.type)} aria-describedby={fieldErrors.type ? 'threshold-type-error' : 'threshold-type-help'} disabled={busy || types.length === 0} onChange={event => setForm(current => ({ ...current, type: event.target.value }))}>
              <option value="">Choisir un type</option>
              {types.map(item => {
                const type = typeof item === 'string' ? item : item.type || item.name;
                const unit = typeof item === 'string' ? '' : item.unit || '';
                return <option key={type} value={type}>{typeLabels[type] || type}{unit ? ` (${unit})` : ''}</option>;
              })}
            </select>
            <small id="threshold-type-help">L’unité est indiquée dans la liste et près des bornes.</small>
            {fieldErrors.type && <small id="threshold-type-error" className="threshold-field-error">{fieldErrors.type}</small>}
          </div>
          <div className="threshold-field">
            <label htmlFor="threshold-min">Seuil minimum <span className="threshold-optional">Facultatif</span></label>
            <div className="threshold-number-input"><input id="threshold-min" type="number" step="any" inputMode="decimal" value={form.minThreshold} aria-invalid={Boolean(fieldErrors.minThreshold || fieldErrors.range)} aria-describedby={[fieldErrors.minThreshold && 'threshold-min-error', fieldErrors.range && 'threshold-range-error'].filter(Boolean).join(' ') || undefined} disabled={busy} onChange={event => setForm(current => ({ ...current, minThreshold: event.target.value }))}/><span>{selectedType?.unit || '—'}</span></div>
            {fieldErrors.minThreshold && <small id="threshold-min-error" className="threshold-field-error">{fieldErrors.minThreshold}</small>}
          </div>
          <div className="threshold-field">
            <label htmlFor="threshold-max">Seuil maximum <span className="threshold-optional">Facultatif</span></label>
            <div className="threshold-number-input"><input id="threshold-max" type="number" step="any" inputMode="decimal" value={form.maxThreshold} aria-invalid={Boolean(fieldErrors.maxThreshold || fieldErrors.range)} aria-describedby={[fieldErrors.maxThreshold && 'threshold-max-error', fieldErrors.range && 'threshold-range-error'].filter(Boolean).join(' ') || undefined} disabled={busy} onChange={event => setForm(current => ({ ...current, maxThreshold: event.target.value }))}/><span>{selectedType?.unit || '—'}</span></div>
            {fieldErrors.maxThreshold && <small id="threshold-max-error" className="threshold-field-error">{fieldErrors.maxThreshold}</small>}
          </div>
        </div>
        {fieldErrors.range && <p id="threshold-range-error" className="threshold-field-error threshold-range-error" role="alert">{fieldErrors.range}</p>}
        <div className="threshold-form-footer">
          <label className="threshold-switch"><input type="checkbox" checked={form.enabled} disabled={busy} onChange={event => setForm(current => ({ ...current, enabled: event.target.checked }))}/><span className="threshold-switch-track" aria-hidden="true"/><span><strong>Seuil activé</strong><small>Les mesures hors limites génèrent des alertes.</small></span></label>
          <div className="threshold-form-actions">
            {editingId != null && <button className="button secondary threshold-submit-button" type="button" disabled={busy} onClick={cancelEdit}>Annuler</button>}
            <button className="button primary threshold-submit-button" disabled={invalid || busy || loading || Boolean(typesError)} type="submit"><Plus size={17} aria-hidden="true"/>{busy ? 'Enregistrement…' : editingId == null ? 'Ajouter le seuil' : 'Enregistrer'}</button>
          </div>
        </div>
      </form>
    </section>
  );
}
