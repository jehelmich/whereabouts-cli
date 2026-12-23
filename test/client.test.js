import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, OPS, dayMs, structureProblems, quarterOfEntryId } from '../src/client.js';
import { fakeBackend, sessionData } from './fake-backend.js';

const DAY = 86400000;
const client = (backend, data = sessionData()) => new Client(backend.post, '1', data);

test('dayMs accepts real dates only', () => {
  assert.equal(dayMs('2027-01-09'), Date.UTC(2027, 0, 9));
  assert.throws(() => dayMs('2027-02-30'), /not a real calendar date/);
  assert.throws(() => dayMs('09.01.2027'), /YYYY-MM-DD/);
});

test('structure check passes on the known shape and names what changed', () => {
  assert.deepEqual(structureProblems(sessionData()), []);
  assert.match(structureProblems(sessionData({ dropOperation: OPS.saveEntry })).join(), /saveEntry/);
  assert.match(structureProblems(sessionData({ dropAttribute: 'UntilDate' })).join(), /CalendarEvent\.UntilDate/);
});

test('no write is sent when the service has changed', async () => {
  const b = fakeBackend();
  const c = client(b, sessionData({ dropOperation: OPS.deleteEntry }));
  await assert.rejects(c.add({ type: 'Training', addressTag: 'Club', from: '2027-01-10' }), /has changed, so nothing was written/);
  await assert.rejects(c.delete({ id: 'uid-Training-Club', date: '2027-01-10', scope: 'this' }), /has changed/);
  assert.equal(b.state.calls.length, 0);
});

test('add sends a range and trusts only the count the service reports', async () => {
  const b = fakeBackend();
  const r = await client(b).add({ type: 'Overnight', addressTag: 'Home', from: '2027-01-09', until: '2027-01-31', start: '23:00', end: '05:00', phone: '+100' });
  assert.equal(r.occurrences, 23);
  const save = b.state.calls.find((x) => x.operationId === OPS.saveEntry);
  const draft = save.changes[save.params.CalendarEvent.guid];
  assert.equal(draft.StartDate.value, Date.UTC(2027, 0, 9));
  assert.equal(draft.UntilDate.value, Date.UTC(2027, 0, 31) + DAY - 1000);
  assert.equal(draft.SelectionMode.value, 'FT');
  assert.deepEqual([draft.StartHour.value, draft.EndHour.value, draft.ExtraInformation.value], ['23', '05', '+100']);
  assert.equal(draft.TimezoneStart.value, 'Europe/Berlin');
  // The address helper created on the client is sent along, pointing at the chosen address.
  const helperGuid = draft['Calendar.CalendarEvent_AddressSearchHelper_Start'].value;
  assert.equal(BigInt(helperGuid) >> 48n, 433n);
  assert.equal(save.changes[helperGuid]['Address.AddressSearchHelper_Address_Selected'].value, '900');
  assert.ok(save.objects.some((x) => x.guid === helperGuid));
});

test('add refuses bad input before any write', async () => {
  const b = fakeBackend();
  const c = client(b);
  await assert.rejects(c.add({ type: 'Training', addressTag: 'Nowhere', from: '2027-01-10' }), /No address tagged "Nowhere"/);
  await assert.rejects(c.add({ type: 'Overnight', addressTag: 'Home', from: '2027-01-10' }), /need start and end/);
  await assert.rejects(c.add({ type: 'Training', addressTag: 'Club', from: '2027-03-30', until: '2027-04-02' }), /cannot span two quarters/);
  await assert.rejects(c.add({ type: 'Transit', addressTag: 'Home', from: '2027-01-09', start: '15:30', end: '22:00' }), /needs a destination address and a transport/);
  assert.equal(b.state.calls.filter((x) => x.operationId === OPS.saveEntry).length, 0);
});

test('a rejected save is reported as not saved', async () => {
  const b = fakeBackend({ rejectSave: true });
  await assert.rejects(client(b).add({ type: 'Training', addressTag: 'Club', from: '2027-01-10' }), /The service refused this: StartDate: Please enter a valid start date/);
});

