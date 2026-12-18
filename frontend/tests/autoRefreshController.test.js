import { test } from 'vitest'
import assert from 'node:assert/strict'
import { createAutoRefreshController, REFRESH_INTERVAL_MS } from '../src/utils/autoRefreshController.js'

function fakeDocument(visibilityState = 'visible') {
  const listeners = new Set()
  return {
    visibilityState,
    addEventListener(name, listener) { if (name === 'visibilitychange') listeners.add(listener) },
    removeEventListener(name, listener) { if (name === 'visibilitychange') listeners.delete(listener) },
    dispatchVisibilityChange() { listeners.forEach(listener => listener()) },
    get listenerCount() { return listeners.size },
  }
}

function fakeTimers() {
  let nextId = 0
  let now = 0
  const intervals = new Map()
  return {
    intervals,
    setInterval(callback, delay) {
      const id = ++nextId
      intervals.set(id, { callback, delay, dueAt: now + delay })
      return id
    },
    clearInterval(id) { intervals.delete(id) },
    async advance(milliseconds) {
      const target = now + milliseconds
      while (true) {
        const due = [...intervals.entries()]
          .filter(([, interval]) => interval.dueAt <= target)
          .sort((a, b) => a[1].dueAt - b[1].dueAt)[0]
        if (!due) break
        const [id, interval] = due
        now = interval.dueAt
        if (intervals.has(id)) {
          interval.dueAt += interval.delay
          interval.callback()
        }
        await Promise.resolve()
        await Promise.resolve()
      }
      now = target
    },
  }
}

const flush = async () => { await Promise.resolve(); await Promise.resolve() }

test('refreshes immediately and then every 5000 ms; manual refresh uses the same path', async () => {
  const clock = fakeTimers()
  let calls = 0
  const controller = createAutoRefreshController({
    refresh: () => { calls += 1 },
    documentRef: fakeDocument(),
    intervalMs: REFRESH_INTERVAL_MS,
    setIntervalFn: clock.setInterval,
    clearIntervalFn: clock.clearInterval,
  })
  controller.start()
  await flush()
  assert.equal(calls, 1)
  await clock.advance(REFRESH_INTERVAL_MS - 1)
  assert.equal(calls, 1)
  await clock.advance(1)
  assert.equal(calls, 2)
  assert.equal(await controller.refreshNow({ retryStatic: true }), true)
  assert.equal(calls, 3)
  controller.stop()
})

test('suspends while hidden and refreshes immediately on return without duplicate intervals', async () => {
  const clock = fakeTimers()
  const doc = fakeDocument('hidden')
  let calls = 0
  const controller = createAutoRefreshController({
    refresh: () => { calls += 1 }, documentRef: doc,
    setIntervalFn: clock.setInterval, clearIntervalFn: clock.clearInterval,
  })
  controller.start()
  assert.equal(calls, 0)
  assert.equal(clock.intervals.size, 0)
  await clock.advance(15000)
  assert.equal(calls, 0)
  doc.visibilityState = 'visible'
  doc.dispatchVisibilityChange()
  await flush()
  assert.equal(calls, 1)
  assert.equal(clock.intervals.size, 1)
  doc.dispatchVisibilityChange()
  assert.equal(calls, 1)
  assert.equal(clock.intervals.size, 1)
  doc.visibilityState = 'hidden'
  doc.dispatchVisibilityChange()
  assert.equal(clock.intervals.size, 0)
  doc.visibilityState = 'visible'
  doc.dispatchVisibilityChange()
  await flush()
  assert.equal(calls, 2)
  assert.equal(clock.intervals.size, 1)
  controller.stop()
})

test('ignores interval and manual refresh attempts while a request is in flight', async () => {
  const clock = fakeTimers()
  const resolvers = []
  let calls = 0
  const controller = createAutoRefreshController({
    refresh: () => { calls += 1; return new Promise(resolve => { resolvers.push(resolve) }) },
    documentRef: fakeDocument(), setIntervalFn: clock.setInterval, clearIntervalFn: clock.clearInterval,
  })
  controller.start()
  assert.equal(controller.isRefreshing, true)
  await clock.advance(15000)
  assert.equal(calls, 1)
  assert.equal(await controller.refreshNow(), false)
  resolvers[0]()
  await flush()
  assert.equal(controller.isRefreshing, false)
  await clock.advance(REFRESH_INTERVAL_MS)
  assert.equal(calls, 2)
  controller.stop()
  resolvers[1]()
})

test('keeps polling after a failed request and removes timer and listener on stop', async () => {
  const clock = fakeTimers()
  const doc = fakeDocument()
  let calls = 0
  const controller = createAutoRefreshController({
    refresh: () => { calls += 1; if (calls === 1) throw new Error('offline') },
    documentRef: doc, setIntervalFn: clock.setInterval, clearIntervalFn: clock.clearInterval,
  })
  controller.start()
  await flush()
  await clock.advance(REFRESH_INTERVAL_MS)
  assert.equal(calls, 2)
  assert.equal(doc.listenerCount, 1)
  assert.equal(clock.intervals.size, 1)
  controller.stop()
  assert.equal(doc.listenerCount, 0)
  assert.equal(clock.intervals.size, 0)
  await clock.advance(REFRESH_INTERVAL_MS * 2)
  assert.equal(calls, 2)
  assert.equal(await controller.refreshNow(), false)
})

test('start is idempotent and stop/start never duplicates the polling interval', async () => {
  const clock = fakeTimers()
  const doc = fakeDocument()
  let calls = 0
  const controller = createAutoRefreshController({
    refresh: () => { calls += 1 }, documentRef: doc,
    setIntervalFn: clock.setInterval, clearIntervalFn: clock.clearInterval,
  })
  controller.start()
  controller.start()
  await flush()
  assert.equal(calls, 1)
  assert.equal(clock.intervals.size, 1)
  controller.stop()
  controller.start()
  await flush()
  assert.equal(calls, 2)
  assert.equal(clock.intervals.size, 1)
  assert.equal(doc.listenerCount, 1)
  controller.stop()
})
