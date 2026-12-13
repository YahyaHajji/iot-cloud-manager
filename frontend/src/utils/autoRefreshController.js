export const REFRESH_INTERVAL_MS = 5000

export function createAutoRefreshController({
  refresh,
  documentRef = typeof document === 'undefined' ? null : document,
  intervalMs = REFRESH_INTERVAL_MS,
  setIntervalFn = globalThis.setInterval,
  clearIntervalFn = globalThis.clearInterval,
}) {
  let started = false
  let refreshing = false
  let intervalId = null
  let lastVisible = !documentRef || documentRef.visibilityState === 'visible'

  const isVisible = () => !documentRef || documentRef.visibilityState === 'visible'

  const refreshNow = async (options) => {
    if (!started || refreshing) return false
    refreshing = true
    try {
      await refresh(options)
      return true
    } finally {
      refreshing = false
    }
  }

  const refreshQuietly = (options) => {
    void refreshNow(options).catch(() => {})
  }

  const clearPollingInterval = () => {
    if (intervalId !== null) clearIntervalFn(intervalId)
    intervalId = null
  }

  const schedulePollingInterval = () => {
    clearPollingInterval()
    if (started && isVisible()) {
      intervalId = setIntervalFn(refreshQuietly, intervalMs)
    }
  }

  const handleVisibilityChange = () => {
    if (!started) return
    const visible = isVisible()
    if (visible === lastVisible) return
    lastVisible = visible
    clearPollingInterval()
    if (visible) {
      refreshQuietly({ retryStatic: true })
      schedulePollingInterval()
    }
  }

  return {
    start() {
      if (started) return
      started = true
      lastVisible = isVisible()
      documentRef?.addEventListener('visibilitychange', handleVisibilityChange)
      if (lastVisible) {
        refreshQuietly({ retryStatic: true })
        schedulePollingInterval()
      }
    },
    stop() {
      if (!started) return
      started = false
      clearPollingInterval()
      documentRef?.removeEventListener('visibilitychange', handleVisibilityChange)
    },
    refreshNow,
    get isRefreshing() {
      return refreshing
    },
  }
}
