import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toDays, toPlanDays, toEntries, toIssues, checkPlan, quartersNeeded, preflight, describeStep, quarterKey, PLAN_SCHEMA } from '../src/model.js';

const occ = (type, name, y, m, d, start, end) => ({ v: { EventUID: `${type}-${name}`, EventType: type, Description: name, FilterStartInt: `${y}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`, StartGeoDate: Date.UTC(y, m - 1, d, start ? 22 : 0), DisplayStartHour: start ?? '00:00', DisplayEndHour: end ?? '00:00', StartTimezoneName: 'Europe/Berlin' } });
const quarter = {
  events: [{ EventUID: 'Overnight-Home', Duration: '360', TimezoneStart: 'Europe/London' }],
  flags: [{ IssueType: 'MISS', DateInt: '20270105', EventType: 'Overnight' }, { IssueType: 'MISS', DateInt: '-1', EventType: 'Competition' }],
  occurrences: [occ('Overnight', 'Home', 2027, 1, 31, '23:00', '05:00'), occ('Overnight', 'Home', 2027, 2, 1, '23:00', '05:00'), occ('Training', 'Club', 2027, 2, 1), occ('Overnight', 'Home', 2027, 2, 3, '23:00', '05:00')],
};

test('entries follow the service\'s own series and report removed days', () => {
  const entries = toEntries(quarter);
  assert.deepEqual(entries.map((e) => [e.type, e.from, e.until, e.days, e.missingDates]), [['overnight', '2027-01-31', '2027-02-03', 3, ['2027-02-02']], ['training', '2027-02-01', '2027-02-01', 1, []]]);
  assert.equal(entries[1].start, null); // training is all-day
});

test('times carry the entry\'s own time zone; issues use ISO dates', () => {
  const days = toDays(quarter);
  assert.equal(days.find((d) => d.type === 'overnight').timezone, 'Europe/London'); // from the stored entry, not the display row
  assert.equal(days.find((d) => d.type === 'training').timezone, null);
  assert.deepEqual(toIssues(quarter), [{ date: '2027-01-05', issue: 'MISS', type: 'overnight' }, { date: null, issue: 'MISS', type: 'competition' }]);
});

test('a misspelt field is rejected, not ignored', () => {
  const { problems } = checkPlan([{ action: 'add', type: 'training', address: 'Club', from: '2027-01-10', untill: '2027-01-31' }]);
  assert.deepEqual(problems, ['Step 1: unknown field "untill"']);
});

test('quarters', () => {
  assert.deepEqual(['2027-01-01', '2027-03-31', '2027-04-01', '2027-12-31'].map(quarterKey), ['2027-Q1', '2027-Q1', '2027-Q2', '2027-Q4']);
});

test('preflight checks a plan against the account without writing', () => {
  const { steps } = checkPlan([
    { action: 'add', type: 'training', address: 'Nowhere', from: '2027-02-01' },
    { action: 'add', type: 'training', address: 'Club', from: '2027-02-04' },
    { action: 'delete', type: 'overnight', name: 'Home', date: '2027-02-01', scope: 'all' },
    { action: 'delete', type: 'overnight', name: 'Home', date: '2027-02-02', scope: 'this' },
  ]);
  assert.deepEqual(quartersNeeded(steps), ['2027-02-02']);
  const result = preflight(steps, new Set(['Home', 'Club']), toDays(quarter));
  assert.match(result[0], /no address tagged "Nowhere"; known tags: Home, Club/);
  assert.deepEqual([result[1], result[2]], [null, null]);
  assert.match(result[3], /0 entries match overnight "Home" on 2027-02-02/);
});

test('the published schema names the same actions and types the checker accepts', () => {
  const byAction = Object.fromEntries(PLAN_SCHEMA.items.oneOf.map((o) => [o.properties.action.const, o]));
  const { add, delete: del } = byAction;
  for (const action of Object.keys(byAction)) assert.ok(checkPlan([{ action: 'nope' }]).problems.some((p) => p.includes(`"${action}"`)), action); // the error lists every action
  const extra = { training: {}, travel: { start: '07:00', end: '08:00', to: 'B', transport: 'train' } };
  for (const type of add.properties.type.enum) assert.deepEqual(checkPlan([{ action: 'add', type, address: 'A', from: '2027-01-01', ...(extra[type] ?? { start: '07:00', end: '08:00' }) }]).problems, []);
  for (const type of del.properties.type.enum) assert.deepEqual(checkPlan([{ action: 'delete', type, name: 'A', date: '2027-01-01', scope: 'this' }]).problems, []);
});

