// A small stand-in for the service, built from the request/response shapes observed live.
// All data here is invented.
import { OPS } from '../src/client.js';

const DAY = 86400000;
const Q1 = [Date.UTC(2027, 0, 1), Date.UTC(2027, 3, 1) - 1000];
const Q3 = [Date.UTC(2027, 6, 1), Date.UTC(2027, 9, 1) - 1000];

export function sessionData({ dropOperation, dropAttribute } = {}) {
  const attrs = (list) => Object.fromEntries(list.map((a) => [a, {}]));
  const metadata = [
    ['Calendar.CalendarEvent', 6, ['EventType', 'StartDate', 'EndDate', 'UntilDate', 'SelectionMode', 'IsTimeSpecified', 'StartHour', 'StartMinute', 'EndHour', 'EndMinute', 'TimezoneStart', 'TimezoneEnd', 'ExtraInformation', 'Calendar.CalendarEvent_TimeZone_Start', 'Calendar.CalendarEvent_TimeZone_End', 'Calendar.CalendarEvent_AddressSearchHelper_Start', 'Calendar.CalendarEvent_AddressSearchHelper_End']],
    ['Calendar.CalendarDisplayEvent', 21, ['EventUID', 'EventType', 'Description', 'FilterStartInt', 'StartGeoDate', 'DisplayStartHour', 'DisplayEndHour', 'StartTimezoneName']],
    ['Calendar.CalendarHelper', 66, ['QuarterStartUTCEpoch', 'QuarterEndUTCEpoch', 'CalendarShownDate']],
    ['Calendar.Flag', 73, ['IssueType', 'DateInt', 'EventType']],
    ['Address.AddressSearchHelper', 433, ['IsSearchExecuted', 'SelectionType', 'City', 'Country', 'FreeSearchAddress', 'Address.AddressSearchHelper_Country', 'Address.AddressSearchHelper_Selected_AddressHelper', 'Address.AddressSearchHelper_AddressSnapshot_Selected', 'Address.AddressSearchHelper_AddressHelper_Edit', 'Address.AddressSearchHelper_Address_Selected']],
    ['Address.Address', 371, ['Tag', 'DisplayAddress', 'IsArchived']],
    ['System.TimeZone', 388, ['Code']],
    ['EventEngine.EventValidationResult', 437, ['IsValid', 'OccurrenceCount']],
    ['EventEngine.Event', 237, ['EventUID', 'Duration']],
  ].map(([objectType, entityId, list]) => ({ objectType, entityId, attributes: attrs(list.filter((a) => a !== dropAttribute)) }));
  const ids = Object.values(OPS).filter((id) => id !== dropOperation);
  return { csrftoken: 'test-token', keepalive: 500000, metadata, microflows: { a: ids.slice(0, 3).join(','), b: ids.slice(3).join(',') },
    user: { attributes: { IsAnonymous: { value: false } } }, objects: [{ objectType: 'Athlete.Athlete', guid: '1', attributes: {} }] };
}

/**
 * @param {{staleSwitch?: boolean, deleteDoesNothing?: boolean, rejectSave?: boolean}} quirks
 */
