import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, OPS, dayMs, structureProblems } from '../src/client.js';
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
  await assert.rejects(c.delete({ type: 'Training', name: 'Club', date: '2027-01-10', scope: 'this' }), /has changed/);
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

test('delete needs exactly one match and verifies by reading again', async () => {
  const b = fakeBackend();
  const c = client(b);
  for (let d = 10; d <= 12; d++) b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, d));
  await assert.rejects(c.delete({ type: 'Training', name: 'Club', date: '2027-01-20', scope: 'this' }), /0 entries match/);
  b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, 10)); // a duplicate on the same day
  await assert.rejects(c.delete({ type: 'Training', name: 'Club', date: '2027-01-10', scope: 'this' }), /2 entries match/);
  assert.equal(b.state.calls.filter((x) => x.operationId === OPS.deleteEntry).length, 0);

  await c.delete({ type: 'Training', name: 'Club', date: '2027-01-11', scope: 'this' });
  assert.equal(b.state.occurrences.length, 3);
  const sent = b.state.calls.find((x) => x.operationId === OPS.deleteEntry).params;
  assert.deepEqual([sent.IsSingleDelete.value, sent.IsAllEntries.value], [true, false]);
});

test('delete with scope all removes the series; an ignored delete is reported', async () => {
  const b = fakeBackend();
  for (let d = 10; d <= 12; d++) b.addOccurrence('Timeslot', 'Home', Date.UTC(2027, 0, d, 6), '07:00', '08:00');
  await client(b).delete({ type: 'Timeslot', name: 'Home', date: '2027-01-10', scope: 'all' });
  assert.equal(b.state.occurrences.length, 0);

  const stuck = fakeBackend({ deleteDoesNothing: true });
  stuck.addOccurrence('Training', 'Club', Date.UTC(2027, 0, 10));
  await assert.rejects(client(stuck).delete({ type: 'Training', name: 'Club', date: '2027-01-10', scope: 'this' }), /still there/);
});

test('delete with scope following removes that day and later days of the same entry only', async () => {
  const b = fakeBackend();
  for (let d = 10; d <= 14; d++) b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, d));
  const result = await client(b).delete({ type: 'Training', name: 'Club', date: '2027-01-12', scope: 'following' });
  assert.deepEqual(result, { deleted: true, remainingDays: 2 });
  assert.deepEqual(b.state.occurrences.map((o) => o.FilterStartInt), ['20270110', '20270111']);
  const sent = b.state.calls.find((x) => x.operationId === OPS.deleteEntry).params;
  assert.deepEqual([sent.IsSingleDelete.value, sent.IsAllEntries.value], [false, false]);
});

test('a delete that removed more or less than its scope is reported', async () => {
  const b = fakeBackend({ followingDeletesAll: true });
  for (let d = 10; d <= 14; d++) b.addOccurrence('Training', 'Club', Date.UTC(2027, 0, d));
  await assert.rejects(client(b).delete({ type: 'Training', name: 'Club', date: '2027-01-12', scope: 'following' }), /not as asked: 0 earlier and 0 later/);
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

test('a competition is sent as a single-day event, never as a range', async () => {
  const b = fakeBackend();
  const c = client(b);
  // As a range, the service repeats the event daily and stretches each repeat over the whole range.
  await assert.rejects(c.add({ type: 'Competition', addressTag: 'Club', from: '2027-01-09', until: '2027-01-10', start: '08:00', end: '18:00' }), /single day; add one per day/);
  await c.add({ type: 'Competition', addressTag: 'Club', from: '2027-01-09', start: '08:00', end: '18:00' });
  const save = b.state.calls.find((x) => x.operationId === OPS.saveEntry);
  const draft = save.changes[save.params.CalendarEvent.guid];
  assert.deepEqual([draft.UntilDate.value, draft.SelectionMode, draft.IsTimeSpecified], [Date.UTC(2027, 0, 9), undefined, undefined]);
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
