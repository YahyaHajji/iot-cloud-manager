export function adaptDevice(dto = {}) {
  return { ...dto, id: dto.id, deviceId: dto.deviceId ?? '', name: dto.name ?? dto.deviceId ?? '', location: dto.location ?? '', description: dto.description ?? '', status: (dto.status ?? 'unknown').toLowerCase(), enabled: dto.enabled ?? false, intervalSec: dto.intervalSec ?? 5, measurementTypes: dto.measurementTypes ?? dto.types ?? [], lastMeasurements: dto.lastMeasurements ?? [] }
}

export const adaptDevicePayload = ({ deviceId, name, intervalSec, location, description }) => ({ deviceId, name, intervalSec: Number(intervalSec), location: location ?? '', description: description ?? '' })

export function createDevicesService({ mode = 'mock', api, seed = [] }) {
  let memory = seed.map((device, index) => ({ id: index + 1, ...device }))
  const path = '/api/devices'
  const copy = value => ({
    ...value,
    measurementTypes: [...(value.measurementTypes ?? [])],
    lastMeasurements: (value.lastMeasurements ?? []).map(measurement => ({ ...measurement })),
  })
  return {
    mode,
    async list({ signal } = {}) { return mode === 'api' ? (await api.get(path, { signal })).data.map(adaptDevice) : memory.map(copy) },
    async create(data) {
      const body = adaptDevicePayload(data)
      if (mode === 'api') return adaptDevice((await api.post(path, body)).data)
      if (memory.some(device => device.deviceId === body.deviceId)) throw Object.assign(new Error('Cet identifiant existe déjà.'), { status: 409 })
      const row = adaptDevice({ ...body, id: Math.max(0, ...memory.map(x => Number(x.id) || 0)) + 1, status: 'unknown', enabled: data.enabled ?? true, firmware: 'sim-1.0.0', measurementTypes: data.measurementTypes ?? [], lastSeenAt: null, lastMeasurements: [] })
      memory = [row, ...memory]; return copy(row)
    },
    async update(id, data) {
      const body = adaptDevicePayload(data)
      if (mode === 'api') return adaptDevice((await api.put(`${path}/${encodeURIComponent(id)}`, body)).data)
      const index = memory.findIndex(device => device.id === id)
      if (index < 0) throw Object.assign(new Error('Capteur introuvable.'), { status: 404 })
      memory[index] = adaptDevice({ ...memory[index], ...body }); return copy(memory[index])
    },
    async remove(id) {
      if (mode === 'api') return api.delete(`${path}/${encodeURIComponent(id)}`)
      const index = memory.findIndex(device => device.id === id)
      if (index < 0) throw Object.assign(new Error('Capteur introuvable.'), { status: 404 })
      memory = memory.filter(device => device.id !== id)
    },
    async setEnabled(id, enabled) {
      if (mode === 'api') return api.patch(`${path}/${encodeURIComponent(id)}/enabled`, { enabled })
      const index = memory.findIndex(device => device.id === id)
      if (index < 0) throw Object.assign(new Error('Capteur introuvable.'), { status: 404 })
      memory[index] = { ...memory[index], enabled }; return copy(memory[index])
    },
    applyMockCommand(id, type, params = {}) {
      if (mode !== 'mock') return
      const index = memory.findIndex(device => String(device.id) === String(id))
      if (index < 0) return
      const patch = type === 'set_interval' ? { intervalSec: params.intervalSec }
        : type === 'enable' ? { enabled: true }
          : type === 'disable' ? { enabled: false } : {}
      memory[index] = { ...memory[index], ...patch }
    },
  }
}

export const DEVICE_COMMAND_TYPES = Object.freeze(['set_interval', 'enable', 'disable', 'ping'])
export const COMMAND_POLL_INTERVAL_MS = 2000
export const COMMAND_POLL_MAX_DURATION_MS = 15000
export const TERMINAL_COMMAND_STATUSES = Object.freeze(['ACKNOWLEDGED', 'FAILED', 'TIMEOUT'])
export function createCommandSendGuard() {
  let locked = false
  return {
    acquire() { if (locked) return false; locked = true; return true },
    release() { locked = false },
    get isLocked() { return locked },
  }
}

const numericDevicePathId = id => {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) throw new Error('L’identifiant numérique du capteur est obligatoire.')
  return encodeURIComponent(id)
}

export function buildDeviceCommandPayload(type, intervalSec) {
  if (!DEVICE_COMMAND_TYPES.includes(type)) throw new Error('Type de commande invalide.')
  if (type !== 'set_interval') return { type, params: {} }
  const value = typeof intervalSec === 'number' ? intervalSec : Number(intervalSec)
  const integerInput = typeof intervalSec === 'number'
    ? Number.isInteger(intervalSec)
    : typeof intervalSec === 'string' && /^\d+$/.test(intervalSec)
  if (!integerInput || !Number.isInteger(value) || value < 1 || value > 3600) {
    throw new Error('L’intervalle doit être un entier compris entre 1 et 3600 secondes.')
  }
  return { type, params: { intervalSec: value } }
}

export function sortAndLimitCommands(commands, limit = 10) {
  return [...(Array.isArray(commands) ? commands : [])]
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    .slice(0, limit)
}

export function commandAcknowledgementDate(command) {
  return command?.status === 'TIMEOUT' ? null : command?.acknowledgedAt ?? null
}

