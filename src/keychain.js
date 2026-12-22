// Stores the session cookie in the operating system's own credential store, encrypted at rest and
// tied to the logged-in user:
//   macOS    the login Keychain, through /usr/bin/security
//   Linux    the Secret Service (GNOME Keyring, KWallet), through secret-tool
//   Windows  a file under %LOCALAPPDATA% encrypted with the Data Protection API, through PowerShell
// Only the Athlete Center session cookie is stored: never a password or an authenticator code.
// There is deliberately no plain-file fallback; without a credential store, login fails with a reason.
//
// In every backend the value goes in on stdin, not on the command line, so it never shows up in
// the process list.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SERVICE = 'whereabouts-cli';
const ACCOUNT = 'athlete-center-session';
const run = (cmd, args, input) => spawnSync(cmd, args, { input, encoding: 'utf8' });

const mac = {
  save(value, service) {
    const r = run('/usr/bin/security', ['-i'], `add-generic-password -U -s ${service} -a ${ACCOUNT} -w ${value}\n`);
    if (r.status !== 0 || /error|failed/i.test(r.stderr ?? '')) throw new Error(`Could not save the session to the Keychain: ${(r.stderr || '').trim()}`);
  },
  load(service) {
    const r = run('/usr/bin/security', ['find-generic-password', '-s', service, '-a', ACCOUNT, '-w']);
    return r.status === 0 ? r.stdout : null;
  },
  clear: (service) => run('/usr/bin/security', ['delete-generic-password', '-s', service, '-a', ACCOUNT]).status === 0,
};

const linux = {
  save(value, service) {
    const r = run('secret-tool', ['store', '--label', service, 'service', service, 'account', ACCOUNT], value);
    if (r.error?.code === 'ENOENT') throw new Error('Could not save the session: secret-tool is not installed (Debian/Ubuntu: apt install libsecret-tools; Fedora: dnf install libsecret).');
    if (r.status !== 0) throw new Error(`Could not save the session to the keyring: ${(r.stderr || '').trim() || 'is a keyring (GNOME Keyring, KWallet) running and unlocked?'}`);
  },
  load(service) {
    const r = run('secret-tool', ['lookup', 'service', service, 'account', ACCOUNT]);
    return r.status === 0 && r.stdout ? r.stdout : null;
  },
  clear(service) {
    if (linux.load(service) === null) return false;
    return run('secret-tool', ['clear', 'service', service, 'account', ACCOUNT]).status === 0;
  },
};

// The file path reaches PowerShell through the environment, so nothing needs quoting.
const POWERSHELL = ['-NoProfile', '-NonInteractive', '-Command'];
const PROTECT = 'Add-Type -AssemblyName System.Security; $b = [Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()); [IO.File]::WriteAllBytes($env:WHEREABOUTS_FILE, [Security.Cryptography.ProtectedData]::Protect($b, $null, "CurrentUser"))';
const UNPROTECT = 'Add-Type -AssemblyName System.Security; [Console]::Out.Write([Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($env:WHEREABOUTS_FILE), $null, "CurrentUser")))';
const windows = {
  file: (service) => path.join(process.env.LOCALAPPDATA ?? path.join(process.env.USERPROFILE ?? '.', 'AppData', 'Local'), service, 'session.bin'),
  ps(script, service, input) {
    return spawnSync('powershell.exe', [...POWERSHELL, script], { input, encoding: 'utf8', env: { ...process.env, WHEREABOUTS_FILE: windows.file(service) } });
  },
  save(value, service) {
    fs.mkdirSync(path.dirname(windows.file(service)), { recursive: true });
    const r = windows.ps(PROTECT, service, value);
    if (r.status !== 0) throw new Error(`Could not save the session: ${(r.stderr || r.error?.message || '').trim()}`);
  },
  load(service) {
    if (!fs.existsSync(windows.file(service))) return null;
    const r = windows.ps(UNPROTECT, service);
    return r.status === 0 ? r.stdout : null;
  },
  clear(service) {
    if (!fs.existsSync(windows.file(service))) return false;
    fs.rmSync(windows.file(service));
    return true;
  },
};

function store() {
  const backend = { darwin: mac, linux, win32: windows }[process.platform];
  if (!backend) throw new Error(`Session storage is not supported on ${process.platform} (supported: macOS, Linux, Windows).`);
  return backend;
}

/** @param {{cookie: string, savedAt: string}} session */
export function save(session, service = SERVICE) {
  // Base64 keeps the value free of quotes, spaces and line breaks.
  store().save(Buffer.from(JSON.stringify(session)).toString('base64'), service);
}

/** @returns {{cookie: string, savedAt: string} | null} */
export function load(service = SERVICE) {
  const value = store().load(service);
  if (value === null) return null;
  try { return JSON.parse(Buffer.from(value.trim(), 'base64').toString('utf8')); } catch { return null; }
}

/** @returns {boolean} whether something was removed */
export function clear(service = SERVICE) {
  return store().clear(service);
}
