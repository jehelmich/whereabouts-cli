// Carries out a plan: check its shape, check it against the account, then (only if asked) run it.
// Takes a client and returns a result document; it does no input or output of its own.

import { toDays, checkPlan, quartersNeeded, quarterKey, preflight, describeStep } from './model.js';
import { BackendError } from './client.js';

/**
 * @param {import('./client.js').Client} client
 * @param {unknown} plan parsed JSON
 * @param {boolean} execute false = check only, change nothing
 * @returns {Promise<{outcome: 'ok'|'rejected'|'failed'|'notLoggedIn', doc: object}>}
 */
const ACTIONS = {
  add: (c, s) => c.add(s), delete: (c, s) => c.delete(s),
  add_address: (c, s) => c.addAddress(s), edit_address: (c, s) => c.editAddress(s), delete_address: (c, s) => c.deleteAddress(s),
};

export async function runPlan(client, plan, execute) {
  const rejected = (code, message, extra) => ({ outcome: 'rejected', doc: { ok: false, applied: false, error: { code, message }, ...extra } });

  const { steps, problems } = checkPlan(plan);
  if (problems.length) return rejected('invalid_plan', 'The plan was rejected; nothing was changed.', { problems });
  if (client.problems.length) return rejected('service_changed', 'Athlete Center has changed; writes are blocked until this tool is updated.', { problems: client.problems });

  const tags = new Set((await client.addresses()).keys());
  const days = [];
  const closed = new Map(); // quarters the service will not open, e.g. one too far ahead
  for (const date of quartersNeeded(steps)) {
    try {
      days.push(...toDays(await client.quarter(date)));
    } catch (e) {
      if (!(e instanceof BackendError)) throw e;
      closed.set(quarterKey(date), e.message);
    }
  }
  const blocked = preflight(steps, tags, days, closed);
  const report = steps.map((s, i) => ({ step: i + 1, description: describeStep(s), status: blocked[i] ? 'blocked' : 'ready', ...(blocked[i] ? { error: blocked[i] } : {}) }));
  // New addresses are looked up now, exactly as they will be when saved, so that a plan which
  // passes this check cannot stop at an address step later. Nothing is saved by the lookup.
  for (const [i, step] of steps.entries()) {
    if (step.action !== 'add_address' || blocked[i]) continue;
    try {
      report[i].address = (await client.checkAddress(step)).address;
    } catch (e) {
      blocked[i] = e.message;
      Object.assign(report[i], { status: 'blocked', error: e.message });
    }
  }
  if (blocked.some(Boolean)) return rejected('plan_blocked', 'The plan does not fit the account as it is now; nothing was changed.', { steps: report });
  if (!execute) return { outcome: 'ok', doc: { ok: true, applied: false, message: 'The plan can be sent: its addresses, entry ids and quarters are all there. Nothing was changed. The service only judges the entries themselves when they are saved, so a step can still be refused then. Run it again without --stage to carry it out.', steps: report } };

  let failed = false;
  let loggedOut = false; // the session ended while the plan was running
  for (const [i, step] of steps.entries()) {
    if (failed) { report[i].status = 'not_attempted'; continue; }
    try {
      const result = await ACTIONS[step.action](client, step);
      report[i].status = 'done';
      if (result.occurrences) report[i].days = result.occurrences;
      if (result.address) report[i].address = result.address;
    } catch (e) {
      failed = true;
      loggedOut = e.code === 'not_logged_in';
      report[i].status = 'failed';
      report[i].error = e.message;
    }
  }
  if (failed) {
    // Nothing is rolled back: steps marked done are saved. What is left to do is the failed step,
    // once corrected, and those after it, handed back as a plan that can be run as it is.
    const at = report.findIndex((r) => r.status === 'failed');
    const message = loggedOut
      ? `The session ended at step ${at + 1}. Steps before it are saved and stay saved; steps after it were not attempted. Log in again, take a snapshot to see whether step ${at + 1} was saved, and run the plan in "remaining" (without its first step if it was).`
      : `Step ${at + 1} failed: ${report[at].error} Steps before it are saved and stay saved; steps after it were not attempted. Correct step ${at + 1} and run the plan in "remaining".`;
    return { outcome: loggedOut ? 'notLoggedIn' : 'failed', doc: { ok: false, applied: true, submitted: false,
      error: { code: loggedOut ? 'not_logged_in' : 'failed', step: at + 1, message },
      steps: report, remaining: plan.slice(at) } };
  }
  return { outcome: 'ok', doc: { ok: true, applied: true, submitted: false, steps: report } };
}
