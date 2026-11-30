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
const { User, HappyBite, Content } = require('../dist/models');
const { AdminAssistantTurn } = require('../dist/models/AdminAssistantTurn');
const { navigationReply, adminPages } = require('../dist/services/adminNavigation');
const { networkReportReply } = require('../dist/services/assistantNetworkReport');
const { starterReportId, panelReport } = require('../dist/services/adminAssistantReports');
const { modes, answerPanel, panelEvidence } = require('../dist/services/adminAssistant');
const { errorHandler } = require('../dist/middleware/errorHandler');
const router = require('../dist/routes/adminAssistantRoutes').default;

const generated = text => Response.json({ message: { content: [{ type: 'text', text }] } });
test('customer reports recognize the requested fields and retain the cohort for a follow-up', () => {
  const ip = networkReportReply('what  are  the ip details of 6 customers', []);
  assert.deepEqual(ip.networkReport, { scope: 'customers', limit: 6, ip: true, location: false });
  assert.deepEqual(networkReportReply('check the ip details and the location data of the 6 customers', []).networkReport,
    { scope: 'customers', limit: 6, ip: true, location: true });
  assert.deepEqual(networkReportReply('and their locations?', [{ question: 'Show IPs for six blocked customers' }]).networkReport,
    { scope: 'blocked', limit: 6, ip: false, location: true });
  assert.equal(networkReportReply('their IPs?', [{ question: 'Give me the total', answer: 'There are 6 customers in the user security and deletion queue.' }]).networkReport.scope, 'customers');
  assert.equal(networkReportReply('Where are the customers in the deletion queue?', []).networkReport.scope, 'deletions');
  assert.equal(networkReportReply('Check the IP of customer', []).networkReport, undefined);
  assert.equal(networkReportReply('What is the IP of an outside website?', []), undefined);
});
function fakeKey(t) {
  const old = process.env.COHERE_API_KEY;
  process.env.COHERE_API_KEY = 'fixture';
  t.after(() => { if (old === undefined) delete process.env.COHERE_API_KEY; else process.env.COHERE_API_KEY = old; });
}

test('explicit panel navigation opens a registered view and informational questions stay in chat', () => {
  for (const page of adminPages) {
    const reply = navigationReply('Can you open the ' + page.label + ' tab?');
    assert.equal(reply?.navigation.href, page.href, page.label);
    assert.equal(reply.navigation.automatic, true);
  }
  assert.equal(navigationReply('  can you open the dashboard tab  ').navigation.href, '/admin/dashboard');
  assert.equal(navigationReply('Take me to the database please').navigation.href, '/admin/system-status?tab=database');
  assert.equal(navigationReply('Where can I find subscriptions?').navigation.automatic, false);
  assert.match(navigationReply('Which tabs can you open?').answer, /Dashboard/);
  assert.match(navigationReply('Where am I?', '/admin/google-play?tab=subscriptions').answer, /Subscription plans/);
  assert.equal(navigationReply('What can you do?').navigation, undefined);
  for (const text of ['Do not open the dashboard', 'What is on the dashboard?', 'open https://example.org', 'open the dashboard and delete users']) {
    assert.equal(navigationReply(text), undefined);
  }
});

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

async function connectTestDatabase(t) {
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
}

async function assistantClient(t) {
  const api = express(); api.use(express.json()); api.use('/admin/assistant', router); api.use(errorHandler);
  const server = api.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const http = globalThis.fetch;
  return function call(path, admin, body, method = body === undefined ? 'GET' : 'POST') {
    const form = body instanceof FormData;
    return http('http://127.0.0.1:' + server.address().port + '/admin/assistant' + path, {
      method,
      headers: { ...(admin && { Authorization: 'Bearer ' + jwt.sign({ id: admin.id }, env.JWT_SECRET) }), ...(!form && { 'Content-Type': 'application/json' }) },
      body: form ? body : JSON.stringify(body),
    });
  }
}

