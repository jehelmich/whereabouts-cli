// Pure functions: turn what the service returns into plain data, and check a plan before it runs.
// No network, no clock, no files, so everything here is unit-tested.

import { dayMs, VERIFIED_ADD, TRANSPORT, ADDRESS_DETAILS } from './client.js';

/** Public names for the service's entry types. */
export const TYPE_NAMES = { training: 'Training', overnight: 'Overnight', timeslot: 'Timeslot', travel: 'Transit', competition: 'Competition' };
const PUBLIC_NAME = Object.fromEntries(Object.entries(TYPE_NAMES).map(([k, v]) => [v, k]));

const isoDate = (yyyymmdd) => `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
const DAY_MS = 86400000;

/** Calendar quarter of a date, e.g. "2027-Q1". Entries cannot cross a quarter. */
export const quarterKey = (iso) => `${iso.slice(0, 4)}-Q${Math.ceil(Number(iso.slice(5, 7)) / 3)}`;

function toDay(v, masters) {
  const master = masters.get(v.EventUID);
  const timed = v.EventType !== 'Training';
  return {
    date: isoDate(String(v.FilterStartInt)),
    type: PUBLIC_NAME[v.EventType] ?? v.EventType,
    name: v.Description,
    start: timed ? v.DisplayStartHour : null,
    end: timed ? v.DisplayEndHour : null,
    timezone: timed ? (master?.TimezoneStart ?? v.StartTimezoneName ?? null) : null,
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

/** The same rows with `entry`, the service's id of the entry a day belongs to. For checking a plan, not for printing. */
export function toPlanDays(quarter) {
  const masters = new Map(quarter.events.map((e) => [e.EventUID, e]));
  return quarter.occurrences.map(({ v }) => ({ ...toDay(v, masters), entry: v.EventUID }));
}

/**
 * One row per entry as the service stores it (a single day, or a series over a date range).
 * `missingDates` lists days inside the range that were removed from the series.
 */
export function toEntries(quarter) {
  const masters = new Map(quarter.events.map((e) => [e.EventUID, e]));
  const groups = new Map();
  for (const { v } of quarter.occurrences) {
    if (!groups.has(v.EventUID)) groups.set(v.EventUID, []);
    groups.get(v.EventUID).push(toDay(v, masters));
  }
  return [...groups.values()].map((days) => {
    days.sort(byDateTypeName);
    const first = days[0];
    const until = days.at(-1).date;
    const present = new Set(days.map((d) => d.date));
    const missingDates = [];
    for (let ms = dayMs(first.date); ms <= dayMs(until); ms += DAY_MS) {
      const iso = new Date(ms).toISOString().slice(0, 10);
      if (!present.has(iso)) missingDates.push(iso);
    }
    return { type: first.type, name: first.name, from: first.date, until, days: days.length, start: first.start, end: first.end, timezone: first.timezone, missingDates };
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
const ALLOWED_KEYS = { add: ['action', 'type', 'address', 'to', 'transport', 'booking', 'from', 'until', 'start', 'end', 'phone'], delete: ['action', 'type', 'name', 'date', 'scope'], add_address: ['action', 'tag', 'country', 'city', 'street', 'postalCode', 'cityId', 'streetAsTyped', ...DETAIL_KEYS],
  edit_address: ['action', 'tag', 'newTag', ...DETAIL_KEYS], delete_address: ['action', 'tag'] };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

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
        description: 'Create one entry covering every day from `from` to `until` inclusive.',
        required: ['action', 'type', 'address', 'from'],
        additionalProperties: false,
        properties: {
          action: { const: 'add' },
          type: { enum: ['training', 'overnight', 'timeslot', 'competition', 'travel'], description: 'training is all-day; the others need start and end. travel and competition cover a single day: no until' },
          address: { type: 'string', description: 'A `tag` from the snapshot address list. For travel: where the journey starts' },
          to: { type: 'string', description: 'Travel only, required: tag of the address where the journey ends' },
          transport: { enum: ['plane', 'train', 'boat', 'other'], description: 'Travel only, required' },
          booking: { type: 'string', description: 'Travel only, optional: booking reference or flight number' },
          from: { type: 'string', format: 'date', description: 'YYYY-MM-DD. For overnight: the evening the night starts' },
          until: { type: 'string', format: 'date', description: 'Last day, inclusive. Defaults to `from`' },
          start: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description: 'Local time at the address' },
          end: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description: 'Local time at the address; may be on the next day' },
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
        required: ['action', 'type', 'name', 'date', 'scope'],
        additionalProperties: false,
        properties: {
          action: { const: 'delete' },
          type: { enum: Object.keys(TYPE_NAMES) },
          name: { type: 'string', description: 'The entry `name` from the snapshot' },
          date: { type: 'string', format: 'date', description: 'Any date the entry is listed on' },
          scope: { enum: ['this', 'following', 'all'], description: '`this` removes that day only; `following` that day and every later day of the entry; `all` the whole entry' },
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
      if (raw.action === 'edit_address' && Object.keys(changes).length === 0) bad(`nothing to change; give newTag or one of ${DETAIL_KEYS.join(', ')}`);
      if (changes.newTag !== undefined && !changes.newTag.trim()) bad('newTag cannot be empty');
      steps.push({ ...changes, action: raw.action, tag: raw.tag });
      return;
    }
    if (raw?.action !== 'add' && raw?.action !== 'delete') { bad('action must be "add", "delete", "add_address", "edit_address" or "delete_address"'); return; }
    const type = TYPE_NAMES[String(raw?.type ?? '').toLowerCase()];
    if (!type) bad(`type must be one of ${Object.keys(TYPE_NAMES).join(', ')}`);
    if (raw?.action === 'add') {
      if (type && !VERIFIED_ADD.has(type)) bad(`adding ${raw.type} entries is not supported; add it on the website`);
      if (!raw.address) bad('address (a tag from the address list) is required');
      const until = raw.until ?? raw.from;
      if (date(raw.from, 'from') && date(until, 'until')) {
        if (until < raw.from) bad('until is before from');
        else if (quarterKey(until) !== quarterKey(raw.from)) bad('an entry cannot cross a calendar quarter; split it at the quarter boundary');
      }
      const timed = type !== 'Training';
      if (type && timed && !(TIME.test(raw.start ?? '') && TIME.test(raw.end ?? ''))) bad('start and end are required as HH:MM');
      else if (type && timed) {
        const length = minutes(raw.end) - minutes(raw.start); // negative: the end is on the next day
        if (length === 0) bad('start and end are the same time');
        // The testing slot of the anti-doping rules: one hour, between 05:00 and 23:00.
        else if (type === 'Timeslot' && (length !== 60 || minutes(raw.start) < 5 * 60 || minutes(raw.end) > 23 * 60)) bad('a timeslot is the 60-minute testing slot: end must be exactly 60 minutes after start, between 05:00 and 23:00');
        else if (type === 'Competition' && length < 0) bad('end is before start; a competition entry covers a single day');
      }
      if (type && !timed && (raw.start || raw.end)) bad('training entries are all-day; remove start and end');
      const transport = TRANSPORT.find((t) => t.toLowerCase() === String(raw.transport ?? '').toLowerCase());
      if ((type === 'Transit' || type === 'Competition') && raw.until && raw.until !== raw.from) bad(`a ${raw.type} entry covers a single day; remove until and add one step per day`);
      if (type === 'Transit') {
        if (!raw.to) bad('to (the tag of the destination address) is required for travel');
        else if (raw.to === raw.address) bad('a travel entry starts and ends at the same address');
        if (!transport) bad(`transport must be one of ${TRANSPORT.map((t) => t.toLowerCase()).join(', ')}`);
      } else if (raw.to || raw.transport || raw.booking) bad('to, transport and booking apply to travel only');
      steps.push({ action: 'add', type, addressTag: raw.address, toAddressTag: raw.to, transport, booking: raw.booking, from: raw.from, until, start: raw.start, end: raw.end, phone: raw.phone });
    } else if (raw?.action === 'delete') {
      if (!raw.name) bad('name (the entry name from the snapshot) is required');
      date(raw.date, 'date');
      if (!['this', 'following', 'all'].includes(raw.scope)) bad('scope must be "this" (that day only), "following" (that day and later days) or "all" (the whole entry)');
      steps.push({ action: 'delete', type, name: raw.name, date: raw.date, scope: raw.scope });
    } else bad('action must be "add", "delete", "add_address", "edit_address" or "delete_address"');
  });
  return { steps, problems };
}

/** Dates whose quarters a plan needs read before it can be checked against the account. */
export function quartersNeeded(steps) {
  const dates = new Map();
  for (const s of steps) if (s.action === 'delete' || s.action === 'add') dates.set(quarterKey(s.date ?? s.from), s.date ?? s.from);
  return [...dates.values()];
}

/** Each day from `from` to `until`, as YYYY-MM-DD. */
function eachDay(from, until) {
  const out = [];
  for (let ms = dayMs(from); ms <= dayMs(until); ms += DAY_MS) out.push(new Date(ms).toISOString().slice(0, 10));
  return out;
}

/** Entry types of which a day can hold only one. */
const ONE_PER_DAY = new Set(['overnight', 'timeslot']);
/** Entry types that say where the athlete is at a given hour. Training is all-day and travel has two addresses, so neither does. */
const PLACED = new Set(['overnight', 'timeslot', 'competition']);

/** When a row with times runs, in minutes since 1970; an end at or before the start is on the next day. */
function span(row) {
  if (!PLACED.has(row.type) || !TIME.test(row.start ?? '') || !TIME.test(row.end ?? '')) return null;
  const day = (dayMs(row.date) / DAY_MS) * 1440;
  const from = day + minutes(row.start);
  const to = day + minutes(row.end);
  return [from, to > from ? to : to + 1440];
}

/**
 * A time slot says "I am here for this hour". It may fall inside an overnight or a competition
 * only if that entry is at the same address; nobody is in two places at once.
 *
 * Times are local to each entry's address. Two entries are compared as written unless both time
 * zones are known and differ: then the same clock time is not the same moment, and nothing is claimed.
 */
function contradicts(a, b) {
  if ((a.type === 'timeslot') === (b.type === 'timeslot') || a.name === b.name) return false;
  if (a.timezone && b.timezone && a.timezone !== b.timezone) return false;
  const [x, y] = [span(a), span(b)];
  return Boolean(x && y && x[0] < y[1] && y[0] < x[1]);
}

/**
 * Check a normalised plan against the account. Reads only.
 * The plan is played through in order on a copy of the account: each step sees what the steps
 * before it added, renamed or deleted. So a replacement is written as the delete followed by the add.
 * @param {object[]} steps from checkPlan
 * @param {Set<string>} addressTags
 * @param {ReturnType<typeof toPlanDays>} days all days of the quarters from quartersNeeded
 * @param {Map<string, string>} [closed] quarterKey -> why that quarter could not be read
 * @returns {(string|null)[]} one problem or null per step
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
    const unreadable = closed.get(quarterKey(s.date ?? s.from));
    if (unreadable) return `the quarter of ${s.date ?? s.from} cannot be read: ${unreadable}`;
    const type = PUBLIC_NAME[s.type];
    if (s.action === 'add') {
      const unknown = [s.addressTag, s.toAddressTag].find((t) => t && !tags.has(t));
      if (unknown) return `no address tagged "${unknown}"; known tags: ${[...tags].join(', ')}`;
      const dates = eachDay(s.from, s.until);
      // Running a plan twice, or adding without deleting what was there, would leave two entries on a day.
      const clash = state.find((d) => d.type === type && dates.includes(d.date) && (ONE_PER_DAY.has(type) || (type !== 'travel' && d.name === s.addressTag)));
      if (clash) return `${clash.date} already has ${ONE_PER_DAY.has(type) ? (type === 'overnight' ? 'an overnight' : 'a timeslot') : `this ${type}`} entry ("${clash.name}"); delete it in an earlier step, or leave that day out`;
      // An address has one time zone, so an existing entry at the same address tells us the new one's.
      const timezone = state.find((d) => d.name === s.addressTag && d.timezone)?.timezone ?? null;
      const rows = dates.map((date) => ({ date, type, name: s.addressTag, start: s.start, end: s.end, timezone, entry: `step ${i + 1}` }));
      for (const row of rows) {
        const other = state.find((d) => contradicts(row, d));
        if (other) return `the ${type} on ${row.date} (${row.start}-${row.end} at "${row.name}") falls inside the ${other.type} of ${other.date} (${other.start}-${other.end} at "${other.name}"), which is at a different address`;
      }
      state.push(...rows);
      return null;
    }
    const matches = state.filter((d) => d.type === type && d.name === s.name && d.date === s.date);
    if (matches.length !== 1) return `${matches.length} entries match ${type} "${s.name}" on ${s.date}; exactly 1 is required`;
    const [hit] = matches;
    const sameEntry = (d) => hit.entry !== undefined && d.entry === hit.entry;
    state = state.filter((d) => !(d === hit || (s.scope === 'all' && sameEntry(d)) || (s.scope === 'following' && sameEntry(d) && d.date > hit.date)));
    return null;
  });
}

/** One plain-language line per step. */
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
  return `delete ${type} "${s.name}" on ${s.date} (${{ all: 'the whole entry', following: 'that day and the following days', this: 'that day only' }[s.scope]})`;
}
