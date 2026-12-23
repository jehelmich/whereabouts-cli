import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toAddresses, toDays, toEntries, toIssues, checkPlan, quartersNeeded, preflight, describeStep, quarterKey, PLAN_SCHEMA } from '../src/model.js';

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
  assert.deepEqual(entries.map((e) => e.id), ['Overnight-Home', 'Training-Club']); // the service's own id, used to delete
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
    { action: 'delete', id: 'Overnight-Home', date: '2027-02-01', scope: 'all' },
    { action: 'delete', id: 'Overnight-Home', date: '2027-02-02', scope: 'this' },
  ]);
  assert.deepEqual(quartersNeeded(steps), ['2027-02-02']);
  const result = preflight(steps, new Set(['Home', 'Club']), toDays(quarter));
  assert.match(result[0], /no address tagged "Nowhere"; known tags: Home, Club/);
  assert.deepEqual([result[1], result[2]], [null, null]);
  assert.match(result[3], /no entry with this id/); // the step before deleted it
});

test('the published schema names the same actions and types the checker accepts', () => {
  const byAction = Object.fromEntries(PLAN_SCHEMA.items.oneOf.map((o) => [o.properties.action.const, o]));
  const { add, delete: del } = byAction;
  for (const action of Object.keys(byAction)) assert.ok(checkPlan([{ action: 'nope' }]).problems.some((p) => p.includes(`"${action}"`)), action); // the error lists every action
  const extra = { training: {}, travel: { start: '07:00', end: '08:00', to: 'B', transport: 'train' } };
  for (const type of add.properties.type.enum) assert.deepEqual(checkPlan([{ action: 'add', type, address: 'A', from: '2027-01-01', ...(extra[type] ?? { start: '07:00', end: '08:00' }) }]).problems, []);
  for (const type of del.properties.type.enum) assert.deepEqual(checkPlan([{ action: 'delete', id: 'x', type, name: 'A', date: '2027-01-01', scope: 'this' }]).problems, []);
  assert.deepEqual(del.required, ['action', 'id', 'scope']);
});

test('plan check reports every problem and blocks unsupported adds', () => {
  const { problems } = checkPlan([
    { action: 'add', type: 'overnight', address: 'Home', from: '2027-01-09', until: '2027-01-01', start: '23:00', end: '05:00' },
    { action: 'add', type: 'training', address: 'Club', from: '2027-01-09', start: '09:00' },
    { action: 'add', type: 'travel', address: 'Home', from: '2027-01-09', start: '15:30', end: '22:00', transport: 'car' },
    { action: 'delete', id: 'x', date: '2027-13-01', scope: 'future' },
    { action: 'submit' },
  ]);
  assert.match(problems.join('\n'), /Step 1: until is before from/);
  assert.match(problems.join('\n'), /Step 2: start and end go together/);
  assert.match(problems.join('\n'), /Step 3: to \(the tag of the destination address\) is required for travel/);
  assert.match(problems.join('\n'), /Step 3: transport must be one of plane, train, boat, other/);
  assert.match(problems.join('\n'), /Step 4: date: .*not a real calendar date/);
  assert.match(problems.join('\n'), /Step 4: scope must be/);
  assert.match(problems.join('\n'), /Step 5: .*action must be "add", "delete", "add_address", "edit_address" or "delete_address"/);
  assert.deepEqual(checkPlan([]).problems, ['The plan must be a non-empty list of steps.']);
});

test('a valid plan is normalised and described in plain words', () => {
  const { steps, problems } = checkPlan([{ action: 'add', type: 'Timeslot', address: 'Home', from: '2027-01-10', until: '2027-01-31', start: '07:00', end: '08:00' }, { action: 'delete', id: 'abc_M_OV_FT_1_2027_1', scope: 'all' }]);
  assert.deepEqual(problems, []);
  assert.equal(steps[0].type, 'Timeslot');
  assert.equal(describeStep(steps[0]), 'add timeslot at "Home", 2027-01-10 to 2027-01-31, 07:00-08:00');
  assert.equal(describeStep(steps[1]), 'delete entry abc_M_OV_FT_1_2027_1: the whole entry');
  assert.deepEqual(quartersNeeded(steps), ['2027-01-01']); // without a date, the quarter is read from the id's ending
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
  assert.match(checkPlan([{ action: 'delete_address', tag: 'Home', floor: '1' }]).problems[0], /unknown field "floor"/);
});

