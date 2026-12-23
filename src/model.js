// Pure functions: turn what the service returns into plain data, and check a plan before it runs.
// No network, no clock, no files, so everything here is unit-tested.

import { dayMs, quarterOfEntryId, VERIFIED_ADD, TRANSPORT, ADDRESS_DETAILS } from './client.js';

/** Public names for the service's entry types. */
export const TYPE_NAMES = { training: 'Training', overnight: 'Overnight', timeslot: 'Timeslot', travel: 'Transit', competition: 'Competition' };
const PUBLIC_NAME = Object.fromEntries(Object.entries(TYPE_NAMES).map(([k, v]) => [v, k]));

const isoDate = (yyyymmdd) => `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
const DAY_MS = 86400000;

/** Calendar quarter of a date, e.g. "2027-Q1". Entries cannot cross a quarter. */
export const quarterKey = (iso) => `${iso.slice(0, 4)}-Q${Math.ceil(Number(iso.slice(5, 7)) / 3)}`;

/** Types that are one event from a start to an end, possibly days apart, not a daily repeat. */
const EVENT_TYPES = new Set(['Competition', 'Transit']);

/** Each day from `from` to `until`, as YYYY-MM-DD. */
function eachDay(from, until) {
  const out = [];
  for (let ms = dayMs(from); ms <= dayMs(until); ms += DAY_MS) out.push(new Date(ms).toISOString().slice(0, 10));
  return out;
}

function toDay(v, masters) {
  const master = masters.get(v.EventUID);
  // A training entry has times only if it was given some; without, the service lists it as 00:00 to 00:00.
  const timed = v.EventType !== 'Training' || v.IsTimeSpecified === true || v.IsTimeSpecified === 'true';
  const first = isoDate(String(v.FilterStartInt));
  return {
    date: first,
    // The day the row ends on. Only an event can end on a later day than it is listed on; an
    // overnight also ends the next morning, but belongs to the evening it starts.
    until: EVENT_TYPES.has(v.EventType) && v.FilterEndInt ? isoDate(String(v.FilterEndInt)) : first,
    type: PUBLIC_NAME[v.EventType] ?? v.EventType,
    name: v.Description,
    start: timed ? v.DisplayStartHour : null,
    end: timed ? v.DisplayEndHour : null,
    timezone: timed ? (master?.TimezoneStart ?? v.StartTimezoneName ?? null) : null,
    entry: v.EventUID,
  };
}

const byDateTypeName = (a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type) || a.name.localeCompare(b.name);

/**
 * One row per entry per day.
 * `date` is the day the service lists the entry under; for an overnight that is the evening it starts.
 */
export function toDays(quarter) {
  const masters = new Map(quarter.events.map((e) => [e.EventUID, e]));
  return quarter.occurrences.map(({ v }) => toDay(v, masters)).sort(byDateTypeName);
}


/**
 * One row per entry as the service stores it (a single day, or a series over a date range).
 * `missingDates` lists days inside the range that were removed from the series.
 */
/** The address book as the service holds it, under the names a plan uses where there is one. */
export function toAddresses(book) {
  const text = (v) => (v == null || v === '' ? null : String(v));
  const number = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const when = (v) => (number(v) == null ? null : new Date(number(v)).toISOString());
  return [...book.values()].map((a) => ({
    tag: a.Tag, address: text(a.DisplayAddress),
    street: text(a.AddressLine1), houseNumber: text(a.AddressLine2), door: text(a.Door), building: text(a.Building), floor: text(a.Floor), notes: text(a.AdditionalInformation),
    postalCode: text(a.PostalCode), city: text(a.Locality), region: text(a.AdministrativeArea),
    latitude: number(a.Latitude), longitude: number(a.Longitude),
    favorite: a.IsFavorite === true, confirmation: text(a.ConfirmationStatus), created: when(a.createdDate), changed: when(a.changedDate),
  }));
}

export function toEntries(quarter) {
  const masters = new Map(quarter.events.map((e) => [e.EventUID, e]));
  const groups = new Map();
  const locked = new Set(quarter.occurrences.filter(({ v }) => v.IsLocked === true || v.IsLocked === 'true').map(({ v }) => v.EventUID));
  for (const { v } of quarter.occurrences) {
    if (!groups.has(v.EventUID)) groups.set(v.EventUID, []);
    groups.get(v.EventUID).push(toDay(v, masters));
  }
  return [...groups.values()].map((days) => {
    days.sort(byDateTypeName);
    const first = days[0];
    const until = days.map((d) => d.until).sort().at(-1);
    const present = new Set(days.flatMap((d) => eachDay(d.date, d.until)));
    const missingDates = [];
    for (let ms = dayMs(first.date); ms <= dayMs(until); ms += DAY_MS) {
      const iso = new Date(ms).toISOString().slice(0, 10);
      if (!present.has(iso)) missingDates.push(iso);
    }
    // Everything else the service returns for the stored entry. A field it does not hold is null.
    const m = masters.get(first.entry) ?? {};
    const text = (v) => (v == null || v === '' ? null : String(v));
    const number = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
    const elsewhere = text(m.EndAddress) && m.EndAddress !== m.StartAddress; // ends somewhere other than where it starts
    return {
      id: first.entry, type: first.type, name: first.name, from: first.date, until, days: present.size, start: first.start, end: first.end, timezone: first.timezone, missingDates,
      address: text(m.StartAddress), latitude: number(m.StartLatitude), longitude: number(m.StartLongitude),
      toAddress: elsewhere ? text(m.EndAddress) : null, toLatitude: elsewhere ? number(m.EndLatitude) : null, toLongitude: elsewhere ? number(m.EndLongitude) : null,
      toTimezone: elsewhere ? text(m.TimezoneEnd) : null,
      durationMinutes: number(m.Duration), phone: text(m.ExtraInformation), booking: text(m.ReservationNumber),
      teamEvent: m.IsTeamEvent === true || m.IsTeamEvent === 'true', locked: locked.has(first.entry),
    };
  }).sort((a, b) => a.from.localeCompare(b.from) || a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
}

/** Days the service flags. `date` is null for a flag on the quarter as a whole. */
export function toIssues(quarter) {
  return quarter.flags
    .map((f) => ({ date: /^\d{8}$/.test(String(f.DateInt)) ? isoDate(String(f.DateInt)) : null, issue: f.IssueType, type: PUBLIC_NAME[f.EventType] ?? f.EventType }))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

const DETAIL_KEYS = Object.keys(ADDRESS_DETAILS);
const DETAIL_SCHEMA = Object.fromEntries(DETAIL_KEYS.map((k) => [k, { type: 'string' }]));
const ALLOWED_KEYS = { add: ['action', 'type', 'address', 'to', 'transport', 'booking', 'from', 'until', 'start', 'end', 'phone'], delete: ['action', 'id', 'scope', 'date', 'type', 'name'], add_address: ['action', 'tag', 'country', 'city', 'street', 'postalCode', 'cityId', 'streetAsTyped', ...DETAIL_KEYS],
  edit_address: ['action', 'tag', 'newTag', ...DETAIL_KEYS], delete_address: ['action', 'tag'] };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** JSON Schema of a plan, for consumers that want to validate before calling. */
export const PLAN_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'whereabouts plan',
  description: 'Steps run in order and stop at the first failure. An entry cannot cross a calendar quarter.',
  type: 'array',
  minItems: 1,
  items: {
    oneOf: [
      {
        type: 'object',
        description: 'Create one entry from `from` to `until` inclusive. overnight, timeslot and training repeat on every day of the range. competition and travel are one event: it starts at `start` on `from` and ends at `end` on `until`.',
        required: ['action', 'type', 'address', 'from'],
        additionalProperties: false,
        properties: {
          action: { const: 'add' },
          type: { enum: ['training', 'overnight', 'timeslot', 'competition', 'travel'], description: 'training is all-day unless start and end are given; the others need start and end' },
          address: { type: 'string', description: 'A `tag` from the snapshot address list. For travel: where the journey starts' },
          to: { type: 'string', description: 'Travel only, required: tag of the address where the journey ends' },
          transport: { enum: ['plane', 'train', 'boat', 'other'], description: 'Travel only, required' },
          booking: { type: 'string', description: 'Travel only, optional: booking reference or flight number' },
          from: { type: 'string', format: 'date', description: 'YYYY-MM-DD. For overnight: the evening the night starts' },
          until: { type: 'string', format: 'date', description: 'Last day, inclusive. Defaults to `from`. For competition and travel: the day the event ends' },
          start: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description: 'Local time at the address' },
          end: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description: 'Local time at the address. For overnight it may be on the next morning. For competition and travel with `until`, it is the time on the last day' },
          phone: { type: 'string', description: 'Optional phone number for this entry' },
        },
      },
      {
        type: 'object',
        description: 'Add an address to the address book. Later steps may use its tag.',
        required: ['action', 'tag', 'country', 'city', 'street'],
        additionalProperties: false,
        properties: {
          action: { const: 'add_address' },
          tag: { type: 'string', description: 'Short unique label, e.g. "Home"' },
          country: { type: 'string', description: 'English name or three-letter code, e.g. "Germany" or "DEU"' },
          city: { type: 'string', description: 'City, town or village as the service knows it' },
          street: { type: 'string', description: 'Street name only, without a house number' },
          postalCode: { type: 'string', description: 'Only when several streets share the name: the postal code of the one meant, from the candidates listed in the error' },
          ...DETAIL_SCHEMA,
          streetAsTyped: { type: 'boolean', description: 'Save the street line exactly as given instead of looking it up; for places without street names' },
          cityId: { type: 'string', description: 'Only when the city name is ambiguous: an id from the candidates listed in the error' },
        },
      },
      {
        type: 'object',
        description: 'Rename an address or change its optional details. An empty string clears a detail. To change where it is, delete it and add a new one.',
        required: ['action', 'tag'],
        additionalProperties: false,
        properties: { action: { const: 'edit_address' }, tag: { type: 'string' }, newTag: { type: 'string' }, ...DETAIL_SCHEMA },
      },
      {
        type: 'object',
        description: 'Delete one address from the address book. Entries already made with it keep their own copy of the address.',
        required: ['action', 'tag'],
        additionalProperties: false,
        properties: { action: { const: 'delete_address' }, tag: { type: 'string' } },
      },
      {
        type: 'object',
        description: 'Delete the one entry of this type and name listed on this date.',
        required: ['action', 'id', 'scope'],
        additionalProperties: false,
        properties: {
          action: { const: 'delete' },
          id: { type: 'string', description: 'The entry `id` from a snapshot. An entry is deleted by its id and nothing else' },
          scope: { enum: ['this', 'following', 'all'], description: '`this` removes one day; `following` that day and every later day of the entry; `all` the whole entry' },
          date: { type: 'string', format: 'date', description: 'The day meant. Required for `this` and `following`; optional for `all`' },
          type: { enum: Object.keys(TYPE_NAMES), description: 'Optional cross-check: the step is blocked if the entry is of another type' },
          name: { type: 'string', description: 'Optional cross-check: the step is blocked if the entry has another name' },
        },
      },
    ],
  },
};

/**
 * Check the shape of a plan before anything is sent, and normalise it.
 * @param {unknown} plan array of {action:'add'|'delete', ...}
 * @returns {{steps: object[], problems: string[]}}
 */
export function checkPlan(plan) {
  const problems = [];
  const steps = [];
  if (!Array.isArray(plan) || plan.length === 0) return { steps, problems: ['The plan must be a non-empty list of steps.'] };
  plan.forEach((raw, i) => {
    const bad = (msg) => problems.push(`Step ${i + 1}: ${msg}`);
    const date = (v, name) => { try { dayMs(v); return true; } catch (e) { bad(`${name}: ${e.message}`); return false; } };
    // A misspelt key (say "untill") must not silently turn a range into a single day.
    for (const key of Object.keys(raw ?? {})) if (ALLOWED_KEYS[raw.action] && !ALLOWED_KEYS[raw.action].includes(key)) bad(`unknown field "${key}"`);
    const texts = (keys) => Object.fromEntries(keys.filter((k) => raw[k] != null).map((k) => [k, String(raw[k])]));
    if (raw?.action === 'add_address') {
      for (const k of ['tag', 'country', 'city', 'street']) if (typeof raw[k] !== 'string' || !raw[k].trim()) bad(`${k} is required`);
      steps.push({ ...texts(DETAIL_KEYS), action: 'add_address', tag: raw.tag, country: raw.country, city: raw.city, street: raw.street, postalCode: raw.postalCode, cityId: raw.cityId, streetAsTyped: raw.streetAsTyped === true });
      return;
    }
    if (raw?.action === 'edit_address' || raw?.action === 'delete_address') {
      if (typeof raw.tag !== 'string' || !raw.tag.trim()) bad('tag is required');
      const changes = raw.action === 'edit_address' ? texts(['newTag', ...DETAIL_KEYS]) : {};
      if (changes.newTag !== undefined && !changes.newTag.trim()) bad('newTag cannot be empty');
      steps.push({ ...changes, action: raw.action, tag: raw.tag });
      return;
    }
    if (raw?.action !== 'add' && raw?.action !== 'delete') { bad('action must be "add", "delete", "add_address", "edit_address" or "delete_address"'); return; }
    const type = TYPE_NAMES[String(raw?.type ?? '').toLowerCase()];
    if (!type && (raw.action === 'add' || raw.type !== undefined)) bad(`type must be one of ${Object.keys(TYPE_NAMES).join(', ')}`);
    if (raw?.action === 'add') {
      if (type && !VERIFIED_ADD.has(type)) bad(`adding ${raw.type} entries is not supported; add it on the website`);
      if (!raw.address) bad('address (a tag from the address list) is required');
      const until = raw.until ?? raw.from;
      if (date(raw.from, 'from') && date(until, 'until')) {
        if (until < raw.from) bad('until is before from');
        else if (quarterKey(until) !== quarterKey(raw.from)) bad('an entry cannot cross a calendar quarter (the service refuses it: "Please enter a valid until date"); split it at the quarter boundary');
      }
      // Training is all-day unless both times are given; every other type needs them.
      const optionalTimes = type === 'Training' && raw.start === undefined && raw.end === undefined;
      if (type && !optionalTimes && !(TIME.test(raw.start ?? '') && TIME.test(raw.end ?? ''))) bad(type === 'Training' ? 'start and end go together, as HH:MM; leave both out for an all-day entry' : 'start and end are required as HH:MM');
      const transport = TRANSPORT.find((t) => t.toLowerCase() === String(raw.transport ?? '').toLowerCase());
      if (type === 'Transit') {
        if (!raw.to) bad('to (the tag of the destination address) is required for travel');
        if (!transport) bad(`transport must be one of ${TRANSPORT.map((t) => t.toLowerCase()).join(', ')}`);
      } else if (raw.to || raw.transport || raw.booking) bad('to, transport and booking apply to travel only');
      steps.push({ action: 'add', type, addressTag: raw.address, toAddressTag: raw.to, transport, booking: raw.booking, from: raw.from, until, start: raw.start, end: raw.end, phone: raw.phone });
    } else if (raw?.action === 'delete') {
      if (typeof raw.id !== 'string' || !raw.id) bad('id (the entry id from a snapshot) is required');
      if (!['this', 'following', 'all'].includes(raw.scope)) bad('scope must be "this" (that day only), "following" (that day and later days) or "all" (the whole entry)');
      else if (raw.scope !== 'all' && raw.date === undefined) bad(`date is required with scope "${raw.scope}": the day meant`);
      if (raw.date !== undefined) date(raw.date, 'date');
      else if (raw.scope === 'all' && raw.id && !quarterOfEntryId(raw.id)) bad('this id does not say which quarter the entry is in; give a date');
      steps.push({ action: 'delete', id: raw.id, scope: raw.scope, date: raw.date, type, name: raw.name });
    } else bad('action must be "add", "delete", "add_address", "edit_address" or "delete_address"');
  });
  return { steps, problems };
}

/** Dates whose quarters a plan needs read before it can be checked against the account. */
export function quartersNeeded(steps) {
  const dates = new Map();
  for (const s of steps) if (s.action === 'delete' || s.action === 'add') { const d = stepDate(s); dates.set(quarterKey(d), d); }
  return [...dates.values()];
}

/** A date in the quarter a step works in. */
const stepDate = (s) => s.from ?? s.date ?? quarterOfEntryId(s.id);

/**
 * Check a normalised plan against the account. Reads only.
 * The plan is played through in order on a copy of the account: each step sees the addresses the
 * steps before it added, renamed or deleted, and the entries they deleted.
 *
 * Only what would fail outright is refused here: an address that does not exist, an entry id
 * that is not there, a quarter the service will not open. Whether the result is compliant (two
 * overnights on a day, a slot of the wrong length) is the service's to judge; it stores such
 * entries and lists them as issues, and a plan may pass through such a state.
 */
export function preflight(steps, addressTags, days, closed = new Map()) {
  const tags = new Set(addressTags); // grows as the plan adds addresses, so later steps can use them
  let state = [...days];
  return steps.map((s, i) => {
    if (s.action === 'add_address') {
      if (tags.has(s.tag)) return `an address tagged "${s.tag}" already exists`;
      tags.add(s.tag);
      return null;
    }
    if (s.action === 'edit_address' || s.action === 'delete_address') {
      if (!tags.has(s.tag)) return `no address tagged "${s.tag}"; known tags: ${[...tags].join(', ')}`;
      if (s.action === 'delete_address' || (s.newTag && s.newTag !== s.tag)) tags.delete(s.tag);
      if (s.newTag && s.newTag !== s.tag) {
        if (tags.has(s.newTag)) return `an address tagged "${s.newTag}" already exists`;
        tags.add(s.newTag);
      }
      return null;
    }
    const unreadable = closed.get(quarterKey(stepDate(s)));
    if (unreadable) return `the quarter of ${stepDate(s)} cannot be read: ${unreadable}`;
    if (s.action === 'add') {
      const unknown = [s.addressTag, s.toAddressTag].find((t) => t && !tags.has(t));
      return unknown ? `no address tagged "${unknown}"; known tags: ${[...tags].join(', ')}` : null;
    }
    const entry = state.filter((d) => d.entry === s.id);
    if (entry.length === 0) return `no entry with this id in the quarter of ${stepDate(s)}; ids come from a snapshot, and a deleted entry's id is gone`;
    // type and name are optional in a delete; when given they must describe the entry the id points to.
    if (s.type && PUBLIC_NAME[s.type] !== entry[0].type) return `the id points to ${article(entry[0].type)} entry, not ${article(PUBLIC_NAME[s.type])}`;
    if (s.name !== undefined && s.name !== entry[0].name) return `the id points to an entry named "${entry[0].name}", not "${s.name}"`;
    if (s.date && !entry.some((d) => d.date === s.date)) return `the entry has no day on ${s.date}; it runs ${entry.map((d) => d.date).sort()[0]} to ${entry.map((d) => d.until).sort().at(-1)}${entry.some((d) => d.until !== d.date) ? ' as one event, listed on its first day' : ''}`;
    state = state.filter((d) => !(d.entry === s.id && (s.scope === 'all' || d.date === s.date || (s.scope === 'following' && d.date > s.date))));
    return null;
  });
}

