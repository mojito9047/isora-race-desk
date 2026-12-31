# The saved records

Every record ISORA Race Desk keeps, and what each field means. The short field names (`cls`, `tcc`, `bid`) are in people's databases, so they cannot be renamed. The code around them uses whole words.

## How records are kept

A record is one JSON object with a **collection** and an **id**. All of them live in one database table, `racedesk_docs`. In the browser, `get('races', id)` gives one record, `list('races')` gives all of a collection, and `Store.set('races', id, record, was)` saves one, `was` being the record as the person opened it (`host/inc/merge.php`). On the server, `doc('races', $id)`, `all('races')` and `keep(...)` do the same. The id is not inside the saved record. The browser adds it as `id` when it reads one.

Things that hold for all of them:

- **Moments** (`at`, `deadline`, `made`) are numbers: milliseconds since 1970, by the server's clock.
- **Clock times** (`entryBy`, `date`, `time`) are text such as `2027-04-10T09:00`, `2027-04-10` or `09:00`, always Irish and UK time. `Rules.toMs` in `app/lib.js` turns one into a moment.
- **Ratings** are numbers such as `1.012`. IRC calls the figure the TCC, which is why the field is `tcc`.
- `""` or `null` means "not given". A field may also be missing from a record saved by an older version.
- "Skipper" in a field name means the person now called the **owner** on the pages.

### Who may read and write them

| Collections | Read by | Written by |
| --- | --- | --- |
| `seasons` `races` `clubs` `boats` `skippers` `entries` `accounts` `results` `standings` `settings` | the race office | the race office; the server, for ratings and automatic acceptance |
| `public` | everyone | the server: the schedule, the entry lists, and results and standings when the race office publishes them. The race office's page: the privacy notice |
| `portal/<account>` | that person and the race office | that person, through `App::stamp`, which checks what they sent and keeps only the fields in `host/inc/sent.php`. Two exceptions: a Person In Charge's signature is added by `signForOwner` in `host/inc/raceday.php`, and a crew manager's entries and certificate choices by `saveForOwner` in `host/inc/manager.php` |
| `feedback/<account>` | that person and the race office | the server only |
| `crewlists` `raceday` `payments` `managers` | the race office. A page gets its own person's part from the server | the server only |
| `seekers` `places` `asks` `photos` `files` `reminders` `leftboats` `crewdrafts` | nobody directly. The server gives out what each person may see | the server only |

### An entry exists twice

The hardest thing to see from the code is this. What an owner **sends** and what the race office **holds** are separate records:

1. The owner's page writes to `portal/<account>`: their details, boats and entries.
2. The race office accepts it (or the server does, if the season says so). In both cases `host/inc/decide.php` makes the race office's records of it. That makes or updates `boats`, `skippers`, `accounts` and `entries`. Each boat and entry made this way has a `portal` field that points back to what was sent.
3. The server tells the owner the outcome in `feedback/<account>`, and writes the entry list anyone may see to `public/e_<race>`, in the same save.

So a boat has two ids. `bid` is always the owner's own id for it, inside their portal record. `boatId` is the race office's. The two are different. Likewise `eid` is the owner's id for an entry, `<race>__<bid>`, and the race office's id for it is `<race>__<boatId>`.

## The race office's records

### `seasons/<year>`

A second season in the same year has a dash and three letters after the year.

