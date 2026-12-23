// Direct client for Athlete Center's backend endpoint (POST /xas/).
//
// Everything in this file was established against the live service on 2026-12-22.
// Behaviour that was not verified is refused, not attempted.
//
// How the backend works (observed):
//  - One endpoint, POST /xas/, JSON body {action:"runtimeOperation", operationId, params, changes, objects}.
//  - Auth is the session cookie plus an X-Csrf-Token header. A wrong token gives 401.
//  - Responses carry `objects` (shape, with a server hash) and `changes` (values, keyed by guid).
//    A value may live in either place; always read changes first, then attributes (see `value`).
//  - Form state is not stored on the server between calls. Every call must send back the
//    non-persistent objects it refers to (`objects`) together with their current values (`changes`).
//  - A rejected save returns HTTP 200 with a `datavalidation` array and no validation result.
//    A successful save returns an EventEngine.EventValidationResult {IsValid, OccurrenceCount}.
//  - The calendar helper object is tied to ONE quarter. Dates outside it are rejected
//    ("Please enter a valid start date"). Switch quarter with OPS.switchQuarter first.
//  - After a quarter switch the occurrences for that quarter are in the switch response itself.
//    The website's separate "filter occurrences" operation returned the previous quarter's rows
//    in testing and is deliberately not used here.
//  - Times shown on an occurrence (DisplayStartHour/DisplayEndHour) are local to the entry's address.

/** Operation ids as deployed on 2026-12-22. `structureProblems` must find nothing before any write. */
export const OPS = {
  openCalendar: 'mGTrAMcW+l+FcLQnvrtXqw', // params {} -> CalendarHelper, Events, DisplayEvents, Flags (current quarter)
  switchQuarter: 'TUJ+ZKvNdlmuLM4iG4LPSw', // params {CalendarHelper, Athlete}; set CalendarShownDate on the helper first
  listAddresses: 'WND69YdfZFiUNlLWv7CErA', // params {Athlete} -> Address.Address[]
  newEntry: 'QnL/bOSD+F6aM5q1m0ik7Q', // params {ENUM_EventType, CalendarHelper_CurrentContext, Athlete} -> CalendarEvent draft
  addressTimeZone: 'h886TR6r6FiCtDfIxgaHvA', // params {AddressSearchHelper} -> System.TimeZone
  saveEntry: 'IRkDiwL0vFKy3HqhAtQ+fQ', // params {CalendarHelper, CalendarEvent, Athlete}
  deleteEntry: 'DYSFAkwqzVi122YYG4LNRg', // params {CalendarDisplayEvent, IsSingleDelete, IsAllEntries, Athlete}
  // New address: every step takes params {AddressHelper, MapLocationHelper} unless noted.
  listCountries: 'Y1B1ifXOdlO+RfFk4u0j1A', // params {}, paged through `options`; rows arrive in `partialObjects`
  newAddress: 'bkIEYiWMt166WRWtpTLqSQ', // params {Athlete} -> AddressHelper, MapLocationHelper, SecurityMeasureHelper
  countryChosen: 'E2L9IHsbTVaPnsWjU/ht5A', // after Tag and country are set -> time zone, country code
  searchCity: 'U4OXrqdM91aR7IlEI0Fvgw', // after SearchTerm is set -> LocalityHelper rows
  cityChosen: 'GFxa3Hs1oF6xaPCkCKCxOQ', // after SearchSelectedGeonameId is set -> Locality, AdministrativeArea
  searchStreet: '6pXuuanXd12SSDaN1k9FWw', // after SearchAddressTerm is set -> AddressSearchItem rows
  streetChosen: '+pFHxVKyj1KhsmNcM3+MWQ', // params also {AddressSearchItem} -> AddressLine1, PostalCode, coordinates
  streetAsTyped: '6E2EnTZcRliM9JZnvByvkQ', // keeps SearchAddressTerm as AddressLine1 (the site's "keep what you typed")
  reviewAddress: 'AWx6XPD5UF67OT57br5Uiw', // -> IsConfirmationDisplayed, FormattedAddress
  saveAddress: 'UmBs958VvF2U/9yEBrTb1g',
  editAddress: 'fD5fpGq/E1q2a17SdvDMDg', // opens the same form, filled from an existing address
  deleteAddress: 'apfTlnT/gVi3oIEP6vF43g', // -> Address.Address
};

/** Entry types (backend names) whose add is verified end to end. */
export const VERIFIED_ADD = new Set(['Training', 'Overnight', 'Timeslot', 'Competition', 'Transit']);
/** Values the travel form offers for the means of transport. */
export const TRANSPORT = ['Plane', 'Train', 'Boat', 'Other'];

const DAY_MS = 86400000;

