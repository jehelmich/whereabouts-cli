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



test('a quarter that cannot be read blocks the steps in it, and only those', () => {
  const { steps } = checkPlan([{ action: 'add', type: 'training', address: 'Club', from: '2027-10-05' }, { action: 'add', type: 'training', address: 'Club', from: '2027-02-05' }]);
  assert.deepEqual(quartersNeeded(steps), ['2027-10-05', '2027-02-05']);
  const result = preflight(steps, new Set(['Club']), toPlanDays(quarter), new Map([['2027-Q4', 'Could not open the quarter containing 2027-10-05']]));
  assert.match(result[0], /the quarter of 2027-10-05 cannot be read: Could not open/);
  assert.equal(result[1], null);
});

test('the plan is played through in order, so a delete is matched against what will be there', () => {
  const tags = new Set(['Home', 'Club', 'Flat']);
  const run = (plan) => { const { steps, problems } = checkPlan(plan); assert.deepEqual(problems, []); return preflight(steps, tags, toPlanDays(quarter)); };
  const night = (address, from, until) => ({ action: 'add', type: 'overnight', address, from, until, start: '23:00', end: '05:00' });
  const del = (type, name, date, scope) => ({ action: 'delete', type, name, date, scope });

  // The account has overnights at Home on 31 Jan, 1 Feb and 3 Feb (one entry) and training at Club on 1 Feb.
  // An entry cannot be deleted twice.
  assert.match(run([del('training', 'Club', '2027-02-01', 'all'), del('training', 'Club', '2027-02-01', 'all')])[1], /0 entries match/);
  // "all" and "following" take the other days of the entry with them; "this" does not.
  assert.match(run([del('overnight', 'Home', '2027-02-01', 'all'), del('overnight', 'Home', '2027-02-03', 'this')])[1], /0 entries match/);
  assert.match(run([del('overnight', 'Home', '2027-02-01', 'following'), del('overnight', 'Home', '2027-02-03', 'this')])[1], /0 entries match/);
  assert.deepEqual(run([del('overnight', 'Home', '2027-02-01', 'following'), del('overnight', 'Home', '2027-01-31', 'this')]), [null, null]);
  assert.deepEqual(run([del('overnight', 'Home', '2027-02-01', 'this'), del('overnight', 'Home', '2027-02-03', 'this')]), [null, null]);
  // An entry the plan added can be deleted later in the same plan.
  assert.deepEqual(run([night('Flat', '2027-02-10', '2027-02-12'), del('overnight', 'Flat', '2027-02-11', 'all')]), [null, null]);
  // Adding next to an entry of the same name makes a later delete of that day ambiguous.
  assert.match(run([night('Home', '2027-02-01'), del('overnight', 'Home', '2027-02-01', 'this')])[1], /2 entries match/);
});

test('compliance is left to the service: only what would fail outright is refused', () => {
  const tags = new Set(['Home', 'Club', 'Flat']);
  const { steps, problems } = checkPlan([
    { action: 'add', type: 'overnight', address: 'Flat', from: '2027-02-01', start: '23:00', end: '05:00' }, // a second overnight that night
    { action: 'add', type: 'training', address: 'Club', from: '2027-02-01' }, // the same training again
    { action: 'add', type: 'timeslot', address: 'Flat', from: '2027-02-01', start: '03:00', end: '05:00' }, // not 60 minutes, not within 05:00-23:00
    { action: 'add', type: 'competition', address: 'Club', from: '2027-02-02', start: '18:00', end: '08:00' },
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(preflight(steps, tags, toPlanDays(quarter)), [null, null, null, null]);
});

test('a travel entry past midnight is refused, as the service refuses it', () => {
  const travel = (start, end) => checkPlan([{ action: 'add', type: 'travel', address: 'A', to: 'B', transport: 'plane', from: '2027-01-09', start, end }]).problems.join();
  assert.equal(travel('15:30', '22:00'), '');
  assert.match(travel('22:00', '01:30'), /must end later on the same day.*Event duration is not long enough/);
  assert.match(travel('09:00', '09:00'), /must end later on the same day/);
});

