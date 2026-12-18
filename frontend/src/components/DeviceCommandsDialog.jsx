/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, RefreshCw, Send, X } from 'lucide-react'
import { apiErrorMessage, deviceCommandsService } from '../servicesLayer'
import { buildDeviceCommandPayload, commandAcknowledgementDate, createCommandPoller, createCommandSendGuard, sortAndLimitCommands } from '../utils/devicesServiceCore'
import { isAdmin, requireAdmin } from '../auth'

const commandNames = { set_interval: 'Changer l’intervalle', enable: 'Activer par commande', disable: 'Désactiver par commande', ping: 'Tester la connexion' }
const statusNames = { PENDING: 'En attente', ACKNOWLEDGED: 'Confirmée', FAILED: 'Échouée', TIMEOUT: 'Délai dépassé' }
const statusClasses = { PENDING: 'pending', ACKNOWLEDGED: 'acknowledged', FAILED: 'failed', TIMEOUT: 'timeout' }
const dateLabel = value => value ? new Date(value).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }) : '—'

function Status({ status }) {
  return <span className={`device-command-status ${statusClasses[status] || 'unknown'}`}><i aria-hidden="true" />{statusNames[status] || status || 'Inconnu'}</span>
}

export default function DeviceCommandsDialog({ device, session, onClose, onDeviceRefresh }) {
  const [history, setHistory] = useState([])
  const [activeCommand, setActiveCommand] = useState(null)
  const [intervalSec, setIntervalSec] = useState(String(device.intervalSec ?? ''))
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [intervalError, setIntervalError] = useState('')
  const [notice, setNotice] = useState('')
  const poller = useRef(null)
  const historyRequest = useRef(null)
  const sendGuard = useRef(null)
  if (sendGuard.current == null) sendGuard.current = createCommandSendGuard()
  const closed = useRef(false)
  const epoch = useRef(0)
  const dialog = useRef(null)
  const previousFocus = useRef(null)
  const sessionKey = `${session?.username ?? ''}:${session?.role ?? ''}`

  const stopPolling = useCallback(() => {
    poller.current?.stop()
    poller.current = null
  }, [])

  const fetchHistory = useCallback(async (signal) => {
    requireAdmin(session)
    if (historyRequest.current) return historyRequest.current
    const request = deviceCommandsService.list(device.id, { signal }).then(sortAndLimitCommands)
    historyRequest.current = request
    try { return await request }
    finally { if (historyRequest.current === request) historyRequest.current = null }
  }, [device.id, session])

  const refreshHistory = useCallback(async ({ signal, silent = false } = {}) => {
    const requestEpoch = epoch.current
    try {
      const rows = await fetchHistory(signal)
      if (!closed.current && requestEpoch === epoch.current) {
        setHistory(rows)
        setError('')
        return rows
      }
      return null
    } catch (cause) {
      if (!closed.current && requestEpoch === epoch.current && !silent) setError(apiErrorMessage(cause))
      return null
    }
  }, [fetchHistory])

  const refreshLatestHistory = useCallback(async () => {
    const existingRequest = historyRequest.current
    if (existingRequest) await existingRequest.catch(() => {})
    if (!closed.current) await refreshHistory({ silent: true })
  }, [refreshHistory])

  const startPolling = useCallback((command) => {
    stopPolling()
    if (command?.status !== 'PENDING') return
    const requestEpoch = epoch.current
    setNotice('')
    const pollingAborter = new AbortController()
    const nextPoller = createCommandPoller({
      command,
      getHistory: () => refreshHistory({ signal: pollingAborter.signal, silent: true }),
      onStop: () => pollingAborter.abort(),
      onCommand: latest => { if (!closed.current && requestEpoch === epoch.current) setActiveCommand(latest) },
      onUnconfirmed: () => { if (!closed.current && requestEpoch === epoch.current) setNotice('Le suivi automatique est terminé ; le statut reste à confirmer.') },
      onTerminal: async latest => {
        if (latest.status === 'ACKNOWLEDGED' && ['set_interval', 'enable', 'disable'].includes(latest.type)) await onDeviceRefresh?.(device.id)
      },
    })
    poller.current = { stop: () => { nextPoller.stop(); pollingAborter.abort() } }
    nextPoller.start()
  }, [device.id, onDeviceRefresh, refreshHistory, stopPolling])

  useEffect(() => {
    closed.current = false
    epoch.current += 1
    const requestEpoch = epoch.current
    const aborter = new AbortController()
    setLoading(true)
    setError('')
    setIntervalError('')
    setIntervalSec(String(device.intervalSec ?? ''))
    if (isAdmin(session)) {
      void fetchHistory(aborter.signal).then(rows => {
        if (closed.current || requestEpoch !== epoch.current) return
        setHistory(rows)
        const pending = rows.find(row => row.status === 'PENDING')
        if (pending) {
          setActiveCommand(pending)
          startPolling(pending)
        }
      }).catch(cause => {
        if (!closed.current && requestEpoch === epoch.current) setError(apiErrorMessage(cause))
      }).finally(() => {
        if (!closed.current && requestEpoch === epoch.current) setLoading(false)
      })
    }
    previousFocus.current = document.activeElement
    dialog.current?.focus()
    return () => {
      closed.current = true
      epoch.current += 1
      aborter.abort()
      historyRequest.current = null
      stopPolling()
      if (previousFocus.current?.isConnected) previousFocus.current.focus()
    }
  }, [device.id, device.intervalSec, fetchHistory, session, sessionKey, startPolling, stopPolling])

  const submit = async (type) => {
    try { requireAdmin(session) } catch (cause) { setError(apiErrorMessage(cause)); return }
    if (type === 'set_interval') {
      try { buildDeviceCommandPayload(type, intervalSec); setIntervalError('') }
      catch (cause) { setIntervalError(cause.message); return }
    }
    if (sendGuard.current.isLocked || sending) return
    if (type === 'disable' && !window.confirm(`Envoyer la commande de désactivation à « ${device.name} » ?`)) return
    if (type === 'enable' && !window.confirm(`Envoyer la commande d’activation à « ${device.name} » ?`)) return
    if (!sendGuard.current.acquire()) return
    const requestEpoch = epoch.current
    setSending(true)
    setError('')
    setNotice('')
    stopPolling()
    try {
      const command = await deviceCommandsService.create(device.id, type, intervalSec)
      if (closed.current || requestEpoch !== epoch.current) return
      setActiveCommand(command)
      setHistory(current => sortAndLimitCommands([command, ...current.filter(row => row.commandId !== command.commandId)]))
      await refreshLatestHistory()
      if (command.status === 'PENDING') startPolling(command)
      else if (command.status === 'ACKNOWLEDGED' && ['set_interval', 'enable', 'disable'].includes(type)) await onDeviceRefresh?.(device.id)
    } catch (cause) {
      if (!closed.current && requestEpoch === epoch.current) {
        setError(apiErrorMessage(cause))
        await refreshLatestHistory()
      }
      // A failed POST can have an ambiguous outcome. Never submit it again automatically.
    } finally {
      sendGuard.current.release()
      if (!closed.current && requestEpoch === epoch.current) setSending(false)
    }
  }

  if (!isAdmin(session)) return null
  const currentStatus = activeCommand?.status
  return (
    <div className="device-commands-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <section className="device-commands-dialog" role="dialog" aria-modal="true" aria-labelledby="device-commands-title" tabIndex={-1} ref={dialog} onKeyDown={event => {
        if (event.key === 'Escape') onClose()
        if (event.key === 'Tab') {
          const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled)')]
          if (!controls.length) return
          if (event.shiftKey && (document.activeElement === controls[0] || document.activeElement === event.currentTarget)) { event.preventDefault(); controls.at(-1).focus() }
          else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus() }
        }
      }}>
        <header className="device-commands-head">
          <div><span className="eyebrow">COMMANDES MQTT</span><h2 id="device-commands-title">{device.name}</h2><p><code>{device.deviceId}</code> · État : <b>{device.status === 'online' ? 'En ligne' : device.status === 'offline' ? 'Hors ligne' : 'Inconnu'}</b> · Activé administrativement : <b>{device.enabled ? 'Oui' : 'Non'}</b> · Intervalle : <b>{device.intervalSec ?? '—'} s</b></p></div>
          <button className="icon-button" type="button" aria-label="Fermer les commandes" onClick={onClose}><X size={19}/></button>
        </header>
        <div className="device-commands-body">
          {error && <p className="device-command-error" role="alert"><AlertTriangle size={17}/>{error}</p>}
          {notice && <p className="device-command-notice" role="status">{notice}</p>}
          <section className="device-command-panel" aria-labelledby="command-actions-title">
            <div className="device-command-section-head"><div><h3 id="command-actions-title">Envoyer une commande</h3><p>La commande est transmise au capteur par le backend MQTT.</p></div>{currentStatus && <Status status={currentStatus}/>}</div>
            <div className="device-command-grid">
              <div className="device-command-interval"><label htmlFor="device-command-interval">Intervalle de mesure (secondes)</label><div><input id="device-command-interval" type="number" inputMode="numeric" min="1" max="3600" step="1" value={intervalSec} aria-invalid={Boolean(intervalError)} aria-describedby={`device-command-interval-help${intervalError ? ' device-command-interval-error' : ''}`} onChange={event => { setIntervalSec(event.target.value); setIntervalError('') }} disabled={sending}/><button className="button primary" type="button" disabled={sending} onClick={() => submit('set_interval')}><Send size={15}/>Appliquer</button></div><small id="device-command-interval-help">Valeur entière autorisée : de 1 à 3600 secondes.</small>{intervalError && <small id="device-command-interval-error" className="device-command-field-error" role="alert">{intervalError}</small>}</div>
              <button className="button secondary command-action" type="button" disabled={sending} onClick={() => submit('enable')}>Activer le capteur</button>
              <button className="button secondary command-action" type="button" disabled={sending} onClick={() => submit('disable')}>Désactiver le capteur</button>
              <button className="button secondary command-action" type="button" disabled={sending} onClick={() => submit('ping')}><Check size={15}/>Tester (ping)</button>
            </div>
            {sending && <p className="device-command-live" role="status"><RefreshCw size={15} className="spin"/>Envoi de la commande…</p>}
            {activeCommand && <p className="device-command-live" role="status">{commandNames[activeCommand.type] || activeCommand.type} : <Status status={activeCommand.status}/></p>}
          </section>
          <section className="device-command-history" aria-labelledby="device-command-history-title">
            <div className="device-command-section-head"><div><h3 id="device-command-history-title">Historique des commandes</h3><p>Les 10 commandes les plus récentes de ce capteur.</p></div><button className="button secondary" type="button" disabled={loading} onClick={() => void refreshHistory()}><RefreshCw size={14}/>Actualiser</button></div>
            {loading ? <div className="device-command-empty" role="status"><RefreshCw className="spin" size={18}/>Chargement de l’historique…</div> : history.length ? <div className="device-command-table-wrap"><table className="device-command-table"><thead><tr><th>Type</th><th>Paramètres</th><th>Statut</th><th>Créée le</th><th>Accusé de réception</th></tr></thead><tbody>{history.map(row => <tr key={row.commandId}><td>{commandNames[row.type] || row.type}</td><td>{row.type === 'set_interval' ? `${row.params?.intervalSec ?? '—'} s` : '—'}</td><td><Status status={row.status}/></td><td>{dateLabel(row.createdAt)}</td><td>{dateLabel(commandAcknowledgementDate(row))}</td></tr>)}</tbody></table></div> : <div className="device-command-empty">Aucune commande enregistrée pour ce capteur.</div>}
          </section>
        </div>
      </section>
    </div>
  )
}
