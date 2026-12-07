import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/nuance-token.js';
import { COOKIE, issueSession } from '../lib/session.js';

process.env.STUDIO_PASSWORD = 'test-only';
process.env.STUDIO_SESSION_SECRET = 'test-secret-not-a-production-key';
process.env.NUANCE_API_KEY = 'nk_test_only';
const headers = { host: 'studio.example', origin: 'https://www.solvedmedia.xyz', cookie: COOKIE + '=' + issueSession() };
async function run(overrides = {}) {
  const res = { headers: {}, code: 200, setHeader(k,v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await handler({ method: 'POST', headers, ...overrides }, res);
  return res;
}

test('rejects methods, cross-origin requests and unauthenticated callers before contacting Nuance', async () => {
  const original = global.fetch;
  global.fetch = () => { throw new Error('Must not call upstream'); };
  try {
    assert.equal((await run({ method: 'GET' })).code, 405);
    assert.equal((await run({ headers: { ...headers, origin: 'https://evil.example' } })).code, 403);
    assert.equal((await run({ headers: { ...headers, cookie: '' } })).code, 401);
  } finally { global.fetch = original; }
});

test('exchanges server key for a session token with a server-derived user ID', async () => {
  const original = global.fetch;
  global.fetch = async (url, opts) => {
    assert.equal(url, 'https://api.nuancelabs.ai/session-tokens');
    assert.equal(opts.headers.Authorization, 'Bearer nk_test_only');
    assert.deepEqual(JSON.parse(opts.body), { end_user_id: 'solved:legacy-studio' });
    return new Response(JSON.stringify({ token: 'st_test', expires_at: '2030-01-01', secret: 'must-not-leak' }), { status: 201 });
  };
  try {
    const res = await run({ body: { end_user_id: 'attacker' } });
    assert.equal(res.code, 200);
    assert.deepEqual(res.body, { token: 'st_test', expires_at: '2030-01-01' });
    assert.match(res.headers['Cache-Control'], /no-store/);
  } finally { global.fetch = original; }
});

test('upstream errors and malformed responses do not expose secrets', async () => {
  const original = global.fetch;
  try {
    global.fetch = async () => new Response('nk_do_not_expose', { status: 401 });
    let res = await run();
    assert.equal(res.code, 502);
    assert.doesNotMatch(JSON.stringify(res.body), /nk_/);
    global.fetch = async () => new Response(JSON.stringify({ token: 'nk_bad_token' }), { status: 201 });
    res = await run();
    assert.equal(res.code, 502);
    assert.doesNotMatch(JSON.stringify(res.body), /nk_/);
    global.fetch = async () => new Response('limit', { status: 429 });
    assert.equal((await run()).code, 429);
  } finally { global.fetch = original; }
});
