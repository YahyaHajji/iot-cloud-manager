import { useSyncExternalStore } from 'react'
import { api, dataMode } from './servicesLayer'

const API_SESSION_KEY = 'iot-cloud-session-api'
const MOCK_SESSION_KEY = 'iot-cloud-session-mock'
const LEGACY_SESSION_KEY = 'iot-cloud-session'
const sessionKey = dataMode === 'mock' ? MOCK_SESSION_KEY : API_SESSION_KEY
const listeners = new Set()

export function normalizeRole(value) {
  const role = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return role === 'ADMIN' || role === 'USER' ? role : null
}

export function isAdmin(currentSession) {
  return normalizeRole(currentSession?.role) === 'ADMIN'
}

export function requireAdmin(currentSession) {
  if (!isAdmin(currentSession)) {
    throw Object.assign(new Error('Action réservée à l’administrateur'), { status: 403 })
  }
}

function roleFrom(data) {
  return normalizeRole(data?.role ?? data?.user?.role ?? data?.authorities?.[0]?.authority)
}

function roleFromSession(saved) {
  if (dataMode === 'mock' && saved?.demo && typeof saved?.role === 'string' && saved.role.trim().toLowerCase() === 'administrateur') {
    return 'ADMIN'
  }
  return normalizeRole(saved?.role)
}

function readSession() {
  try {
    const saved = localStorage.getItem(sessionKey)
    if (saved) {
      const restored = JSON.parse(saved)
      return { ...restored, role: roleFromSession(restored) }
    }

    // Keep an existing real API session during migration, but never import a demo token.
    if (dataMode === 'api') {
      const legacy = JSON.parse(localStorage.getItem(LEGACY_SESSION_KEY) || 'null')
      if (legacy && !legacy.demo && legacy.accessToken) {
        localStorage.setItem(API_SESSION_KEY, JSON.stringify(legacy))
        return { ...legacy, role: normalizeRole(legacy.role) }
      }
    }
  } catch {
    return null
  }
  return null
}

let session = readSession()
const publish = () => {
  if (session) localStorage.setItem(sessionKey, JSON.stringify(session))
  else localStorage.removeItem(sessionKey)
  listeners.forEach(listener => listener())
}

export const getSession = () => session
export const useSession = () => useSyncExternalStore(
  listener => { listeners.add(listener); return () => listeners.delete(listener) },
  getSession,
)

export function clearSession() {
  session = null
  publish()
}

export async function login(username, password) {
  if (dataMode === 'mock') {
    if (!username.trim() || !password) throw new Error('Saisissez un nom d’utilisateur et un mot de passe.')
    const requestedRole = username.trim().toLowerCase() === 'user' ? 'USER' : 'ADMIN'
    session = { username: username.trim(), role: requestedRole, demo: true }
  } else {
    const { data } = await api.post('/api/auth/login', { username, password })
    session = { ...data, role: roleFrom(data), demo: false }
    if (!session.role && session.accessToken) {
      try {
        const { data: profile } = await api.get('/api/auth/me')
        session = { ...session, ...profile, role: roleFrom(profile), demo: false }
      } catch (error) {
        if (error.response?.status === 401) throw error
      }
    }
  }
  publish()
  return session
}

if (dataMode === 'api') {
  api.interceptors.request.use(config => {
    const token = session && !session.demo ? session.accessToken : null
    if (token) config.headers.Authorization = `${session.tokenType || 'Bearer'} ${token}`
    return config
  })

  api.interceptors.response.use(response => response, error => {
    if (error.response?.status === 403) {
      error.userMessage = 'Action réservée à l’administrateur'
    }
    if (error.response?.status === 401 && !error.config?.url?.includes('/api/auth/login')) {
      clearSession()
      if (window.location.pathname !== '/login') window.location.assign('/login')
    }
    return Promise.reject(error)
  })
}