| Field | Meaning |
| --- | --- |
| `name`, `year`, `currency` | "ISORA 2027", 2027, "EUR" |
| `status` | `draft` (hidden), `published` (shown), `open` (taking entries), `closed` (results only) |
| `fees` | `{ coastal, offshore, block, sponsor }`: the fee for one race of each kind, for the whole season, and for a sponsor entry |
| `hours` | `{ entry, rating, decl }`: how many hours before the start each deadline falls. `decl` is `null` for no cut-off and negative for a time after the start |
| `bands` | `[1.07, 1.01]`: the ratings at which IRC Class 0 and Class 1 start |
| `crew` | when crew lists are due. `{ hours }`: so many hours before the start; `{ day, time }`: at that time on the last such weekday before the race (0 is Sunday); or `{ off: true }` when they are not collected here |
| `auto` | accept entries automatically: `now`, `paid` (once nothing is owed), and `off` or missing for never |
| `hideWaiting` | true to leave entries that are not accepted yet out of the public entry lists |
| `payNote` | how to pay, shown to signed-in people only |
| `declaration`, `declVer` | the wording people sign, and a number that rises each time it changes |
| `wordings` | the earlier wordings: `[{ ver, text, until }]`, `until` being when it was replaced. For the race office only |
| `norUrl` | link to the Notice of Race |

### `races/<season>-<code>`

| Field | Meaning |
| --- | --- |
| `seasonId`, `code`, `name` | the code is the one used in Sailwave, such as `06O1` |
| `series` | `O` (offshore), `CI` (Irish coastal) or `CW` (Welsh coastal); `SERIES` in `app/core.js` |
| `status` | `scheduled`, `postponed` or `cancelled` |
| `date`, `time` | the day, and the time of the first warning signal |
| `from`, `to`, `miles`, `weight` | the course, its length and its weight in the points |
| `fee` | a fee for this race alone, or `null` for the season's |
| `entryBy`, `ratingBy`, `declBy` | this race's deadlines as clock times. Filled in from the season's `hours` |
| `crewBy` | this race's own crew list deadline, or empty for the season's |
| `declClosed` | true once the race office has closed the declarations |
| `published` | whether competitors see the race |
| `notes` | notes for competitors |
| `siUrl` or `siFile` + `siName` | the Sailing Instructions: a link, or an uploaded PDF's id in `files` and its name |
| `raUrl` or `raFile` + `raName` | the same for the race officer's risk assessment |
| `trackUrl` | a link to the race on the tracking website |

### `boats/<id>`

| Field | Meaning |
| --- | --- |
| `name`, `sail`, `design`, `club`, `colour`, `age` | as in the boat form |
| `cls` | the entry class: `IRC`, `IRC Non-Spinnaker` or `YTC`. Old boats may have `IRC 2-Handed` |
| `skipperId` | the owner, in `skippers` |
| `ratings` | what the owner or the office typed over time: `[{ p, s, at, src }]`, with primary, secondary, when and from where |
| `list` | what the published rating list says about the boat now; see below |
| `portal` | `{ uid, bid }`: the account and the owner's own id of the boat. Missing when the office added the boat |
| `portalAt` | the moment of the owner's version last taken over. If the one in their portal record is newer, a change is waiting under Submissions |
| `certDate`, `certDate2` | when the primary and secondary certificates were issued, as typed |
| `sssn`, `callsign`, `mmsi`, `epirb` | SSS base number, radio call sign, MMSI number and the EPIRB's hex ID |
| `tracker`, `trackerNo` | which tracker the boat uses, and the number of its own |
| `photo` | the photo's id in `photos` |

**`list`** is made by `refreshBoats` in `host/inc/ratings.php`:

| Field | Meaning |
| --- | --- |
| `k` | which list: `irc` or `ytc` |
| `st` | `ok` (found), `none` (not there), `check` (no exact match, but similar boats), `many` (more than one match) |
| `p`, `s` | the primary and secondary certificates: `{ tcc, nsp, no, issued }`, with the rating, the non-spinnaker rating, the certificate number and the issue date. `null` if there is none |
| `near` | the similar boats, for the race office to look at |
| `sig` | list, sail number and name together. If this has not changed, and neither has the list, the boat need not be looked up again |

### `skippers/<id>`

The people who own boats: `name`, `email`, `mobile`, `country`, `address`, `club`, the shore contact (`shoreName`, `shoreRel`, `shorePhone`, `shoreEmail`), `age`, `dob`, `plb`, `aisMob`, and `uid`, the account, if the person has one. Someone known only from old results has just a `name`, and so has someone whose account was deleted (`clearOfficeCopies` in `host/inc/app.php`).

