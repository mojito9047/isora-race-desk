# How the race desk works

## Two builds, one code base

The pages (`app/`) and the rules (`host/inc/`) are written once. Two thin wrappers put them on a server:

- **Joomla** (`joomla/`): the component `com_racedesk` serves the pages inside the site's template and answers the pages' requests through `ApiController`. People sign in with their Joomla accounts. `JoomlaApp` extends the shared `App` class and replaces only what Joomla does differently: the database connection, who the user is, sending mail, and where the pages live. The user plugin tidies up when an account is deleted. The authentication plugin signs people in on the website with their email address, beside Joomla's own plugin for usernames. The task plugin reads the rating lists on Joomla's scheduler.
- **Without Joomla** (`host/api.php`, `host/index.php`, `host/host.js`): the same `App` class with its own accounts, sign-in by email address and password (emailed links only confirm an address or reset a password), and its own settings file.

A change to `app/` or `host/inc/` therefore reaches both builds. Rebuild both after such a change.

## Pages

The pages are one small single-page app with no framework and no bundler.

- `app/lib.js`: pure rules shared by the browser and the tests, such as dates in Irish and UK time, deadlines, rating states and scoring helpers.
- `app/core.js`: state, the local copy of the data, routing by `#hash`, dialogs and drawing helpers. HTML is built with the `html` tagged template, which escapes every value.
- `app/public.js`: schedule, entry lists, results, My entries, Register. `entryCard` draws one entry with everything outstanding for it, and is used both under "Your races" and in the panel for the race under way or next.
- `app/admin.js`: what the race office's pages share: reading an entry together with what its owner sent, accepting it, the menu, the overview and what is waiting to be done. Each page is a file of its own:
  - `app/admin-inbox.js`: Submissions, accepting and declining
  - `app/admin-entries.js`: the list of entries and the dialog for one entry
  - `app/admin-day.js`: Race day, one race with every boat in it, what each still has to do and how the race went; also the short form of a race on the overview
  - `app/admin-season.js`: seasons and races, and importing a calendar
  - `app/admin-people.js`: boats, owners and clubs
  - `app/admin-fees.js`: what each boat owes and has paid
  - `app/admin-results.js`: reading Sailwave results and having them checked; saving and publishing is in `host/inc/results.php`
  - `app/admin-share.js`: links, website menu, embedding and exports
- `app/app.css` and `host/host.css`: the look of the pages. `joomla/css/` holds what only Joomla needs, and `joomla/build.py` joins them.
- `host/*.js`: parts that need the server. Each adds itself through hooks rather than editing the pages:
  - `host/sync.js`: talking to the server, for both builds. Makes `Host` (below)
  - `host/host.js`: accounts and sign-in without Joomla. In Joomla `joomla/js/joomla.js` takes its place
  - `host/crew.js`: what the crew files share, kept in the object `Crew`: what the server sent about crews, how a crew list stands, and the form for one
  - `host/crew-member.js`: a crew member's side: accepting an invitation, "Sailing as crew", dropping out
  - `host/crew-owner.js`: an owner's or crew manager's side: inviting crew, naming the crew manager, the crew list for a race and its draft
  - `host/crew-office.js`: the race office's page Crew lists, and changing a list for an owner
  - `host/crew-sheets.js`: the emergency sheets
  - `host/details.js`: confirming details once a year, and the race office's page Yearly check
  - `host/entrymail.js`: who gets a copy of the email that confirms an entry
  - `host/boats.js`: removing or hiding a boat
  - `host/pay.js`: entry fees and paying through PayPal
  - `host/raceday.js`: going to start, the finish declaration and retirement, the "Your next race" panel, and the entries feed's settings
  - `host/manager.js`: the crew manager's side, "Boats you manage"
  - `host/ratings.js`: ratings looked up in the published lists, and what the race office sees of that
  - `host/finder.js`: the Register page and Crew Match
  - `host/photo.js`: boat photos
  - `host/papers.js`: the sailing instructions and risk assessment of a race
  - `host/safety.js`: beacon numbers, and the race office's safety list
  - `host/guide.js`: the guides as pages. `host/guides-data.js` holds their text and is made by `tools/guides.py`, so never edit it by hand
  - `host/privacy.js`: the privacy notice
- Two objects join the files in `host/`:
  - `PLUG`, the hooks the pages ask for something (see the table below).
  - `Host`, how these files reach the server: `Host.api` sends a request, `Host.part` keeps a file's own data up to date, `Host.me` is the signed-in person. It is made in `host/sync.js`, which describes all of it, and which loads first. After it comes `joomla/js/joomla.js` in Joomla, or `host/host.js` without it.

