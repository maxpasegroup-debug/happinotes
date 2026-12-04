const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createServer } = require('node:net');
const { spawn } = require('node:child_process');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');

const mongod = process.env.HAPPINOTES_TEST_MONGOD;

async function client(t) {
  // Only fixture credentials may be used, including when a developer has configured local secret files.
  const originalEnv = process.env;
  process.env = Object.assign(Object.create(originalEnv), {
    NODE_ENV: 'test', JWT_SECRET: 'fixture-admin-credential-session-key',
    ADMIN_CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    ADMIN_GITHUB_TOKEN: 'disposable-github-fixture',
    ADMIN_CREDENTIAL_ENCRYPTION_KEY_FILE: '', ADMIN_GITHUB_TOKEN_FILE: '',
  });
  t.after(() => { process.env = originalEnv; });
  t.mock.method(require('dotenv'), 'config', () => ({ parsed: {} }));
  const { env } = require('../dist/config/env');
  const app = express();
  app.use(express.json());
  app.use('/admin/credentials', require('../dist/routes/adminCredentialRoutes').default);
  app.use(require('../dist/middleware/errorHandler').errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = 'http://127.0.0.1:' + server.address().port + '/admin/credentials';
  return async (id, path = '', method = 'GET', body) => {
    const headers = { 'Content-Type': 'application/json' };
    if (id) headers.Authorization = 'Bearer ' + jwt.sign({ id: String(id) }, env.JWT_SECRET);
    const response = await fetch(base + path, { method, headers, body: JSON.stringify(body) });
    assert.match(response.headers.get('cache-control') || '', /no-store/i);
    return { status: response.status, body: await response.json() };
  };
}

async function startDatabase(t) {
  const dir = await mkdtemp(join(tmpdir(), 'hn-admin-credentials-'));
  const finder = createServer().listen(0, '127.0.0.1');
  await once(finder, 'listening');
  const port = finder.address().port;
  await new Promise(resolve => finder.close(resolve));
  const db = spawn(mongod, ['--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', String(port), '--logpath', join(dir, 'mongo.log')]);
  const stopped = once(db, 'exit');
  t.after(async () => {
    await mongoose.disconnect();
    if (db.exitCode === null) { db.kill(); await stopped; }
    await rm(dir, { recursive: true, force: true });
  });
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/credentialtest');
}

test('built-in GitHub copy is admin-only, uncached, and supports a server-side token file', async t => {
  const call = await client(t);
  const { User } = require('../dist/models/User');
  const { AccountDeletionRequest } = require('../dist/models/AccountDeletionRequest');
  const admin = new mongoose.Types.ObjectId();
  t.mock.method(User, 'findById', async () => ({ _id: admin, role: 'admin' }));
  t.mock.method(AccountDeletionRequest, 'exists', async () => null);

  assert.equal((await call(null, '/github/copy', 'POST')).status, 401);
  assert.deepEqual(await call(admin, '/github/copy', 'POST'), { status: 200, body: { value: 'disposable-github-fixture' } });
  const dir = await mkdtemp(join(tmpdir(), 'hn-credential-file-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'token');
  await writeFile(file, 'disposable-file-token\n', { mode: 0o600 });
  process.env.ADMIN_GITHUB_TOKEN = '';
  process.env.ADMIN_GITHUB_TOKEN_FILE = file;
  assert.deepEqual(await call(admin, '/github/copy', 'POST'), { status: 200, body: { value: 'disposable-file-token' } });
  process.env.ADMIN_GITHUB_TOKEN_FILE = '';
  assert.equal((await call(admin, '/github/copy', 'POST')).status, 404);
});

test('names are private per admin, copies decrypt only the selected value, and persisted rows exclude plaintext', {
  skip: !mongod && 'Requires a disposable local mongod',
}, async t => {
  const call = await client(t);
  await startDatabase(t);
  const { User } = require('../dist/models/User');
  const { AdminCredential } = require('../dist/models/AdminCredential');
  await AdminCredential.init();
  const [owner, other, reader] = ['admin', 'admin', 'user'].map((role, index) => ({
    _id: new mongoose.Types.ObjectId(), role, name: 'Fixture ' + index, email: 'account' + index + '@example.invalid',
  }));
  await User.collection.insertMany([owner, other, reader]);
  const input = { name: 'Build service', value: 'only-a-disposable-build-credential' };
  const builtin = { id: 'github', name: 'GitHub' };

  for (const [path, method, body] of [['', 'GET'], ['', 'POST', input], ['/github/copy', 'POST']]) {
    assert.equal((await call(null, path, method, body)).status, 401);
    assert.equal((await call(reader._id, path, method, body)).status, 403);
  }
  assert.deepEqual((await call(owner._id)).body, { credentials: [builtin] });
  const created = await call(owner._id, '', 'POST', input);
  assert.equal(created.status, 201);
  const rendered = { id: created.body.credential.id, name: input.name };
  assert.deepEqual(created.body, { credential: rendered });
  const raw = await AdminCredential.collection.findOne({ _id: new mongoose.Types.ObjectId(rendered.id) });
  assert.ok(raw);
  assert.equal(JSON.stringify(raw).includes(input.value), false);
  assert.ok(raw.sealedValue);
  const copyPath = '/' + rendered.id + '/copy';
  assert.deepEqual(await call(owner._id, copyPath, 'POST'), { status: 200, body: { value: input.value } });
  const list = (await call(owner._id)).body.credentials;
  assert.deepEqual(list.find(row => row.id === rendered.id), rendered);
  assert.deepEqual(list.find(row => row.id === 'github'), builtin);
  assert.deepEqual((await call(other._id)).body, { credentials: [builtin] });
  assert.equal((await call(other._id, copyPath, 'POST')).status, 404);

  assert.equal((await call(owner._id, '', 'POST', { ...input, name: input.name.toUpperCase() })).status, 409);
  assert.equal((await call(other._id, '', 'POST', input)).status, 201);
  for (const fields of [{ ...input, name: ' ' }, { ...input, value: '' }]) {
    assert.equal((await call(owner._id, '', 'POST', fields)).status, 400);
  }

  const dir = await mkdtemp(join(tmpdir(), 'hn-credential-key-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'key');
  await writeFile(file, process.env.ADMIN_CREDENTIAL_ENCRYPTION_KEY + '\n', { mode: 0o600 });
  process.env.ADMIN_CREDENTIAL_ENCRYPTION_KEY = '';
  process.env.ADMIN_CREDENTIAL_ENCRYPTION_KEY_FILE = file;
  assert.deepEqual(await call(owner._id, copyPath, 'POST'), { status: 200, body: { value: input.value } });

  process.env.ADMIN_CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  const rejected = await call(owner._id, copyPath, 'POST');
  assert.equal(rejected.status, 503);
  assert.equal(JSON.stringify(rejected.body).includes(input.value), false);
  process.env.ADMIN_CREDENTIAL_ENCRYPTION_KEY = 'incorrect-length';
  assert.equal((await call(owner._id, '', 'POST', { ...input, name: 'Invalid key' })).status, 503);
  assert.equal(await AdminCredential.countDocuments(), 2);
});