test('plan check reports every problem and blocks unsupported adds', () => {
  const { problems } = checkPlan([
    { action: 'add', type: 'overnight', address: 'Home', from: '2027-01-09', until: '2027-01-01', start: '23:00', end: '05:00' },
    { action: 'add', type: 'training', address: 'Club', from: '2027-01-09', start: '09:00', end: '10:00' },
    { action: 'add', type: 'travel', address: 'Home', from: '2027-01-09', start: '15:30', end: '22:00', transport: 'car' },
    { action: 'delete', type: 'timeslot', name: 'Home', date: '2027-13-01', scope: 'future' },
    { action: 'submit' },
  ]);
  assert.match(problems.join('\n'), /Step 1: until is before from/);
  assert.match(problems.join('\n'), /Step 2: training entries are all-day/);
  assert.match(problems.join('\n'), /Step 3: to \(the tag of the destination address\) is required for travel/);
  assert.match(problems.join('\n'), /Step 3: transport must be one of plane, train, boat, other/);
  assert.match(problems.join('\n'), /Step 4: date: .*not a real calendar date/);
  assert.match(problems.join('\n'), /Step 4: scope must be/);
  assert.match(problems.join('\n'), /Step 5: .*action must be "add", "delete", "add_address", "edit_address" or "delete_address"/);
  assert.deepEqual(checkPlan([]).problems, ['The plan must be a non-empty list of steps.']);
});

test('a valid plan is normalised and described in plain words', () => {
  const { steps, problems } = checkPlan([{ action: 'add', type: 'Timeslot', address: 'Home', from: '2027-01-10', until: '2027-01-31', start: '07:00', end: '08:00' }, { action: 'delete', type: 'overnight', name: 'Home', date: '2027-01-09', scope: 'all' }]);
  assert.deepEqual(problems, []);
  assert.equal(steps[0].type, 'Timeslot');
  assert.equal(describeStep(steps[0]), 'add timeslot at "Home", 2027-01-10 to 2027-01-31, 07:00-08:00');
  assert.equal(describeStep(steps[1]), 'delete overnight "Home" on 2027-01-09 (the whole entry)');
  assert.match(checkPlan([{ action: 'add', type: 'training', address: 'A', from: '2027-03-30', until: '2027-04-02' }]).problems[0], /cannot cross a calendar quarter/);
});

