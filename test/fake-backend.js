// A small stand-in for the service, built from the request/response shapes observed live.
// All data here is invented.
import { OPS, REQUIRED_ATTRIBUTES } from '../src/client.js';

const DAY = 86400000;
const Q1 = [Date.UTC(2027, 0, 1), Date.UTC(2027, 3, 1) - 1000];
const Q3 = [Date.UTC(2027, 6, 1), Date.UTC(2027, 9, 1) - 1000];

export function sessionData({ dropOperation, dropAttribute } = {}) {
  const metadata = Object.entries(REQUIRED_ATTRIBUTES).map(([objectType, list], i) => ({
    objectType,
    entityId: objectType === 'Address.AddressSearchHelper' ? 433 : i + 1,
    attributes: Object.fromEntries(list.filter((a) => a !== dropAttribute).map((a) => [a, {}])),
  }));
  const ids = Object.values(OPS).filter((id) => id !== dropOperation && id !== OPS.listCountries);
  return { csrftoken: 'test-token', keepalive: 500000, metadata, microflows: { a: ids.slice(0, 3).join(','), b: ids.slice(3).join(',') },
    user: { attributes: { IsAnonymous: { value: false } } }, objects: [{ objectType: 'Athlete.Athlete', guid: '1', attributes: {} }] };
}

/**
 * @param {{staleSwitch?: boolean, deleteDoesNothing?: boolean, rejectSave?: boolean}} quirks
 */
