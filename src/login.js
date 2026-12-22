// The only part that opens a window. You log in yourself (password + authenticator code);
// this tool types nothing and reads no credentials. Once the site is open it copies the
// Athlete Center session cookie and closes the window. The browser profile is temporary
// and is discarded on close, so nothing is left on disk.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { ORIGIN, connect } from './transport.js';

const LOGIN_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Download the login browser on first use, so that installing the package is a single step.
 * Uses Playwright's own installer and its checksummed download.
 */
export function ensureBrowser(chromium, log = console.error) {
  if (fs.existsSync(chromium.executablePath())) return;
  log('First login: downloading the browser for the login window (once, about 150 MB)…');
  const cli = path.join(path.dirname(createRequire(import.meta.url).resolve('playwright/package.json')), 'cli.js');
  const r = spawnSync(process.execPath, [cli, 'install', 'chromium'], { stdio: ['ignore', 2, 2] }); // progress to stderr; stdout stays JSON
  if (r.status !== 0 || !fs.existsSync(chromium.executablePath())) throw new Error('Could not download the login browser. Run: npx playwright install chromium');
}

/** @returns {Promise<string>} cookie header for ORIGIN */
export async function loginInWindow(log = console.error) {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Error('Login needs Playwright. Run: npm install');
  }
  ensureBrowser(chromium, log);
  const browser = await chromium.launch({ headless: false, chromiumSandbox: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/index.html`, { waitUntil: 'domcontentloaded' });
    log('Log in in the window that just opened. Waiting up to 10 minutes…');
    const deadline = Date.now() + LOGIN_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await page.waitForTimeout(2000);
      if (new URL(page.url()).origin !== ORIGIN) continue;
      const cookies = await context.cookies(ORIGIN);
      const header = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
      if (!header) continue;
      // Proof of login is that the service itself accepts the cookie. Return the cookies as that call left them.
      const session = await connect(header).catch(() => null);
      if (session) return session.cookieHeader();
    }
    throw new Error('Not logged in after 10 minutes; giving up.');
  } finally {
    await browser.close();
  }
}