### `entries/<race>__<boat>`

One boat in one race. The id makes it impossible to enter a boat twice.

| Field | Meaning |
| --- | --- |
| `raceId`, `seasonId`, `boatId`, `skipperId` | the other records it belongs to |
| `cls` | the boat's entry class when it entered |
| `status` | `accepted`, `rejected` (shown as "Declined") or `withdrawn`. The race office can also set `pending` ("Awaiting review") by hand. An entry that waits under Submissions has no record here yet: it exists only in the owner's portal record |
| `certs` | the certificate choices made in the race office: `[{ v, at, by }]`, `v` being `primary` or `secondary`. The owner's own choices are in their portal record. The last one before the rating deadline, from either, counts. When the owner's account is deleted, their choices are copied here with `by` as `portal` |
| `decl` | a declaration the office recorded, for instance one on paper: `{ name, at, ver, by, how }`; or `null`. When the owner's account is deleted, the one they signed is copied here with `by` as `portal` and no `how` |
| `look` | what the server found in the rating list after the deadline; see below |
| `lock` | the rating the race uses, once it is fixed; see below |
| `note` | the race office's note to the owner |
| `log` | the last thirty things that happened: `[{ at, msg }]` |
| `portal` | `{ uid, eid }`: the account and the owner's own id of the entry. Missing when the office made the entry |
| `src` | `results` for an entry worked out from old race results, which is never chased for anything |

`Admin.full(entry)` in `app/admin.js` puts the owner's own choices and declaration together with the office's. Pages use that, not the bare record.

**`lock`** is `{ tcc, cert, at, deadline, by, why }`. `by` says who fixed the rating: `list` (the published list), `office` (the race office, with the reason in `why`), `results` (old results, without a `cert`) or `deadline` (what the owner typed, only in a version without the published lists). A `lock` by the office is never replaced by the server.

**`look`** is `{ sig, st, cert, tcc, no, issued, at, near }`. `st` is as in a boat's `list`, plus `nocert` (the boat is there, but without the kind of certificate chosen) and `late` (issued after the deadline). `at` is the time of the copy of the list that was used.

### `accounts/<season>__<boat>`

What one boat owes and has paid in one season. The amount due is not saved. `Rules.feeDue` works it out.

| Field | Meaning |
| --- | --- |
| `cat` | how the boat pays: `single` (per race), `block` or `sponsor` |
| `asked` | the way of paying the owner last asked for that the office has dealt with. If the owner's current wish differs, it is waiting under Submissions |
| `payments` | payments recorded by hand: `[{ id, amt, date, method, ref }]`. A refund is a minus figure. The server only lets this list grow (`host/inc/guard.php`). `id` tells a payment sent twice from two equal ones; those recorded before 0.18.2 have none. PayPal payments are in `payments` instead |

### Results, clubs and settings

- `results/<race>` and `standings/<season>-<title>`: tables read from a Sailwave file. A file gives one standings record, named by the title the race office typed, with a table for each class. `{ seasonId, raceId or title, provisional, note, source, at, tables }`. Each table is `{ title, caption, cols, rows }`, and each row is `{ c: [the cells] }`.
- `clubs/<name>`: `{ name, short, place, url }`.
- `settings/site`: `{ url }`, the race desk's address for links.
- `settings/ratings`: how the last reading of each list went. For `irc` and `ytc`: `at`, `n` (how many boats), `published`, `used` (the copy boats were last compared with), `error`, `fails`, `tried`.
- `settings/paynotice`: `{ app, id, url, at }`, once PayPal sends notices to this website. `app` is a fingerprint of the PayPal app they were switched on for, `id` PayPal's own id for them, `url` where they go.
- `settings/details`: `{ mode, remind, by, failed }`, what happens to people who do not confirm their details. `mode` is `ask`, `remind` or `delete`, and missing means `ask`. `remind` is the day of the first email and `by` the day to confirm by, as `11-01` and `10-31`. `failed` is since when emails cannot be sent.
- `settings/entrymail`: `{ to: [address, ...] }`, who gets a copy of the email that confirms an entry. Empty or missing for nobody.
- `settings/feedkey`: `{ hash, made }`, the entries feed's key. Only its fingerprint is kept.

