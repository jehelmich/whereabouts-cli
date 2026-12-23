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
  in the terminal, nothing more.
- **It cannot submit a quarter.** There is no such command. A person reviews and submits
  on the website.
- **What it writes is real.** `whereabouts apply` saves every step to your account
  straight away, as if entered on the website. There is no draft and no undo; a wrong
  entry is corrected by deleting it. To preview a plan first, add `--stage`:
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

Saved as `plan.json`, one command carries it out:

```bash
whereabouts apply plan.json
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
How to write a plan, with every step and field, is in the
**[plan guide](docs/plan-guide.md)**; it is not repeated here.

## For agents: the contract

Read this section if you are an agent using the tool.

- Every command prints **one JSON document on stdout** with `"ok": true|false`, and sets
  an exit code: `0` ok, `1` failed, `2` plan or arguments rejected, `3` not logged in.
  (`help` and `guide` print text.)
- **Read `whereabouts guide` before writing a plan.** It prints the plan guide that is
  installed with the tool, so it always matches the version you are running.
- **You cannot log in.** On exit code `3`, ask the person to run `whereabouts login`.
- **You cannot submit a quarter.** The tool has no such command. After changes, tell the
  person to review and submit on the website.
- **`apply` writes, at once and for real.** There is no draft and no rollback. Always
  run `apply PLAN --stage` first: a preview that changes nothing. Show the person the
  step descriptions, and run it without `--stage` only once they agree.
- **A preview is not a verdict.** `--stage` confirms that the plan can be sent: its
  shape, that every address tag and entry id exists, that the quarter is open, and that
  new addresses can be found. The service has no dry run, so whether it accepts each
  entry is only known when the step is saved. A `ready` plan can still stop at a step.
- **Snapshot before you plan.** Addresses are named by their `tag`; an entry to delete
  is named by its `id`. Both come from a snapshot. Take a new one after every `apply`.
- **The service validates, not the tool.** The tool stops only what cannot be sent. What
  the service refuses comes back in its own words on the step that caused it.

The routine: `guide` once, `snapshot`, write the plan,
`apply --stage`, show the person, `apply`, `snapshot --issues`.

### Commands

| Command | What it does |
|---|---|
| `whereabouts login` | Opens a window where a person logs in |
| `whereabouts status` | Is the session valid, and are writes allowed |
| `whereabouts logout` | Removes the saved session |
| `whereabouts snapshot [--date D] [--days]` | Addresses, entries and issues of the quarter containing `D` |
| `whereabouts snapshot --issues [--date D]` | Only what is still open in that quarter |
| `whereabouts apply PLAN --stage` | Preview: checks the plan can be sent; changes nothing |
| `whereabouts apply PLAN` | Checks the plan, then carries it out |
| `whereabouts schema` | The plan format as JSON Schema |
| `whereabouts guide` | Prints the plan guide: every step and field, with examples |

`PLAN` is the JSON itself (one step or a list), a file, or `-` for stdin.

### What a snapshot holds

```bash
whereabouts snapshot --date 2027-01-15
```

```json
{
  "ok": true,
  "fetchedAt": "2026-12-22T11:00:00.000Z",
  "quarter": { "from": "2027-01-01", "until": "2027-03-31" },
  "addresses": [
    { "tag": "Home", "address": "1 Example Street, 12345 Town, Region, Country (XX)",
      "street": "Example Street", "houseNumber": "1", "door": null, "building": null, "floor": null, "notes": null,
      "postalCode": "12345", "city": "Town", "region": "Region", "latitude": 0.0, "longitude": 0.0,
      "favorite": false, "confirmation": "ConfirmedAsIs", "created": "2026-12-07T17:45:27.167Z", "changed": "2026-12-07T17:45:27.168Z" }
  ],
  "entries": [
    { "id": "00000000-0000-0000-0000-000000000000_M_OV_FT_1797355998636_2027_1",
      "type": "overnight", "name": "Home", "from": "2027-01-09", "until": "2027-01-31", "days": 23,
      "start": "23:00", "end": "05:00", "timezone": "Europe/Berlin", "missingDates": [],
      "address": "1 Example Street, 12345 Town, Region, Country (XX)", "latitude": 0.0, "longitude": 0.0,
      "toAddress": null, "toLatitude": null, "toLongitude": null, "toTimezone": null,
      "durationMinutes": 360, "phone": "+00 000 000", "booking": null, "teamEvent": false, "locked": false }
  ],
  "issues": [ { "date": "2027-01-05", "issue": "MISS", "type": "overnight" } ]
}
```

- The snapshot holds everything the service returns for an address and an entry. A
  field the service has nothing for is `null`.
- `addresses[].tag` is what a plan's `address` refers to. The other address fields carry
  the names a plan uses: `street`, `houseNumber`, `door`, `building`, `floor`, `notes`,
  `postalCode`. `confirmation` is the service's note on how the location was confirmed.
- `entries[].id` is the service's own id of the entry. It stays the same between
  snapshots, and it is the only way a plan names an entry to delete.
- `entries` are the entries as the service stores them. `overnight`, `timeslot` (the
  60-minute testing slot) and `training` (all day unless given times) repeat on each day from `from` to
  `until`; `missingDates` are days removed from inside such a series. A `competition`
  or `travel` entry is one event: `start` is the time on `from`, `end` the time on
  `until`.
- An entry's `name` is the tag its address had when the entry was made (for travel:
  `"Start / End"`).
- `address` is the entry's own copy of where it is, with `latitude` and `longitude`.
  The `to…` fields are filled when it ends somewhere else, which is travel. `phone` and
  `booking` are as in a plan. `locked` is the service's flag that an entry can no
  longer be changed.
- **The means of transport of a travel entry is not returned by the service**, so a
  snapshot cannot show it.
- An `overnight` on a date is the night that **starts** that evening.
- Which snapshot fields a plan can set, and under which names, is in the plan guide:
  [Reading a snapshot, writing a plan](docs/plan-guide.md#reading-a-snapshot-writing-a-plan).
- `start` and `end` are local times at the address.
- `issues` are days the service flags: `MISS` missing, `OVLP` overlap, `INCP` incomplete,
  `DUPL` duplicate. `date` is `null` for a flag on the quarter as a whole. A complete day
  has an overnight, a timeslot and a training entry. The service was seen to flag
  overnight and training only: a missing or doubled time slot did not appear here, so
  read `entries` for those.
- `--days` adds one row per entry per day, each with the `entry` id it belongs to.

### What `apply` answers

A plan is a list of steps; the [plan guide](docs/plan-guide.md) has all of them.

```json
[
  { "action": "delete", "id": "00000000-0000-0000-0000-000000000000_M_OV_FT_1797355998636_2027_1", "scope": "all" },
  { "action": "add", "type": "overnight", "address": "Home", "from": "2027-01-09", "until": "2027-01-31", "start": "23:00", "end": "05:00" }
]
```

With `--stage`, each step comes back `ready` or `blocked` with a reason, and a new
address shows as the service will store it. Without `--stage` the same check runs first,
and only if every step is `ready` are the steps carried out, in order. If one fails:

```json
{
  "ok": false, "applied": true, "submitted": false,
  "error": { "code": "failed", "step": 2, "message": "Step 2 failed: The service refused this: UntilDate: Please enter a valid until date Steps before it are saved and stay saved; steps after it were not attempted. Correct step 2 and run the plan in \"remaining\"." },
  "steps": [
    { "step": 1, "description": "delete entry 00000000-…_M_OV_FT_1797355998636_2027_1: the whole entry", "status": "done" },
    { "step": 2, "description": "add overnight at \"Home\", 2027-01-09 to 2027-01-31, 23:00-05:00", "status": "failed", "error": "The service refused this: UntilDate: Please enter a valid until date" }
  ],
  "remaining": [ { "action": "add", "type": "overnight", "…": "…" } ]
}
```

- Each step has its own `status` (`ready`, `blocked`, `done`, `failed`,
  `not_attempted`) and, if it failed, its own `error`. A refusal by the service is
  quoted word for word.
- Nothing is rolled back: `done` steps are saved.
- `remaining` is the failed step and those after it, as they were given. Correct its
  first step and run it as the next plan.
- The tool does not merge, split or de-duplicate. Each `add` creates exactly the entry
  asked for; what the service does not like shows up as `issues` in the next snapshot.
- Each step takes one to three seconds.

Error codes: `not_logged_in`, `invalid_plan` (shape; has `problems`), `plan_blocked`
(does not fit the account; see `steps`), `service_changed`, `failed`, `usage`.

### Sessions

```bash
whereabouts status
```

```json
{ "ok": true, "loggedIn": true, "loggedInAt": "2026-12-22T10:36:10.758Z", "writesAllowed": true, "serviceChanges": [] }
```

- `writesAllowed: false` means Athlete Center has changed since this tool was written.
  Reads may still work; `apply` is refused until the tool is updated.
- **A session can end at any time.** WADA decides how long a login lasts and does not
  say. Sessions have lasted several hours, and one ended after about twenty minutes.
  The tool cannot extend one. Any command then answers `not_logged_in` with exit code
  `3`, and a person has to run `whereabouts login` again.
- **If that happens while a plan runs,** the answer is `not_logged_in` with the step it
  stopped at and `remaining`. Steps before it are saved. After logging in, take a
  snapshot to see whether the stopped step was saved, then run `remaining`, without its
  first step if it was.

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
and closes the window. A session ends when WADA ends it, sometimes within the hour;
commands then exit with code `3` and you log in again.

The session cookie is the only thing stored, encrypted and tied to your user account:

| System | Where |
|---|---|
| macOS | login Keychain |
| Linux | Secret Service keyring (GNOME Keyring, KWallet) through `secret-tool`; needs a running, unlocked keyring |
| Windows | a file under `%LOCALAPPDATA%\whereabouts-cli`, encrypted with the Windows Data Protection API |

There is no plain-file fallback: without a credential store, login fails and says why.
Day-to-day use is on macOS; Linux and Windows are covered by the automated tests only.

## How it works inside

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
- Exit code `3` means the session has ended: run `whereabouts login` again. See
  [Sessions](#sessions) for a session that ends while a plan runs.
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