test('address steps are checked in order: a later step sees renames and deletions', () => {
  const { steps, problems } = checkPlan([
    { action: 'edit_address', tag: 'Home', newTag: 'House', floor: '' },
    { action: 'delete_address', tag: 'Club' },
    { action: 'add', type: 'training', address: 'Home', from: '2027-01-01' },
    { action: 'add', type: 'training', address: 'House', from: '2027-01-01' },
    { action: 'add', type: 'training', address: 'Club', from: '2027-01-01' },
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(preflight(steps, new Set(['Home', 'Club']), []).map((p) => p && p.split(';')[0]), [null, null, 'no address tagged "Home"', null, 'no address tagged "Club"']);
  assert.match(checkPlan([{ action: 'edit_address', tag: 'Home' }]).problems[0], /nothing to change/);
  assert.match(checkPlan([{ action: 'delete_address', tag: 'Home', floor: '1' }]).problems[0], /unknown field "floor"/);
});

test('travel and competition steps may not span days', () => {
  for (const type of ['competition', 'travel']) {
    const { problems } = checkPlan([{ action: 'add', type, address: 'A', to: 'B', transport: 'train', from: '2027-01-01', until: '2027-01-03', start: '08:00', end: '18:00' }]);
    assert.match(problems.join(), /covers a single day; remove until and add one step per day/);
  }
});

test('times that cannot be meant are rejected before anything is sent', () => {
  const add = (extra) => checkPlan([{ action: 'add', address: 'A', from: '2027-01-01', ...extra }]).problems.join();
  assert.match(add({ type: 'overnight', start: '23:00', end: '23:00' }), /start and end are the same time/);
  assert.equal(add({ type: 'overnight', start: '23:00', end: '05:00' }), ''); // a night ends on the next day
  assert.equal(add({ type: 'timeslot', start: '05:00', end: '06:00' }), '');
  assert.equal(add({ type: 'timeslot', start: '22:00', end: '23:00' }), '');
  for (const [start, end] of [['07:00', '09:00'], ['07:00', '07:30'], ['09:00', '08:00'], ['04:30', '05:30'], ['22:30', '23:30'], ['23:30', '00:30']]) {
    assert.match(add({ type: 'timeslot', start, end }), /exactly 60 minutes after start, between 05:00 and 23:00/, `${start}-${end}`);
  }
  assert.match(add({ type: 'competition', start: '18:00', end: '08:00' }), /end is before start/);
  assert.equal(add({ type: 'travel', to: 'B', transport: 'plane', start: '22:00', end: '01:30' }), ''); // a journey may end after midnight
  assert.match(add({ type: 'travel', to: 'A', transport: 'plane', start: '09:00', end: '10:00' }), /starts and ends at the same address/);
  assert.match(add({ type: 'training', until: '2026-12-31' }), /until is before from/);
});

test('the plan is played through in order: clashes, repeats and double deletes are caught', () => {
  const tags = new Set(['Home', 'Club', 'Flat']);
  const run = (plan) => { const { steps, problems } = checkPlan(plan); assert.deepEqual(problems, []); return preflight(steps, tags, toPlanDays(quarter)); };
  const night = (address, from, until) => ({ action: 'add', type: 'overnight', address, from, until, start: '23:00', end: '05:00' });

  // The account has overnights at Home on 31 Jan, 1 Feb and 3 Feb (one entry) and training at Club on 1 Feb.
  assert.match(run([night('Flat', '2027-02-01', '2027-02-02')])[0], /2027-02-01 already has an overnight entry \("Home"\); delete it in an earlier step/);
  assert.match(run([{ action: 'add', type: 'training', address: 'Club', from: '2027-02-01' }])[0], /already has this training entry/);
  assert.equal(run([{ action: 'add', type: 'training', address: 'Home', from: '2027-02-01' }])[0], null); // a second training place is allowed

  // Delete first, then add: the add sees the day as free.
  assert.deepEqual(run([{ action: 'delete', type: 'overnight', name: 'Home', date: '2027-02-01', scope: 'following' }, night('Flat', '2027-02-01', '2027-02-03')]), [null, null]);
  // "following" keeps the earlier day, so that one still clashes.
  assert.match(run([{ action: 'delete', type: 'overnight', name: 'Home', date: '2027-02-01', scope: 'following' }, night('Flat', '2027-01-31', '2027-02-01')])[1], /2027-01-31 already has/);
  // "this" leaves the rest of the entry in place.
  assert.match(run([{ action: 'delete', type: 'overnight', name: 'Home', date: '2027-02-01', scope: 'this' }, night('Flat', '2027-02-01', '2027-02-03')])[1], /2027-02-03 already has/);

  // The same step twice (a plan run again, or pasted twice) is caught on its second appearance.
  assert.deepEqual(run([night('Flat', '2027-02-10'), night('Flat', '2027-02-10')]).map(Boolean), [false, true]);
  // An entry cannot be deleted twice, and one the plan added can be deleted again.
  assert.match(run([{ action: 'delete', type: 'training', name: 'Club', date: '2027-02-01', scope: 'all' }, { action: 'delete', type: 'training', name: 'Club', date: '2027-02-01', scope: 'all' }])[1], /0 entries match/);
  assert.deepEqual(run([night('Flat', '2027-02-10', '2027-02-12'), { action: 'delete', type: 'overnight', name: 'Flat', date: '2027-02-11', scope: 'all' }, night('Home', '2027-02-10', '2027-02-12')]), [null, null, null]);
});

test('a quarter that cannot be read blocks the steps in it, and only those', () => {
  const { steps } = checkPlan([{ action: 'add', type: 'training', address: 'Club', from: '2027-10-05' }, { action: 'add', type: 'training', address: 'Club', from: '2027-02-05' }]);
  assert.deepEqual(quartersNeeded(steps), ['2027-10-05', '2027-02-05']);
  const result = preflight(steps, new Set(['Club']), toPlanDays(quarter), new Map([['2027-Q4', 'Could not open the quarter containing 2027-10-05']]));
  assert.match(result[0], /the quarter of 2027-10-05 cannot be read: Could not open/);
  assert.equal(result[1], null);
});

test('a time slot may fall inside an overnight or a competition only at the same address', () => {
  const tags = new Set(['Home', 'Club', 'Flat']);
  const run = (plan, days = []) => { const { steps, problems } = checkPlan(plan); assert.deepEqual(problems, []); return preflight(steps, tags, days); };
  const add = (type, address, from, start, end) => ({ action: 'add', type, address, from, start, end });

  // An early slot at the end of a long night: fine at the same address, a contradiction at another.
  assert.deepEqual(run([add('overnight', 'Home', '2027-02-10', '22:00', '06:00'), add('timeslot', 'Home', '2027-02-11', '05:00', '06:00')]), [null, null]);
  assert.match(run([add('overnight', 'Home', '2027-02-10', '22:00', '06:00'), add('timeslot', 'Flat', '2027-02-11', '05:00', '06:00')])[1],
    /the timeslot on 2027-02-11 \(05:00-06:00 at "Flat"\) falls inside the overnight of 2027-02-10 \(22:00-06:00 at "Home"\), which is at a different address/);
  // The same in the other order, and in the evening of the night's own date.
  assert.match(run([add('timeslot', 'Flat', '2027-02-10', '22:00', '23:00'), add('overnight', 'Home', '2027-02-10', '22:00', '06:00')])[1], /falls inside the timeslot/);
  // A slot that ends when the night begins, or starts when it ends, does not overlap.
  assert.deepEqual(run([add('overnight', 'Home', '2027-02-10', '23:00', '05:00'), add('timeslot', 'Flat', '2027-02-10', '22:00', '23:00'), add('timeslot', 'Flat', '2027-02-11', '05:00', '06:00')]), [null, null, null]);

  // During a competition: same rule.
  assert.match(run([add('competition', 'Club', '2027-02-12', '08:00', '18:00'), add('timeslot', 'Home', '2027-02-12', '09:00', '10:00')])[1], /falls inside the competition/);
  assert.deepEqual(run([add('competition', 'Club', '2027-02-12', '08:00', '18:00'), add('timeslot', 'Club', '2027-02-12', '09:00', '10:00'), add('timeslot', 'Home', '2027-02-13', '09:00', '10:00')]), [null, null, null]);
  // Training is all-day and does not say where the athlete is at a given hour.
  assert.deepEqual(run([{ action: 'add', type: 'training', address: 'Club', from: '2027-02-12' }, add('timeslot', 'Home', '2027-02-12', '07:00', '08:00')]), [null, null]);

  // Against what is already in the account. Times are local to each address: when both zones
  // are known and differ, the same clock time is not the same moment and nothing is claimed.
  const night = (timezone) => ({ date: '2027-02-10', type: 'overnight', name: 'Home', start: '22:00', end: '06:00', timezone, entry: 'e1' });
  const flatElsewhere = { date: '2027-01-05', type: 'timeslot', name: 'Flat', start: '07:00', end: '08:00', timezone: 'Europe/London', entry: 'e2' };
  const slot = [add('timeslot', 'Flat', '2027-02-11', '05:00', '06:00')];
  assert.match(run(slot, [night('Europe/Madrid')])[0], /falls inside the overnight/); // the slot's zone is unknown: compared as written
  assert.match(run(slot, [night('Europe/London'), flatElsewhere])[0], /falls inside the overnight/); // same zone
  assert.equal(run(slot, [night('Europe/Madrid'), flatElsewhere])[0], null); // known to differ: not compared
});