## What an owner sends: `portal/<account>`

| Field | Meaning |
| --- | --- |
| `profile` | the person's own details, with the fields listed under `skippers`, `at` (last saved) and `ok` (last confirmed by the person; see `host/inc/details.php`). Records from before 0.17.0 have no `ok`, and `at` is used |
| `cleared` | when the details were deleted because the person did not confirm them. Gone once they give new ones |
| `boats` | by `bid`: the boat form's fields, with the ratings the owner typed in `tcc` and `tcc2`, and `at` |
| `entries` | by `eid`: `{ raceId, bid, skipper, certs, decl, withdrawn, at, by }`. `skipper` is the owner's name as typed. `by` is the name of the crew manager who made the entry, and missing when the owner did. A certificate choice by a crew manager has `by` as `manager` |
| `cats` | by `<season>_<bid>`: the way of paying they want: `single`, `block` or `sponsor` |
| `hidden` | by `bid`: when the owner hid the boat (`host/inc/boats.php`). The boat stays in `boats` |
| `removed` | by `bid`: when the owner removed the boat. Kept so that a page still open cannot bring it back |

In an entry, `certs` is `[{ v, at }]` and only ever grows. `decl` is `{ name, at, ver }`, plus `pic`, the account of the Person In Charge if that person signed. `withdrawn` is true only for entries withdrawn before that was abolished.

## What the owner is told: `feedback/<account>`

Written by `host/inc/answers.php` with every change that concerns the owner.

| Field | Meaning |
| --- | --- |
| `entries` | by `eid`: `{ status, note, lock: { tcc, cert, by }, look }`, `look` being only the outcome, such as `ok` or `late` |
| `boats` | by `bid`: the boat's `list`, without `sig` and `near` |
| `accounts` | by `<season>_<bid>`: `{ due, paid, cat }`, once anything is due or paid |
| `onFile` | by `bid`: `{ name, sail, at }`, the race office's record of the boat. `at` is its `portalAt`, so an owner's change after it is still waiting. The owner's page says so, or shows a different name or sail number |

## What everyone sees: `public`

