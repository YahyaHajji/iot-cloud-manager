import { test, vi } from 'vitest'
import assert from 'node:assert/strict'
import {
  buildDeviceCommandPayload,
  commandAcknowledgementDate,
  createCommandPoller,
  createCommandSendGuard,
  createDeviceCommandsService,
  sortAndLimitCommands,
  apiErrorMessage,
} from '../src/utils/devicesServiceCore.js'

test('validates command types and interval boundaries before building minimal payloads', () => {
  assert.deepEqual(buildDeviceCommandPayload('set_interval', 1), { type: 'set_interval', params: { intervalSec: 1 } })
  assert.deepEqual(buildDeviceCommandPayload('set_interval', '3600'), { type: 'set_interval', params: { intervalSec: 3600 } })
  for (const value of [0, -1, 3601, 2.5, '', 'abc', '2.0', '1e1', '0x10', ' ', null, undefined]) {
    assert.throws(() => buildDeviceCommandPayload('set_interval', value))
  }
  for (const type of ['enable', 'disable', 'ping']) assert.deepEqual(buildDeviceCommandPayload(type), { type, params: {} })
  assert.throws(() => buildDeviceCommandPayload('reboot'))
})

test('only displays an acknowledgement timestamp when an ACK was received', () => {
  const ackTime = '2026-12-01T10:00:00Z'
  assert.equal(commandAcknowledgementDate({ status: 'TIMEOUT', acknowledgedAt: ackTime }), null)
  assert.equal(commandAcknowledgementDate({ status: 'PENDING', acknowledgedAt: null }), null)
  assert.equal(commandAcknowledgementDate({ status: 'ACKNOWLEDGED', acknowledgedAt: ackTime }), ackTime)
  assert.equal(commandAcknowledgementDate({ status: 'FAILED', acknowledgedAt: ackTime }), ackTime)
})

test('send guard blocks overlapping command submissions until the current send ends', () => {
  const guard = createCommandSendGuard()
  assert.equal(guard.acquire(), true)
  assert.equal(guard.isLocked, true)
  assert.equal(guard.acquire(), false)
  guard.release()
  assert.equal(guard.isLocked, false)
  assert.equal(guard.acquire(), true)
})

test('API command service uses the numeric device id, returns real DTO and blocks USER requests', async () => {
  const calls = []
  const api = {
    async post(url, body) { calls.push({ method: 'POST', url, body }); return { data: { commandId: 'server-id', deviceId: 'sensor-room-01', type: body.type, params: body.params, status: 'PENDING', createdAt: '2026-12-01T10:00:00Z', acknowledgedAt: null } } },
    async get(url, config) { calls.push({ method: 'GET', url, config }); return { data: [] } },
  }
  const service = createDeviceCommandsService({ mode: 'api', api })
  const response = await service.create(42, 'ping')
  assert.equal(calls[0].url, '/api/devices/42/commands')
  assert.deepEqual(calls[0].body, { type: 'ping', params: {} })
  assert.equal(response.commandId, 'server-id')
  const aborter = new AbortController()
  await service.list(42, { signal: aborter.signal })
  assert.equal(calls[1].url, '/api/devices/42/commands')
  assert.equal(calls[1].config.signal, aborter.signal)
  await assert.rejects(service.list('sensor-room-01'), /identifiant numérique/)
  await assert.rejects(service.create('sensor-room-01', 'ping'), /identifiant numérique/)
  const denied = createDeviceCommandsService({ mode: 'api', api, requireAdmin: () => { throw Object.assign(new Error('denied'), { status: 403 }) } })
  await assert.rejects(denied.list(42), { status: 403 })
  await assert.rejects(denied.create(42, 'ping'), { status: 403 })
  assert.equal(apiErrorMessage({ response: { status: 403 } }), 'Action réservée à l’administrateur')
})

test('an ambiguous API POST failure is surfaced once without an automatic resubmission', async () => {
  const post = vi.fn().mockRejectedValue(Object.assign(new Error('network lost'), { code: 'ECONNRESET' }))
  const service = createDeviceCommandsService({ mode: 'api', api: { post, get: vi.fn() } })
  await assert.rejects(service.create(42, 'ping'), /network lost/)
  assert.equal(post.mock.calls.length, 1)
})

test('Mock mode keeps history, simulates all statuses deterministically, and limits sorted history to ten', async () => {
  const api = { post: vi.fn(), get: vi.fn() }
  const service = createDeviceCommandsService({ mode: 'mock', api })
  const command = await service.create(7, 'set_interval', 10)
  assert.equal(command.status, 'PENDING')
  assert.equal(command.deviceId, '7')
  assert.deepEqual(command.params, { intervalSec: 10 })
  for (const status of ['ACKNOWLEDGED', 'FAILED', 'TIMEOUT']) service.setMockStatus(7, command.commandId, status)
  const history = await service.list(7)
  assert.equal(history[0].status, 'TIMEOUT')
  assert.equal(history.length, 1)
  assert.equal(api.post.mock.calls.length + api.get.mock.calls.length, 0)
  assert.equal(sortAndLimitCommands(Array.from({ length: 12 }, (_, index) => ({ createdAt: `2026-01-${String(index + 1).padStart(2, '0')}`, commandId: String(index) }))).length, 10)
  assert.throws(() => service.setMockStatus(7, command.commandId, 'UNKNOWN'))
})