test('a quarter that cannot be read blocks the steps in it, and only those', () => {
  const { steps } = checkPlan([{ action: 'add', type: 'training', address: 'Club', from: '2027-10-05' }, { action: 'add', type: 'training', address: 'Club', from: '2027-02-05' }]);
  assert.deepEqual(quartersNeeded(steps), ['2027-10-05', '2027-02-05']);
  const result = preflight(steps, new Set(['Club']), toDays(quarter), new Map([['2027-Q4', 'Could not open the quarter containing 2027-10-05']]));
  assert.match(result[0], /the quarter of 2027-10-05 cannot be read: Could not open/);
  assert.equal(result[1], null);
});

test('compliance is left to the service: only what would fail outright is refused', () => {
  const tags = new Set(['Home', 'Club', 'Flat']);
  const { steps, problems } = checkPlan([
    { action: 'add', type: 'overnight', address: 'Flat', from: '2027-02-01', start: '23:00', end: '05:00' }, // a second overnight that night
    { action: 'add', type: 'training', address: 'Club', from: '2027-02-01' }, // the same training again
    { action: 'add', type: 'timeslot', address: 'Flat', from: '2027-02-01', start: '03:00', end: '05:00' }, // not 60 minutes, not within 05:00-23:00
    { action: 'add', type: 'competition', address: 'Club', from: '2027-02-02', start: '18:00', end: '08:00' },
    { action: 'add', type: 'travel', address: 'Home', to: 'Club', transport: 'train', from: '2027-02-02', until: '2027-02-04', start: '22:00', end: '01:30' }, // several days, past midnight
    { action: 'edit_address', tag: 'Home' }, // nothing to change
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(preflight(steps, tags, toDays(quarter)), [null, null, null, null, null, null]);
});

test('an entry is deleted by its id; date, type and name only narrow or cross-check', () => {
  const run = (plan) => { const { steps, problems } = checkPlan(plan); assert.deepEqual(problems, []); return preflight(steps, new Set(), toDays(quarter)); };
  const del = (id, scope, rest) => ({ action: 'delete', id, scope, ...rest });
  // The account has one overnight entry at Home on 31 Jan, 1 Feb and 3 Feb, and one training entry at Club on 1 Feb.

  // The shape: id and scope always; a date when one day is meant.
  assert.match(checkPlan([{ action: 'delete', scope: 'all' }]).problems[0], /id \(the entry id from a snapshot\) is required/);
  assert.match(checkPlan([del('Overnight-Home', 'this')]).problems[0], /date is required with scope "this"/);
  assert.match(checkPlan([del('Overnight-Home', 'all')]).problems[0], /does not say which quarter/); // only ids ending in _YYYY_Q do
  assert.match(checkPlan([{ action: 'delete', id: 'x', scope: 'all', date: '2027-02-01', on: 'x' }]).problems[0], /unknown field "on"/);

  // Against the account.
  assert.match(run([del('nope', 'all', { date: '2027-02-01' })])[0], /no entry with this id in the quarter of 2027-02-01/);
  assert.match(run([del('Overnight-Home', 'this', { date: '2027-02-02' })])[0], /has no day on 2027-02-02; it runs 2027-01-31 to 2027-02-03/);
  assert.match(run([del('Overnight-Home', 'all', { date: '2027-02-01', type: 'training' })])[0], /points to an overnight entry, not a training/);
  assert.match(run([del('Overnight-Home', 'all', { date: '2027-02-01', name: 'Flat' })])[0], /points to an entry named "Home", not "Flat"/);
  assert.deepEqual(run([del('Overnight-Home', 'all', { date: '2027-02-01', type: 'overnight', name: 'Home' })]), [null]);

  // Later steps see what earlier steps deleted.
  assert.match(run([del('Training-Club', 'all', { date: '2027-02-01' }), del('Training-Club', 'all', { date: '2027-02-01' })])[1], /no entry with this id/);
  assert.match(run([del('Overnight-Home', 'following', { date: '2027-02-01' }), del('Overnight-Home', 'this', { date: '2027-02-03' })])[1], /has no day on 2027-02-03/);
  assert.deepEqual(run([del('Overnight-Home', 'following', { date: '2027-02-01' }), del('Overnight-Home', 'this', { date: '2027-01-31' })]), [null, null]);
  assert.deepEqual(run([del('Overnight-Home', 'this', { date: '2027-02-01' }), del('Overnight-Home', 'this', { date: '2027-02-03' })]), [null, null]);
});

test('an event over several days is one entry from its first to its last day', () => {
  const event = { v: { EventUID: 'Competition-Club', EventType: 'Competition', Description: 'Club', FilterStartInt: '20270212', FilterEndInt: '20270214', StartGeoDate: Date.UTC(2027, 1, 12, 8), DisplayStartHour: '09:00', DisplayEndHour: '17:00' } };
  const night = { v: { ...occ('Overnight', 'Home', 2027, 2, 12, '23:00', '05:00').v, FilterEndInt: '20270213' } }; // ends the next morning, still one night
  const q = { events: [], flags: [], occurrences: [event, night] };
  const [competition, overnight] = toEntries(q);
  assert.deepEqual([competition.from, competition.until, competition.days, competition.start, competition.end, competition.missingDates], ['2027-02-12', '2027-02-14', 3, '09:00', '17:00', []]);
  assert.deepEqual([overnight.from, overnight.until, overnight.days], ['2027-02-12', '2027-02-12', 1]);
  assert.deepEqual(toDays(q).map((d) => [d.type, d.date, d.until]), [['competition', '2027-02-12', '2027-02-14'], ['overnight', '2027-02-12', '2027-02-12']]);
});

test('training is all-day unless it is given times', () => {
  const step = (extra) => checkPlan([{ action: 'add', type: 'training', address: 'Club', from: '2027-02-10', ...extra }]);
  assert.deepEqual(step({}).problems, []);
  assert.deepEqual(step({ start: '09:00', end: '11:30' }).problems, []);
  assert.equal(describeStep(step({ start: '09:00', end: '11:30' }).steps[0]), 'add training at "Club", 2027-02-10, 09:00-11:30');
  assert.equal(describeStep(step({}).steps[0]), 'add training at "Club", 2027-02-10, all day');
  const row = (timed) => ({ v: { ...occ('Training', timed ? 'Gym' : 'Club', 2027, 2, 10).v, DisplayStartHour: timed ? '09:00' : '00:00', DisplayEndHour: timed ? '11:30' : '00:00', IsTimeSpecified: timed } });
  const [allDay, timed] = toEntries({ events: [], flags: [], occurrences: [row(false), row(true)] });
  assert.deepEqual([allDay.start, allDay.end, timed.start, timed.end], [null, null, '09:00', '11:30']);
});

test('a snapshot carries everything the service holds for an entry and an address', () => {
  const master = { EventUID: 'Transit-Home / Club', StartAddress: '1 Example Street, Town', EndAddress: '2 River Road, Town', StartLatitude: '51.5', StartLongitude: '7.4', EndLatitude: '48.2', EndLongitude: '11.5',
    TimezoneStart: 'Europe/London', TimezoneEnd: 'Europe/Berlin', Duration: '390', ReservationNumber: 'ABC123', ExtraInformation: '', IsTeamEvent: false };
  const row = { v: { ...occ('Transit', 'Home / Club', 2027, 2, 9, '15:30', '22:00').v, IsLocked: true } };
  const [travel] = toEntries({ events: [master], flags: [], occurrences: [row] });
  assert.deepEqual([travel.address, travel.toAddress, travel.latitude, travel.toLongitude, travel.timezone, travel.toTimezone], ['1 Example Street, Town', '2 River Road, Town', 51.5, 11.5, 'Europe/London', 'Europe/Berlin']);
  assert.deepEqual([travel.durationMinutes, travel.booking, travel.phone, travel.teamEvent, travel.locked], [390, 'ABC123', null, false, true]);
  // An entry that ends where it starts has no destination; one the service says nothing more about has nulls.
  const [night] = toEntries({ events: [{ EventUID: 'Overnight-Home', StartAddress: 'A', EndAddress: 'A', ExtraInformation: '+00 000' }], flags: [], occurrences: [occ('Overnight', 'Home', 2027, 2, 9, '23:00', '05:00')] });
  assert.deepEqual([night.toAddress, night.toTimezone, night.phone, night.locked], [null, null, '+00 000', false]);
  assert.deepEqual([toEntries(quarter)[1].address, toEntries(quarter)[1].durationMinutes], [null, null]);

  const book = new Map([['Home', { Tag: 'Home', DisplayAddress: '1 Example Street, 12345 Town', AddressLine1: 'Example Street', AddressLine2: '1', Door: null, Building: '', Floor: '2', AdditionalInformation: 'Back door',
    PostalCode: '12345', Locality: 'Town', AdministrativeArea: 'Region', Latitude: '51.5', Longitude: '7.4', IsFavorite: true, ConfirmationStatus: 'ConfirmedAsIs', createdDate: Date.UTC(2026, 11, 7), changedDate: null }]]);
  assert.deepEqual(toAddresses(book), [{ tag: 'Home', address: '1 Example Street, 12345 Town', street: 'Example Street', houseNumber: '1', door: null, building: null, floor: '2', notes: 'Back door',
    postalCode: '12345', city: 'Town', region: 'Region', latitude: 51.5, longitude: 7.4, favorite: true, confirmation: 'ConfirmedAsIs', created: '2026-12-07T00:00:00.000Z', changed: null }]);
});

