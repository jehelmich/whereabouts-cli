#!/usr/bin/env node
// Command-line interface, built to be called by a program or an LLM agent:
// every command prints exactly one JSON document on stdout and sets an exit code (help and guide print text).
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import * as keychain from './keychain.js';
import { connect, SessionExpired } from './transport.js';
import { toAddresses, toDays, toEntries, toIssues, PLAN_SCHEMA } from './model.js';
import { runPlan } from './apply.js';

const HELP = `whereabouts: read and change WADA Athlete Center whereabouts. Output is always JSON.

  whereabouts login                    opens a window; a person logs in; the session goes to the system credential store
  whereabouts status                   is the session valid, and are writes allowed
  whereabouts logout                   remove the saved session

  whereabouts snapshot [--date D] [--days]
                                       addresses, entries and issues of the quarter containing D
  whereabouts snapshot --issues [--date D]
                                       only the open issues of that quarter
  whereabouts apply PLAN               check the plan, then carry it out: every step is saved to the account
  whereabouts apply PLAN --stage       preview: checks the plan can be sent and changes nothing
                                       PLAN is the JSON itself (one step or a list), a file, or "-" for stdin
  whereabouts schema                   JSON Schema of a plan
  whereabouts guide                    how to write a plan: every step and field, with examples (plain text)

It cannot submit a quarter. Dates are YYYY-MM-DD. Read `whereabouts guide` before writing a plan.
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

async function snapshot(client, date, { withDays, issuesOnly }) {
  const quarter = await client.quarter(date);
  const head = { ok: true, fetchedAt: new Date().toISOString(), quarter: { from: isoDay(quarter.start), until: isoDay(quarter.end) } };
  if (issuesOnly) return { ...head, issues: toIssues(quarter) };
  const book = await client.addresses();
  const doc = {
    ...head,
    addresses: toAddresses(book),
    entries: toEntries(quarter),
    issues: toIssues(quarter),
  };
  if (withDays) doc.days = toDays(quarter);
  return doc;
}

async function apply(planText, execute) {
  let plan;
  try { plan = JSON.parse(planText); } catch (e) { return fail('invalid_plan', `The plan is not valid JSON: ${e.message}`); }
  if (plan && typeof plan === 'object' && !Array.isArray(plan)) plan = [plan]; // a single step needs no list around it
  const { outcome, doc } = await runPlan((await open()).client, plan, execute);
  emit(doc);
  return EXIT[outcome];
}

async function main() {
  const { values: o, positionals: [cmd, file] } = parseArgs({
    allowPositionals: true,
    options: { stage: { type: 'boolean' }, yes: { type: 'boolean' }, days: { type: 'boolean' }, issues: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, date: { type: 'string' } },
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
      const doc = await snapshot((await open()).client, o.date, { withDays: o.days, issuesOnly: o.issues });
      emit(doc);
      return EXIT.ok;
    }
    case 'apply': {
      if (!file) return fail('usage', 'apply needs a plan: the JSON itself, a file, or "-" to read it from stdin.');
      // Up to 0.4, apply only wrote with --yes. Refuse the old flag instead of quietly meaning something else.
      if (o.yes) return fail('usage', '--yes is gone: apply now carries the plan out by itself. To check a plan without changing anything, use --stage.');
      const inline = /^\s*[[{]/.test(file); // JSON given directly as the argument
      return apply(inline ? file : fs.readFileSync(file === '-' ? 0 : file, 'utf8'), !o.stage);
    }
    case 'schema':
      emit(PLAN_SCHEMA);
      return EXIT.ok;
    case 'guide':
      // Like help, this is text for reading, not a JSON document. The guide ships with the package.
      console.log(fs.readFileSync(new URL('../docs/plan-guide.md', import.meta.url), 'utf8'));
      return EXIT.ok;
    default:
      return fail('usage', `Unknown command "${cmd}". Run: whereabouts help`);
  }
}

try {
  process.exitCode = await main();
} catch (e) {
  process.exitCode = e instanceof SessionExpired ? fail('not_logged_in', e.message) : fail(e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? 'usage' : 'failed', e.message);
}