/**
 * What this client relies on, checked against the service's own description of itself
 * (the `metadata` and `microflows` parts of its session data) before any write.
 */
export const REQUIRED_ATTRIBUTES = {
  'Calendar.CalendarEvent': ['EventType', 'StartDate', 'EndDate', 'UntilDate', 'SelectionMode', 'IsTimeSpecified', 'StartHour', 'StartMinute', 'EndHour', 'EndMinute', 'Is24Hour',
    'TimezoneStart', 'TimezoneEnd', 'ExtraInformation', 'TravelType', 'ReservationNumber', 'Calendar.CalendarEvent_TimeZone_Start', 'Calendar.CalendarEvent_TimeZone_End',
    'Calendar.CalendarEvent_AddressSearchHelper_Start', 'Calendar.CalendarEvent_AddressSearchHelper_End'],
  'Calendar.CalendarDisplayEvent': ['EventUID', 'EventType', 'Description', 'FilterStartInt', 'FilterEndInt', 'StartGeoDate', 'DisplayStartHour', 'DisplayEndHour', 'IsTimeSpecified', 'StartTimezoneName'],
  'Calendar.CalendarHelper': ['QuarterStartUTCEpoch', 'QuarterEndUTCEpoch', 'CalendarShownDate'],
  'Calendar.Flag': ['IssueType', 'DateInt', 'EventType'],
  'Calendar.DateSelected': ['DateChosen', 'Calendar.DateSelected_CalendarHelper'],
  'Address.AddressSearchHelper': ['IsSearchExecuted', 'SelectionType', 'City', 'Country', 'FreeSearchAddress', 'Address.AddressSearchHelper_Country',
    'Address.AddressSearchHelper_Selected_AddressHelper', 'Address.AddressSearchHelper_AddressSnapshot_Selected',
    'Address.AddressSearchHelper_AddressHelper_Edit', 'Address.AddressSearchHelper_Address_Selected'],
  'Address.Address': ['Tag', 'DisplayAddress', 'IsArchived'],
  'Address.Country': ['Name', 'ISO31661A3Code'],
  'AddressKit.AddressHelper': ['AddressLine2', 'Door', 'Building', 'Floor', 'AdditionalInformation', 'Tag', 'AddressKit.AddressHelper_Country', 'SearchLocalityLanguage', 'SearchTerm', 'SearchSelectedGeonameId',
    'SearchAddressLanguage', 'SearchAddressTerm', 'Locality', 'AddressLine1', 'PostalCode', 'IsConfirmationDisplayed', 'FormattedAddress'],
  'AddressKit.MapLocationHelper': ['AddressLatitude', 'AddressLongitude'],
  'AddressKit.LocalityHelper': ['Name', 'GeonameId', 'AdministrativeArea', 'Latitude', 'Longitude', 'Population'],
  'AddressKit.AddressSearchItem': ['StreetName', 'Municipality', 'PostalCode', 'DistanceMeters'],
  'System.TimeZone': ['Code'],
  'EventEngine.EventValidationResult': ['IsValid', 'OccurrenceCount'],
  'EventEngine.Event': ['EventUID', 'Duration'],
};

/**
 * Compare the service's self-description with what this client was written against.
 * @returns {string[]} problems; empty means the structure is as expected
 */
export function structureProblems(sessionData) {
  const problems = [];
  const entities = new Map((sessionData?.metadata ?? []).map((e) => [e.objectType, e]));
  for (const [type, attrs] of Object.entries(REQUIRED_ATTRIBUTES)) {
    const entity = entities.get(type);
    if (!entity) { problems.push(`entity ${type} is gone`); continue; }
    for (const a of attrs) if (!(a in (entity.attributes ?? {}))) problems.push(`${type}.${a} is gone`);
  }
  const known = new Set(Object.values(sessionData?.microflows ?? {}).flatMap((v) => String(v).split(',')));
  // The country list is a plain data read and is not in the service's list of operations.
  for (const [name, id] of Object.entries(OPS)) if (name !== 'listCountries' && !known.has(id)) problems.push(`operation "${name}" (${id}) is no longer offered`);
  return problems;
}

export class BackendError extends Error {}

/**
 * A date in the quarter an entry id belongs to, or null. The ids the service gives end in the year
 * and the quarter ("…_2027_1"); when one does not, the caller has to give a date instead.
 */
export function quarterOfEntryId(id) {
  const m = /_(\d{4})_([1-4])$/.exec(String(id));
  return m ? `${m[1]}-${String(Number(m[2]) * 3 - 2).padStart(2, '0')}-01` : null;
}

