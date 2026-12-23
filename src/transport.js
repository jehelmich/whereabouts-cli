// Talks to Athlete Center over HTTPS from Node. No browser is involved here.
// The host is fixed on purpose: the session cookie is never sent anywhere else.

import { Client } from './client.js';

export const ORIGIN = 'https://actr.wada-ama.org';
const REQUEST_TIMEOUT_MS = 30000;

export class SessionExpired extends Error {
  constructor() { super('Not logged in (the session has ended). Run: whereabouts login'); this.code = 'not_logged_in'; }
}

/**
 * Open a session from stored cookies.
 * @param {string} cookieHeader "name=value; name=value" for ORIGIN
 * @param {typeof fetch} [fetchImpl] replaceable for tests
 * @returns {Promise<{client: Client, cookieHeader: () => string}>} cookieHeader gives the cookies as they are now
 */
export async function connect(cookieHeader, fetchImpl = fetch) {
  let token;
  // The service re-issues some cookies on every start-up call and rejects later calls (status 560)
  // unless they carry the new values, so cookies are tracked the way a browser would.
  const jar = new Map(cookieHeader.split('; ').filter(Boolean).map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]));
  const currentCookies = () => [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
  const post = async (body) => {
    const headers = { 'Content-Type': 'application/json', Cookie: currentCookies() };
    if (token) headers['X-Csrf-Token'] = token;
    // redirect: 'manual' so an expired session (redirect to the login host) never carries the cookie along.
    const res = await fetchImpl(`${ORIGIN}/xas/`, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400)) throw new SessionExpired();
    for (const line of res.headers?.getSetCookie?.() ?? []) {
      const pair = line.split(';')[0];
      const name = pair.slice(0, pair.indexOf('='));
      const value = pair.slice(pair.indexOf('=') + 1);
      if (value === '') jar.delete(name); else jar.set(name, value);
    }
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  };

  // The same start-up call the website makes; it returns the CSRF token and the logged-in athlete.
  const { status, json: data } = await post({
    action: 'get_session_data',
    params: {
      hybrid: false, offline: false, referrer: null, profile: '', version: 2,
      timezoneoffset: new Date().getTimezoneOffset(),
      timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone,
      preferredLanguages: ['en'],
    },
  });
  const athlete = data?.objects?.find((o) => o.objectType === 'Athlete.Athlete');
  if (status !== 200 || !data?.csrftoken || !athlete || data.user?.attributes?.IsAnonymous?.value !== false) throw new SessionExpired();
  token = data.csrftoken;
  return { client: new Client(post, athlete.guid, data), cookieHeader: currentCookies };
}