test('Mock submissions asynchronously acknowledge without calling the API', async () => {
  vi.useFakeTimers()
  try {
    const onMockAcknowledged = vi.fn()
    const api = { post: vi.fn(), get: vi.fn() }
    const service = createDeviceCommandsService({ mode: 'mock', api, onMockAcknowledged })
    const command = await service.create(7, 'enable')
    assert.equal(command.status, 'PENDING')
    await vi.advanceTimersByTimeAsync(1200)
    assert.equal((await service.list(7))[0].status, 'ACKNOWLEDGED')
    assert.equal(onMockAcknowledged.mock.calls.length, 1)
    assert.equal(api.post.mock.calls.length + api.get.mock.calls.length, 0)
  } finally { vi.useRealTimers() }
})

test('command poller checks every two seconds, matches commandId, and stops on each terminal status', async () => {
  vi.useFakeTimers()
  try {
    for (const terminal of ['ACKNOWLEDGED', 'FAILED', 'TIMEOUT']) {
      const onCommand = vi.fn()
      const onTerminal = vi.fn()
      const poller = createCommandPoller({
        command: { commandId: 'target', status: 'PENDING' },
        getHistory: vi.fn().mockResolvedValue([{ commandId: 'other', status: terminal }, { commandId: 'target', status: terminal }]),
        onCommand, onTerminal,
      })
      poller.start()
      await vi.advanceTimersByTimeAsync(1999)
      assert.equal(onTerminal.mock.calls.length, 0)
      await vi.advanceTimersByTimeAsync(1)
      assert.equal(onCommand.mock.calls[0][0].commandId, 'target')
      assert.equal(onTerminal.mock.calls[0][0].status, terminal)
      assert.equal(poller.isRunning, false)
      poller.stop()
    }
  } finally { vi.useRealTimers() }
})

test('poller preserves PENDING at the 15 second limit, avoids concurrent GET, and clears its timer', async () => {
  vi.useFakeTimers()
  try {
    let resolveRequest
    const getHistory = vi.fn(() => new Promise(resolve => { resolveRequest = resolve }))
    const onUnconfirmed = vi.fn()
    const onStop = vi.fn()
    const onCommand = vi.fn()
    const poller = createCommandPoller({ command: { commandId: 'pending', status: 'PENDING' }, getHistory, onUnconfirmed, onStop, onCommand })
    poller.start()
    await vi.advanceTimersByTimeAsync(2000)
    assert.equal(getHistory.mock.calls.length, 1)
    await vi.advanceTimersByTimeAsync(6000)
    assert.equal(getHistory.mock.calls.length, 1)
    resolveRequest([{ commandId: 'pending', status: 'PENDING' }])
    await Promise.resolve()
    assert.equal(onCommand.mock.calls[0][0].status, 'PENDING')
    await vi.advanceTimersByTimeAsync(7000)
    assert.equal(onUnconfirmed.mock.calls.length, 1)
    assert.equal(onStop.mock.calls.length, 1)
    assert.equal(poller.isRunning, false)

    const clearTimer = vi.fn(globalThis.clearTimeout)
    const canceled = createCommandPoller({ command: { status: 'PENDING' }, getHistory: vi.fn(), clearTimeoutFn: clearTimer })
    canceled.start()
    canceled.stop()
    assert.equal(clearTimer.mock.calls.length, 2)
    assert.equal(canceled.isRunning, false)
  } finally { vi.useRealTimers() }
})

test('polling resumes after a network error and stops when the matching terminal status arrives', async () => {
  vi.useFakeTimers()
  try {
    const getHistory = vi.fn()
      .mockRejectedValueOnce(new Error('temporary network failure'))
      .mockResolvedValueOnce([{ commandId: 'matching', status: 'FAILED' }])
    const onTerminal = vi.fn()
    const poller = createCommandPoller({ command: { commandId: 'matching', status: 'PENDING' }, getHistory, onTerminal })
    poller.start()
    await vi.advanceTimersByTimeAsync(2000)
    assert.equal(getHistory.mock.calls.length, 1)
    await vi.advanceTimersByTimeAsync(2000)
    assert.equal(getHistory.mock.calls.length, 2)
    assert.equal(onTerminal.mock.calls[0][0].status, 'FAILED')
    assert.equal(poller.isRunning, false)
  } finally { vi.useRealTimers() }
})

test('does not poll non-PENDING commands', () => {
  const getHistory = vi.fn()
  const poller = createCommandPoller({ command: { commandId: 'done', status: 'FAILED' }, getHistory })
  poller.start()
  assert.equal(getHistory.mock.calls.length, 0)
  assert.equal(poller.isRunning, false)
})
