# Writing a plan

A plan is a JSON list of steps. `whereabouts apply` carries them out from top to bottom.
This guide shows every step and every field. You can write a plan in any text editor.

Every JSON example on this page is checked by the project's tests, so it is valid as
written.

## The routine

1. Look at what is there:

   ```bash
   whereabouts snapshot --date 2027-01-15
   ```

   Note the address `tag`s and the entry `name`s. Plans refer to both by exactly these
   words, capital letters included.

2. Write the plan and save it, for example as `plan.json`.

3. Check it. With `--stage`, nothing is changed:

   ```bash
   whereabouts apply plan.json --stage
   ```

   Every step comes back `ready` or `blocked` with a reason. New addresses are looked
   up now, and a `ready` address step shows the address as it will be stored.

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
- **Delete before you add.** The check plays the plan through in order on a copy of your
  account, so each step sees what the steps before it did. To replace an entry, put the
  `delete` first and the `add` after it; the other way round, the `add` is refused
  because the day is still taken.
- **No doubles.** A day can hold one overnight and one time slot. Adding a second one,
  or the same training or competition entry again, is refused. This also stops a plan
  that is run twice by mistake.
- **One place at a time.** A time slot may fall inside an overnight or a competition only
  if that entry is at the same address. A slot at one address during a night or a
  competition at another is refused.
- **The whole plan is checked before the first step is saved.** A wrong tag, an address
  that cannot be found or a delete that matches nothing stops it with nothing changed.
- **If a step still fails while running, the plan stops.** Earlier steps stay saved. Take
  a new snapshot before trying again.

## A complete example

A new address, the entry that used the old one removed, three entries at the new
address, a journey, and one competition day:

