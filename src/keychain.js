// Stores the session cookie in the macOS login Keychain (encrypted at rest, unlocked with your login).
// Only the Athlete Center session cookie is stored: never a password or an authenticator code.

import { spawnSync } from 'node:child_process';

const SERVICE = 'whereabouts-cli';
const ACCOUNT = 'athlete-center-session';
const SECURITY = '/usr/bin/security';

function assertMac() {
  if (process.platform !== 'darwin') throw new Error('Session storage currently supports the macOS Keychain only.');
}

/** @param {{cookie: string, savedAt: string}} session */
export function save(session, service = SERVICE) {
  assertMac();
  // Base64 keeps the value free of quotes and spaces. It goes in on stdin (-i), not on the
  // command line, so it never shows up in the process list.
  const value = Buffer.from(JSON.stringify(session)).toString('base64');
  const r = spawnSync(SECURITY, ['-i'], { input: `add-generic-password -U -s ${service} -a ${ACCOUNT} -w ${value}\n`, encoding: 'utf8' });
  if (r.status !== 0 || /error|failed/i.test(r.stderr ?? '')) throw new Error(`Could not save the session to the Keychain: ${(r.stderr || '').trim()}`);
}

/** @returns {{cookie: string, savedAt: string} | null} */
export function load(service = SERVICE) {
  assertMac();
  const r = spawnSync(SECURITY, ['find-generic-password', '-s', service, '-a', ACCOUNT, '-w'], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  try { return JSON.parse(Buffer.from(r.stdout.trim(), 'base64').toString('utf8')); } catch { return null; }
}

/** @returns {boolean} whether something was removed */
export function clear(service = SERVICE) {
  assertMac();
  return spawnSync(SECURITY, ['delete-generic-password', '-s', service, '-a', ACCOUNT], { encoding: 'utf8' }).status === 0;
}
