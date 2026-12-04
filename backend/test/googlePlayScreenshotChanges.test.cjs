const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { GoogleAuth } = require('google-auth-library');
const { env } = require('../dist/config/env');
const { User } = require('../dist/models/User');
const { AccountDeletionRequest } = require('../dist/models/AccountDeletionRequest');
const { errorHandler } = require('../dist/middleware/errorHandler');
const { clearGooglePlayCache } = require('../dist/services/googlePlayConsole');
const router = require('../dist/routes/googlePlayRoutes').default;

const pkg = 'com.example.screenshots';
const phone = '/en-US/phoneScreenshots';
const originalIds = Array.from({ length: 8 }, (_, index) => String(index + 101));
// A 320 × 320 RGB PNG used to verify the multipart body reaches Google's media endpoint intact.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAUAAAAFACAIAAABC8jL9AAABQElEQVR42u3BAQEAAACCIP+vbkhAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAG8GsXwAAUHw8zUAAAAASUVORK5CYII=', 'base64');

function upload(bytes = png, type = 'image/png') {
  const data = new FormData();
  data.set('image', new Blob([bytes], { type }), 'replacement.png');
  return data;
}

async function setup(t, { language = 'en-US', device = 'phoneScreenshots', initialIds = originalIds } = {}) {
  const settings = { GOOGLE_PLAY_PACKAGE_NAMES: pkg, GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({client_email: 'test@example.com', private_key: 'test'}) };
  for (const [key, value] of Object.entries(settings)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  clearGooglePlayCache();
  t.after(clearGooglePlayCache);
  t.mock.method(GoogleAuth.prototype, 'getClient', async () => ({ getAccessToken: async () => ({ token: 'test-provider-token' }) }));
  t.mock.method(User, 'findById', async id => ({ _id: id, role: id === 'admin' ? 'admin' : 'user', blocked: false }));
  t.mock.method(AccountDeletionRequest, 'exists', async () => null);

  const app = express();
  app.use('/admin/google-play', router);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}/admin/google-play/apps`;
  const clientFetch = global.fetch;
  const state = { ids: [...initialIds], staged: null, commits: 0, uploads: 0, commitAttempts: 0, reject: null };
  const image = id => ({ id, url: 'https://example.com/' + id });
  const google = t.mock.method(global, 'fetch', async (input, options) => {
    const path = new URL(input);
    assert.equal(path.host, 'androidpublisher.googleapis.com');
    const edits = '/androidpublisher/v3/applications/' + pkg + '/edits';
    const edit = edits + '/testedit';
    const listing = edit + '/listings/' + language;
    const group = listing + '/' + device;
    const method = options.method || 'GET';
    const ok = () => new Response(null, { status: 204 });
    if (method === 'POST' && path.pathname === edits) {
      assert.equal(state.staged, null);
      state.staged = [...state.ids];
      return Response.json({ id: 'testedit' });
    }
    if (method === 'DELETE' && path.pathname === edit) {
      state.staged = null;
      return ok();
    }
    assert.ok(state.staged);
    if (method === 'GET' && path.pathname === edit + '/listings') return Response.json({ listings: [{ language }] });
    if (method === 'GET' && path.pathname.startsWith(listing + '/')) {
      return Response.json({ images: path.pathname === group ? state.staged.map(image) : [] });
    }
    if (method === 'DELETE' && path.pathname.startsWith(group + '/')) {
      const index = state.staged.indexOf(path.pathname.slice(group.length + 1));
      if (index < 0) return Response.json({}, { status: 404 });
      state.staged.splice(index, 1);
      return ok();
    }
    if (method === 'POST' && path.pathname === '/upload' + group) {
      state.uploads++;
      assert.equal(path.searchParams.get('uploadType'), 'media');
      const request = new Request(input, options);
      assert.equal(request.headers.get('content-type'), 'image/png');
      assert.deepEqual(Buffer.from(await request.arrayBuffer()), png);
      if (state.staged.length >= 8 || state.reject === 'upload') return Response.json({}, { status: 400 });
      state.staged.push('999');
      return Response.json({ image: image('999') });
    }
    if (method === 'POST' && path.pathname === edit + ':commit') {
      state.commitAttempts++;
      assert.equal(path.searchParams.get('changesInReviewBehavior'), 'ERROR_IF_IN_REVIEW');
      if (state.reject === 'inReview') {
        return Response.json({ error: { details: [{ reason: 'CHANGES_ALREADY_IN_REVIEW' }] } }, { status: 400 });
      }
      if (state.reject === 'commit') return Response.json({}, { status: 409 });
      state.commits++;
      state.ids = state.staged;
      state.staged = null;
      if (state.reject === 'lostResponse') throw new TypeError('connection lost');
      return Response.json({ id: 'testedit' });
    }
    assert.fail(`Unexpected Google request: ${method} ${path.pathname}`);
  });

  async function call(path, method = 'GET', body, role = 'admin', packageName = pkg) {
    const headers = {};
    if (role) headers.authorization = 'Bearer ' + jwt.sign({ id: role }, env.JWT_SECRET, { algorithm: 'HS256' });
    return clientFetch(`${base}/${packageName}/screenshots${path}`, { method, headers, body });
  }
  return { call, state, google };
}

test('replacing a screenshot in a full listing and deleting it refresh both cached gallery views', async t => {
  const { call, state } = await setup(t);
  async function ids(path) {
    const res = await call(path);
    assert.equal(res.status, 200);
    const result = await res.json();
    return result.groups.find(group => group.type === 'phoneScreenshots').images.map(image => image.id);
  }
  assert.deepEqual(await ids(''), originalIds);
  assert.deepEqual(await ids('?language=en-US'), originalIds);
  const replaced = await call(phone + '/103', 'PUT', upload());
  assert.equal(replaced.status, 200, await replaced.clone().text());
  assert.equal((await replaced.json()).success, true);
  const afterReplace = originalIds.filter(id => id !== '103').concat('999');
  assert.deepEqual(await ids(''), afterReplace);
  assert.deepEqual(await ids('?language=en-US'), afterReplace);
  const deleted = await call(phone + '/999', 'DELETE');
  assert.equal(deleted.status, 200, await deleted.clone().text());
  assert.equal((await deleted.json()).success, true);
  assert.deepEqual(await ids(''), afterReplace.slice(0, -1));
  assert.equal(state.commits, 2);
});

test('adding the first screenshot populates the selected language and device in the gallery', async t => {
  const language = 'fr-FR';
  const device = 'sevenInchScreenshots';
  const { call, state } = await setup(t, { language, device, initialIds: [] });
  const gallery = async () => (await call('?language=' + language)).json();
  assert.deepEqual((await gallery()).groups.find(group => group.type === device).images, []);

  const added = await call('/' + language + '/' + device, 'POST', upload());
  assert.equal(added.status, 201, await added.clone().text());
  assert.equal((await added.json()).success, true);
  const listing = await gallery();
  assert.equal(listing.language, language);
  assert.deepEqual(listing.groups.find(group => group.type === device).images.map(image => image.id), ['999']);
  assert.ok(listing.groups.filter(group => group.type !== device).every(group => group.images.length === 0));
  assert.equal(state.commits, 1);
});

test('two additions competing for the last slot keep existing screenshots in order', async t => {
  const initialIds = originalIds.slice(0, 7);
  const { call, state } = await setup(t, { device: 'tenInchScreenshots', initialIds });
  const path = '/en-US/tenInchScreenshots';
  const responses = await Promise.all([call(path, 'POST', upload()), call(path, 'POST', upload())]);
  assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
  assert.deepEqual(state.ids, [...initialIds, '999']);
  assert.equal(state.uploads, 1);
  assert.equal(state.commits, 1);
  assert.equal(state.staged, null);
});

test('adding to a removed listing language leaves all screenshots intact', async t => {
  const { call, state } = await setup(t);
  assert.equal((await call('/fr-FR/phoneScreenshots', 'POST', upload())).status, 409);
  assert.equal(state.uploads, 0);
  assert.equal(state.commits, 0);
  assert.equal(state.staged, null);
  assert.deepEqual(state.ids, originalIds);
});

test('rejected uploads and commits discard the entire edit, and stale targets never commit', async t => {
  const { call, state } = await setup(t);
  for (const rejection of ['upload', 'commit']) {
    state.reject = rejection;
    const res = await call(phone + '/101', 'PUT', upload());
    assert.ok(res.status >= 400);
    assert.deepEqual(state.ids, originalIds);
    assert.equal(state.staged, null);
  }
  assert.equal(state.uploads, 2);
  assert.equal(state.commitAttempts, 1);
  state.reject = 'inReview';
  const underReview = await call(phone + '/101', 'DELETE');
  assert.equal(underReview.status, 409);
  assert.match((await underReview.json()).message, /review/i);
  assert.deepEqual(state.ids, originalIds);
  state.reject = null;
  const res = await call(phone + '/999', 'DELETE');
  assert.ok([404, 409].includes(res.status));
  assert.equal(state.commits, 0);
  assert.equal(state.staged, null);
});

test('refresh resolves a lost commit response and a retry cannot delete a second screenshot', async t => {
  const { call, state } = await setup(t);
  await call('');
  state.reject = 'lostResponse';
  const deletion = await call(phone + '/101', 'DELETE');
  assert.ok(deletion.status >= 400);
  const refreshed = await (await call('')).json();
  const ids = refreshed.groups.find(group => group.type === 'phoneScreenshots').images.map(image => image.id);
  assert.deepEqual(ids, originalIds.slice(1));
  const retry = await call(phone + '/101', 'DELETE');
  assert.ok([404, 409].includes(retry.status));
  assert.equal(state.commits, 1);
});

test('guest, non-admin, invalid screenshot targets and malformed uploads are rejected before Google is called', async t => {
  const { call, google } = await setup(t);
  for (const [method, path] of [['DELETE', phone + '/101'], ['PUT', phone + '/101'], ['POST', phone]]) {
    assert.equal((await call(path, method, undefined, '')).status, 401);
    assert.equal((await call(path, method, undefined, 'user')).status, 403);
  }
  assert.equal((await call(phone + '/101', 'DELETE', undefined, 'admin', 'com.other.app')).status, 400);
  for (const path of ['/en-US/icon/101', '/invalid%20locale/phoneScreenshots/101']) {
    assert.equal((await call(path, 'DELETE')).status, 400);
  }
  for (const body of [undefined, upload(Buffer.from('bad bytes'))]) {
    const res = await call(phone + '/101', 'PUT', body);
    assert.ok([400, 415].includes(res.status));
  }
  assert.equal((await call(phone, 'POST')).status, 400);
  assert.equal((await call(phone, 'POST', upload(Buffer.from('bad bytes')))).status, 400);
  assert.equal((await call('/en-US/icon', 'POST', upload())).status, 400);
  const oversized = await call(phone + '/101', 'PUT', upload(Buffer.alloc(8 * 1024 * 1024 + 1)));
  assert.equal(oversized.status, 413);
  assert.equal(google.mock.callCount(), 0);
});
