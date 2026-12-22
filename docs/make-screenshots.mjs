// Regenerates the README's terminal pictures: node docs/make-screenshots.mjs
// The output shown is produced by the tool's own code, run against the invented account in
// test/fake-backend.js. No real account is contacted and no real data appears.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Client } from '../src/client.js';
import { runPlan } from '../src/apply.js';
import { toEntries, toIssues } from '../src/model.js';
import { fakeBackend, sessionData } from '../test/fake-backend.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const backend = fakeBackend();
const client = new Client(backend.post, '1', sessionData());
const json = (doc) => JSON.stringify(doc, null, 2);
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

async function snapshot(date) { // the same document `whereabouts snapshot` prints
  const quarter = await client.quarter(date);
  const book = await client.addresses();
  return {
    ok: true, fetchedAt: '2026-12-22T11:00:00.000Z', quarter: { from: day(quarter.start), until: day(quarter.end) },
    addresses: [...book.values()].map((a) => ({ tag: a.Tag, address: a.DisplayAddress })), entries: toEntries(quarter), issues: toIssues(quarter),
  };
}

const plan = [
  { action: 'add', type: 'overnight', address: 'Home', from: '2027-01-10', until: '2027-01-12', start: '23:00', end: '05:00' },
  { action: 'add', type: 'timeslot', address: 'Home', from: '2027-01-10', until: '2027-01-12', start: '07:00', end: '08:00' },
  { action: 'add', type: 'training', address: 'Club', from: '2027-01-10', until: '2027-01-12' },
];
const wrong = [{ action: 'add', type: 'training', address: 'Clubb', from: '2027-01-10' }, { action: 'delete', type: 'overnight', name: 'Home', date: '2027-02-01', scope: 'all' }];

const shots = [
  ['1-check', 'whereabouts apply plan.json', json((await runPlan(client, plan, false)).doc)],
  ['2-apply', 'whereabouts apply plan.json --yes', json((await runPlan(client, plan, true)).doc)],
  ['3-confirm', 'whereabouts snapshot --date 2027-01-10', json(await snapshot('2027-01-10'))],
  ['4-refused', `whereabouts apply '${JSON.stringify(wrong)}' --yes`, json((await runPlan(client, wrong, true)).doc)],
];

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const colour = (s) => escape(s)
  .replace(/"(ok|applied)": (true|false)/g, (m, k, v) => `"${k}": <b class="${v}">${v}</b>`)
  .replace(/"status": "(\w+)"/g, (m, v) => `"status": <b class="${v}">"${v}"</b>`);
const page = (command, output) => `<body style="margin:0;background:#fff"><div id="t" style="width:820px;background:#16181d;color:#d7dae0;
  font:13px/1.5 ui-monospace,Menlo,monospace;padding:18px 22px;border-radius:10px;white-space:pre-wrap;word-break:break-word">
<style>.true,.done,.ready{color:#7ee787}.false,.blocked,.failed,.not_attempted{color:#ff7b72}i{color:#8b949e;font-style:normal}</style><i>$</i> <span style="color:#fff">${escape(command)}</span>
${colour(output)}</div></body>`;

const browser = await chromium.launch();
const tab = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 900, height: 600 } });
for (const [name, command, output] of shots) {
  await tab.setContent(page(command, output));
  await tab.locator('#t').screenshot({ path: path.join(here, `${name}.png`) });
}
await browser.close();
console.log(`wrote ${shots.length} pictures to docs/`);
