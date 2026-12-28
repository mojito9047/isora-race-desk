# How the race desk works

## Two builds, one code base

The pages (`app/`) and the rules (`host/inc/`) are written once. Two thin wrappers put them on a server:

- **Joomla** (`joomla/`): the component `com_racedesk` serves the pages inside the site's template and answers the pages' requests through `ApiController`. People sign in with their Joomla accounts. `JoomlaApp` extends the shared `App` class and replaces only what Joomla does differently: the database connection, who the user is, sending mail, and where the pages live. The user plugin tidies up when an account is deleted. The task plugin reads the rating lists on Joomla's scheduler.
- **Without Joomla** (`host/api.php`, `host/index.php`, `host/host.js`): the same `App` class with its own accounts, sign-in by email link or password, and its own settings file.

A change to `app/` or `host/inc/` therefore reaches both builds. Rebuild both after such a change.

## Pages

The pages are one small single-page app with no framework and no bundler.

- `app/lib.js`: pure rules shared by the browser and the tests, such as dates in Irish and UK time, deadlines, rating states and scoring helpers.
- `app/core.js`: state, the local copy of the data, routing by `#hash`, dialogs and drawing helpers. HTML is built with the `html` tagged template, which escapes every value.
- `app/public.js`: schedule, entry lists, results, My entries, Register.
- `app/admin.js`: the race office.
- `host/*.js`: parts that need the server. Each adds itself through hooks rather than editing the pages.

Four registries hold the app together:

| Name | Holds |
| --- | --- |
| `VIEW` | A function per page, by its `#hash` name |
| `DLG` | A function per dialog |
| `ACT` | A function per button action (`data-act="name"`) |
| `PLUG` | Optional hooks the pages call if present, for example `PLUG.boatForm` adds the photo section to the boat form |

In Joomla the app draws inside a shadow root on `#racedesk`, so the site template's styles and the app's styles do not disturb each other.

## Data

Almost everything is a JSON document in one table, `racedesk_docs`:

| Column | Meaning |
| --- | --- |
| `col` | The collection: `seasons`, `races`, `boats`, `skippers`, `entries`, `results`, `standings`, `clubs`, `portal`, `feedback`, `public`, and a few private ones |
| `id` | The document's id |
| `rev` | The revision in which it last changed. One counter for the whole system |
| `gone` | 1 when deleted, so other browsers learn of the deletion |
| `body` | The JSON |

A browser asks for everything newer than the revision it has, so pages stay current with one small request.

Who can read what is decided on the server, never in the page:

- **Race office users** get the working records: every season, race, boat, skipper and entry.
- **Signed-in competitors** get their own `portal` document (their details, boats and what they have sent) and their own `feedback` document (what the race office decided).
- **Visitors** get only `public` documents: the published schedule, entry lists and results.
- Crew finder listings, requests between crew and boats, and photos are kept out of the general sync and served by their own requests with their own checks.

Crew, payments and the rating lists have tables of their own (`racedesk_crew`, `racedesk_pay`, `racedesk_lists`), because they need to be searched or must never reach a browser whole.

## The server side

`host/inc/app.php` holds the class `App`. Its traits each cover one subject:

| File | Subject |
| --- | --- |
| `accept.php` | Checking what competitors send, and accepting it automatically when the season allows |
| `crew.php` | Crew accounts, invitations, crew lists |
| `pay.php` | Entry fees and PayPal |
| `raceday.php` | Going to start, retirements, finish times, declarations, the entries feed |
| `ratings.php` | Reading the IRC and YTC lists and fixing each race's ratings after its deadline |
| `finder.php` | The crew finder |
| `photo.php` | Boat photos |
| `papers.php` | Race documents: sailing instructions and risk assessment as uploaded PDFs |
| `safety.php` | EPIRB, PLB and AIS MOB device numbers, and the race office's safety list |
| `fleetsheet.php` | The YB Tracking fleet sheet |
| `rows.php` | Small database helpers |

Every request goes through `App::serve`. A GET reads; a POST changes something and must carry the header `X-Race-Desk: 1`, which another website cannot send, so a forged request from elsewhere is refused. Changes are made inside `App::change`, which takes the next revision number under a lock.

## Rules worth knowing

- **Deadlines** are per season, as days or hours before each race, and can be overridden per race. The entry and rating deadlines default to 7 days.
- **Ratings**: the race uses the rating on the published list in the first copy read at or after the rating deadline, for the certificate the skipper declared. Boat name and sail number must both agree with the list. Anything else is flagged to the race office and never guessed. An override needs a reason.
- **Declarations** stay open until the race office closes the race, unless a cut-off is set. Missing ones are flagged, not penalised automatically.
- **Automatic acceptance** never applies to late entries, declined entries, or a boat or skipper that is already on file but not linked to the account.
- **Crew finder**: signed-in people only, 18 and over, contact details shown only after one side asks and the other agrees.
- **Photos** are made small in the browser, stored as JPEG, and served at a long random address so that the tracking provider can fetch them. The fleet sheet uses the photo on the race office's boat record.
- **Organizers' guide**: served only to race office users and never placed in a script file.
- **Server limits**: the pages send at most two requests a second and group saves, because some hosts refuse faster clients.

## Entries feed

`host/ENTRIES-FEED.md` describes the read-only feed for another race office: each race's boats, classes, ratings and which certificate was declared. It needs the key made in the race office and carries no contact or crew details.
