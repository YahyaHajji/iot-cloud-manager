import { test } from 'vitest'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('roles are normalized and only ADMIN receives write permissions', async () => {
  const vite = await createServer({ mode: 'mock', logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' })
  try {
    const auth = await vite.ssrLoadModule('/src/auth.js')
    assert.equal(auth.isAdmin({ role: 'ADMIN' }), true)
    assert.equal(auth.isAdmin({ role: 'USER' }), false)
    assert.equal(auth.isAdmin(null), false)
    assert.equal(auth.isAdmin({ role: 'Administrateur' }), false)
    assert.equal(auth.normalizeRole('admin'), 'ADMIN')
    assert.equal(auth.normalizeRole('guest'), null)
    assert.equal(auth.isAdmin({ role: 42 }), false)
    assert.equal(auth.requireAdmin({ role: 'ADMIN' }), undefined)
    assert.throws(() => auth.requireAdmin({ role: 'USER' }), { status: 403 })
    assert.throws(() => auth.requireAdmin(null), { status: 403 })
    const services = await vite.ssrLoadModule('/src/utils/devicesServiceCore.js')
    assert.equal(services.apiErrorMessage({ response: { status: 403, data: { message: 'internal detail' } } }), 'Action réservée à l’administrateur')
  } finally {
    await vite.close()
  }
})