- `public/site`: `{ seasons, races, clubs }`, for seasons that are not drafts and races that are published. `clubs` holds only names.
- `public/e_<race>`: `{ raceId, items }`, a race's entry list. Each item has `id`, `boat`, `sail`, `design`, `club`, `cls`, `skipper` (the owner's name), `rating` and `cert` (the rating used, and from which certificate; no `cert` when old results do not say), `band` ("IRC Class 0", 1 or 2), `decl` (signed or not), `status`, `ref` (`<account>/<eid>`, so owners recognise their own), `photo` (the id of the boat's photo, if it has one), `two` (sailing double-handed) and `old` (worked out from results). An entry that still waits under Submissions has `status` `waiting` and only what describes the boat: `skipper` is empty, and there is no rating or photo.
- `public/privacy`: `{ text, at }`, the privacy notice, written like the guides. Missing until the race office adds one.
- `public/r_<race>` and `public/s_<standings id>`: a copy of a published result or standings, without `source` and `at`. Written by `host/inc/results.php` when the race office presses Publish.

The server writes `public/site` and the entry lists (`host/inc/publish.php`), as part of every change to a record they are made from, whoever made it. Pages only read them.

## Kept by the server alone

| Record | Meaning |
| --- | --- |
| `crewlists/<account>~<eid>` | who sails in one race. When the owner's account is deleted, this and `raceday` stay until two weeks after the race (`clearLeftRecords` in `host/inc/details.php`): `{ owner, eid, raceId, bid, people: [{ uid, name }], pic, two, confirmed, off, at, log }`. `pic` is the account of the Person In Charge, `two` is sailing double-handed, `off` the names of those who came off the list since it was last confirmed |
| `crewdrafts/<account>~<eid>` | a draft of that crew list, until it is confirmed: `{ owner, eid, raceId, bid, people: [{ uid, name }], pic, two, off, told, at }`. `told` are the accounts of the people who were emailed about it. `at` is the time of its last change, also when somebody dropped out. Nothing but the owner's, crew manager's and those people's pages uses it |
| `managers/<account>~<bid>` | the crew manager of a boat: `{ owner, bid, uid, name, since }`. `owner` and `bid` are the boat, `uid` and `name` the crew manager. Gone when there is none |
| `raceday/<account>~<eid>` or `raceday/office~<entry>` | `{ raceId, start: { v, at, by }, finish, retired, log }`. `start.v` is `yes` or `no`, as it was last said; a boat with `finish` or `retired` did start all the same (`starting` in `host/inc/raceday.php`, `Rules.staysOut` in `app/lib.js`). The second form is for an entry the race office made. `retired` is `{ time, note, at, by }` |
| `leftboats/<account>~<eid>` | a boat whose entry still waited under Submissions when its owner's account was deleted: `{ raceId, owner, boat }`. `owner` is a name, and `boat` has what the safety list shows of a boat. Kept for the safety list until two weeks after the race (`keepWaitingBoats` in `host/inc/safety.php`) |
| `payments/<id>` | one PayPal payment: `{ uid, sid, bid, boat, who, amt, refunded, asked, currency, status, mode, ref, at }`. `asked` is what was charged, `amt` what arrived, `mode` is `sandbox` or `live`. `status` is `paid`, `pending` (PayPal is still clearing it, and `why` is PayPal's own word for the reason) or `denied` (it came to nothing) |
| `seekers/<account>` | someone looking for a boat: `{ races, note, level, where, ref, at }` |
| `places/<account>~<bid>` | a boat looking for crew: `{ races, note, n, ref, at }`, with room for `n` people |
| `asks/<id>` | a request to get in touch: `{ from, to, bid, by, ref, msg, at, state }`. `by` is `skipper` or `crew`; `state` is `asked`, `yes` or `no` |
| `reminders/<account>` | the emails somebody got about their details in one year: `{ year, sent: [{ at, until }] }`. `until` is the day the email said the details would be deleted, or 0 when it did not |
| `photos/<id>` | a boat's photo: `{ uid, at, data, small }`, `data` being the JPEG in base64 and `small` a copy of at most 120 pixels for the entry lists |
| `files/<id>` | an uploaded PDF: `{ name, parts, got, size, uid, at }`. The content is in `files/<id>.0`, `files/<id>.1` and so on, because it is sent in parts |

`finish` is the finish declaration: `{ time, name, note, penalties, at, by, authority }`. `penalties` is `none` or what they were. `authority` is there only if the boat was given instructions: `{ who, what, engineOn, engineOff, conditions, other }`.

## Other tables

| Table | Holds |
| --- | --- |
| `racedesk_docs` | all the records above: `col` (collection), `id`, `rev` (the change that wrote it), `gone` (1 once deleted) and `body` (the JSON). Pages ask for everything after the last `rev` they have |
| `racedesk_crew` | who may sail with whom: one row for each member of a boat's crew. `owner` and `bid` are the boat, `user_id` the member (empty until they join), `hash` and `expires` the invitation |
| `racedesk_pay` | PayPal payments that were started, whether or not they were finished |
| `racedesk_lists` | copies of the published rating lists, kept 60 days. `src` points to the copy with the same text, so it is stored once |
| `racedesk_tries` | how often something was tried, to slow down guessing |
| `racedesk_meta` | a few numbers, of which `rev`, the latest change, is the important one |
| `users`, `tokens` | accounts and emailed links, only without Joomla. Under Joomla, accounts are Joomla's, and an account's id here is `j` and its Joomla number |
