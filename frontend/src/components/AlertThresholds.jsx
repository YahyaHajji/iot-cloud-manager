import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Pencil, Plus, Trash2 } from 'lucide-react';
import { thresholdsService, apiErrorMessage } from '../servicesLayer';
import { validateThresholdForm, thresholdPayload } from '../utils/thresholdValidation';

const emptyForm = deviceId => ({ deviceId, type: '', minThreshold: '', maxThreshold: '', enabled: true });

export default function AlertThresholds({ devices, types, typesError, onRetryTypes }) {
  const [deviceId, setDeviceId] = useState(devices[0]?.deviceId ?? ''),
    [rows, setRows] = useState([]), [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false), [error, setError] = useState(''),
    [notice, setNotice] = useState(''), [editingId, setEditingId] = useState(null),
    [form, setForm] = useState(() => emptyForm(devices[0]?.deviceId ?? ''));
  const generation = useRef(0);
  useEffect(() => {
    if (!deviceId) return undefined;
    const current = ++generation.current;
    const aborter = new AbortController();
    let active = true;
    thresholdsService.list(deviceId, { signal: aborter.signal }).then(result => {
      if (active && current === generation.current) { setRows(result); setError(''); setLoading(false); }
    }).catch(reason => {
      if (active && current === generation.current) { setError(apiErrorMessage(reason)); setLoading(false); }
    });
    return () => { active = false; aborter.abort(); };
  }, [deviceId]);
  const selectedType = types.find(item => typeof item !== 'string' && (item.type || item.name) === form.type);
  const validation = validateThresholdForm(form, types);
  const reload = async () => setRows(await thresholdsService.list(deviceId));
  const retry = async () => {
    setLoading(true); setError('');
    try { await reload(); } catch (reason) { setError(apiErrorMessage(reason)); }
    finally { setLoading(false); }
  };
  const startEdit = row => {
    setEditingId(row.id); setNotice(''); setError('');
    setForm({ deviceId: row.deviceId, type: row.type, minThreshold: row.minThreshold ?? '', maxThreshold: row.maxThreshold ?? '', enabled: row.enabled });
  };
  const cancelEdit = () => { setEditingId(null); setForm(emptyForm(deviceId)); };
  const submit = async event => {
    event.preventDefault();
    if (validation || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const payload = thresholdPayload(form);
      if (editingId == null) { await thresholdsService.create(payload); setNotice('Seuil ajouté avec succès.'); }
      else { await thresholdsService.update(editingId, payload); setNotice('Seuil modifié avec succès.'); }
      await reload(); cancelEdit();
    } catch (reason) { setError(apiErrorMessage(reason)); }
    finally { setBusy(false); }
  };
  const remove = async row => {
    if (!window.confirm(`Supprimer le seuil ${row.type} de ${row.deviceName || row.deviceId} ?`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await thresholdsService.remove(row.id); await reload(); setNotice('Seuil supprimé avec succès.'); if (editingId === row.id) cancelEdit(); }
    catch (reason) { setError(apiErrorMessage(reason)); }
    finally { setBusy(false); }
  };
  const toggle = async row => {
    setBusy(true); setError(''); setNotice('');
    try {
      await thresholdsService.update(row.id, { deviceId: row.deviceId, type: row.type, minThreshold: row.minThreshold, maxThreshold: row.maxThreshold, enabled: !row.enabled });
      await reload(); setNotice(`Seuil ${row.enabled ? 'désactivé' : 'activé'} avec succès.`);
    } catch (reason) { setError(apiErrorMessage(reason)); }
    finally { setBusy(false); }
  };
  return <section className="card threshold-manager">
    <div className="inventory-head"><div><h2>Seuils d’alerte</h2><p>Configurez les limites de déclenchement par capteur.</p></div></div>
    {error && <div className="threshold-message error-state" role="alert"><AlertTriangle size={17}/>{error}</div>}
    {typesError && <div className="threshold-message error-state" role="alert"><AlertTriangle size={17}/>{typesError}<button className="button secondary" onClick={onRetryTypes}>Réessayer</button></div>}
    {notice && <p className="threshold-notice" role="status">{notice}</p>}
    <label className="threshold-device">Capteur<select disabled={busy} value={deviceId} onChange={event => { setDeviceId(event.target.value); setLoading(Boolean(event.target.value)); setRows([]); setError(''); setEditingId(null); setForm(emptyForm(event.target.value)); setNotice(''); }}>
      {devices.map(device => <option key={device.deviceId} value={device.deviceId}>{device.name} ({device.deviceId})</option>)}
    </select></label>
    <div className="threshold-list">
      {loading ? <p className="load-state">Chargement des seuils…</p> : error ? <button className="button secondary" onClick={retry}>Réessayer</button> : !rows.length ? <p className="empty">Aucun seuil configuré pour ce capteur.</p> : rows.map(row => {
        const typeRow = types.find(item => typeof item !== 'string' && (item.type || item.name) === row.type);
        return <article className="threshold-row" key={row.id}>
          <div><strong>{row.type}</strong><span>Min. {row.minThreshold ?? '—'} · Max. {row.maxThreshold ?? '—'} {typeRow?.unit ?? ''}</span></div>
          <span className={`badge ${row.enabled ? 'active' : 'offline'}`}>{row.enabled ? 'Activé' : 'Désactivé'}</span>
          <div className="threshold-actions"><button className="button secondary" disabled={busy} onClick={() => toggle(row)}>{row.enabled ? 'Désactiver' : 'Activer'}</button><button className="icon-button" aria-label={`Modifier ${row.type}`} disabled={busy} onClick={() => startEdit(row)}><Pencil size={16}/></button><button className="icon-button" aria-label={`Supprimer ${row.type}`} disabled={busy} onClick={() => remove(row)}><Trash2 size={16}/></button></div>
        </article>;
      })}
    </div>
    <form className="threshold-form" onSubmit={submit}>
      <h3>{editingId == null ? 'Ajouter un seuil' : 'Modifier le seuil'}</h3>
      <label>Type de mesure<select required value={form.type} onChange={event => setForm(current => ({ ...current, type: event.target.value }))}><option value="">Choisir un type</option>{types.map(item => { const type = typeof item === 'string' ? item : item.type || item.name; return <option key={type} value={type}>{type}</option>; })}</select></label>
      <div className="threshold-inputs"><label>Seuil minimum<input type="number" step="any" value={form.minThreshold} onChange={event => setForm(current => ({ ...current, minThreshold: event.target.value }))}/></label><label>Seuil maximum<input type="number" step="any" value={form.maxThreshold} onChange={event => setForm(current => ({ ...current, maxThreshold: event.target.value }))}/></label></div>
      <p className="threshold-unit">Unité : {selectedType?.unit ?? '—'}</p>
      <label className="threshold-switch"><input type="checkbox" checked={form.enabled} onChange={event => setForm(current => ({ ...current, enabled: event.target.checked }))}/> Seuil activé</label>
      <div className="threshold-actions"><button className="button primary" disabled={Boolean(validation) || busy || loading} type="submit"><Plus size={15}/>{busy ? 'En cours…' : editingId == null ? 'Ajouter' : 'Enregistrer'}</button>{editingId != null && <button className="button secondary" type="button" disabled={busy} onClick={cancelEdit}>Annuler</button>}</div>
      {validation && <small className="field-error">{validation}</small>}
    </form>
  </section>;
}