export function createCommandPoller({ command, getHistory, onCommand, onUnconfirmed, onTerminal, onStop, intervalMs = COMMAND_POLL_INTERVAL_MS, maxDurationMs = COMMAND_POLL_MAX_DURATION_MS, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, now = Date.now }) {
  let timer = null
  let deadlineTimer = null
  let stopped = true
  let inFlight = false
  let startedAt = 0
  const stop = () => {
    stopped = true
    if (timer !== null) clearTimeoutFn(timer)
    if (deadlineTimer !== null) clearTimeoutFn(deadlineTimer)
    timer = null
    deadlineTimer = null
    onStop?.()
  }
  const schedule = () => {
    const remaining = maxDurationMs - (now() - startedAt)
    if (remaining <= 0) { stop(); onUnconfirmed?.(); return }
    timer = setTimeoutFn(poll, Math.min(intervalMs, remaining))
  }
  const poll = async () => {
    timer = null
    if (stopped || inFlight) return
    if (now() - startedAt >= maxDurationMs) { stop(); onUnconfirmed?.(); return }
    inFlight = true
    try {
      const rows = await getHistory()
      if (stopped) return
      const latest = rows.find(row => row.commandId === command.commandId)
      if (latest) {
        onCommand?.(latest)
        if (TERMINAL_COMMAND_STATUSES.includes(latest.status)) { stop(); await onTerminal?.(latest); return }
      }
    } catch { /* Keep polling while the automatic follow-up window remains. */ }
    finally { inFlight = false }
    if (!stopped) schedule()
  }
  return {
    start() {
      if (command?.status !== 'PENDING' || !stopped) return
      stopped = false
      startedAt = now()
      deadlineTimer = setTimeoutFn(() => {
        stop()
        onUnconfirmed?.()
      }, maxDurationMs)
      schedule()
    },
    stop,
    get isRunning() { return !stopped },
  }
}

export function createDeviceCommandsService({ mode = 'api', api, requireAdmin = () => {}, seed = [], onMockAcknowledged = () => {} } = {}) {
  let mockRows = new Map(seed.map(([deviceId, rows]) => [String(deviceId), rows.map(row => ({ ...row, params: { ...(row.params ?? {}) } }))]))
  let nextId = 1
  const mockHistory = id => mockRows.get(String(id)) ?? []
  const service = {
    mode,
    async list(deviceId, { signal } = {}) {
      requireAdmin()
      const id = numericDevicePathId(deviceId)
      if (mode === 'api') {
        const { data } = await api.get(`/api/devices/${id}/commands`, { signal })
        return sortAndLimitCommands(data)
      }
      return sortAndLimitCommands(mockHistory(deviceId))
    },
    async create(deviceId, type, intervalSec) {
      requireAdmin()
      const id = numericDevicePathId(deviceId)
      const payload = buildDeviceCommandPayload(type, intervalSec)
      if (mode === 'api') {
        const { data } = await api.post(`/api/devices/${id}/commands`, payload)
        return data
      }
      const row = {
        commandId: `mock-command-${nextId++}`,
        deviceId: String(deviceId),
        ...payload,
        status: 'PENDING',
        createdAt: new Date().toISOString(),
        acknowledgedAt: null,
      }
      mockRows.set(String(deviceId), [row, ...mockHistory(deviceId)])
      setTimeout(() => {
        const current = mockHistory(deviceId).find(item => item.commandId === row.commandId)
        if (current?.status === 'PENDING') {
          service.setMockStatus(deviceId, row.commandId, 'ACKNOWLEDGED')
          onMockAcknowledged(deviceId, type, payload.params)
        }
      }, 1200)
      return { ...row, params: { ...row.params } }
    },
    setMockStatus(deviceId, commandId, status, acknowledgedAt = new Date().toISOString()) {
      if (mode !== 'mock') throw new Error('Les statuts déterministes sont disponibles en mode Mock uniquement.')
      if (!['PENDING', ...TERMINAL_COMMAND_STATUSES].includes(status)) throw new Error('Statut de commande invalide.')
      mockRows.set(String(deviceId), mockHistory(deviceId).map(row => row.commandId === commandId
        ? { ...row, status, acknowledgedAt: status === 'PENDING' ? null : acknowledgedAt }
        : row))
    },
  }
  if (mode === 'mock') {
    for (const [deviceId, rows] of mockRows) {
      for (const row of rows.filter(item => item.status === 'PENDING')) {
        setTimeout(() => {
          if (mockHistory(deviceId).find(item => item.commandId === row.commandId)?.status === 'PENDING') {
            service.setMockStatus(deviceId, row.commandId, 'ACKNOWLEDGED')
          }
        }, 1200)
      }
    }
  }
  return service
}

export function apiErrorMessage(error) {
  const status = error.response?.status ?? error.status
  if (status === 403) return 'Action réservée à l’administrateur'
  if (error.userMessage) return error.userMessage
  const server = typeof error.response?.data === 'string' ? error.response.data : error.response?.data?.message ?? error.response?.data?.error
  if (server) return server
  return ({ 400: 'Les données envoyées sont invalides.', 401: 'Authentification requise par le serveur.', 403: 'Vous n’avez pas accès à cette opération.', 404: 'Capteur introuvable sur le serveur.', 409: 'Un capteur avec cet identifiant existe déjà.', 500: 'Erreur interne du serveur.' }[status] ?? (error.code === 'ECONNABORTED' ? 'Le serveur met trop de temps à répondre. Vérifiez la connexion au backend.' : error.message || 'Impossible de joindre le backend. Vérifiez que Spring Boot est démarré.'))
}