Words: the screens say "owner" for the account that manages a boat's entries. The code, the data (`skippers`, `skipperId`) and some addresses (`#guide-skipper`) were written when that was called "skipper" and keep the old word, so that saved data and links keep working.

Four registries hold the app together (race office pages are ordinary `VIEW` entries named `admin-...`, listed for the race office's menu in `DESK` in `app/admin.js`, to which other files add theirs):

| Name | Holds |
| --- | --- |
| `VIEW` | A function per page, by its `#hash` name |
| `DLG` | A function per dialog |
| `ACT` | A function per button action (`data-act="name"`) |
| `PLUG` | Optional hooks the pages call if present, for example `PLUG.boatForm` adds the photo section to the boat form. [HOOKS.md](HOOKS.md) lists them all |

A later script may wrap a function an earlier one registered: `host/raceday.js` wraps `VIEW.schedule` and `VIEW.enter` to put the "your race" panel on top. The order of the script list in `host/build.sh` and `joomla/build.py` therefore matters.

In Joomla the app draws inside a shadow root on `#racedesk`, so the site template's styles and the app's styles do not disturb each other. At 760 px wide or less `joomla/js/mount.js` moves `#racedesk` to the end of `<body>` and hides the rest of the page, so the race desk fills a phone's screen. Joomla's own sign-in and registration pages get the same frame from `media/users.js`, loaded by the user plugin when someone arrives from the race desk. The user plugin also passes Joomla's messages to `media/users.js`, which shows them above the form when the site's template does not, and it brings people back under the race desk's menu item. `HtmlView::keepOutOfCache()` keeps the race desk's page and the account forms out of Joomla's page cache.

Joomla needs a username for every account, but people are not asked for one. On forms reached from the race desk the user plugin takes the username box away and `SignIn::newUsername()` makes one from the email address. Sign-in and the password reset take an email address or a username. The answer to a sign-in that fails is Joomla's own and never depends on whether the account exists. The administrator area is not affected.

## Data

[RECORDS.md](RECORDS.md) describes every record and what each field means. Almost everything is a JSON document in one table, `racedesk_docs`:

| Column | Meaning |
| --- | --- |
| `col` | The collection: `seasons`, `races`, `boats`, `skippers`, `entries`, `results`, `standings`, `clubs`, `portal`, `feedback`, `public`, and a few private ones |
| `id` | The document's id |
| `rev` | The revision in which it last changed. One counter for the whole system |
| `gone` | 1 when deleted, so other browsers learn of the deletion |
| `body` | The JSON |

A browser asks for everything newer than the revision it has, so pages stay current with one small request.

Who can read what is decided on the server, never in the page:

- **Race office users** get the working records: every season, race, boat, owner and entry.
- **Signed-in competitors** get their own `portal` document (their details, boats and what they have sent) and their own `feedback` document (what the race office decided).
- **Visitors** get only `public` documents: the published schedule, entry lists and results.
- Crew Match listings, requests between crew and boats, and photos are kept out of the general sync and served by their own requests with their own checks.

Records worth knowing by name:

- `portal/<user id>`: the owner's own record: `profile`, `boats`, `entries` (keyed `raceId__boatId`) and `cats` (how they pay). The owner's browser writes it; `App::stamp` decides which fields the owner may set.
- `crewlists/<owner>~<entry id>`: who is aboard for one race, `pic` (the account of the Person In Charge, the owner's own if it is them) and `two` (sailing double-handed).
- `managers/<owner>~<boat id>`: the boat's crew manager.
- `raceday/<owner>~<entry id>`: going to start, retirement, finish and finish declaration, with a log of who said what.

Crew, payments and the rating lists have tables of their own (`racedesk_crew`, `racedesk_pay`, `racedesk_lists`), because they need to be searched or must never reach a browser whole.

## The server side

`host/inc/app.php` holds the class `App`. Its traits each cover one subject:

| File | Subject |
| --- | --- |
| `decide.php` | Accepting and declining what owners send: what the race office decides, and the race office's records that come from it, also when an entry is accepted automatically |
| `accept.php` | Which entries are accepted automatically when the season allows. (What an owner may send is decided in `App::stamp`, in `app.php`) |
| `publish.php` | The public schedule and entry lists, rewritten with every change that affects them |
| `answers.php` | What each owner is told: decisions, fees and ratings, rewritten in the same way |
| `crew.php` | Crew accounts, invitations, crew lists |
| `pay.php` | Entry fees and PayPal |
| `manager.php` | The crew manager: naming one, and what they may do for an owner |
| `raceday.php` | Going to start, retirements, finish times, start and finish declarations, the entries feed |
| `ratings.php` | Reading the IRC and YTC lists and fixing each race's ratings after its deadline |
| `finder.php` | Crew Match |
| `photo.php` | Boat photos |
| `papers.php` | Race documents: sailing instructions and risk assessment as uploaded PDFs |
| `safety.php` | EPIRB, PLB and AIS MOB device numbers, and the race office's safety list |
| `details.php` | People's own details, confirmed once a year: who has to be asked, reminders, and deleting what nobody confirmed |
| `entrymail.php` | The email that confirms an entry to the owner |
| `crewmail.php` | The emails about crew lists: to the owner and crew manager when somebody drops out, and to the crew |
| `crewdraft.php` | Drafts of crew lists |
| `guard.php` | What the race office's own saves may not do: delete a race that is used, lose a payment, change the currency once somebody has paid, accept the same boat or entry twice, delete a boat with money recorded for it |
| `merge.php` | Two people in the race office who change the same season, race, boat, owner or entry: keeps what each changed, and refuses the second save where both changed the same thing |
| `results.php` | Results from Sailwave: saving a checked file in one go, and publishing, taking down and deleting results |
| `boats.php` | Taking a boat out of an owner's account: removing or hiding it |
| `sent.php` | The fields an owner's own record may hold, and tidying what was sent to fit them |
| `fleetsheet.php` | The YB Tracking fleet sheet |
| `rows.php` | Database rows read through Joomla, made to work like PHP's own |

Beside them: `organizer.php` is made from `guides/office/organizer.md` by `tools/guides.py`, so never edit it by hand; `config.sample.php` is the settings file for the build without Joomla; `yb-fleetsheet-template.xlsx` is YB Tracking's own workbook.

Every request about records goes through `App::serve`. Answered before it, in `host/api.php` and Joomla's `ApiController.php`, are signing in, sending out photos and documents, the fleet sheet, the entries feed, PayPal's notices (`a=paypal`) and, only without Joomla, the public data as JSON (`a=feed`). A GET reads; a POST changes something and must carry the header `X-Race-Desk: 1`, which another website cannot send, so a forged request from elsewhere is refused. PayPal's notices are the one exception: nothing in them is believed, they only say which order the server should ask PayPal about (`payNotice` in `pay.php`). Changes are made inside `App::change`, which takes the next revision number under a lock.

## Rules worth knowing

- **Deadlines** are per season, as days or hours before each race, and can be overridden per race. The entry and rating deadlines default to 7 days.
- **Ratings**: the race uses the rating on the published list in the first copy read at or after the rating deadline, for the certificate the owner declared. Boat name and sail number must both agree with the list; for the sail number the same digits are enough if no row has the whole number. Anything else is flagged to the race office and never guessed. An override needs a reason.
- **IRC classes**: Class 0, 1 and 2 come from the rating the race uses and the two numbers in the season's `bands` (1.070 and 1.010 unless changed). `Rules.ircClass` in `app/lib.js` and `ircClass` in `host/inc/ratings.php` are the same rule and must change together.
- **Fees**: due once an entry is sent, also when the boat does not start or the race is cancelled. Entries paid race by race never total more than the season's block fee (`Rules.feeDue`, `pay.php`).
- **Not starting** replaces withdrawing for owners: the boat comes off the YB fleet sheet, stays on the safety list marked as not starting, and is exported as DNS. Only the race office can mark an entry withdrawn.
- **Person In Charge**: one per boat per race, on the crew list. The server lets that person, as well as the owner, sign the start declaration, answer the start question and declare the finish or a retirement for that race, and nothing else.
- **Double-handed**: a tick on the crew list for one race; the server then refuses a list of more than two. It does not change the IRC class.
- **Start declarations** stay open until the race office closes the race, unless a cut-off is set. Missing ones are flagged, not penalised automatically.
- **Automatic acceptance** never applies to late entries, declined entries, or a boat or owner that is already on file but not linked to the account.
- **Crew Match**: signed-in people only, 18 and over, contact details shown only after one side asks and the other agrees.
- **Photos** are made small in the browser, stored as JPEG, and served at a long random address so that the tracking provider can fetch them. The fleet sheet and the public entry lists use the photo on the race office's boat record. The lists get small copies, up to 50 in one request (`photosSmall`), made with PHP's GD extension. Without it the lists have no pictures.
- **Organizers' guide**: served only to race office users and never placed in a script file.
- **Server limits**: the pages send at most two requests a second and group saves, because some hosts refuse faster clients.

## Entries feed

`host/ENTRIES-FEED.md` describes the read-only feed for another race office: each race's boats, classes, ratings, which certificate was declared, the IRC class and whether the boat sails double-handed. It needs the key made in the race office and carries no contact or crew details.