test('delete goes by the entry id and verifies by reading again', async () => {
  const b = fakeBackend();
  const c = client(b);
  for (let d = 10; d <= 12; d++) b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, d));
  await assert.rejects(c.delete({ id: 'uid-Training-Gym', date: '2027-01-10', scope: 'all' }), /no entry with id "uid-Training-Gym"/);
  await assert.rejects(c.delete({ id: 'uid-Training-Club', date: '2027-01-20', scope: 'this' }), /has no day on 2027-01-20/);
  await assert.rejects(c.delete({ id: 'uid-Training-Club', scope: 'this' }), /does not say which quarter|needs the date/);
  assert.equal(b.state.calls.filter((x) => x.operationId === OPS.deleteEntry).length, 0);

  await c.delete({ id: 'uid-Training-Club', date: '2027-01-11', scope: 'this' });
  assert.equal(b.state.occurrences.length, 2);
  const sent = b.state.calls.find((x) => x.operationId === OPS.deleteEntry).params;
  assert.deepEqual([sent.IsSingleDelete.value, sent.IsAllEntries.value], [true, false]);
});

test('an id that ends in year and quarter needs no date to delete the whole entry', async () => {
  assert.deepEqual(['abc_M_TR_FT_1797934940494_2027_1', 'x_2027_3', 'x_2027_4', 'uid-Training-Club', 'x_2027_5'].map(quarterOfEntryId), ['2027-01-01', '2027-07-01', '2027-10-01', null, null]);
  const b = fakeBackend();
  b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, 10));
  b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, 11));
  for (const o of b.state.occurrences) o.EventUID = 'abc_M_TR_FT_1_2027_1';
  assert.deepEqual(await client(b).delete({ id: 'abc_M_TR_FT_1_2027_1', scope: 'all' }), { deleted: true, remainingDays: 0 });
  assert.equal(b.state.occurrences.length, 0);
});

test('delete with scope all removes the series; an ignored delete is reported', async () => {
  const b = fakeBackend();
  for (let d = 10; d <= 12; d++) b.addOccurrence('Timeslot', 'Home', Date.UTC(2027, 0, d, 6), '07:00', '08:00');
  await client(b).delete({ id: 'uid-Timeslot-Home', date: '2027-01-10', scope: 'all' });
  assert.equal(b.state.occurrences.length, 0);

  const stuck = fakeBackend({ deleteDoesNothing: true });
  stuck.addOccurrence('Training', 'Club', Date.UTC(2027, 0, 10));
  await assert.rejects(client(stuck).delete({ id: 'uid-Training-Club', date: '2027-01-10', scope: 'this' }), /still there/);
});

test('delete with scope following removes that day and later days of the same entry only', async () => {
  const b = fakeBackend();
  for (let d = 10; d <= 14; d++) b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, d));
  const result = await client(b).delete({ id: 'uid-Training-Club', date: '2027-01-12', scope: 'following' });
  assert.deepEqual(result, { deleted: true, remainingDays: 2 });
  assert.deepEqual(b.state.occurrences.map((o) => o.FilterStartInt), ['20270110', '20270111']);
  const sent = b.state.calls.find((x) => x.operationId === OPS.deleteEntry).params;
  assert.deepEqual([sent.IsSingleDelete.value, sent.IsAllEntries.value], [false, false]);
});

test('a delete that removed more or less than its scope is reported', async () => {
  const b = fakeBackend({ followingDeletesAll: true });
  for (let d = 10; d <= 14; d++) b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, d));
  await assert.rejects(client(b).delete({ id: 'uid-Training-Club', date: '2027-01-12', scope: 'following' }), /not as asked: 0 earlier and 0 later/);
});

test('rows from another quarter are never returned (the stale-read trap)', async () => {
  const b = fakeBackend({ staleSwitch: true });
  b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, 10));
  const q = await client(b).quarter('2027-07-02');
  assert.equal(q.start, b.Q3[0]);
  assert.equal(q.occurrences.length, 0);
});

test('an address is added through country, city and street lookups, then read back', async () => {
  const b = fakeBackend();
  const c = client(b);
  const r = await c.addAddress({ tag: 'Lake', country: 'cze', city: 'Town', street: 'river road' });
  assert.equal(r.address, 'River Road, place 1');
  assert.ok((await c.addresses()).has('Lake')); // the cached address book was refreshed
  const chosen = b.state.calls.find((x) => x.operationId === OPS.countryChosen);
  assert.equal(chosen.changes.ah['AddressKit.AddressHelper_Country'].value, 'c2'); // found on the second page
  assert.equal(chosen.changes.ah.IsNew.value, true); // what the service sent is sent back
});