```json
[
  { "action": "add_address", "tag": "Home", "country": "Germany", "city": "Berlin", "street": "Unter den Linden", "postalCode": "10117", "houseNumber": "1" },
  { "action": "add_address", "tag": "Regatta course", "country": "Germany", "city": "Brandenburg an der Havel", "street": "An der Regattastrecke", "houseNumber": "1" },

  { "action": "delete", "type": "overnight", "name": "Flat", "date": "2027-01-10", "scope": "following" },

  { "action": "add", "type": "overnight", "address": "Home", "from": "2027-01-10", "until": "2027-01-31", "start": "23:00", "end": "05:00" },
  { "action": "add", "type": "timeslot", "address": "Home", "from": "2027-01-10", "until": "2027-01-31", "start": "07:00", "end": "08:00" },
  { "action": "add", "type": "training", "address": "Home", "from": "2027-01-10", "until": "2027-01-31" },

  { "action": "add", "type": "travel", "address": "Home", "to": "Regatta course", "transport": "train", "from": "2027-01-22", "start": "09:00", "end": "13:30" },
  { "action": "add", "type": "competition", "address": "Regatta course", "from": "2027-01-23", "start": "08:00", "end": "18:00" }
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
- `start` and `end` cannot be the same. A time slot is exactly 60 minutes, between 05:00
  and 23:00, one per day. A competition ends after it starts. An overnight or a journey
  may end on the next day.
- Times are local to the address of the entry. A slot from 07:00 to 08:00 at an address
  in London is 07:00 London time, wherever you are when you write the plan. When two
  entries are known to be in different time zones, the tool does not compare their
  clock times.
- An entry cannot cross from one calendar quarter into the next (quarters start on
  1 January, 1 April, 1 July, 1 October). Write one step for each quarter.

## `add`: a new entry

| Field | Needed | Meaning |
|---|---|---|
| `type` | yes | `overnight`, `timeslot`, `training`, `competition` or `travel` |
| `address` | yes | Tag of an address. For travel: where the journey starts |
| `from` | yes | First day |
| `until` | no | Last day, included. Left out, the entry covers `from` only |
| `start`, `end` | see below | Times, on every day of the range |
| `phone` | no | A phone number for this entry |
| `to`, `transport`, `booking` | travel only | See travel |

What each type needs:

| Type | Times | Several days in one step | Notes |
|---|---|---|---|
| `overnight` | `start` and `end` | yes | `from` is the evening the night starts; `end` may be the next morning |
| `timeslot` | `start` and `end` | yes | The 60-minute testing slot |
| `training` | none; it is all-day | yes | |
| `competition` | `start` and `end` | no, one step per day | Shown under the tag of its address; it has no title of its own |
| `travel` | `start` and `end` | no | Needs `to` and `transport` |

**Overnight.** The night of 10 January, from 23:00 until 05:00 on the 11th, is `from`
10 January:

```json
{ "action": "add", "type": "overnight", "address": "Home", "from": "2027-01-10", "until": "2027-01-31", "start": "23:00", "end": "05:00", "phone": "+00 000 000" }
```

**Time slot.**

```json
{ "action": "add", "type": "timeslot", "address": "Home", "from": "2027-01-10", "until": "2027-01-31", "start": "07:00", "end": "08:00" }
```

**Training.** No times:

```json
{ "action": "add", "type": "training", "address": "Home", "from": "2027-01-10", "until": "2027-01-31" }
```

**Competition.** One step per day, no `until`. A three-day regatta is three steps:

```json
[
  { "action": "add", "type": "competition", "address": "Regatta course", "from": "2027-04-23", "start": "08:00", "end": "18:00" },
  { "action": "add", "type": "competition", "address": "Regatta course", "from": "2027-04-24", "start": "08:00", "end": "18:00" },
  { "action": "add", "type": "competition", "address": "Regatta course", "from": "2027-04-25", "start": "08:00", "end": "18:00" }
]
```

**Travel.** One day, from `address` to `to`. `transport` is `plane`, `train`, `boat` or
`other`. `booking` is optional: a booking reference or flight number.

```json
{ "action": "add", "type": "travel", "address": "Home", "to": "Regatta course", "transport": "plane", "booking": "ABC123", "from": "2027-01-09", "start": "15:30", "end": "22:00" }
```

## `delete`: remove an entry

| Field | Needed | Meaning |
|---|---|---|
| `type` | yes | As for `add` |
| `name` | yes | The entry's `name` from the snapshot |
| `date` | yes | A day the entry is listed on. For an overnight: the evening it starts |
| `scope` | yes | `this`, `following` or `all` |

- `this`: that one day. The rest of the entry stays, with a gap.
- `following`: that day and every later day of the same entry. Earlier days stay.
- `all`: the whole entry, every day of it.

Exactly one entry must match `type`, `name` and `date`, or the plan is blocked.

```json
[
  { "action": "delete", "type": "training", "name": "Gym", "date": "2027-02-14", "scope": "this" },
  { "action": "delete", "type": "overnight", "name": "Flat", "date": "2027-03-01", "scope": "following" },
  { "action": "delete", "type": "timeslot", "name": "Flat", "date": "2027-02-01", "scope": "all" }
]
```

There is no "change" step. To change an entry, delete it and add the new one.

An entry's `name` is the tag its address had when the entry was made. Renaming or
deleting the address later does not change the entry, so use the `name` the snapshot
shows.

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
| `… already has an overnight entry` (or time slot, training, competition) | The day is taken. Delete that entry in an earlier step, or leave the day out. If you ran the plan before, it is already done |
| `the quarter of … cannot be read` | The service has not opened that quarter yet, or the date is too far back |
| `… falls inside the overnight of …` (or competition) | The time slot is at a different address from where you are at that hour. Move the slot, or use the same address |
| `a timeslot is the 60-minute testing slot` | Make `end` exactly one hour after `start`, within 05:00 to 23:00 |
| `start and end are the same time` / `end is before start` | Correct the times |
| `starts and ends at the same address` | A journey needs two different addresses |
| `0 entries match …` | Check `type`, `name` and `date` against the snapshot. For an overnight, use the evening it starts |
| `2 entries match …` | Two entries share that type, name and day; delete one on the website |
| `covers a single day` | Travel and competition: remove `until`, one step per day |
| `cannot cross a calendar quarter` | Split the step at the quarter boundary |
| `start and end are required` | Add both times as `HH:MM` |

`whereabouts schema` prints the same rules as a JSON Schema, for programs.
