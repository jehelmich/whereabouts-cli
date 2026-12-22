#!/usr/bin/env node
// Command-line interface, built to be called by a program or an LLM agent:
// every command prints exactly one JSON document on stdout and sets an exit code.
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import * as keychain from './keychain.js';
import { connect, SessionExpired } from './transport.js';
import { toDays, toEntries, checkPlan, quartersNeeded, preflight, describeStep, PLAN_SCHEMA } from './model.js';
import { toICS } from './ics.js';

const HELP = `whereabouts: read and change WADA Athlete Center whereabouts. Output is always JSON.

  whereabouts login                    opens a window; a person logs in; the session goes to the Keychain
  whereabouts status                   is the session valid, and are writes allowed
  whereabouts logout                   remove the saved session

  whereabouts snapshot [--date D] [--days] [--out FILE]
                                       addresses, entries and issues of the quarter containing D
  whereabouts apply PLAN.json          check a plan against the account; changes nothing
  whereabouts apply PLAN.json --yes    check, then carry it out (use "-" to read the plan from stdin)
  whereabouts schema                   JSON Schema of a plan
  whereabouts export -o FILE.ics [--date D] [--force]

It cannot submit a quarter. Dates are YYYY-MM-DD.
Exit codes: 0 ok, 1 failed, 2 plan or arguments rejected, 3 not logged in.`;

const EXIT = { ok: 0, failed: 1, rejected: 2, notLoggedIn: 3 };
const emit = (doc) => console.log(JSON.stringify(doc, null, 2));
const fail = (code, message, extra = {}) => { emit({ ok: false, error: { code, message, ...extra } }); return code === 'not_logged_in' ? EXIT.notLoggedIn : code === 'failed' ? EXIT.failed : EXIT.rejected; };

async function open() {
  const saved = keychain.load();
  if (!saved) throw new SessionExpired();
  const session = await connect(saved.cookie);
  // Keep the re-issued cookies for the next run; savedAt stays the time of the login.
  keychain.save({ cookie: session.cookieHeader(), savedAt: saved.savedAt });
  return { ...session, savedAt: saved.savedAt };
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

async function snapshot(client, date, withDays) {
  const quarter = await client.quarter(date);
  const book = await client.addresses();
  const doc = {
    ok: true,
    fetchedAt: new Date().toISOString(),
    quarter: { from: isoDay(quarter.start), until: isoDay(quarter.end) },
    addresses: [...book.values()].map((a) => ({ tag: a.Tag, address: a.DisplayAddress })),
    entries: toEntries(quarter),
    issues: quarter.flags.map((f) => ({ date: String(f.DateInt), issue: f.IssueType, type: f.EventType })).sort((a, b) => a.date.localeCompare(b.date)),
  };
  if (withDays) doc.days = toDays(quarter).map(({ startUtc, minutes, ...d }) => d);
  return doc;
}

async function apply(planText, execute) {
  let plan;
  try { plan = JSON.parse(planText); } catch (e) { return fail('invalid_plan', `The plan is not valid JSON: ${e.message}`); }
  const { steps, problems } = checkPlan(plan);
  if (problems.length) return fail('invalid_plan', 'The plan was rejected; nothing was changed.', { problems });

  const { client } = await open();
  if (client.problems.length) return fail('service_changed', 'Athlete Center has changed; writes are blocked until this tool is updated.', { problems: client.problems });
  const tags = new Set((await client.addresses()).keys());
  const days = [];
  for (const date of quartersNeeded(steps)) days.push(...toDays(await client.quarter(date)));
  const blocked = preflight(steps, tags, days);
  const report = steps.map((s, i) => ({ step: i + 1, description: describeStep(s), status: blocked[i] ? 'blocked' : 'ready', ...(blocked[i] ? { error: blocked[i] } : {}) }));
  if (blocked.some(Boolean)) { emit({ ok: false, applied: false, error: { code: 'plan_blocked', message: 'The plan does not fit the account as it is now; nothing was changed.' }, steps: report }); return EXIT.rejected; }
  if (!execute) { emit({ ok: true, applied: false, message: 'Plan is valid. Nothing was changed. Re-run with --yes to carry it out.', steps: report }); return EXIT.ok; }

  let failed = false;
  for (const [i, step] of steps.entries()) {
    if (failed) { report[i].status = 'not_attempted'; continue; }
    try {
      const result = step.action === 'add' ? await client.add(step) : await client.delete(step);
      report[i].status = 'done';
      if (result.occurrences) report[i].days = result.occurrences;
    } catch (e) {
      failed = true;
      report[i].status = 'failed';
      report[i].error = e.message;
    }
  }
  emit({ ok: !failed, applied: true, submitted: false, ...(failed ? { error: { code: 'failed', message: 'A step failed; later steps were not attempted. Take a new snapshot before retrying.' } } : {}), steps: report });
  return failed ? EXIT.failed : EXIT.ok;
}

async function main() {
  const { values: o, positionals: [cmd, file] } = parseArgs({
    allowPositionals: true,
    options: { yes: { type: 'boolean' }, days: { type: 'boolean' }, force: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, date: { type: 'string' }, out: { type: 'string' }, output: { type: 'string', short: 'o' } },
  });
  if (o.help || !cmd || cmd === 'help') { console.log(HELP); return EXIT.ok; }
  switch (cmd) {
    case 'login': {
      const { loginInWindow } = await import('./login.js');
      keychain.save({ cookie: await loginInWindow(), savedAt: new Date().toISOString() });
      emit({ ok: true, loggedIn: true });
      return EXIT.ok;
    }
    case 'logout':
      emit({ ok: true, removed: keychain.clear() });
      return EXIT.ok;
    case 'status': {
      const { client, savedAt } = await open();
      emit({ ok: true, loggedIn: true, loggedInAt: savedAt, writesAllowed: client.problems.length === 0, serviceChanges: client.problems });
      return EXIT.ok;
    }
    case 'snapshot': {
      const doc = await snapshot((await open()).client, o.date, o.days);
      if (o.out) fs.writeFileSync(o.out, JSON.stringify(doc, null, 2), { mode: 0o600 }); // owner-only: it says where you sleep
      emit(doc);
      return EXIT.ok;
    }
    case 'apply': {
      if (!file) return fail('usage', 'apply needs a plan file, or "-" to read the plan from stdin.');
      return apply(fs.readFileSync(file === '-' ? 0 : file, 'utf8'), Boolean(o.yes));
    }
    case 'schema':
      emit(PLAN_SCHEMA);
      return EXIT.ok;
    case 'export': {
      if (!o.output) return fail('usage', 'export needs -o FILE.ics');
      const days = toDays(await (await open()).client.quarter(o.date));
      fs.writeFileSync(o.output, toICS(days, new Date()), { mode: 0o600, flag: o.force ? 'w' : 'wx' }); // owner-only; no silent overwrite
      emit({ ok: true, file: o.output, events: days.length });
      return EXIT.ok;
    }
    default:
      return fail('usage', `Unknown command "${cmd}". Run: whereabouts help`);
  }
}

try {
  process.exitCode = await main();
} catch (e) {
  process.exitCode = e instanceof SessionExpired ? fail('not_logged_in', e.message) : fail(e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? 'usage' : 'failed', e.message);
}
