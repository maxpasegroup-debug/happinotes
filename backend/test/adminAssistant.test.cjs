const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createServer } = require('node:net');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const express = require('express');
const jwt = require('jsonwebtoken');
const { env } = require('../dist/config/env');
const { User, HappyBite } = require('../dist/models');
const { AdminAssistantTurn } = require('../dist/models/AdminAssistantTurn');
const { answerPanel } = require('../dist/services/adminAssistant');
const { errorHandler } = require('../dist/middleware/errorHandler');
const router = require('../dist/routes/adminAssistantRoutes').default;

const generated = text => Response.json({ message: { content: [{ type: 'text', text }] } });
function fakeKey(t) {
  const old = process.env.COHERE_API_KEY;
  process.env.COHERE_API_KEY = 'fixture';
  t.after(() => { if (old === undefined) delete process.env.COHERE_API_KEY; else process.env.COHERE_API_KEY = old; });
}

test('unrecognized sources and unsupported replies cannot produce an answer or edit', async t => {
  fakeKey(t);
  const replies = [
    JSON.stringify({ answer: 'Unsupported claim', sources: ['invented'] }),
    JSON.stringify({ answer: 'Outside trivia', sources: ['accounts'] }), 'NO',
  ];
  t.mock.method(globalThis, 'fetch', async () => generated(replies.shift()));
  for (let n = 0; n < 2; n++) {
    const reply = await answerPanel('question', 'ask', { accounts: { label: 'Accounts', data: { count: 2 } } }, []);
    assert.deepEqual(reply.sources, []);
    assert.equal(reply.proposal, undefined);
    assert.match(reply.answer, /panel records/);
  }
  assert.equal(replies.length, 0);
});

test('a connection timeout can be retried before the provider receives a request', async t => {
  fakeKey(t);
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++attempts === 1) throw new TypeError('connect timeout', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
    if (attempts === 2) return generated(JSON.stringify({ answer: 'Two accounts.', sources: ['accounts'] }));
    return generated('YES');
  });
  const reply = await answerPanel('How many accounts?', 'security', { accounts: { label: 'Accounts', data: { count: 2 } } }, []);
  assert.equal(attempts, 3);
  assert.equal(reply.answer, 'Two accounts.');
});

test('admin requests persist private history, apply only the saved edit, and send actual thumbnail bytes', {
  skip: !process.env.HAPPINOTES_TEST_MONGOD && 'Requires a disposable local mongod',
}, async t => {
  fakeKey(t);
  const dir = await mkdtemp(join(tmpdir(), 'hn-assistant-test-'));
  const finder = createServer().listen(0, '127.0.0.1');
  await once(finder, 'listening');
  const port = finder.address().port;
  await new Promise(resolve => finder.close(resolve));
  const mongo = spawn(process.env.HAPPINOTES_TEST_MONGOD, ['--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', String(port), '--logpath', join(dir, 'mongo.log')]);
  const stopped = once(mongo, 'exit');
  t.after(async () => {
    await mongoose.disconnect();
    if (mongo.exitCode === null) { mongo.kill(); await stopped; }
    await rm(dir, { recursive: true, force: true });
  });
  await mongoose.connect('mongodb://127.0.0.1:' + port + '/assistant');
  await AdminAssistantTurn.init();
  const [first, second, customer] = await Promise.all(['admin', 'admin', 'user'].map((role, i) =>
    User.create({ role, name: 'Test ' + i, password: 'test-value', email: i + '@example.invalid' })));
  const bite = await HappyBite.create({ title: 'Dawn', description: 'Old text', thumbnailUrl: '/cover.jpg', audioUrl: '/audio.mp3', category: 'Calm' });
  const api = express(); api.use(express.json()); api.use('/admin/assistant', router); api.use(errorHandler);
  const server = api.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const http = globalThis.fetch;
  function call(path, admin, body) {
    const form = body instanceof FormData;
    return http('http://127.0.0.1:' + server.address().port + '/admin/assistant' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(admin && { Authorization: 'Bearer ' + jwt.sign({ id: admin.id }, env.JWT_SECRET) }), ...(!form && { 'Content-Type': 'application/json' }) },
      body: form ? body : JSON.stringify(body),
    });
  }
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls++;
    assert.equal(url, 'https://api.cohere.com/v2/chat');
    const { messages } = JSON.parse(opts.body);
    if (Array.isArray(messages[1].content)) {
      assert.match(messages[1].content[1].image_url.url, /^data:image\/jpeg;base64,\/9j\//);
      return generated('A yellow circle on a green cover.');
    }
    if (messages[0].content.startsWith('Check a draft')) return generated('YES');
    const evidence = JSON.parse(messages[1].content).evidence;
    const source = Object.keys(evidence).find(key => evidence[key].data.title === 'Dawn');
    assert.ok(source);
    assert.doesNotMatch(messages[1].content, /example\.invalid|test-value/);
    return generated(JSON.stringify({ answer: '', sources: [],
      edit: { field: 'description', source, value: 'New description' } }));
  });
  assert.equal((await call('/history')).status, 401);
  assert.equal((await call('/history', customer)).status, 403);
  assert.ok((await (await call('/history', first)).json()).modes.length >= 11);
  const message = { requestId: randomUUID(), mode: 'manage', question: 'Edit the description of Dawn' };
  const { turn } = await (await call('/chat', first, message)).json();
  assert.equal(turn.proposal.before, 'Old text');
  assert.equal((await HappyBite.findById(bite.id)).description, 'Old text');
  assert.equal((await (await call('/chat', first, message)).json()).turn._id, turn._id);
  assert.equal(calls, 2);
  assert.equal((await (await call('/history', first)).json()).turns.length, 1);
  assert.deepEqual((await (await call('/history', second)).json()).turns, []);
  const apply = '/history/' + turn._id + '/apply';
  assert.equal((await call(apply, second, {})).status, 404);
  assert.equal((await call(apply, first, { after: 'Different text' })).status, 200);
  assert.equal((await HappyBite.findById(bite.id)).description, 'New description');
  assert.equal((await call(apply, first, {})).status, 200);
  await HappyBite.updateOne({ _id: bite.id }, { description: 'Third text' });
  const next = await (await call('/chat', first, { ...message, requestId: randomUUID() })).json();
  await HappyBite.updateOne({ _id: bite.id }, { description: 'Concurrent edit' });
  assert.equal((await call('/history/' + next.turn._id + '/apply', first, {})).status, 409);
  assert.equal((await HappyBite.findById(bite.id)).description, 'Concurrent edit');
  const form = new FormData();
  form.append('thumbnail', new Blob([Uint8Array.from([255, 216, 255, 217])], { type: 'image/jpeg' }), 'cover.jpg');
  assert.equal((await (await call('/thumbnail', first, form)).json()).description, 'A yellow circle on a green cover.');
  assert.equal((await call('/thumbnail', first, new FormData())).status, 400);
});
