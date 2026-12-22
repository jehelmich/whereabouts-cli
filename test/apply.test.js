import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, OPS } from '../src/client.js';
import { runPlan } from '../src/apply.js';
import { fakeBackend, sessionData } from './fake-backend.js';

const setup = (quirks, data = sessionData()) => { const b = fakeBackend(quirks); return { b, client: new Client(b.post, '1', data) }; };
const writes = (b) => b.state.calls.filter((c) => c.operationId === OPS.saveEntry || c.operationId === OPS.deleteEntry).length;
const plan = [
  { action: 'delete', type: 'training', name: 'Club', date: '2027-01-10', scope: 'all' },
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
  assert.match(doc.steps[1].error, /rejected the entry/);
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
    { action: 'add', type: 'competition', address: 'Course', from: '2027-01-10', until: '2027-01-11', start: '08:00', end: '18:00' },
  ], true);
  assert.equal(outcome, 'ok');
  assert.deepEqual(doc.steps.map((s) => [s.status, s.address, s.days]), [['done', 'River Road, place 1', undefined], ['done', undefined, 2]]);
  assert.deepEqual(b.state.occurrences.map((o) => [o.EventType, o.Description]), [['Competition', 'Course'], ['Competition', 'Course']]);
});
