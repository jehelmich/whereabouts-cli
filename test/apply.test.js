import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, OPS } from '../src/client.js';
import { runPlan } from '../src/apply.js';
import { fakeBackend, sessionData } from './fake-backend.js';

const setup = (quirks, data = sessionData()) => { const b = fakeBackend(quirks); return { b, client: new Client(b.post, '1', data) }; };
const writes = (b) => b.state.calls.filter((c) => c.operationId === OPS.saveEntry || c.operationId === OPS.deleteEntry).length;
const plan = [
  { action: 'delete', id: 'uid-Training-Club', date: '2027-01-10', scope: 'all' },
  { action: 'add', type: 'training', address: 'Club', from: '2027-01-10', until: '2027-01-12' },
  { action: 'add', type: 'overnight', address: 'Home', from: '2027-01-10', start: '23:00', end: '05:00' },
];

test('without execute a valid plan is reported ready and nothing is written', async () => {
  const { b, client } = setup();
  b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, 10));
  const { outcome, doc } = await runPlan(client, plan, false);
  assert.equal(outcome, 'ok');
  assert.equal(doc.applied, false);
  assert.deepEqual(doc.steps.map((s) => s.status), ['ready', 'ready', 'ready']);
  assert.equal(writes(b), 0);
});

test('with execute the steps run in order and report the days created', async () => {
  const { b, client } = setup();
  b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, 10));
  const { outcome, doc } = await runPlan(client, plan, true);
  assert.equal(outcome, 'ok');
  assert.deepEqual([doc.applied, doc.submitted], [true, false]);
  assert.deepEqual(doc.steps.map((s) => [s.status, s.days]), [['done', undefined], ['done', 3], ['done', 1]]);
  assert.equal(b.state.occurrences.length, 4);
});

test('a blocked step stops the whole plan before any write, even with execute', async () => {
  const { b, client } = setup(); // nothing to delete on that date
  const { outcome, doc } = await runPlan(client, plan, true);
  assert.equal(outcome, 'rejected');
  assert.equal(doc.error.code, 'plan_blocked');
  assert.deepEqual(doc.steps.map((s) => s.status), ['blocked', 'ready', 'ready']);
  assert.equal(writes(b), 0);
});

test('a failing step stops the run and later steps are not attempted', async () => {
  const { b, client } = setup({ rejectSave: true });
  b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, 10));
  const { outcome, doc } = await runPlan(client, plan, true);
  assert.equal(outcome, 'failed');
  assert.deepEqual(doc.steps.map((s) => s.status), ['done', 'failed', 'not_attempted']);
  // The service's own words sit on the step that caused them, and nothing before it is undone.
  assert.match(doc.steps[1].error, /The service refused this: StartDate: Please enter a valid start date/);
  assert.equal(doc.steps[0].error, undefined);
  assert.equal(b.state.occurrences.length, 0); // step 1, the delete, stays done
  assert.equal(doc.error.step, 2);
  assert.match(doc.error.message, /^Step 2 failed: The service refused this: StartDate.*Steps before it are saved and stay saved/);
  // What is left comes back as a plan: the failed step and those after it, as they were given.
  assert.deepEqual(doc.remaining, plan.slice(1));
});

test('a malformed plan or a changed service is rejected without any call that writes', async () => {
  const bad = setup();
  assert.equal((await runPlan(bad.client, [{ action: 'submit' }], true)).doc.error.code, 'invalid_plan');
  assert.equal(bad.b.state.calls.length, 0);
  const changed = setup({}, sessionData({ dropOperation: OPS.saveEntry }));
  assert.equal((await runPlan(changed.client, plan, true)).doc.error.code, 'service_changed');
  assert.equal(changed.b.state.calls.length, 0);
});

test('a plan can add an address and use it in a later step', async () => {
  const { b, client } = setup();
  const { outcome, doc } = await runPlan(client, [
    { action: 'add_address', tag: 'Course', country: 'Germany', city: 'Town', street: 'River Road' },
    { action: 'add', type: 'competition', address: 'Course', from: '2027-01-10', start: '08:00', end: '18:00' },
  ], true);
  assert.equal(outcome, 'ok');
  assert.deepEqual(doc.steps.map((s) => [s.status, s.address, s.days]), [['done', 'River Road, place 1', undefined], ['done', undefined, 1]]);
  assert.deepEqual(b.state.occurrences.map((o) => [o.EventType, o.Description]), [['Competition', 'Course']]);
});

test('the check looks new addresses up, shows them, and saves nothing', async () => {
  const { b, client } = setup();
  const { outcome, doc } = await runPlan(client, [
    { action: 'add_address', tag: 'Course', country: 'Germany', city: 'Town', street: 'River Road', houseNumber: '7' },
    { action: 'add', type: 'training', address: 'Course', from: '2027-01-10' },
  ], false);
  assert.equal(outcome, 'ok');
  assert.deepEqual(doc.steps.map((s) => [s.status, s.address]), [['ready', 'River Road, 7, place 1'], ['ready', undefined]]);
  assert.equal(b.state.calls.filter((c) => c.operationId === OPS.saveAddress).length, 0);
  assert.equal(b.state.addresses.some((a) => a.Tag === 'Course'), false);
});

test('an address that cannot be pinned down blocks the whole plan before the first write', async () => {
  for (const execute of [false, true]) {
    const { b, client } = setup();
    b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, 10));
    const { outcome, doc } = await runPlan(client, [
      { action: 'delete', id: 'uid-Training-Club', date: '2027-01-10', scope: 'all' },
      { action: 'add_address', tag: 'Course', country: 'Germany', city: 'Twin', street: 'River Road' },
      { action: 'add', type: 'training', address: 'Course', from: '2027-01-10' },
    ], execute);
    assert.equal(outcome, 'rejected');
    assert.equal(doc.error.code, 'plan_blocked');
    assert.deepEqual(doc.steps.map((s) => s.status), ['ready', 'blocked', 'ready']);
    assert.match(doc.steps[1].error, /found in 2 of them; a postalCode may tell them apart.*cityId 2.*cityId 3/);
    assert.equal(writes(b), 0);
    assert.equal(b.state.calls.filter((c) => c.operationId === OPS.saveAddress).length, 0);
  }
});

test('a session that ends while a plan runs is reported as such, with what is left to run', async () => {
  const { b, client } = setup();
  b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, 10));
  const post = client.post;
  let saves = 0;
  client.post = async (body) => {
    if (body.operationId === OPS.saveEntry && ++saves === 2) throw Object.assign(new Error('Not logged in (the session has ended). Run: whereabouts login'), { code: 'not_logged_in' });
    return post(body);
  };
  const { outcome, doc } = await runPlan(client, plan, true);
  assert.equal(outcome, 'notLoggedIn');
  assert.deepEqual(doc.steps.map((s) => s.status), ['done', 'done', 'failed']);
  assert.deepEqual([doc.error.code, doc.error.step], ['not_logged_in', 3]);
  assert.match(doc.error.message, /session ended at step 3.*Log in again, take a snapshot/);
  assert.deepEqual(doc.remaining, plan.slice(2));
});