export function fakeBackend(quirks = {}) {
  let seq = 100;
  const state = { calls: [], occurrences: [], addresses: [{ guid: '900', Tag: 'Home', tz: 'Europe/Berlin' }, { guid: '901', Tag: 'Club', tz: 'Europe/Berlin' }] };
  const addOccurrence = (type, name, ms, start = '00:00', end = '00:00') => state.occurrences.push({
    guid: String(seq++), EventUID: `uid-${type}-${name}`, EventType: type, Description: name, StartGeoDate: ms,
    FilterStartInt: new Date(ms).toISOString().slice(0, 10).replaceAll('-', ''), DisplayStartHour: start, DisplayEndHour: end, StartTimezoneName: 'Europe/Berlin',
  });
  const calendar = ([start, end], shownStart = start, shownEnd = end) => {
    const helper = { objectType: 'Calendar.CalendarHelper', guid: '50', attributes: { QuarterStartUTCEpoch: { value: String(start) }, QuarterEndUTCEpoch: { value: String(end) } } };
    const shown = state.occurrences.filter((o) => o.StartGeoDate >= shownStart && o.StartGeoDate <= shownEnd);
    const objects = [helper, ...shown.map((o) => ({ objectType: 'Calendar.CalendarDisplayEvent', guid: o.guid, attributes: {} }))];
    const changes = Object.fromEntries(shown.map((o) => [o.guid, Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'guid').map(([k, v]) => [k, { value: v }]))]));
    return { objects, changes };
  };
  let draft;
  const post = async (body) => {
    state.calls.push(body);
    const v = (guid, key) => body.changes?.[guid]?.[key]?.value;
    switch (body.operationId) {
      case OPS.openCalendar: return { status: 200, json: calendar(Q1) };
      case OPS.switchQuarter: {
        const ms = v('50', 'CalendarShownDate');
        const q = ms >= Q3[0] ? Q3 : Q1;
        // The observed trap: the right quarter's helper, but the previous quarter's rows.
        return { status: 200, json: quirks.staleSwitch ? calendar(q, ...Q1) : calendar(q) };
      }
      case OPS.listAddresses:
        if (!body.options) return { status: 560, json: { type: 'exception', result: 560 } }; // as observed live
        return { status: 200, json: { objects: state.addresses.map((a) => ({ objectType: 'Address.Address', guid: a.guid, attributes: { Tag: { value: a.Tag }, DisplayAddress: { value: `${a.Tag} street` }, IsArchived: { value: false } } })) } };
      case OPS.newEntry:
        draft = { guid: String(seq++), type: body.params.ENUM_EventType.value };
        return { status: 200, json: { objects: [{ objectType: 'Calendar.CalendarEvent', guid: draft.guid, attributes: {} }, { objectType: 'Calendar.CalendarHelper', guid: '50', attributes: {} }], changes: { [draft.guid]: { EventType: { value: draft.type } } } } };
      case OPS.addressTimeZone:
        return { status: 200, json: { objects: [{ objectType: 'System.TimeZone', guid: '700', attributes: { Code: { value: 'Europe/Berlin' } } }] } };
      case OPS.saveEntry: {
        if (quirks.rejectSave) return { status: 200, json: { datavalidation: [{ errorFields: [{ name: 'StartDate', message: 'Please enter a valid start date' }] }] } };
        const g = draft.guid;
        const helperGuid = v(g, 'Calendar.CalendarEvent_AddressSearchHelper_Start');
        const address = state.addresses.find((a) => a.guid === v(helperGuid, 'Address.AddressSearchHelper_Address_Selected'));
        let n = 0;
        for (let ms = v(g, 'StartDate'); ms <= v(g, 'UntilDate'); ms += DAY) { addOccurrence(draft.type, address.Tag, ms, `${v(g, 'StartHour') ?? '00'}:${v(g, 'StartMinute') ?? '00'}`); n += 1; }
        return { status: 200, json: { objects: [{ objectType: 'EventEngine.EventValidationResult', guid: '800', attributes: {} }], changes: { 800: { IsValid: { value: true }, OccurrenceCount: { value: String(n) } } } } };
      }
      case OPS.deleteEntry: {
        if (quirks.deleteDoesNothing) return { status: 200, json: {} };
        const target = state.occurrences.find((o) => o.guid === body.params.CalendarDisplayEvent.guid);
        state.occurrences = state.occurrences.filter((o) => (body.params.IsAllEntries.value ? o.EventUID !== target.EventUID : o !== target));
        return { status: 200, json: {} };
      }
      default: return { status: 500, json: null };
    }
  };
  return { post, state, addOccurrence, Q1, Q3 };
}
