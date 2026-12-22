import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, SessionExpired, ORIGIN } from '../src/transport.js';
import { sessionData } from './fake-backend.js';

const respond = (status, json, setCookie = []) => ({ status, json: async () => json, headers: { getSetCookie: () => setCookie } });

test('connect sends the cookie only to the fixed host and then uses the CSRF token', async () => {
  const seen = [];
  const reissued = ['xasid=new; Path=/; Secure; HttpOnly', 'gone=; Expires=Thu, 01 Jan 1970 00:00:00 GMT'];
  const fetchImpl = async (url, init) => { seen.push({ url, init }); return seen.length === 1 ? respond(200, sessionData(), reissued) : respond(200, { objects: [] }); };
  const { client, keepaliveMs, cookieHeader } = await connect('S=1; xasid=old; gone=x', fetchImpl);
  await client.addresses();
  assert.equal(keepaliveMs, 500000);
  assert.ok(seen.every((s) => s.url === `${ORIGIN}/xas/` && s.init.redirect === 'manual'));
  // Cookies the service re-issues replace the old ones; expired ones are dropped.
  assert.equal(seen[0].init.headers.Cookie, 'S=1; xasid=old; gone=x');
  assert.equal(seen[1].init.headers.Cookie, 'S=1; xasid=new');
  assert.equal(cookieHeader(), 'S=1; xasid=new');
  assert.equal(seen[0].init.headers['X-Csrf-Token'], undefined);
  assert.equal(seen[1].init.headers['X-Csrf-Token'], 'test-token');
});

test('an ended session is reported as such, whatever form it takes', async () => {
  const anonymous = { ...sessionData(), user: { attributes: { IsAnonymous: { value: true } } } };
  for (const r of [respond(401, {}), respond(302, null), respond(200, anonymous), respond(200, { ...sessionData(), objects: [] })]) {
    await assert.rejects(connect('S=1', async () => r), SessionExpired);
  }
});
