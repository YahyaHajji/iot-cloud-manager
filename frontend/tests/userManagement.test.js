import { test } from 'vitest';
import assert from 'node:assert/strict';
import process from 'node:process';
import { validateUserForm, isCurrentUser, canMutateUser, userErrorMessage } from '../src/utils/userValidation.js';

const form = overrides => ({ username: 'valid.user-1', password: 'abcdefghijkl', confirmPassword: 'abcdefghijkl', role: 'USER', ...overrides });

test('username follows required length and character rules', () => {
  assert.deepEqual(validateUserForm(form()), {});
  assert.ok(validateUserForm(form({ username: '' })).username);
  assert.ok(validateUserForm(form({ username: 'bad name' })).username);
  assert.ok(validateUserForm(form({ username: 'ab' })).username);
  assert.ok(validateUserForm(form({ username: 'a'.repeat(51) })).username);
  assert.ok(validateUserForm(form({ username: 'bad/name' })).username);
});

test('password enforces character, UTF-8 byte, and confirmation constraints without trimming spaces', () => {
  assert.ok(validateUserForm(form({ password: 'a'.repeat(11), confirmPassword: 'a'.repeat(11) })).password);
  assert.equal(validateUserForm(form({ password: 'a'.repeat(12), confirmPassword: 'a'.repeat(12) })).password, undefined);
  assert.equal(validateUserForm(form({ password: 'a'.repeat(72), confirmPassword: 'a'.repeat(72) })).password, undefined);
  assert.ok(validateUserForm(form({ password: 'a'.repeat(73), confirmPassword: 'a'.repeat(73) })).password);
  assert.ok(validateUserForm(form({ password: 'a'.repeat(36) + 'é'.repeat(36), confirmPassword: 'a'.repeat(36) + 'é'.repeat(36) })).password);
  assert.ok(validateUserForm(form({ password: 'abcdefghijkl', confirmPassword: 'abcdefghijkl ' })).confirmPassword);
  assert.equal(validateUserForm(form({ password: '  abcdefghij  ', confirmPassword: '  abcdefghij  ' })).password, undefined);
  assert.ok(validateUserForm(form({ role: 'ROOT' })).role);
});

test('current account guard compares the signed-in username', () => {
  assert.equal(isCurrentUser({ username: 'admin' }, { username: 'admin' }), true);
  assert.equal(isCurrentUser({ username: 'admin' }, { username: 'other' }), false);
  assert.equal(isCurrentUser({ username: 'admin' }, null), false);
});

test('only administrators can mutate accounts and the current account cannot be removed or weakened', () => {
  const admin = { username: 'admin', role: 'ADMIN' };
  const self = { username: 'admin' };
  const other = { username: 'someone-else' };
  assert.equal(canMutateUser({ role: 'USER', username: 'reader' }, other, 'delete'), false);
  assert.equal(canMutateUser(admin, self, 'delete'), false);
  assert.equal(canMutateUser(admin, self, 'enabled', false), false);
  assert.equal(canMutateUser(admin, self, 'role', 'USER'), false);
  assert.equal(canMutateUser(admin, self, 'role', 'ADMIN'), true);
  assert.equal(canMutateUser(admin, self, 'enabled', true), true);
  assert.equal(canMutateUser(admin, other, 'delete'), true);
});

test('user API errors are mapped to French messages without exposing server details', () => {
  assert.match(userErrorMessage({ response: { status: 400 } }), /invalides/);
  assert.match(userErrorMessage({ response: { status: 401 } }), /session a expiré/);
  assert.equal(userErrorMessage({ response: { status: 403, data: { message: 'stack secret' } } }), 'Action réservée à l’administrateur');
  assert.match(userErrorMessage({ response: { status: 404 } }), /introuvable/);
  assert.equal(userErrorMessage({ response: { status: 409 } }), 'Ce nom d’utilisateur est déjà utilisé.');
  assert.equal(userErrorMessage({ response: { status: 500, data: { message: 'database password' } } }), 'Une erreur serveur empêche cette opération. Réessayez plus tard.');
  assert.match(userErrorMessage({ code: 'ECONNABORTED' }), /temps/);
  assert.match(userErrorMessage(new Error('offline')), /connexion/);
});