test('an ambiguous city or unknown street stops before anything is saved', async () => {
  const b = fakeBackend();
  const c = client(b);
  const saves = () => b.state.calls.filter((x) => x.operationId === OPS.saveAddress).length;
  await assert.rejects(c.addAddress({ tag: 'A', country: 'Germany', city: 'Twin', street: 'River Road' }), /ambiguous.*cityId 2: Twin, East.*cityId 3: Twin, West/);
  await assert.rejects(c.addAddress({ tag: 'A', country: 'Germany', city: 'Town', street: 'No Such' }), /not found near Town.*streetAsTyped/);
  await assert.rejects(c.addAddress({ tag: 'A', country: 'Atlantis', city: 'Town', street: 'River Road' }), /No country "Atlantis"/);
  await assert.rejects(c.addAddress({ tag: 'Home', country: 'Germany', city: 'Town', street: 'River Road' }), /already exists/);
  assert.equal(saves(), 0);
  // The two escape hatches: pick the city by id, keep the street line as typed.
  assert.equal((await c.addAddress({ tag: 'A', country: 'Germany', city: 'Twin', cityId: '3', street: 'Farm 12', streetAsTyped: true })).address, 'Farm 12, place 3');
  assert.equal(saves(), 1);
});

test('travel sends two distinct address pickers, each with its own address', async () => {
  const b = fakeBackend();
  await client(b).add({ type: 'Transit', addressTag: 'Home', toAddressTag: 'Club', from: '2027-01-09', start: '15:30', end: '22:00', transport: 'Plane', booking: 'ABC123' });
  const save = b.state.calls.find((x) => x.operationId === OPS.saveEntry);
  const draft = save.changes[save.params.CalendarEvent.guid];
  const [from, to] = [draft['Calendar.CalendarEvent_AddressSearchHelper_Start'].value, draft['Calendar.CalendarEvent_AddressSearchHelper_End'].value];
  assert.notEqual(from, to); // ids this large must not be built with ordinary numbers, or the two collapse into one
  assert.deepEqual([save.changes[from], save.changes[to]].map((c) => c['Address.AddressSearchHelper_Address_Selected'].value), ['900', '901']);
  assert.deepEqual([draft.TravelType.value, draft.ReservationNumber.value, draft.UntilDate.value, draft.SelectionMode], ['Plane', 'ABC123', Date.UTC(2027, 0, 9), undefined]);
});

test('address details are sent as their own fields, and a postal code picks between same-named streets', async () => {
  const b = fakeBackend();
  const c = client(b);
  await assert.rejects(c.addAddress({ tag: 'A', country: 'Germany', city: 'Twin', cityId: '3', street: 'River Road' }), /ambiguous.*postalCode 111.*postalCode 222/);
  const r = await c.addAddress({ tag: 'A', country: 'Germany', city: 'Twin', cityId: '3', street: 'River Road', postalCode: '222', houseNumber: '7', floor: '2' });
  assert.equal(r.address, 'River Road, 7, Fl 2, place 3');
  const save = b.state.calls.find((x) => x.operationId === OPS.saveAddress);
  assert.deepEqual([save.changes.ah.PostalCode.value, save.changes.ah.AddressLine2.value, save.changes.ah.Door], ['222', '7', undefined]);
});

test('an address is renamed and its details changed in place, then deleted', async () => {
  const b = fakeBackend();
  const c = client(b);
  const r = await c.editAddress({ tag: 'Home', newTag: 'House', houseNumber: '9', floor: '' });
  assert.equal(r.address, 'Old Road, 9, Town'); // floor cleared, the rest of the stored address kept
  assert.deepEqual([...(await c.addresses()).keys()], ['House', 'Club']);
  assert.equal(b.state.addresses[0].guid, '900'); // the same address, not a new one
  await assert.rejects(c.editAddress({ tag: 'House', newTag: 'Club' }), /already exists/);
  await assert.rejects(c.deleteAddress({ tag: 'Home' }), /No address tagged "Home"/);
  await c.deleteAddress({ tag: 'House' });
  assert.deepEqual([...(await c.addresses()).keys()], ['Club']);
});