/** One plain-language line per step. */
const article = (word) => `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`;

export function describeStep(s) {
  const extras = (keys) => keys.filter((k) => s[k] !== undefined).map((k) => `${k} "${s[k]}"`).join(', ');
  if (s.action === 'add_address') return `add address "${s.tag}": ${s.street}, ${s.city}, ${s.country}${extras(DETAIL_KEYS) ? ` (${extras(DETAIL_KEYS)})` : ''}`;
  if (s.action === 'edit_address') return `change address "${s.tag}": ${extras(['newTag', ...DETAIL_KEYS])}`;
  if (s.action === 'delete_address') return `delete address "${s.tag}"`;
  const type = PUBLIC_NAME[s.type] ?? s.type;
  if (s.action === 'add') {
    const when = s.from === s.until ? s.from : `${s.from} to ${s.until}`;
    const where = s.toAddressTag ? `from "${s.addressTag}" to "${s.toAddressTag}" by ${s.transport.toLowerCase()}${s.booking ? ` (booking ${s.booking})` : ''}` : `at "${s.addressTag}"`;
    return `add ${type} ${where}, ${when}, ${s.start ? `${s.start}-${s.end}` : 'all day'}${s.phone ? `, phone ${s.phone}` : ''}`;
  }
  const what = { all: 'the whole entry', following: `${s.date} and the following days`, this: `${s.date} only` }[s.scope];
  return `delete entry ${s.id}: ${what}`;
}