test('admin requests persist private history, apply only the saved edit, and send actual thumbnail bytes', {
  skip: !process.env.HAPPINOTES_TEST_MONGOD && 'Requires a disposable local mongod',
}, async t => {
  fakeKey(t);
  await connectTestDatabase(t);
  const [first, second, customer] = await Promise.all(['admin', 'admin', 'user'].map((role, i) =>
    User.create({ role, name: 'Test ' + i, password: 'test-value', email: i + '@example.invalid' })));
  const bite = await HappyBite.create({ title: 'Dawn', description: 'Old text', thumbnailUrl: '/cover.jpg', audioUrl: '/audio.mp3', category: 'Calm' });
  const call = await assistantClient(t);
  let calls = 0;
  let lastContext;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls++;
    assert.equal(url, 'https://api.cohere.com/v2/chat');
    const { messages } = JSON.parse(opts.body);
    if (Array.isArray(messages[1].content)) {
      assert.match(messages[1].content[1].image_url.url, /^data:image\/jpeg;base64,\/9j\//);
      return generated('A yellow circle on a green cover.');
    }
    if (messages[0].content.startsWith('Check a draft')) return generated('YES');
    const { evidence, history } = JSON.parse(messages[1].content);
    lastContext = history;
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
  const beforeNavigation = calls;
  const command = { mode: 'ask', question: 'can you open the dashboard tab', requestId: randomUUID() };
  const nav = (await (await call('/chat', first, command)).json()).turn;
  assert.deepEqual(nav.navigation, { label: 'Dashboard', href: '/admin/dashboard', automatic: true });
  assert.equal((await (await call('/chat', first, command)).json()).turn._id, nav._id);
  assert.equal((await (await call('/history', first)).json()).turns.at(-1).navigation.href, '/admin/dashboard');
  assert.equal(calls, beforeNavigation);

  const path = '/history/' + turn._id;
  const original = (await (await call('/history', first)).json()).turns.find(item => item._id === turn._id);
  const change = { question: 'Open system status', updatedAt: original.updatedAt };
  assert.equal((await call(path, second, change, 'PATCH')).status, 404);
  assert.equal((await call(path, second, undefined, 'DELETE')).status, 404);
  const updated = (await (await call(path, first, change, 'PATCH')).json()).turn;
  assert.equal(updated._id, turn._id);
  assert.equal(updated.createdAt, turn.createdAt);
  assert.equal(updated.question, change.question);
  assert.equal(updated.navigation.href, '/admin/system-status');
  assert.equal(updated.navigation.automatic, false);
  assert.equal(updated.proposal, undefined);
  assert.equal((await call(path, first, change, 'PATCH')).status, 409);
  assert.equal((await call(path, first, undefined, 'DELETE')).status, 204);
  assert.equal((await call(path, first, change, 'PATCH')).status, 404);
  assert.equal((await HappyBite.findById(bite.id)).description, 'Concurrent edit');

  const fixture = { mode: 'ask', question: 'Archive', answer: 'Indexed [C++]' };
  await AdminAssistantTurn.insertMany(Array.from({ length: 35 }, (_, i) => ({
    ...fixture, owner: first._id, requestId: randomUUID(), question: i === 0 ? 'Earliest archive' : fixture.question,
  })));
  const archiveId = mongoose.Types.ObjectId.createFromTime(Math.floor(Date.now() / 1000) - 60);
  await AdminAssistantTurn.create({ ...fixture, _id: archiveId, owner: second._id, requestId: randomUUID() });
  const search = '/history?q=' + encodeURIComponent('[c++]');
  const matches = await (await call(search, first)).json();
  assert.equal(matches.turns.length, 30);
  assert.equal(matches.hasMore, true);
  const older = await (await call(search + '&before=' + matches.turns[0]._id, first)).json();
  assert.equal(older.turns.length, 5);
  assert.equal(older.hasMore, false);
  assert.equal((await (await call('/history?q=earliest', first)).json()).turns.length, 1);
  assert.equal((await (await call('/history?q=.*', first)).json()).turns.length, 0);
  assert.equal((await call('/history', customer, undefined, 'DELETE')).status, 403);
  assert.equal((await call('/history', first, undefined, 'DELETE')).status, 204);
  assert.equal((await (await call('/history', first)).json()).turns.length, 0);
  assert.equal((await (await call('/history', second)).json()).turns.length, 1);

  const modeList = await (await call('/modes', second)).json();
  assert.deepEqual(Object.keys(modeList), ['modes']);
  assert.ok(modeList.modes.some(item => item.id === 'manage'));
  const context = [{ question: 'Which bite?', answer: 'Dawn.' }];
  const quick = { question: 'Edit the description of Dawn', mode: 'manage', context };
  assert.equal((await call('/quick-chat', customer, quick)).status, 403);
  assert.equal((await call('/quick-chat', second, { ...quick, context: [{ answer: 123 }] })).status, 400);
  const quickTurn = (await (await call('/quick-chat', second, quick)).json()).turn;
  assert.deepEqual(lastContext, context);
  assert.equal(quickTurn.proposal.before, 'Concurrent edit');
  assert.equal((await call('/quick-chat/apply', first, { approval: quickTurn.approval })).status, 400);
  assert.equal((await call('/quick-chat/apply', second, { proposal: quickTurn.proposal })).status, 400);
  assert.equal((await HappyBite.findById(bite.id)).description, 'Concurrent edit');
  assert.equal((await call('/quick-chat/apply', second, { approval: quickTurn.approval })).status, 200);
  assert.equal((await HappyBite.findById(bite.id)).description, 'New description');
  const quickNav = (await (await call('/quick-chat', second, command)).json()).turn;
  assert.deepEqual(quickNav.navigation, nav.navigation);
  const saved = await (await call('/history', second)).json();
  assert.deepEqual(saved.turns.map(row => row.question), [fixture.question]);
  const beforeReport = calls;
  const counts = await panelEvidence('security', 'How many customers are there?');
  assert.deepEqual(counts.accounts, { label: 'User Security', data: { totalCustomerAccounts: 1, currentlyBlockedCustomerAccounts: 0 } });
  assert.deepEqual(counts.deletions, { label: 'Deletion requests', data: { activeDeletionRequests: 0 } });
  const question = 'Check the IP details and the location data of the 6 customers';
  const report = (await (await call('/chat', second, { question, mode: 'ask', requestId: randomUUID() })).json()).turn;
  assert.equal(report.networkReport.limit, 6);
  assert.deepEqual(report.sources, ['User Security']);
  const miniReport = (await (await call('/quick-chat', second, { question, mode: 'security' })).json()).turn;
  assert.deepEqual(miniReport.networkReport, report.networkReport);
  assert.equal(calls, beforeReport);
  assert.deepEqual((await (await call('/history', second)).json()).turns.at(-1).networkReport, report.networkReport);
});

test('catalog shortcuts accept common phrasing and preserve filters and edits', () => {
  for (const mode of modes) assert.equal(starterReportId(mode.prompt), mode.id);
  assert.equal(starterReportId('  Please LIST the recently updated Happy Bites!  '), 'bites');
  assert.equal(starterReportId('Summarise our Lifebook catalogue.'), 'books');
  assert.equal(starterReportId('Show drafts for review'), 'drafts');
  assert.equal(starterReportId('Which items are currently featured?'), 'featured');
  for (const text of ['Which Happy Bites were recently updated in Hindi?', 'List drafts for review from last Tuesday',
    'Remove all featured content', 'Summarize the Life Book catalog and delete the drafts']) assert.equal(starterReportId(text), undefined);
});

test('panel reports cover empty and populated catalogs and survive provider failures in both chats', {
  skip: !process.env.HAPPINOTES_TEST_MONGOD && 'Requires a disposable local mongod',
}, async t => {
  await connectTestDatabase(t);
  const call = await assistantClient(t);
  fakeKey(t);
  let provider = 'down', calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (provider === 'rejected') return generated(JSON.stringify({ answer: 'Invented record', sources: ['absent'] }));
    if (provider === 'malformed') return new Response('<html>');
    return new Response(null, { status: 503 });
  });
  for (const mode of modes) {
    const result = await panelReport(mode.id);
    assert.ok(result.answer.trim() && result.sources.length, mode.id);
  }
  const requests = [
    ['Which Happy Bites were recently updated?', /no Happy Bites/i],
    ['Which drafts should I review next?', /no draft/i],
    ['Which content is currently featured?', /no content/i],
    ['Summarize the Life Book catalog.', /no Life Books/i],
  ];
  const admin = await User.create({ role: 'admin', name: 'QA', email: 'qa-catalog@example.invalid', password: 'fixture-only' });
  async function chat(question, mini = false) {
    const response = await call(mini ? '/quick-chat' : '/chat', admin, { question, mode: 'security', requestId: randomUUID() });
    assert.equal(response.status, 200);
    return (await response.json()).turn;
  }
  for (const [question, empty] of requests) assert.match((await chat(question)).answer, empty);
  const old = new Date('2020-01-01Z'), recent = new Date('2024-05-01Z');
  await HappyBite.collection.insertMany([
    { title: 'Old bite', published: true, updatedAt: old },
    { title: 'New bite', published: false, updatedAt: recent },
    { title: 'Legacy bite' },
  ]);
  await Content.collection.insertMany([
    { title: 'First book', contentType: 'lifebook', status: 'draft', language: 'Tamil', type: 'free', updatedAt: old },
    { title: 'Featured book', contentType: 'lifebook', status: 'live', language: 'Hindi', type: 'premium', featured: true, createdAt: recent },
    { title: 'Featured note', contentType: 'note', status: 'live', featured: true, createdAt: old },
    { title: 'Upcoming title', contentType: 'lifebook', status: 'coming_soon' },
  ]);
  const [bites, drafts, featured, books] = await Promise.all(requests.map(([question]) => chat(question, true)));
  assert.match(bites.answer, /New bite.*Draft.*2024-05-01[^]*Old bite.*Published[^]*Legacy bite.*Update date unavailable/);
  assert.match(drafts.answer, /New bite[^]*First book[^]*Legacy bite/);
  assert.doesNotMatch(drafts.answer, /Old bite|Upcoming title|Featured book/);
  assert.match(featured.answer, /Featured book[^]*Featured note/);
  assert.doesNotMatch(featured.answer, /First book/);
  assert.match(books.answer, /3 Life Books/);
  for (const expected of ['1 coming soon', '1 draft', '1 live', '1 premium', '1 free', '1 unspecified', '1 Hindi', '1 Tamil']) assert.ok(books.answer.includes(expected), expected);
  assert.equal(calls, 0);

  const specific = 'Which Happy Bites were recently updated in Hindi?';
  for (provider of ['down', 'rejected', 'malformed']) {
    const response = await call('/quick-chat', await User.create({ role: 'admin', name: 'QA', email: provider + '@example.invalid', password: 'fixture-only' }), { question: specific, mode: 'books' });
    assert.equal(response.status, 200);
    const { turn } = await response.json();
    assert.match(turn.answer, /general catalog report[^]*New bite/);
    assert.doesNotMatch(turn.answer, /Invented record/);
    assert.equal(turn.proposal, undefined);
  }
  assert.equal(calls, 3);
  await HappyBite.collection.insertMany(Array.from({ length: 14 }, (_, i) => ({ title: 'More ' + i, published: true, updatedAt: old })));
  const limited = await panelReport('bites');
  assert.match(limited.answer, /first 10/);
  assert.equal(limited.answer.split('\n• ').length - 1, 10);
});

