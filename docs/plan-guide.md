# Writing a plan

A plan is a JSON list of steps. `whereabouts apply` carries them out from top to bottom.
This guide shows every step and every field. You can write a plan in any text editor.
`whereabouts guide` prints this page for the version you have installed.

Every JSON example on this page is checked by the project's tests, so it is valid as
written.

## The routine

1. Look at what is there:

   ```bash
   whereabouts snapshot --date 2027-01-15
   ```

   Note the `tag` of each address and the `id` of each entry you want to remove. A plan
   names an address by its tag, capital letters included, and an entry by its id. A
   snapshot shows more than a plan can set; see
   [Reading a snapshot, writing a plan](#reading-a-snapshot-writing-a-plan).

2. Write the plan and save it, for example as `plan.json`.

3. Preview it. With `--stage`, nothing is changed:

   ```bash
   whereabouts apply plan.json --stage
   ```

   Every step comes back `ready` or `blocked` with a reason. New addresses are looked
   up now, and a `ready` address step shows the address as it will be stored.

   `ready` means the step can be sent: the plan is well-formed and the addresses,
   entry ids and quarters it names are there. It does not mean the service will accept
   the entry. The service has no trial run, so that is only known in step 4.

4. Carry it out. Without `--stage`, each step is saved to the account as it runs; there
   is no undo:

   ```bash
   whereabouts apply plan.json
   ```

   The same check runs first. If any step is `blocked`, nothing is written.

5. Look again with `whereabouts snapshot --issues`, then review and submit on the website.

## The order of steps

Steps run in the order written, and the check in step 3 follows the same order.

- **Addresses first.** An entry can only use an address that exists. Put `add_address`
  above every `add` that uses its tag. From the next step on, the new tag can be used.
- **Renames count from the next step.** After `edit_address` with `newTag`, later steps
  must use the new tag; the old one is gone.
- **Deletes need an id from a snapshot.** So take the snapshot first. An entry your plan
  adds has no id until it is saved; to remove it again, take a new snapshot. An entry
  deleted by an earlier step is gone for later steps.
- **The tool does not judge the result.** Two overnights on one day, a missing time
  slot, a slot of the wrong length, an end time before the start: the tool sends what
  you wrote. The service either stores it and lists an issue, which
  `whereabouts snapshot --issues` shows, or refuses it, and you get its message. Only
  what cannot be sent at all is stopped beforehand.
- **Overlaps and doubles are stored, not refused** (tried on 23 December 2026). A second
  overnight on the same nights was saved and the nights were listed as `OVLP`; the very
  same overnight added again was saved too and listed as `DUPL`. So a plan may add the
  new entry before or after removing the old one. A second time slot on the same days
  was saved and **not listed as an issue at all**, so check time slots yourself in the
  snapshot: the issue list will not catch two of them, or none.
- **The whole plan is checked before the first step is saved.** A wrong tag, an address
  that cannot be found or an id that is not there stops it with nothing changed.
- **If a step still fails while running, the plan stops.** Nothing is undone: the steps
  before it are saved and stay saved. The failed step shows the reason, in the service's
  own words where it gave any, and the output's `remaining` is the failed step plus all
  later ones. Correct the first step of `remaining` and run that as your next plan.
- **A login can end while a plan runs.** WADA ends sessions when it chooses, sometimes
  within the hour. The plan then stops with `not_logged_in`, and nothing is undone. Run
  `whereabouts login`, take a snapshot to see whether the step it stopped at was saved,
  and run `remaining`, without its first step if it was.

## A complete example

A new address, the entry that used the old one removed, three entries at the new
address, a journey, and a two-day competition:

```json
[
  { "action": "add_address", "tag": "Home", "country": "Germany", "city": "Berlin", "street": "Unter den Linden", "postalCode": "10117", "houseNumber": "1" },
  { "action": "add_address", "tag": "Regatta course", "country": "Germany", "city": "Brandenburg an der Havel", "street": "An der Regattastrecke", "houseNumber": "1" },

  { "action": "delete", "id": "00000000-0000-0000-0000-000000000000_M_OV_FT_1797934934285_2027_1", "date": "2027-01-10", "scope": "following" },

  { "action": "add", "type": "overnight", "address": "Home", "from": "2027-01-10", "until": "2027-01-31", "start": "23:00", "end": "05:00" },
  { "action": "add", "type": "timeslot", "address": "Home", "from": "2027-01-10", "until": "2027-01-31", "start": "07:00", "end": "08:00" },
  { "action": "add", "type": "training", "address": "Home", "from": "2027-01-10", "until": "2027-01-31" },

  { "action": "add", "type": "travel", "address": "Home", "to": "Regatta course", "transport": "train", "from": "2027-01-22", "start": "09:00", "end": "13:30" },
  { "action": "add", "type": "competition", "address": "Regatta course", "from": "2027-01-23", "until": "2027-01-24", "start": "08:00", "end": "18:00" }
]
```

A single step needs no list around it and can be given directly:

```bash
whereabouts apply '{"action":"add","type":"training","address":"Home","from":"2027-02-01","until":"2027-02-28"}'
```

## Rules for every step

- Every step has an `action`: `add`, `delete`, `add_address`, `edit_address` or
  `delete_address`. Each has its own section below.
- Dates are `YYYY-MM-DD`. Times are `HH:MM`, 24-hour, in the local time of the address.
- A misspelt or unknown field is rejected; nothing is guessed.
- Nothing has a default time. Where `start` and `end` are needed, you give them.
- Times are local to the address of the entry. A slot from 07:00 to 08:00 at an address
  in London is 07:00 London time, wherever you are when you write the plan. For travel,
  `start` is local to where the journey starts and `end` is local to where it ends.
- You never give a time zone. The service takes it from the address.
- The tool sends times as you give them. The anti-doping rules ask for one 60-minute
  slot a day between 05:00 and 23:00; keeping to that is up to you.
- An entry cannot cross from one calendar quarter into the next (quarters start on
  1 January, 1 April, 1 July, 1 October); the service refuses it. Write one step for
  each quarter.
- Entry ids are long. Copy them from the snapshot; never type or shorten one.

## Reading a snapshot, writing a plan

A snapshot shows more than a plan can set, and under some different names. A snapshot
entry is what the service stored; a plan step is what you ask for. This is how they
line up for an `add`:

| In a snapshot entry | In an `add` step | Note |
|---|---|---|
| `type` | `type` | Same words |
| `name` | `address` | The tag of the address. For travel, `name` is `"Start / End"`: two tags, `address` and `to` |
| `from`, `until` | `from`, `until` | Same meaning. See the reading rules below |
| `start`, `end` | `start`, `end` | Local times. `null` in a snapshot means all-day: leave both out |
| `phone` | `phone` | |
| `booking` | `booking` | Travel only |
| not returned | `transport` | The service does not give it back. For a travel step you have to know it |
| `id` | not in `add` | The service makes it. A `delete` uses it |
| `address`, `latitude`, `longitude`, `toAddress`, `toLatitude`, `toLongitude` | not settable | Come from the address in the address book |
| `timezone`, `toTimezone` | not settable | Come from the address |
| `durationMinutes`, `days`, `missingDates`, `teamEvent`, `locked` | not settable | Worked out or set by the service |

And for an address:

| In a snapshot address | In `add_address` / `edit_address` | Note |
|---|---|---|
| `tag` | `tag` | |
| `street`, `postalCode` | `street`, `postalCode` | Only when adding; where an address is cannot be edited |
| `city` | `city` | Only when adding |
| `houseNumber`, `door`, `building`, `floor`, `notes` | the same | Can be edited |
| not returned as a field | `country` | It is the last part of `address`. Needed when adding |
| `address`, `region`, `latitude`, `longitude`, `confirmation`, `favorite`, `created`, `changed` | not settable | Worked out or set by the service |

Reading rules that are easy to get wrong:

- **Times are local to the place, not to you.** `timezone` says which. A snapshot never
  converts them, and a plan must not either.
- **An overnight belongs to the evening it starts.** `from` 10 January with 23:00 to
  05:00 is the night of the 10th, ending on the morning of the 11th. `until` is the
  evening the last night starts.
- **`until` is included.** `from` 10 January, `until` 12 January is three days.
- **A range means two different things.** For `overnight`, `timeslot` and `training`
  the same times repeat on every day. For `competition` and `travel` it is one event
  from `start` on `from` to `end` on `until`.
- **A series with holes** shows its removed days in `missingDates`. Re-creating it
  takes one `add` for the range and one `delete` with scope `this` for each hole, in a
  later plan, because the new entry has no id until it is saved.
- **The address must exist under that tag.** An entry keeps its own copy of the address
  text. If the address was renamed or deleted since, `name` no longer matches a tag,
  and the address has to be added again first.

The first entry of a snapshot, written back as a step:

```json
{ "action": "add", "type": "overnight", "address": "Home", "from": "2027-01-09", "until": "2027-01-31", "start": "23:00", "end": "05:00", "phone": "+00 000 000" }
```

## `add`: a new entry

| Field | Needed | Meaning |
|---|---|---|
| `type` | yes | `overnight`, `timeslot`, `training`, `competition` or `travel` |
| `address` | yes | Tag of an address. For travel: where the journey starts |
| `from` | yes | First day |
| `until` | no | Last day, included. Left out, the entry covers `from` only |
| `start`, `end` | see below | Times. See the table for what they mean with `until` |
| `phone` | no | A phone number for this entry |
| `to`, `transport`, `booking` | travel only | See travel |

What each type needs:

| Type | Times | With `until` | Notes |
|---|---|---|---|
| `overnight` | `start` and `end` | repeats every night | `from` is the evening the night starts; `end` may be the next morning |
| `timeslot` | `start` and `end` | repeats every day | The 60-minute testing slot; the length is yours to get right |
| `training` | optional; without them it is all-day | repeats every day | |
| `competition` | `start` and `end` | one event over all the days | Shown under the tag of its address; it has no title of its own |
| `travel` | `start` and `end` | one journey over all the days | Needs `to` and `transport` |

The first three repeat: the same times on every day from `from` to `until`. A competition
or a journey is one event: it starts at `start` on `from` and ends at `end` on `until`.

**Overnight.** The night of 10 January, from 23:00 until 05:00 on the 11th, is `from`
10 January:

```json
{ "action": "add", "type": "overnight", "address": "Home", "from": "2027-01-10", "until": "2027-01-31", "start": "23:00", "end": "05:00", "phone": "+00 000 000" }
```

**Time slot.**

```json
{ "action": "add", "type": "timeslot", "address": "Home", "from": "2027-01-10", "until": "2027-01-31", "start": "07:00", "end": "08:00" }
```

**Training.** Without times it is all-day:

```json
{ "action": "add", "type": "training", "address": "Home", "from": "2027-01-10", "until": "2027-01-31" }
```

With `start` and `end`, both together, it is that session on every day of the range:

```json
{ "action": "add", "type": "training", "address": "Home", "from": "2027-02-01", "until": "2027-02-05", "start": "09:00", "end": "11:30" }
```

**Competition.** A three-day regatta, from 08:00 on the first day to 18:00 on the last,
is one step and becomes one entry:

```json
{ "action": "add", "type": "competition", "address": "Regatta course", "from": "2027-04-23", "until": "2027-04-25", "start": "08:00", "end": "18:00" }
```

Without `until` it is a single day. If you would rather show each day's own hours, write
one single-day step per day.

**Travel.** From `address` to `to`, on one day. `transport` is `plane`, `train`, `boat`
or `other`. `booking` is optional: a booking reference or flight number.

```json
{ "action": "add", "type": "travel", "address": "Home", "to": "Regatta course", "transport": "plane", "booking": "ABC123", "from": "2027-01-09", "start": "15:30", "end": "22:00" }
```

A journey that arrives after midnight ends on the next day, so give `until`:

```json
{ "action": "add", "type": "travel", "address": "Home", "to": "Regatta course", "transport": "train", "from": "2027-01-18", "until": "2027-01-19", "start": "22:00", "end": "01:30" }
```

Without `until`, both times are on the same day, and the service refuses an end at or
before the start ("Event duration is not long enough").

A competition or journey over several days is the website's "Multi Day" choice. In a
snapshot it is one entry with `from` and `until`; `start` is the time on `from` and
`end` the time on `until`. It can only be deleted whole, with `scope` `all`.

## `delete`: remove an entry

| Field | Needed | Meaning |
|---|---|---|
| `id` | yes | The entry's `id` from a snapshot |
| `scope` | yes | `this`, `following` or `all` |
| `date` | with `this` and `following` | The day meant. For an overnight: the evening it starts |
| `type`, `name` | no | A cross-check. If given, they must be what the snapshot shows for that id |

- `this`: that one day. The rest of the entry stays, with a gap.
- `following`: that day and every later day of the same entry. Earlier days stay.
- `all`: the whole entry, every day of it. No `date` needed.

The id alone decides which entry is removed. `type` and `name` change nothing about
that; they are there so that a plan can be read, and so that an id copied from the wrong
line is caught: if they do not fit the entry, the plan is blocked.

```json
[
  { "action": "delete", "id": "00000000-0000-0000-0000-000000000000_M_TR_FT_1797934940494_2027_1", "date": "2027-02-14", "scope": "this" },
  { "action": "delete", "id": "00000000-0000-0000-0000-000000000000_M_OV_FT_1797934938276_2027_1", "date": "2027-03-01", "scope": "following" },
  { "action": "delete", "id": "00000000-0000-0000-0000-000000000000_M_TI_FT_1797934939348_2027_1", "scope": "all", "type": "timeslot", "name": "Flat" }
]
```

Ids belong to your account and to one entry. The ones on this page are made up.

There is no "change" step. To change an entry, delete it and add the new one.

**Away for a stretch.** The usual case: a long entry runs through the month and you are
somewhere else for two weeks in the middle. An entry cannot be cut in the middle in one
step. Cut it off from the first day away, add the stay, and add the old place again
from the day you are back. Here an overnight at the flat is replaced from 1 to 14 March:

```json
[
  { "action": "delete", "id": "00000000-0000-0000-0000-000000000000_M_OV_FT_1797934938276_2027_1", "date": "2027-03-01", "scope": "following" },
  { "action": "add", "type": "overnight", "address": "Camp", "from": "2027-03-01", "until": "2027-03-14", "start": "23:00", "end": "05:00" },
  { "action": "add", "type": "overnight", "address": "Flat", "from": "2027-03-15", "until": "2027-03-31", "start": "23:00", "end": "05:00" }
]
```

Do the same for the time slot and the training entry. The days before 1 March stay as
they are. For one or two days away, a `delete` with scope `this` per day is shorter.

An entry's `name` is the tag its address had when the entry was made. Renaming or
deleting the address later does not change the entry.

## `add_address`: a new address

| Field | Needed | Meaning |
|---|---|---|
| `tag` | yes | Your short name for it, such as `Home`. Must not exist yet |
| `country` | yes | English name or three-letter code: `Germany` or `DEU` |
| `city` | yes | City, town or village |
| `street` | yes | Street name only, no house number |
| `houseNumber`, `door`, `building`, `floor`, `notes` | no | Details, each in its own field |
| `postalCode` | recommended | Tells apart streets, and places, that share a name |
| `cityId` | only if asked | Picks one of several places with the same name, when the postal code cannot |
| `streetAsTyped` | no | `true` keeps the street line exactly as you wrote it |

```json
{ "action": "add_address", "tag": "Club", "country": "Germany", "city": "Brandenburg an der Havel", "street": "An der Regattastrecke", "houseNumber": "1", "building": "Boathouse", "door": "B", "floor": "2", "notes": "Entrance at the back" }
```

The service looks up the city and the street. You only need what is on an envelope:
country, city, street, and the postal code where it matters.

- **Several places with the same name** are told apart by the street. A place counts
  only if the street is found there, together with the `postalCode` if you gave one. If
  exactly one place is left, it is used.
- **Several streets with the same name** in one place are told apart by `postalCode`.

If what you gave still fits more than one place or street, or none, the plan is refused
and the error lists what was found. This happens during the check, also with `--stage`,
so nothing has been saved. Then repeat the step with more detail:

- Add or correct the `postalCode`.

  ```json
  { "action": "add_address", "tag": "Course", "country": "Germany", "city": "Brandenburg an der Havel", "street": "An der Regattastrecke", "postalCode": "14772", "houseNumber": "1" }
  ```

- If the postal code cannot settle it, add the `cityId` of the place you mean, copied
  from the error. Ids come from the service; do not make one up.

  ```json
  { "action": "add_address", "tag": "Hotel", "country": "Germany", "city": "Berlin", "cityId": "2950159", "street": "Unter den Linden", "houseNumber": "1" }
  ```

- The place has no street names, or the street is not found: set `streetAsTyped`. The
  address is then saved without a postal code and located at the centre of the place.
  With `streetAsTyped` there is no street to tell same-named places apart, so if the
  name is shared (as this village's is) the error will ask for a `cityId` as well.

  ```json
  { "action": "add_address", "tag": "Rowing venue", "country": "Czech Republic", "city": "Račice", "street": "Račice 130", "streetAsTyped": true }
  ```

## `edit_address`: rename or change details

| Field | Needed | Meaning |
|---|---|---|
| `tag` | yes | The address as it is called now |
| `newTag` | no | Its new name |
| `houseNumber`, `door`, `building`, `floor`, `notes` | no | New value; `""` clears it |

Give only what should change.

```json
{ "action": "edit_address", "tag": "Home", "newTag": "Parents", "houseNumber": "24", "floor": "" }
```

Where the address is (country, city, street) cannot be changed. Delete it and add it
anew. Entries already made keep the old name and details.

## `delete_address`: remove an address

```json
{ "action": "delete_address", "tag": "Old flat" }
```

Entries made with that address stay as they are.

## When a plan is refused

| Message | What to do |
|---|---|
| `no address tagged "X"` | Check the spelling against the snapshot, or add the address in an earlier step |
| `an address tagged "X" already exists` | Choose another tag, or drop the step |
| `the quarter of … cannot be read` | The service has not opened that quarter yet, or the date is too far back |
| `no entry with this id …` | Take a new snapshot and copy the `id` again. An entry deleted earlier, also by an earlier step, is gone |
| `the entry has no day on …` | The message shows the days the entry runs. For an overnight, use the evening it starts |
| `the id points to …` | `type` or `name` in the step do not fit the entry. Check which entry you meant |
| `date is required with scope …` | Say which day: `this` and `following` need a `date` |
| `cannot cross a calendar quarter` | Split the step at the quarter boundary. The service refuses such an entry |
| `The service refused this: …` | The service's own message for that step. Correct the step and run `remaining` |
| `start and end are required` | Add both times as `HH:MM` |
| `Not logged in` | Run `whereabouts login`; see the order of steps for a plan that stopped halfway |

`whereabouts schema` prints the same rules as a JSON Schema, for programs.