test('competition and travel are one event: single day, or the website\'s Multi Day form over several', async () => {
  const b = fakeBackend();
  const c = client(b);
  const save = () => b.state.calls.findLast((x) => x.operationId === OPS.saveEntry);
  const sent = () => save().changes[save().params.CalendarEvent.guid];
  await c.add({ type: 'Competition', addressTag: 'Club', from: '2027-01-09', start: '08:00', end: '18:00' });
  assert.deepEqual([sent().UntilDate.value, sent().SelectionMode, sent().IsTimeSpecified], [Date.UTC(2027, 0, 9), undefined, undefined]);

  // Over several days: mode SE, the last day at midnight, and one DateSelected object per day tied to the calendar helper.
  const result = await c.add({ type: 'Competition', addressTag: 'Club', from: '2027-01-12', until: '2027-01-14', start: '09:00', end: '17:00' });
  assert.deepEqual(result, { occurrences: 3 }); // three days, stored as one occurrence
  assert.deepEqual([sent().SelectionMode.value, sent().StartDate.value, sent().UntilDate.value, sent().Is24Hour.value], ['SE', Date.UTC(2027, 0, 12), Date.UTC(2027, 0, 14), true]);
  const chosen = save().objects.filter((o) => o.objectType === 'Calendar.DateSelected');
  assert.deepEqual(chosen.map((o) => save().changes[o.guid].DateChosen.value), [12, 13, 14].map((d) => Date.UTC(2027, 0, d)));
  assert.ok(chosen.every((o) => save().changes[o.guid]['Calendar.DateSelected_CalendarHelper'].value === save().params.CalendarHelper.guid));
  assert.equal(new Set(chosen.map((o) => o.guid)).size, 3);
  const stored = b.state.occurrences.filter((o) => o.FilterStartInt === '20270112');
  assert.deepEqual(stored.map((o) => [o.FilterEndInt, o.DisplayStartHour, o.DisplayEndHour]), [['20270114', '09:00', '17:00']]);

  // A journey past midnight is a two-day travel event.
  await c.add({ type: 'Transit', addressTag: 'Home', toAddressTag: 'Club', transport: 'Train', from: '2027-01-18', until: '2027-01-19', start: '22:00', end: '01:30' });
  assert.deepEqual([sent().SelectionMode.value, sent().TravelType.value], ['SE', 'Train']);
  // The repeating types keep the "From - To" form.
  await c.add({ type: 'Training', addressTag: 'Club', from: '2027-01-20', until: '2027-01-21' });
  assert.equal(sent().SelectionMode.value, 'FT');
});

test('same-named places are told apart by street and postal code, or the address is refused', async () => {
  const b = fakeBackend();
  const c = client(b);
  // "Twin" exists twice. River Road has postal code 111 in both, and 222 only in the second.
  assert.equal((await c.checkAddress({ tag: 'A', country: 'Germany', city: 'Twin', street: 'River Road', postalCode: '222' })).address, 'River Road, place 3');
  await assert.rejects(c.checkAddress({ tag: 'A', country: 'Germany', city: 'Twin', street: 'River Road', postalCode: '111' }), /ambiguous in Germany: the street is found in 2 of them\. Repeat the step with one of these as cityId/);
  await assert.rejects(c.checkAddress({ tag: 'A', country: 'Germany', city: 'Twin', street: 'River Road', postalCode: '999' }), /with postalCode 999 is not found in any of the 2 places named "Twin".*postalCode 111.*postalCode 222/);
  await assert.rejects(c.checkAddress({ tag: 'A', country: 'Germany', city: 'Twin', street: 'Farm 12', streetAsTyped: true }), /with streetAsTyped there is no street lookup to tell the places apart/);
  await assert.rejects(c.checkAddress({ tag: 'A', country: 'Germany', city: 'Twin', cityId: '9', street: 'River Road' }), /not found in Germany with cityId 9/);
  assert.equal(b.state.calls.filter((x) => x.operationId === OPS.saveAddress).length, 0); // checking never saves

  // The form must end on the chosen place, whichever was looked into last.
  assert.equal((await c.addAddress({ tag: 'A', country: 'Germany', city: 'Twin', street: 'River Road', postalCode: '222' })).address, 'River Road, place 3');
});

test('training is sent without times, or with them when given', async () => {
  const b = fakeBackend();
  const c = client(b);
  const sent = () => { const save = b.state.calls.findLast((x) => x.operationId === OPS.saveEntry); return save.changes[save.params.CalendarEvent.guid]; };
  await c.add({ type: 'Training', addressTag: 'Club', from: '2027-01-10' });
  assert.deepEqual([sent().IsTimeSpecified, sent().StartHour], [undefined, undefined]);
  await c.add({ type: 'Training', addressTag: 'Club', from: '2027-01-11', start: '09:00', end: '11:30' });
  assert.deepEqual([sent().IsTimeSpecified.value, sent().StartHour.value, sent().EndMinute.value], [true, '09', '30']);
  await assert.rejects(c.add({ type: 'Training', addressTag: 'Club', from: '2027-01-12', start: '09:00' }), /start and end go together/);
});

