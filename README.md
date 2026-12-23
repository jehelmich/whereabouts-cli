# whereabouts-cli

File your anti-doping whereabouts in WADA's Athlete Center by telling an AI agent what
you want, instead of clicking through the website. Unofficial.

## Why this exists

Athletes in a testing pool must tell anti-doping authorities where they sleep, where
they train and where they can be found for an hour of every day, months in advance,
and keep it correct as plans change. Getting it wrong can end a career.

It is unacceptable to demand that much of a person's private life and then not provide
a suitable way to hand it over. The official interface is dated, slow and unreliable.
It is not intuitive, not efficient and not accessible. There is no API, and no
long-lived access token, so athletes cannot even build or use third-party software to
manage their own data when the official tool falls short.

This project is a protest against that measure and its mismanagement. It is also a
bridge: a way for anyone to comply easily and accurately, without losing hours of
their life to clicking through a web form.

It should not need to exist. An official API with long-lived, athlete-controlled
access tokens would replace it, and we would welcome that.

## Disclaimer

Unofficial; not affiliated with or endorsed by WADA or any anti-doping organisation.

- **You remain responsible.** The athlete alone is responsible for the accuracy and
  timeliness of their whereabouts and for the service's terms of use. Check what this
  tool entered before you submit, on the website.
- **Errors are at your own risk.** The tool has been tested to the best of my knowledge
  and ability, but it may contain mistakes. Any wrong, missing or late filing that
  results from using it, and any consequence of that, remains with you. It comes with
  no warranty; see [LICENSE](LICENSE).
- **WADA can change their website at any time**, without notice, and that can break
  this tool. It checks the service's structure on every run and refuses to write when
  something it relies on has changed, but that check cannot catch everything.
- **Maintenance is best effort.** I update it as I notice changes through my own use.
  I cannot guarantee it stays up to date or keeps working.

## Start here

You do not need to be technical.