test('Mock user CRUD stores no passwords and never calls the real API', async () => {
  const previous = process.env.VITE_DATA_MODE;
  process.env.VITE_DATA_MODE = 'mock';
  const vite = await (await import('vite')).createServer({ mode: 'mock', logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { usersService, api } = await vite.ssrLoadModule('/src/servicesLayer.js');
    const calls = [];
    api.defaults.adapter = async config => { calls.push(config.url); throw new Error('Unexpected API call'); };
    const initial = await usersService.list();
    assert.ok(initial.some(user => user.role === 'ADMIN'));
    assert.ok(initial.some(user => user.role === 'USER' && user.enabled));
    assert.ok(initial.some(user => user.role === 'USER' && !user.enabled));
    await assert.rejects(usersService.setEnabled(initial.find(user => user.role === 'ADMIN').id, false), error => error.status === 400);
    const created = await usersService.create({ username: 'crud-temp-user', password: 'not-stored-secret', role: 'USER' });
    assert.equal(Object.hasOwn(created, 'password'), false);
    assert.equal((await usersService.list()).length, initial.length + 1);
    assert.equal((await usersService.setRole(created.id, 'ADMIN')).role, 'ADMIN');
    assert.equal((await usersService.setEnabled(created.id, false)).enabled, false);
    await usersService.remove(created.id);
    assert.equal((await usersService.list()).length, initial.length);
    await assert.rejects(usersService.setRole('missing-user', 'USER'), error => error.status === 404);
    assert.deepEqual(calls, []);
  } finally {
    await vite.close();
    if (previous === undefined) delete process.env.VITE_DATA_MODE; else process.env.VITE_DATA_MODE = previous;
  }
});

test('API user operations use the documented methods, routes, and minimal payloads', async () => {
  const previous = process.env.VITE_DATA_MODE;
  process.env.VITE_DATA_MODE = 'api';
  const vite = await (await import('vite')).createServer({ mode: 'api', logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
  try {
    const { usersService, api } = await vite.ssrLoadModule('/src/servicesLayer.js');
    const calls = [];
    api.defaults.adapter = async config => {
      const call = { method: config.method.toUpperCase(), url: config.url, data: config.data };
      calls.push(call);
      const data = config.url === '/api/users' && config.method === 'get'
        ? [{ id: 4, username: 'reader', role: 'USER', enabled: true, createdAt: '2026-01-01', password: 'must-not-pass' }]
        : config.url === '/api/users' ? { id: 5, username: 'new-user', role: 'USER', enabled: true, createdAt: '2026-01-02', password: 'must-not-pass' }
          : { id: 5, username: 'new-user', role: 'ADMIN', enabled: false, createdAt: '2026-01-02' };
      return { data, status: 200, statusText: 'OK', headers: {}, config };
    };
    const listed = await usersService.list();
    assert.equal(Object.hasOwn(listed[0], 'password'), false);
    await usersService.create({ username: 'new-user', password: 'temporary-password', role: 'USER' });
    await usersService.setRole(5, 'ADMIN');
    await usersService.setEnabled(5, false);
    await usersService.remove(5);
    assert.deepEqual(calls.map(({ method, url }) => [method, url]), [['GET','/api/users'],['POST','/api/users'],['PATCH','/api/users/5/role'],['PATCH','/api/users/5/enabled'],['DELETE','/api/users/5']]);
    assert.deepEqual(JSON.parse(calls[1].data), { username: 'new-user', password: 'temporary-password', role: 'USER' });
    assert.deepEqual(JSON.parse(calls[2].data), { role: 'ADMIN' });
    assert.deepEqual(JSON.parse(calls[3].data), { enabled: false });
    assert.equal(Object.hasOwn(calls[1], 'passwordConfirmation'), false);
  } finally {
    await vite.close();
    if (previous === undefined) delete process.env.VITE_DATA_MODE; else process.env.VITE_DATA_MODE = previous;
  }
});