export function fakeBackend(quirks = {}) {
  let seq = 100;
  const state = { calls: [], occurrences: [], addresses: [{ guid: '900', Tag: 'Home', tz: 'Europe/Berlin' }, { guid: '901', Tag: 'Club', tz: 'Europe/Berlin' }] };
  const dateInt = (ms) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '');
  // `lastMs` is for an event that ends on a later day than it starts; an overnight ends the next morning.
  const addOccurrence = (type, name, ms, start = '00:00', end = '00:00', lastMs = type === 'Overnight' ? ms + DAY : ms) => state.occurrences.push({
    guid: String(seq++), EventUID: `uid-${type}-${name}`, EventType: type, Description: name, StartGeoDate: ms,
    FilterStartInt: dateInt(ms), FilterEndInt: dateInt(lastMs), DisplayStartHour: start, DisplayEndHour: end, StartTimezoneName: 'Europe/Berlin',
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
        const time = (which) => `${v(g, `${which}Hour`) ?? '00'}:${v(g, `${which}Minute`) ?? '00'}`;
        if (v(g, 'SelectionMode') === 'SE') {
          // "Multi Day": the chosen days arrive as objects of their own; the result is one occurrence over all of them.
          const chosen = body.objects.filter((o) => o.objectType === 'Calendar.DateSelected').map((o) => body.changes[o.guid]?.DateChosen?.value).sort();
          const wanted = [];
          for (let ms = v(g, 'StartDate'); ms <= v(g, 'UntilDate'); ms += DAY) wanted.push(ms);
          if (JSON.stringify(chosen) !== JSON.stringify(wanted)) return { status: 200, json: { datavalidation: [{ errorFields: [{ name: 'ValidationFeedback', message: 'Please make sure to select day(s) in the calendar to continue.' }] }] } };
          addOccurrence(draft.type, address.Tag, wanted[0], time('Start'), time('End'), wanted.at(-1));
          return { status: 200, json: { objects: [{ objectType: 'EventEngine.EventValidationResult', guid: '800', attributes: {} }], changes: { 800: { IsValid: { value: true }, OccurrenceCount: { value: '1' } } } } };
        }
        let n = 0;
        for (let ms = v(g, 'StartDate'); ms <= v(g, 'UntilDate'); ms += DAY) { addOccurrence(draft.type, address.Tag, ms, time('Start'), time('End')); n += 1; }
        return { status: 200, json: { objects: [{ objectType: 'EventEngine.EventValidationResult', guid: '800', attributes: {} }], changes: { 800: { IsValid: { value: true }, OccurrenceCount: { value: String(n) } } } } };
      }
      case OPS.deleteEntry: {
        if (quirks.deleteDoesNothing) return { status: 200, json: {} };
        const target = state.occurrences.find((o) => o.guid === body.params.CalendarDisplayEvent.guid);
        const { IsAllEntries: all, IsSingleDelete: single } = body.params;
        const goes = (o) => (single.value ? o === target : o.EventUID === target.EventUID && (all.value || quirks.followingDeletesAll || o.FilterStartInt >= target.FilterStartInt));
        state.occurrences = state.occurrences.filter((o) => !goes(o));
        return { status: 200, json: {} };
      }
      case OPS.listCountries: {
        const all = [['Aland', 'ALA'], ['Germany', 'DEU'], ['Czech Republic', 'CZE']].map(([Name, code], i) => ({ objectType: 'Address.Country', guid: `c${i}`, attributes: { Name: { value: Name }, ISO31661A3Code: { value: code } } }));
        const page = all.slice(body.options.offset, body.options.offset + 2); // tiny pages, to exercise paging
        return { status: 200, json: { objects: [], partialObjects: page, hasMoreItems: body.options.offset + 2 < all.length } };
      }
      case OPS.newAddress:
        return { status: 200, json: { objects: [{ objectType: 'AddressKit.AddressHelper', guid: 'ah', attributes: {} }, { objectType: 'AddressKit.MapLocationHelper', guid: 'ml', attributes: {} }], changes: { ah: { IsNew: { value: true } } } } };
      case OPS.countryChosen:
        return { status: 200, json: { changes: { ah: { CountryCode: { value: v('ah', 'AddressKit.AddressHelper_Country') } } } } };
      case OPS.searchCity: {
        const places = { Town: [['Town', 1, 'North']], Twin: [['Twin', 2, 'East'], ['Twin', 3, 'West']] }[v('ah', 'SearchTerm')] ?? [];
        return { status: 200, json: { objects: places.map(([Name, id, area]) => ({ objectType: 'AddressKit.LocalityHelper', guid: `loc${id}`, attributes: { Name: { value: Name }, GeonameId: { value: String(id) }, AdministrativeArea: { value: area }, Latitude: { value: '1' }, Longitude: { value: '2' }, Population: { value: '9' } } })) } };
      }
      case OPS.cityChosen:
        return { status: 200, json: { changes: { ah: { Locality: { value: `place ${v('ah', 'SearchSelectedGeonameId')}` } } } } };
      case OPS.searchStreet: {
        const found = String(v('ah', 'SearchAddressTerm')).toLowerCase() === 'river road'; // the real search ignores case
        const item = (guid, code) => ({ objectType: 'AddressKit.AddressSearchItem', guid, attributes: { StreetName: { value: 'River Road' }, PostalCode: { value: code }, Municipality: { value: 'Town' }, DistanceMeters: { value: '5' } } });
        const twice = v('ah', 'SearchSelectedGeonameId') === '3'; // in the second "Twin", two streets share the name
        return { status: 200, json: { objects: found ? [item('st1', '111'), ...(twice ? [item('st2', '222')] : [])] : [] } };
      }
      case OPS.streetChosen:
        return { status: 200, json: { changes: { ah: { AddressLine1: { value: 'River Road' }, PostalCode: { value: body.params.AddressSearchItem.guid === 'st2' ? '222' : '111' } } } } };
      case OPS.streetAsTyped:
        return { status: 200, json: { changes: { ah: { AddressLine1: { value: v('ah', 'SearchAddressTerm') } } } } };
      case OPS.reviewAddress:
        return { status: 200, json: { changes: { ah: { IsConfirmationDisplayed: { value: Boolean(v('ah', 'AddressLine1')) }, FormattedAddress: { value: [v('ah', 'AddressLine1'), v('ah', 'AddressLine2'), v('ah', 'Floor') && `Fl ${v('ah', 'Floor')}`, v('ah', 'Locality')].filter(Boolean).join(', ') } } } } };
      case OPS.saveAddress:
        if (v('ah', 'AddressKit.AddressHelper_Address')) Object.assign(state.addresses.find((a) => a.guid === v('ah', 'AddressKit.AddressHelper_Address')), { Tag: v('ah', 'Tag') });
        else state.addresses.push({ guid: String(seq++), Tag: v('ah', 'Tag'), tz: 'Europe/Berlin' });
        return { status: 200, json: {} };
      case OPS.editAddress: {
        const a = state.addresses.find((x) => x.guid === body.params.Address.guid);
        return { status: 200, json: { objects: [{ objectType: 'AddressKit.AddressHelper', guid: 'ah', attributes: {} }, { objectType: 'AddressKit.MapLocationHelper', guid: 'ml', attributes: {} }],
          changes: { ah: { 'AddressKit.AddressHelper_Address': { value: a.guid }, Tag: { value: a.Tag }, AddressLine1: { value: 'Old Road' }, Locality: { value: 'Town' }, Floor: { value: '4' } } } } };
      }
      case OPS.deleteAddress:
        state.addresses = state.addresses.filter((a) => a.guid !== body.params.Address.guid);
        return { status: 200, json: {} };
      default: return { status: 500, json: null };
    }
  };
  return { post, state, addOccurrence, Q1, Q3 };
}