test('IP analytics cover the full customer cohort and use the same records in saved and quick chat', {
  skip: !process.env.HAPPINOTES_TEST_MONGOD && 'Requires a disposable local mongod',
}, async t => {
  await connectTestDatabase(t);
  const call = await assistantClient(t);
  const { UserDevice } = require('../dist/models/UserDevice');
  const { UserNetwork } = require('../dist/models/UserNetwork');
  const { AccountDeletionRequest } = require('../dist/models/AccountDeletionRequest');
  const admin = await User.create({ role: 'admin', name: 'Admin', email: 'admin@example.invalid', password: 'fixture-only' });
  const ask = async (path, question, extras = {}) => {
    const res = await call(path, admin, { mode: 'ask', question, requestId: randomUUID(), ...extras });
    assert.equal(res.status, 200);
    return (await res.json()).turn;
  };
  t.mock.method(globalThis, 'fetch', () => assert.fail('Direct IP analytics must work without the model'));
  const question = 'can you share the analystics of the existing customers ip datas available in the User Security';
  assert.match((await ask('/quick-chat', question)).answer, /No records found for customers/);
  const customers = await User.insertMany(Array.from({ length: 9 }, (_, i) => ({
    role: 'user', name: 'Customer ' + i, email: i + '@example.invalid', password: 'fixture-only', blocked: i < 2,
    ...(i === 2 && { loginHistory: [{ publicIp: '192.0.2.4' }, { publicIp: '192.0.2.8' }, {}] }),
  })));
  const device = (user, installationId, publicIp, offset = 0) => ({ userId: user._id, installationId, publicIp, lastSeen: new Date(Date.now() - offset) });
  await UserDevice.insertMany([device(customers[0], 'old', '192.0.2.9', 60000), device(customers[0], 'new', '192.0.2.8'),
    device(customers[3], 'missing'), device(admin, 'admin', '192.0.2.11')]);
  await UserNetwork.insertMany([{ userId: customers[1]._id, publicIp: '2001:db8::5' }, { userId: customers[3]._id, publicIp: '192.0.2.7' }]);
  await AccountDeletionRequest.create({ userId: customers[1]._id, idempotencyKeyHash: 'fixture-hash', status: 'requested' });
  const full = await ask('/chat', question);
  const mini = await ask('/quick-chat', 'Give me a breakdown of public IPs in User Security', { mode: 'books' });
  assert.equal(full.answer, mini.answer);
  assert.deepEqual(full.sources, ['User Security']);
  assert.match(full.answer, /3 of 9 accounts \(33.3%\). Missing IPs · 6/);
  assert.match(full.answer, /2 from network reports, 1 from login history only/);
  assert.match(full.answer, /2 accounts with IPv4, 1 with IPv6/);
  assert.match(full.answer, /Distinct public IPs · 2. Shared by multiple accounts · 1 \(2 accounts\)/);
  assert.doesNotMatch(full.answer, /192\.0\.2\./);
  const blocked = await ask('/chat', 'How many blocked customers share an IP?');
  assert.match(blocked.answer, /2 of 2 accounts/);
  assert.match(blocked.answer, /Shared by multiple accounts · 0/);
  assert.equal((await ask('/chat', 'How many are shared?')).answer, blocked.answer);
  const queue = await ask('/quick-chat', 'IP coverage in the deletion queue');
  assert.match(queue.answer, /1 of 1 accounts/);
  assert.deepEqual(queue.sources, ['User Security', 'Deletion requests']);
  assert.equal((await ask('/quick-chat', 'and the breakdown?', { context: [{ question: queue.question, answer: queue.answer }] })).answer, queue.answer);
  const history = await (await call('/history', admin)).json();
  assert.deepEqual(history.turns.map(row => row.answer), [full.answer, blocked.answer, blocked.answer]);
});