1. **Install it.** Ask your AI agent (Claude Code or similar) to "install the npm package
   whereabouts-cli", or run `npm install -g whereabouts-cli` yourself. It needs
   [Node.js](https://nodejs.org); see [Install](#install).
2. **Point your agent at this page.** Say: "Read the whereabouts-cli README and help me
   with my whereabouts." It will take it from there.
3. **Log in when asked.** A browser window opens with WADA's own login page. You type
   your password and authenticator code yourself; the agent and the tool never see them.
4. **Say what you want in plain words.** "I'm at home from the 10th to the 31st, test slot
   at 7 am, training at the club." The agent shows you what it will enter and waits for
   your yes.
5. **Check and submit on the website yourself.** The tool cannot submit a quarter. That
   last click is always yours.

## Is it safe?

- **You log in yourself, in a browser window on your own computer.** The window shows
  WADA's own login page. The tool does not type, read or store your password or your
  authenticator code. It has no way to log in for you.
- **Only the session cookie is kept**, the same thing your browser keeps after you log
  in. It goes into your operating system's credential store, encrypted and tied to your
  user account. `whereabouts logout` removes it.
- **It talks to WADA only**, over HTTPS: the Athlete Center server your browser uses,
  whose address is fixed in the code, and WADA's login page in the login window. Nothing is sent to the
  author, to a cloud service or to anyone else, and there is no telemetry.
- **Your whereabouts are not stored by the tool.** They are read from WADA and printed
  in the terminal, nothing more. The one exception is yours to choose: `snapshot --out
  FILE` also saves that printout to a file, readable by your user only.
- **It cannot submit a quarter.** There is no such command. A person reviews and submits
  on the website.
- **What it writes is real.** `whereabouts apply` saves every step to your account
  straight away, as if entered on the website. There is no draft and no undo; a wrong
  entry is corrected by deleting it. To see first what a plan would do, add `--stage`:
  then nothing is written.
- **It is small enough to check.** A few source files, one dependency (the browser for
  the login window), and the code is all here to read.

### If an AI agent drives it

The agent sees what the tool prints: your addresses and your entries. That text goes to
the company that runs the AI model, which will probably store it, for a while or for
good, under its own terms. The tool cannot change that.

- Only use an AI provider you would trust with where you sleep and train.
- The agent never sees your password, your authenticator code or the session cookie.
- **You do not need an AI at all.** Write the plan yourself in a text editor (it is a
  short JSON list, see [the plan guide](docs/plan-guide.md)) and run `whereabouts apply` on it.
  Then nothing leaves your computer except what goes to WADA.

## See it work

A real account, with two example addresses made for the purpose. September is empty:
every day is flagged as incomplete.

![Athlete Center calendar for September, every day flagged incomplete](docs/site-1-before.jpg)

This plan, three lines, adds an overnight address, a 60-minute time slot and a training
location for 6 to 12 September:

```json
[
  { "action": "add", "type": "overnight", "address": "Example Home", "from": "2027-09-06", "until": "2027-09-12", "start": "23:00", "end": "05:00" },
  { "action": "add", "type": "timeslot", "address": "Example Home", "from": "2027-09-06", "until": "2027-09-12", "start": "07:00", "end": "08:00" },
  { "action": "add", "type": "training", "address": "Example Club", "from": "2027-09-06", "until": "2027-09-12" }
]
```

The [plan guide](docs/plan-guide.md) explains how to write your own, with every option.

One command carries this one out (it is also in
[docs/example-plan.json](docs/example-plan.json)):

```bash
whereabouts apply docs/example-plan.json
```

The website now shows that week as complete,

![The same calendar, 6 to 12 September marked complete](docs/site-2-after.jpg)

and each day holds the three entries:

![Day view of 8 September with training, time slot and overnight address](docs/site-3-day.jpg)

These entries were saved to the account the moment the command ran, just as if they had
been typed into the website: there is no draft and no undo, only a further change. What
the tool never does is submit the quarter; that stays a person's click on the website.

---

# Technical reference

Everything below is for agents, developers and anyone who wants to check how it works.

## For agents: the contract

Read this section if you are an agent using the tool.

- Every command prints **one JSON document on stdout** with `"ok": true|false`, and sets
  an exit code: `0` ok, `1` failed, `2` plan or arguments rejected, `3` not logged in.
- **You cannot log in.** On exit code `3`, ask the person to run `whereabouts login`.
- **You cannot submit a quarter.** The tool has no such command. After changes, tell the
  person to review and submit on the website.
- **Applied steps are saved for real, at once.** Not submitting is not the same as not
  saving: there is no draft and no rollback.
- **`apply` writes.** Always run `apply PLAN --stage` first: it checks everything and
  changes nothing. Show the person the step descriptions, and run it without `--stage`
  only once they agree.
- Entries are addressed by `type`, `name` and a `date`, never by an id.
- After any `apply`, take a new snapshot before planning further changes.

### 1. Read

```bash
whereabouts snapshot --date 2027-01-15
```

Returns the calendar quarter containing the date. `--out FILE` also saves it (readable
by the owner only); `--days` adds one row per entry per day, each with the `entry` id it belongs to;
`--issues` returns only `quarter` and `issues`, to see what is still open.

```json
{
  "ok": true,
  "fetchedAt": "2026-12-22T11:00:00.000Z",
  "quarter": { "from": "2027-01-01", "until": "2027-03-31" },
  "addresses": [
    { "tag": "Home", "address": "1 Example Street, Town" },
    { "tag": "Club", "address": "2 River Road, Town" }
  ],
  "entries": [
    { "id": "00000000-0000-0000-0000-000000000000_M_OV_FT_1797355998636_2027_1",
      "type": "overnight", "name": "Home", "from": "2027-01-09", "until": "2027-01-31", "days": 23,
      "start": "23:00", "end": "05:00", "timezone": "Europe/Berlin", "missingDates": [] },
    { "id": "00000000-0000-0000-0000-000000000000_M_TR_FT_1797934936962_2027_1",
      "type": "training", "name": "Club", "from": "2027-01-10", "until": "2027-01-31", "days": 22,
      "start": null, "end": null, "timezone": null, "missingDates": [] }
  ],
  "issues": [ { "date": "2027-01-05", "issue": "MISS", "type": "overnight" } ]
}
```

- `addresses[].tag` is what a plan's `address` refers to. An entry's `name` is the tag of
  its address (for travel: `"Start / End"`).
- `entries` are the entries as the service stores them: a single day or a series over a
  range. `missingDates` are days removed from inside a series.
- A `competition` or `travel` entry over several days is one event, not a series:
  `start` is the time on `from`, `end` the time on `until`.
- `entries[].id` is the service's own id of the entry. It stays the same between
  snapshots, and it is the only way a plan names an entry to delete.
- `type` is `training` (all day), `overnight`, `timeslot` (the 60-minute testing slot),
  `travel` or `competition`.
- An `overnight` on a date is the night that **starts** that evening.
- `start` and `end` are local times at the address.
- `issues` are days the service flags: `MISS` missing, `OVLP` overlap, `INCP` incomplete,
  `DUPL` duplicate. `date` is `null` for a flag on the quarter as a whole. A complete day
  has an overnight, a timeslot and a training entry.

### 2. Change

A plan is a list of steps. **[docs/plan-guide.md](docs/plan-guide.md) is the full guide**:
every step, every field, the order steps must come in, and worked examples. A summary
follows here. `whereabouts schema` prints the JSON Schema.

```json
[
  { "action": "delete", "id": "00000000-0000-0000-0000-000000000000_M_OV_FT_1797355998636_2027_1", "scope": "all" },
  { "action": "add", "type": "overnight", "address": "Home", "from": "2027-01-09", "until": "2027-01-31",
    "start": "23:00", "end": "05:00", "phone": "+00 000 000" },
  { "action": "add", "type": "timeslot", "address": "Home", "from": "2027-01-10", "until": "2027-01-31",
    "start": "07:00", "end": "08:00" },
  { "action": "add", "type": "training", "address": "Club", "from": "2027-01-10", "until": "2027-01-31" }
]
```

Check it first; this changes nothing:

```bash
whereabouts apply plan.json --stage
```

Then carry it out:

```bash
whereabouts apply plan.json
```

Pass the plan as the argument itself, as a file, or as `-` for stdin. A single step
needs no list around it:

```bash
whereabouts apply '{"action":"add","type":"training","address":"Club","from":"2027-01-10","until":"2027-01-31"}'
```

**add**: `type` is `training`, `overnight`, `timeslot`, `competition` or `travel`.
`until` is inclusive and defaults to `from`. `training` is all-day; the others need
`start` and `end`. An entry cannot cross a
calendar quarter; split it.

A `competition` has no title of its own: it is shown under the tag of its address. A
`travel` entry goes from `address` to `to`, with a `transport` of `plane`, `train`,
`boat` or `other`, and an optional `booking` reference.

`overnight`, `timeslot` and `training` repeat on every day of the range. A competition
or a journey is one event: with `until` it starts at `start` on `from` and ends at `end`
on `until`, as the website's "Multi Day" choice does, and it is stored and shown as one
entry. A journey that arrives after midnight is therefore `until` the next day.

```json
{ "action": "add", "type": "travel", "address": "Hotel", "to": "Home", "transport": "plane", "booking": "ABC123", "from": "2027-01-09", "start": "15:30", "end": "22:00" }
```

**add_address**: adds an address to the address book, which later steps of the same plan
can use.

```json
{ "action": "add_address", "tag": "Regatta course", "country": "Germany", "city": "Brandenburg an der Havel", "street": "Beetzseeufer" }
```

`country` is the English name or three-letter code. `city` and `street` are looked up by
the service; `street` is a street name without a house number. Optional details go in
fields of their own: `houseNumber`, `door`, `building`, `floor`, `notes`.

Same-named places are told apart by the street: a place counts only if the street (and
`postalCode`, if given) is found there. If what was given still fits several places or
streets, or none, the plan is refused **before anything is saved**, also with `--stage`,
and the error lists the candidates. Then repeat it with `postalCode`, with `cityId`, or `"streetAsTyped": true` to store the street
line exactly as given (for places without street names; such an address has no postal
code and is located at the city centre).

**edit_address**: renames an address (`newTag`) or changes its optional details; an
empty string clears one. Where the address is cannot be changed: delete it and add anew.

```json
{ "action": "edit_address", "tag": "Home", "newTag": "Parents", "houseNumber": "24", "floor": "" }
```

**delete_address**: `{ "action": "delete_address", "tag": "Old flat" }`. Entries already
made with an address keep their own copy of it, under the tag it had when they were
made; renaming or deleting the address does not change them.

**delete**: an entry is removed by its `id` from a snapshot, and by nothing else.
`scope: "all"` removes the whole entry; `scope: "this"` removes one day and leaves the
rest; `scope: "following"` removes that day and every later day of the entry. `this` and
`following` need the `date` of the day meant. `type` and `name` are optional: given,
they are compared with the entry the id points to, and the plan is blocked if they
differ.

```json
{ "action": "delete", "id": "00000000-0000-0000-0000-000000000000_M_OV_FT_1797355998636_2027_1", "date": "2027-01-20", "scope": "following", "type": "overnight", "name": "Home" }
```

With `--stage` the plan is checked against the account and each step comes back `ready`
or `blocked` with a reason; new addresses are looked up as part of that, and a `ready`
address step shows the address as the service will store it. Without `--stage` the same
check runs first, and only if every step is `ready` are the steps carried out, in order:

```json
{
  "ok": false, "applied": true, "submitted": false,
  "error": { "code": "failed", "step": 2, "message": "Step 2 failed: The service refused this: UntilDate: Please enter a valid until date Steps before it are saved and stay saved; steps after it were not attempted. Correct step 2 and run the plan in \"remaining\"." },
  "steps": [
    { "step": 1, "description": "delete entry 00000000-…_M_OV_FT_1797355998636_2027_1: the whole entry", "status": "done" },
    { "step": 2, "description": "add overnight at \"Home\", 2027-01-09 to 2027-01-31, 23:00-05:00", "status": "failed", "error": "The service refused this: UntilDate: Please enter a valid until date" },
    { "step": 3, "description": "…", "status": "not_attempted" }
  ],
  "remaining": [ { "action": "add", "type": "overnight", "…": "…" }, { "…": "…" } ]
}
```

Each step carries its own status and, if it failed, its own error. When the service
refuses something, the error quotes the service word for word. Nothing is rolled back:
`done` steps are saved. `remaining` is the failed step and those after it, exactly as
given, so the fix is to correct its first step and run it as the next plan.

Things to know when planning:

- **Snapshot first.** Deletes need ids, and ids come from a snapshot. An entry a plan
  adds gets its id when it is saved, so it shows in the next snapshot.
- **There is no edit.** To change an entry, delete it and add its replacement.
- **Unknown fields are rejected**, so a misspelt `until` cannot silently become a single day.
- **The service validates, not the tool.** The tool stops only what cannot be sent: a
  missing or misspelt field, a date that is not a date, an address tag or entry id that
  is not there, a new address that cannot be found, a quarter the service will not open
  or an entry that crosses one. Everything else is sent as written. What the service
  refuses comes back in its own words on the step that caused it; what it stores but
  does not like comes back as `issues`. A plan may pass through such a state on the way
  to a good one.
- **The tool does not merge, split or de-duplicate.** Each `add` creates exactly the entry
  asked for; overlaps show up as `issues` in the next snapshot. Choosing ranges is up to
  the caller. One entry per stay is easiest to maintain; `scope: "this"` leaves a hole
  in a series.
- **Not supported:** changing an entry in place (delete it and add it again) and
  submitting a quarter. Submission stays on the website, by a person.
- Each step takes one to three seconds.

Error codes: `not_logged_in`, `invalid_plan` (shape; has `problems`), `plan_blocked`
(does not fit the account; see `steps`), `service_changed`, `failed`, `usage`.

### 3. Session

```bash
whereabouts status
```

```json
{ "ok": true, "loggedIn": true, "loggedInAt": "2026-12-22T10:36:10.758Z", "writesAllowed": true, "serviceChanges": [] }
```

`writesAllowed: false` means Athlete Center has changed since this tool was written.
Reads may still work; `apply` is refused until the tool is updated.

## Install

Needs [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install -g whereabouts-cli
```

On Linux, the login session is kept in your keyring, which needs `secret-tool`
(Debian/Ubuntu: `sudo apt install libsecret-tools`; Fedora: `sudo dnf install libsecret`).

To run it from the source instead, clone the repository and run `npm install` followed
by `npm link`.

Then log in:

```bash
whereabouts login
```

The first login downloads the browser used for the login window (once, about 150 MB).
A window opens and the person logs in with password and authenticator code. The tool
types nothing; it copies the resulting session cookie into the system's credential store
and closes the window. How long a session lasts is not yet known; when it ends, commands
exit with code `3`.

The session cookie is the only thing stored, encrypted and tied to your user account:

| System | Where |
|---|---|
| macOS | login Keychain |
| Linux | Secret Service keyring (GNOME Keyring, KWallet) through `secret-tool`; needs a running, unlocked keyring |
| Windows | a file under `%LOCALAPPDATA%\whereabouts-cli`, encrypted with the Windows Data Protection API |

There is no plain-file fallback: without a credential store, login fails and says why.
Day-to-day use is on macOS; Linux and Windows are covered by the automated tests only.

## How it works inside

### Example output

The pictures below are the tool's real output, run against an invented account
(`docs/make-screenshots.mjs` regenerates them). Each command prints one JSON document.

**1. Check a plan.** With `--stage`, nothing is changed; you see what would happen.

![Checking a plan: three steps reported ready, nothing applied](docs/1-check.png)

**2. Carry it out.** Without `--stage`, each step is done in order and reports how many days
it created. The entries are saved at that moment. `"submitted": false` is a reminder that submitting
the quarter stays with you.

![Applying the plan: three steps done](docs/2-apply.png)

**3. Confirm.** A snapshot reads the quarter back from the service: addresses, entries,
and any days still flagged as incomplete.

![Snapshot showing the three new entries and no issues](docs/3-confirm.png)

**4. Mistakes are refused before anything is written.** A misspelt address tag or an
entry id that is not there blocks the whole plan.

![A plan refused: unknown address tag and an entry id that is not there](docs/4-refused.png)

Against the real service each step takes one to three seconds.

### Safeguards

- No code path submits a quarter.
- No password or authenticator code is read or stored.
- The session cookie is sent to one fixed host over HTTPS and nowhere else.
- The credential store encrypts the session cookie at rest, but any program running as the same
  user can ask for it, as with a file only that user can read.
- Before writing, the tool compares the service's description of its own data and
  operations with what it was written against, and refuses to write on a difference.
- A delete names one entry by the service's own id and is confirmed by reading again.
- An add is reported `done` only if the service confirms the expected number of days.

### When something goes wrong

- `whereabouts status` says whether the session is valid and whether writes are allowed.
  If WADA has changed something the tool relies on, `serviceChanges` lists what, and
  writes stay blocked until the tool is updated. Reading still works where it can.
- Exit code `3` means the session has ended: run `whereabouts login` again.
- **A plan is not a transaction.** The whole plan is checked against the account before
  the first write, so most mistakes stop it with nothing changed. Once it runs, steps are
  saved one by one and each is confirmed by reading back; the service offers no way to
  undo them together. A step that fails stops the plan and carries the reason, in the
  service's own words where it gave any. Earlier steps stay saved, later steps are
  reported `not_attempted`, and `remaining` holds what is left to run once corrected.
- Do not run two plans, or a plan and the website, against the same account at the same
  time; the check and the writes are not locked against other changes.
- The service is undocumented. `src/client.js` opens with notes on how it was observed
  to behave; start there when it changes.

### Code

| File | Job |
|---|---|
| `src/cli.js` | Commands, JSON output, exit codes |
| `src/apply.js` | Runs a plan: check, then carry out step by step |
| `src/model.js` | Pure functions: entries, plan schema, plan checks |
| `src/client.js` | The service operations and the structure check; notes on what was observed |
| `src/transport.js` | HTTPS to the fixed host; cookies; ended-session detection |
| `src/keychain.js` | Session storage in the system credential store (macOS, Linux, Windows) |
| `src/login.js` | The login window (temporary profile, discarded on close) |

```bash
npm test
```

Tests use an invented stand-in for the service; no login, no personal data.

Changes are welcome. Keep the rules the tool is built on: no submit command, no stored
credentials, one fixed host, and every write confirmed by reading back.