/** What the service itself said in an answer, word for word: field messages of a refusal, or an error description. */
function serviceWords(json) {
  const fields = (json?.datavalidation ?? []).flatMap((d) => d.errorFields ?? []).map((f) => `${f.name}: ${f.message}`);
  return [...fields, json?.description, json?.message].filter((t) => typeof t === 'string' && t).join('; ');
}

/** Read a value that may be in `changes` or in the object's attributes. */
export function value(json, obj, key) {
  const c = json.changes?.[obj.guid]?.[key];
  if (c !== undefined) return c.value;
  return obj.attributes?.[key]?.value;
}

const ofType = (json, type) => (json.objects ?? []).filter((o) => o.objectType === type);

function flat(json, obj) {
  const out = { _guid: obj.guid };
  for (const k of Object.keys(obj.attributes ?? {})) out[k] = value(json, obj, k);
  for (const k of Object.keys(json.changes?.[obj.guid] ?? {})) out[k] = json.changes[obj.guid][k].value;
  return out;
}

/** UTC midnight of a YYYY-MM-DD date. Entry dates are sent as UTC midnights. */
export function dayMs(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  if (!m) throw new Error(`Expected a date as YYYY-MM-DD, got "${iso}"`);
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  if (new Date(ms).toISOString().slice(0, 10) !== iso) throw new Error(`"${iso}" is not a real calendar date`);
  return ms;
}

function hhmm(s) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s ?? '');
  if (!m) throw new Error(`Expected a time as HH:MM (24h), got "${s}"`);
  return [m[1], m[2]];
}

/** The objects of one form, kept in step with the service: what it sent, plus what we set. */
class Form {
  constructor() { this.objects = new Map(); this.changes = {}; }
  absorb(json) {
    for (const o of json.objects ?? []) if (!this.objects.has(o.guid)) this.objects.set(o.guid, o);
    for (const [guid, c] of Object.entries(json.changes ?? {})) this.changes[guid] = { ...this.changes[guid], ...c };
    return json;
  }
  set(guid, values) {
    this.changes[guid] = { ...this.changes[guid] };
    for (const [k, v] of Object.entries(values)) this.changes[guid][k] = { value: v };
  }
  get(guid, key) { return this.changes[guid]?.[key]?.value ?? this.objects.get(guid)?.attributes?.[key]?.value; }
  state() { return { objects: [...this.objects.values()], changes: this.changes }; }
}

/** How many same-named places are looked into before asking for a cityId instead. */
const MAX_PLACES_TRIED = 12;

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** Plan fields for the optional parts of an address, and the form fields that hold them. */
export const ADDRESS_DETAILS = { houseNumber: 'AddressLine2', door: 'Door', building: 'Building', floor: 'Floor', notes: 'AdditionalInformation' };
const details = (spec) => Object.fromEntries(Object.entries(ADDRESS_DETAILS).filter(([k]) => spec[k] !== undefined).map(([k, field]) => [field, String(spec[k])]));

export class Client {
  /**
   * @param {(body: object) => Promise<{status: number, json: any}>} post sends one body to /xas/ with cookie + CSRF
   * @param {string} athleteGuid the logged-in athlete's object id
   * @param {object} sessionData the service's start-up response
   */
  constructor(post, athleteGuid, sessionData) {
    this.post = post;
    this.athlete = athleteGuid;
    this.problems = structureProblems(sessionData);
    // Ids of objects created on the client are (entity id << 48) + a counter, as the website does it.
    // The counters are null only if the structure check already failed.
    const firstId = (type) => { const id = sessionData?.metadata?.find((e) => e.objectType === type)?.entityId; return id == null ? null : (BigInt(id) << 48n) + 1000n; };
    this.addressHelperId = firstId('Address.AddressSearchHelper');
    this.dateSelectedId = firstId('Calendar.DateSelected');
  }