test('named panel questions in other modes receive relevant evidence and a link when a detail is unavailable', {
  skip: !process.env.HAPPINOTES_TEST_MONGOD && 'Requires a disposable local mongod',
}, async t => {
  fakeKey(t);
  await connectTestDatabase(t);
  const call = await assistantClient(t);
  const admin = await User.create({ role: 'admin', name: 'Admin', email: 'admin@example.invalid', password: 'fixture-only' });
  let evidence;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    evidence = JSON.parse(JSON.parse(options.body).messages.at(-1).content).evidence;
    return generated(JSON.stringify({ answer: '', sources: [] }));
  });
  const response = await call('/quick-chat', admin, { mode: 'books', question: 'Why is a customer IP sometimes missing in User Security?' });
  assert.equal(response.status, 200);
  const { turn } = await response.json();
  assert.equal(evidence.customerIps.label, 'User Security');
  assert.equal(evidence.accounts.data.totalCustomerAccounts, 0);
  assert.deepEqual(turn.navigation, { label: 'User Security', href: '/admin/user-security', automatic: false });
});

test('title descriptions use the correct format, title and language and require an admin', {
  skip: !process.env.HAPPINOTES_TEST_MONGOD && 'Requires a disposable local mongod',
}, async t => {
  fakeKey(t);
  await connectTestDatabase(t);
  const call = await assistantClient(t);
  const [admin, customer] = await Promise.all(['admin', 'user'].map(role =>
    User.create({ role, name: role, email: role + '@example.invalid', password: 'fixture-only' })));
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const { messages } = JSON.parse(options.body);
    requests.push(messages);
    return generated('A quiet moment to notice the world around you.');
  });
  const endpoint = '/title-description';
  const body = { kind: 'bite', title: '  A Quiet Moment  ', language: 'English' };
  assert.equal((await call(endpoint, customer, body)).status, 403);
  for (const invalid of [{ ...body, title: '  ' }, { ...body, title: 'a'.repeat(161) }, { ...body, kind: 'other' }]) {
    assert.equal((await call(endpoint, admin, invalid)).status, 400);
  }
  for (const [kind, format] of [['bite', 'Happy Bite'], ['lifebook', 'Life Book']]) {
    const response = await call(endpoint, admin, { ...body, kind });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { description: 'A quiet moment to notice the world around you.' });
    const [system, user] = requests.at(-1);
    assert.ok(system.content.includes(format));
    assert.deepEqual(JSON.parse(user.content), { title: 'A Quiet Moment', language: 'English' });
  }
  assert.equal(requests.length, 2);
  assert.equal(await AdminAssistantTurn.countDocuments(), 0);
});