  /** Writes are refused unless the service still looks the way this client expects. */
  #assertStructure() {
    if (this.problems.length) throw new BackendError(`Athlete Center has changed, so nothing was written. ${this.problems.join('; ')}`);
  }

  async call(operationId, params, state = {}) {
    const body = { action: 'runtimeOperation', operationId, params, validationGuids: [], changes: state.changes ?? {}, objects: state.objects ?? [] };
    if (state.options) body.options = state.options;
    const { status, json } = await this.post(body);
    if (status !== 200 || !json) throw new BackendError(`The service answered ${status}${serviceWords(json) ? `: ${serviceWords(json)}` : ''} (operation ${operationId})`);
    // A refusal arrives as HTTP 200 with a `datavalidation` list. It is passed on in the service's own words.
    if (json.datavalidation?.length) throw new BackendError(`The service refused this: ${serviceWords(json)}`);
    return json;
  }

  /** Read one quarter: the one containing `iso`, or the one the service opens by default. */
  async quarter(iso) {
    let src = await this.call(OPS.openCalendar, {});
    let helper = ofType(src, 'Calendar.CalendarHelper')[0];
    if (!helper) throw new BackendError('No calendar helper in the calendar response');
    const bounds = () => [Number(value(src, helper, 'QuarterStartUTCEpoch')), Number(value(src, helper, 'QuarterEndUTCEpoch'))];
    let [start, end] = bounds();
    const ms = iso ? dayMs(iso) : start;
    if (!(ms >= start && ms <= end)) {
      const changes = { [helper.guid]: { ...(src.changes?.[helper.guid] ?? {}), CalendarShownDate: { value: ms } } };
      src = await this.call(OPS.switchQuarter, { CalendarHelper: { guid: helper.guid }, Athlete: { guid: this.athlete } }, { changes, objects: [helper] });
      helper = ofType(src, 'Calendar.CalendarHelper')[0];
      if (!helper) throw new BackendError('No calendar helper in the quarter-switch response');
      [start, end] = bounds();
    }
    if (!(ms >= start && ms <= end)) throw new BackendError(`Could not open the quarter containing ${iso}`);

    const occurrences = ofType(src, 'Calendar.CalendarDisplayEvent')
      .map((obj) => ({ obj, changes: src.changes?.[obj.guid] ?? {}, v: flat(src, obj) }))
      // Defence in depth: never return rows outside the quarter we asked for.
      .filter((o) => o.v.EventUID && Number(o.v.StartGeoDate) >= start - DAY_MS && Number(o.v.StartGeoDate) <= end + DAY_MS);
    return {
      start, end, helper,
      helperChanges: src.changes?.[helper.guid] ?? {},
      occurrences,
      events: ofType(src, 'EventEngine.Event').map((o) => flat(src, o)).filter((e) => e.EventUID),
      flags: ofType(src, 'Calendar.Flag').map((o) => flat(src, o)).filter((f) => f.IssueType),
    };
  }

  /** Address book, keyed by tag. Throws on duplicate tags because writes address entries by tag. */
  async addresses() {
    if (this.addressBook) return this.addressBook;
    // A list read must carry `options` (even empty); without it the service answers with status 560.
    const json = await this.call(OPS.listAddresses, { Athlete: { guid: this.athlete } }, { options: {} });
    const byTag = new Map();
    for (const obj of ofType(json, 'Address.Address')) {
      const a = flat(json, obj);
      if (a.IsArchived) continue;
      if (byTag.has(a.Tag)) throw new BackendError(`Two addresses share the tag "${a.Tag}"; rename one in the address book`);
      byTag.set(a.Tag, a);
    }
    this.addressBook = byTag;
    return byTag;
  }

  /** Find a country by English name or three-letter code (e.g. "Germany" or "DEU"). */
  async #country(wanted) {
    for (let offset = 0; offset < 1000;) {
      const json = await this.call(OPS.listCountries, {}, { options: { offset, amount: 100, sort: [], wantCount: false, extraXpath: '' } });
      const rows = json.partialObjects ?? [];
      const hit = rows.find((c) => same(c.attributes?.Name?.value, wanted) || same(c.attributes?.ISO31661A3Code?.value, wanted));
      if (hit) return hit.guid;
      if (!json.hasMoreItems || rows.length === 0) break;
      offset += rows.length; // by what actually came back, in case the page size is capped
    }
    throw new Error(`No country "${wanted}"; use the English name or the three-letter code`);
  }

  /** Open the website's address form (new, or filled from an existing address) and return a way to step through it. */
  async #addressForm(op, params) {
    const form = new Form();
    const opened = form.absorb(await this.call(op, params));
    const helper = ofType(opened, 'AddressKit.AddressHelper')[0];
    const map = ofType(opened, 'AddressKit.MapLocationHelper')[0];
    if (!helper || !map) throw new BackendError('The backend did not return an address form');
    const own = { AddressHelper: { guid: helper.guid }, MapLocationHelper: { guid: map.guid } };
    const step = async (stepOp, values, extraParams = {}) => {
      if (values) form.set(helper.guid, values);
      return stepOp ? form.absorb(await this.call(stepOp, { ...extraParams, ...own }, form.state())) : null; // no op: fields only
    };
    /** The website's confirmation step: the service formats the address and says whether it would accept it. Saves nothing. */
    const review = async () => {
      await step(OPS.reviewAddress);
      if (form.get(helper.guid, 'IsConfirmationDisplayed') !== true) throw new BackendError('The backend did not accept the address for confirmation; nothing was saved');
      return form.get(helper.guid, 'FormattedAddress');
    };
    /** Review, save, and confirm the tag is in the address book afterwards. */
    const save = async (tag) => {
      const formatted = await review();
      await step(OPS.saveAddress);
      this.addressBook = undefined;
      if (!(await this.addresses()).has(tag)) throw new BackendError(`The address "${tag}" is not in the address book after saving`);
      return { address: formatted };
    };
    return { step, review, save };
  }

  /**
   * Fill in the website's address form from a plan step, up to but not including the save:
   * country, then a city search, then a street search within that city. Refuses when what was
   * given does not identify exactly one place and one street. Nothing here is stored by the service.
   *
   * Several places can share a name. They are told apart by `cityId` if given; otherwise by the
   * street: a place is possible only if the street (with the postal code, if given) is found there,
   * and the address is accepted only if exactly one place is possible.
   */
  async #fillAddress(spec) {
    this.#assertStructure();
    for (const k of ['tag', 'country', 'city', 'street']) if (!spec[k]) throw new Error(`${k} is required`);
    if ((await this.addresses()).has(spec.tag)) throw new Error(`An address tagged "${spec.tag}" already exists`);
    const countryGuid = await this.#country(spec.country);
    const form = await this.#addressForm(OPS.newAddress, { Athlete: { guid: this.athlete } });
    const { step } = form;
    const at = (o, k) => o.attributes[k]?.value;

    await step(OPS.countryChosen, { Tag: spec.tag, 'AddressKit.AddressHelper_Country': countryGuid, SearchLocalityLanguage: 'en' });
    const found = ofType(await step(OPS.searchCity, { SearchTerm: spec.city }), 'AddressKit.LocalityHelper');
    const cityLine = (c) => `cityId ${at(c, 'GeonameId')}: ${at(c, 'Name')}, ${at(c, 'AdministrativeArea') ?? '?'} (lat ${at(c, 'Latitude')}, lon ${at(c, 'Longitude')}, population ${at(c, 'Population') ?? '?'})`;
    const streetLine = (i) => `${at(i, 'StreetName')}, postalCode ${at(i, 'PostalCode') ?? '?'} ${at(i, 'Municipality') ?? ''} (${at(i, 'DistanceMeters') ?? '?'} m from the centre)`;
    const named = found.filter((c) => same(at(c, 'Name'), spec.city));
    let cities = spec.cityId ? found.filter((c) => String(at(c, 'GeonameId')) === String(spec.cityId)) : named.length ? named : found;
    if (cities.length === 0) throw new Error(`City "${spec.city}" is not found in ${spec.country}${spec.cityId ? ` with cityId ${spec.cityId}` : ''}. ${found.length ? `Found: ${found.map(cityLine).join('; ')}` : 'No candidates.'}`);
    const cityUnclear = (list, why) => new Error(`City "${spec.city}" is ambiguous in ${spec.country}: ${why}. Repeat the step with one of these as cityId. ${list.map(cityLine).join('; ')}`);
    if (cities.length > MAX_PLACES_TRIED) throw cityUnclear(cities, `${cities.length} places share the name`);
    if (cities.length > 1 && spec.streetAsTyped) throw cityUnclear(cities, 'with streetAsTyped there is no street lookup to tell the places apart');

    // The search knows streets, not house numbers; those go in a field of their own (see ADDRESS_DETAILS).
    // The street is always searched, also with streetAsTyped: the search is what puts the typed line into the form.
    const streetsIn = async (city) => {
      await step(OPS.cityChosen, { SearchSelectedGeonameId: at(city, 'GeonameId') });
      const streets = ofType(await step(OPS.searchStreet, { SearchAddressLanguage: 'en', SearchAddressTerm: spec.street }), 'AddressKit.AddressSearchItem');
      return { city, streets, matches: streets.filter((i) => same(at(i, 'StreetName'), spec.street) && (!spec.postalCode || same(at(i, 'PostalCode'), spec.postalCode))) };
    };
    let chosen = await streetsIn(cities[0]);
    if (cities.length > 1) {
      const tried = [chosen];
      for (const city of cities.slice(1)) tried.push(await streetsIn(city));
      const possible = tried.filter((t) => t.matches.length > 0);
      if (possible.length > 1) throw cityUnclear(possible.map((t) => t.city), `the street is found in ${possible.length} of them${spec.postalCode ? '' : '; a postalCode may tell them apart'}`);
      if (possible.length === 0) throw new Error(`Street "${spec.street}"${spec.postalCode ? ` with postalCode ${spec.postalCode}` : ''} is not found in any of the ${cities.length} places named "${spec.city}". Streets found there: ${tried.flatMap((t) => t.streets.map(streetLine)).join('; ') || 'none'}. Places: ${cities.map(cityLine).join('; ')}`);
      chosen = possible[0] === tried.at(-1) ? possible[0] : await streetsIn(possible[0].city); // the form must end on the chosen place
    }

    if (spec.streetAsTyped) await step(OPS.streetAsTyped);
    else if (chosen.matches.length === 1) await step(OPS.streetChosen, null, { AddressSearchItem: { guid: chosen.matches[0].guid } });
    else throw new Error(`Street "${spec.street}" is ${chosen.matches.length ? 'ambiguous' : 'not found'} near ${spec.city}. Candidates: ${chosen.streets.map(streetLine).join('; ') || 'none'}. Repeat with the postalCode of the one meant, or set streetAsTyped to save the street line exactly as given (no postal code, located at the city centre).`);

    await step(null, details(spec));
    return form;
  }

  /**
   * Add an address to the address book.
   * @param {{tag: string, country: string, city: string, street: string, postalCode?: string, cityId?: string, streetAsTyped?: boolean,
   *   houseNumber?: string, door?: string, building?: string, floor?: string, notes?: string}} spec
   * @returns {Promise<{address: string}>} the address as the service formatted it
   */
  async addAddress(spec) {
    return (await this.#fillAddress(spec)).save(spec.tag);
  }

  /**
   * Everything `addAddress` does except the save: the same lookups and the service's own
   * confirmation step. Throws exactly where `addAddress` would. Changes nothing.
   * @returns {Promise<{address: string}>} the address as the service would store it
   */
  async checkAddress(spec) {
    return { address: await (await this.#fillAddress(spec)).review() };
  }

  /**
   * Change the tag or the optional details of an existing address. Its location (country, city,
   * street) cannot be changed here: delete the address and add the new one.
   * @param {{tag: string, newTag?: string, houseNumber?: string, door?: string, building?: string, floor?: string, notes?: string}} spec
   *   an empty string clears a detail
   */
  async editAddress(spec) {
    this.#assertStructure();
    const book = await this.addresses();
    const address = book.get(spec.tag);
    if (!address) throw new Error(`No address tagged "${spec.tag}" in the address book`);
    const tag = spec.newTag ?? spec.tag;
    if (tag !== spec.tag && book.has(tag)) throw new Error(`An address tagged "${tag}" already exists`);
    const { step, save } = await this.#addressForm(OPS.editAddress, { Address: { guid: address._guid } });
    await step(null, { Tag: tag, ...details(spec) });
    const saved = await save(tag);
    if (tag !== spec.tag && (await this.addresses()).has(spec.tag)) throw new BackendError(`Saved "${tag}", but "${spec.tag}" is still in the address book; re-read`);
    return saved;
  }

  /** Delete one address from the address book, by its tag. */
  async deleteAddress(spec) {
    this.#assertStructure();
    const address = (await this.addresses()).get(spec.tag);
    if (!address) throw new Error(`No address tagged "${spec.tag}" in the address book`);
    await this.call(OPS.deleteAddress, { Address: { guid: address._guid } });
    this.addressBook = undefined;
    if ((await this.addresses()).has(spec.tag)) throw new BackendError(`Delete was accepted but "${spec.tag}" is still in the address book`);
    return { deleted: true };
  }

  #newAddressHelper(addressGuid) {
    const guid = String(this.addressHelperId++);
    const nulls = ['Address.AddressSearchHelper_Country', 'Address.AddressSearchHelper_Selected_AddressHelper', 'City', 'FreeSearchAddress',
      'Address.AddressSearchHelper_AddressSnapshot_Selected', 'Country', 'Address.AddressSearchHelper_AddressHelper_Edit', 'Address.AddressSearchHelper_Address_Selected'];
    const attributes = { IsSearchExecuted: { value: false }, SelectionType: { value: 'My_Address' } };
    for (const k of nulls) attributes[k] = { value: null };
    return { obj: { objectType: 'Address.AddressSearchHelper', guid, attributes }, changes: { 'Address.AddressSearchHelper_Address_Selected': { value: addressGuid } } };
  }

  /** A client-side address picker pointing at one address-book entry, with that address's time zone. */
  async #place(tag) {
    const address = (await this.addresses()).get(tag);
    if (!address) throw new Error(`No address tagged "${tag}" in the address book`);
    const picker = this.#newAddressHelper(address._guid);
    const json = await this.call(OPS.addressTimeZone, { AddressSearchHelper: { guid: picker.obj.guid } }, { changes: { [picker.obj.guid]: picker.changes }, objects: [picker.obj] });
    const tz = ofType(json, 'System.TimeZone')[0];
    if (!tz) throw new BackendError(`No time zone returned for address "${tag}"`);
    return { ...picker, tzGuid: tz.guid, tzCode: tz.attributes.Code.value };
  }

  /**
   * Add one entry. Training, overnight, timeslot and competition cover every day from `from` to
   * `until` (inclusive) at one address. Travel is a single day from one address to another.
   * @param {{type: string, addressTag: string, toAddressTag?: string, from: string, until?: string,
   *   start?: string, end?: string, phone?: string, transport?: string, booking?: string}} spec
   * @returns {Promise<{occurrences: number}>} the server's own count of days created
   */
  async add(spec) {
    this.#assertStructure();
    if (!VERIFIED_ADD.has(spec.type)) throw new Error(`Adding is not verified for type "${spec.type}"`);
    const travel = spec.type === 'Transit';
    // Training is all-day unless times are given; the website's form leaves them empty by default.
    if (Boolean(spec.start) !== Boolean(spec.end)) throw new Error('start and end go together');
    const timed = Boolean(spec.start && spec.end);
    if (!timed && spec.type !== 'Training') throw new Error(`${spec.type} entries need start and end`);
    const fromMs = dayMs(spec.from);
    const untilMs = dayMs(spec.until ?? spec.from);
    if (untilMs < fromMs) throw new Error('until is before from');
    // Travel and competition are one event with a free start and end time, not a daily repeat.
    // On one day they are sent in the form's default "Single Day" mode. Over several days they are
    // sent as the website's "Multi Day" mode does it (recorded 2026-12-23): one event that runs from
    // the start time on the first day to the end time on the last. Sent as a "From - To" range, as
    // the repeating types are, the service made one entry per day and stretched each over the range.
    const event = travel || spec.type === 'Competition';
    const single = event && untilMs === fromMs;
    const multiDay = event && !single;
    if (travel && !(spec.toAddressTag && TRANSPORT.includes(spec.transport))) throw new Error(`A travel entry needs a destination address and a transport: ${TRANSPORT.join(', ')}`);

    const origin = await this.#place(spec.addressTag);
    const destination = travel ? await this.#place(spec.toAddressTag) : origin;
    const q = await this.quarter(spec.from);
    // Observed 2026-12-23: a range ending in the next quarter is refused with "Please enter a valid until date".
    if (untilMs > q.end) throw new Error('An entry cannot span two quarters; split it at the quarter boundary');

    const draftJson = await this.call(OPS.newEntry,
      { ENUM_EventType: { value: spec.type }, CalendarHelper_CurrentContext: { guid: q.helper.guid }, Athlete: { guid: this.athlete } },
      { changes: { [q.helper.guid]: q.helperChanges }, objects: [q.helper] });
    const draft = ofType(draftJson, 'Calendar.CalendarEvent')[0];
    const helper = ofType(draftJson, 'Calendar.CalendarHelper')[0];
    if (!draft || !helper) throw new BackendError('The backend did not return a draft entry');

    const set = {
      TimezoneStart: origin.tzCode, TimezoneEnd: destination.tzCode,
      'Calendar.CalendarEvent_TimeZone_Start': origin.tzGuid, 'Calendar.CalendarEvent_TimeZone_End': destination.tzGuid,
      'Calendar.CalendarEvent_AddressSearchHelper_Start': origin.obj.guid, 'Calendar.CalendarEvent_AddressSearchHelper_End': destination.obj.guid,
      StartDate: fromMs, EndDate: fromMs,
    };
    const chosenDays = []; // "Multi Day" only: one object per day, as the website's day picker makes them
    if (event) {
      if (travel) set.TravelType = spec.transport;
      if (travel && spec.booking) set.ReservationNumber = spec.booking;
    }
    if (single) {
      // As the website's form sends it: the default "single day" mode, no range, no IsTimeSpecified.
      set.UntilDate = fromMs;
    } else if (multiDay) {
      Object.assign(set, { UntilDate: untilMs, SelectionMode: 'SE', Is24Hour: true });
      for (let ms = fromMs; ms <= untilMs; ms += DAY_MS) {
        chosenDays.push({
          obj: { guid: String(this.dateSelectedId++), objectType: 'Calendar.DateSelected', attributes: { DateChosen: { value: null, readonly: false }, 'Calendar.DateSelected_CalendarHelper': { value: null, readonly: false } } },
          changes: { DateChosen: { value: ms }, 'Calendar.DateSelected_CalendarHelper': { value: helper.guid } },
        });
      }
    } else {
      set.UntilDate = untilMs + DAY_MS - 1000; // last second of the final day, as the website sends it for ranges
      set.SelectionMode = 'FT'; // "From - To"
      if (timed) set.IsTimeSpecified = true;
    }
    if (timed) {
      const [sh, sm] = hhmm(spec.start);
      const [eh, em] = hhmm(spec.end);
      Object.assign(set, { StartHour: sh, StartMinute: sm, EndHour: eh, EndMinute: em });
    }
    if (spec.phone) set.ExtraInformation = spec.phone; // "Phone number for this entry"
    const draftChanges = { ...(draftJson.changes?.[draft.guid] ?? {}) };
    for (const [k, v] of Object.entries(set)) draftChanges[k] = { value: v };

    const pickers = travel ? [origin, destination] : [origin];
    const changes = { [draft.guid]: draftChanges, [helper.guid]: draftJson.changes?.[helper.guid] ?? {} };
    for (const p of [...pickers, ...chosenDays]) changes[p.obj.guid] = p.changes;
    const saved = await this.call(OPS.saveEntry,
      { CalendarHelper: { guid: helper.guid }, CalendarEvent: { guid: draft.guid }, Athlete: { guid: this.athlete } },
      { changes, objects: [draft, helper, ...pickers.map((p) => p.obj), ...chosenDays.map((d) => d.obj)] });
    const result = ofType(saved, 'EventEngine.EventValidationResult').map((o) => flat(saved, o))[0];
    if (!result || result.IsValid !== true) throw new BackendError('The backend did not confirm the entry as valid; treat it as NOT saved and re-read');
    const days = Math.round((untilMs - fromMs) / DAY_MS) + 1;
    const expected = multiDay ? 1 : days; // a multi-day event is one occurrence that spans its days
    const occurrences = Number(result.OccurrenceCount);
    if (occurrences !== expected) throw new BackendError(`Saved, but the backend created ${occurrences} occurrence(s) where ${expected} were intended; re-read and correct`);
    return { occurrences: days };
  }

  /**
   * Delete by exact match. Refuses unless exactly one occurrence matches type + name + date.
   * @param {{type: string, name: string, date: string, scope: 'this'|'following'|'all'}} spec
   *   `date` is the day the entry is listed under (for overnights: the evening it starts).
   *   scope 'this' removes that day only; 'following' that day and every later day of the same entry
   *   (both flags false, as the website's "This and future entries" sends it); 'all' the whole entry.
   */
  async delete(spec) {
    this.#assertStructure();
    if (!['this', 'following', 'all'].includes(spec.scope)) throw new Error('scope must be "this", "following" or "all"');
    const quarterDate = spec.date ?? quarterOfEntryId(spec.id);
    if (!quarterDate) throw new Error(`Entry id "${spec.id}" does not say which quarter it is in; give a date`);
    if (spec.scope !== 'all' && !spec.date) throw new Error(`scope "${spec.scope}" needs the date of the day meant`);
    const q = await this.quarter(quarterDate);
    const before = q.occurrences.filter((x) => x.v.EventUID === spec.id).sort((a, b) => Number(a.v.FilterStartInt) - Number(b.v.FilterStartInt));
    if (before.length === 0) throw new Error(`Refusing to delete: no entry with id "${spec.id}" in the quarter of ${quarterDate}`);
    const dateInt = spec.date ? spec.date.replaceAll('-', '') : String(before[0].v.FilterStartInt);
    const o = before.find((x) => String(x.v.FilterStartInt) === dateInt);
    if (!o) throw new Error(`Refusing to delete: entry "${spec.id}" has no day on ${spec.date}`);
    await this.call(OPS.deleteEntry,
      { CalendarDisplayEvent: { guid: o.obj.guid }, IsSingleDelete: { value: spec.scope === 'this' }, IsAllEntries: { value: spec.scope === 'all' }, Athlete: { guid: this.athlete } },
      { changes: { [o.obj.guid]: o.changes, [q.helper.guid]: q.helperChanges }, objects: [o.obj, q.helper] });
    // The quarter is read again: the day itself must be gone, and the rest of the entry must be what the scope promises.
    const after = (await this.quarter(quarterDate)).occurrences.filter((x) => x.v.EventUID === spec.id);
    if (after.some((x) => String(x.v.FilterStartInt) === dateInt)) throw new BackendError('Delete was accepted but the entry is still there; nothing more was attempted');
    const later = after.filter((x) => String(x.v.FilterStartInt) > dateInt).length;
    const earlier = after.length - later;
    const earlierBefore = before.filter((x) => String(x.v.FilterStartInt) < dateInt).length;
    const wrong = spec.scope === 'all' ? after.length > 0
      : spec.scope === 'following' ? later > 0 || earlier !== earlierBefore
        : after.length !== before.length - 1;
    if (wrong) throw new BackendError(`Deleted, but not as asked: ${earlier} earlier and ${later} later day(s) of the entry remain; re-read and correct`);
    return { deleted: true, remainingDays: after.length };
  }
}
