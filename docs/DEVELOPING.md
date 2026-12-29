# Working on the race desk

## Make a change

1. Change `app/` (pages) or `host/inc/` (rules). Both builds share them.
2. If you changed `guides/`, run `python3 tools/guides.py`.
3. Build: `python3 joomla/build.py` and `sh host/build.sh`.
4. Run the tests that cover what you changed, then the rest.
5. For a release, raise the version in the four manifests under `joomla/` and add an empty update file named after the version in `joomla/com_racedesk/admin/sql/updates/mysql/`, unless the tables changed.

Conventions:

- No framework and no bundler. Keep it that way unless there is a strong reason.
- Layout: run `sh tools/format.sh` after changing JavaScript. It runs Prettier (settings in `.prettierrc.json`) for the code and `tools/layout-templates.js` for the HTML inside `html` templates, in turn, until neither changes anything.
- Write templates over as many lines as you like. The `html` tag drops each line break and the indentation after it, so they never add a space to the page. Where a space has to show, keep both sides of it on one line.
- PHP follows PSR-12 at 120 columns. Prettier's PHP plugin (`@prettier/plugin-php`, four spaces, single quotes, `per-cs` braces) laid it out.
- Comments are written for someone who knows sailing and some programming but has never seen this code:
  - Every file starts with what it is for, how it fits with the others and the main data it works with.
  - Every function, page, dialog and button action has a comment saying what it does, what it is given and what it gives back when that is not plain from its name.
  - Inside a longer function, a comment stands before each step, and says which ISORA rule it follows and why. The rules themselves are in [RULES.md](RULES.md).
  - The shape of a saved record is described once, in [RECORDS.md](RECORDS.md), and every hook in [HOOKS.md](HOOKS.md). Keep both current.
  - Say why, and what is not obvious. Do not repeat the line of code in words.
- A change to what a published entry list holds needs `LISTS_FORMAT` in `host/inc/accept.php` raised by one, so that installed sites rewrite their lists after the update.
- Use whole words for names. The shared ones: `State` is what the page knows (signed-in person, data, filters), `Rules` the shared rules in `lib.js`, `Store` reads and saves, `ROUTE` and `VIEW` the pages, `DLG` the dialogs, `ACT` the button actions, `PLUG` the hooks. A `race`, `entry`, `boat`, `season` or `owner` is one saved record; `values` is a submitted form, `args` what a dialog was opened with, `data` a button's `data-` values. `$('#id')` finds an element, `x` is one item in a short test such as `find(x => x.id === id)`, and `a, b` are the two sides of a sort.
- Saved records keep the short field names they have always had, because sites hold data in them: `bid`, `eid`, `sid` and `uid` are the ids of a boat, entry, season and account; `cls` a class, `tcc` a rating, `decl` a declaration, `cat` how an entry is paid; in lists `v` is a value, `at` and `by` when and who, `st` a state. Do not rename them without an update that rewrites the data. The entries feed and the web addresses are fixed too.
- When a template or function grows past a screen or two, move a part into a named function with a comment of its own, as `submissionRow` in `app/admin-inbox.js` does. A comment cannot stand inside a template, so this is also how a long page is explained.
- Build HTML only with the `html` tagged template, so values are escaped.
- Decide who may see or change something in PHP. The page only reflects it.
- Add page features through `PLUG` hooks in a `host/*.js` file rather than editing `app/` for server-only features.
- Every screen has to work on a phone. `test/width.js` and `test/phone.js` check that nothing scrolls sideways.
- Text is written for sailors, not developers: plain words and full sentences.

## Tests

The tests drive Chromium with Playwright against a real MariaDB and PHP's built-in server. They use Linux paths under `/tmp` and are meant for a Linux machine or container.

Each test is one story told in order: every step works on what the steps before it left. It stops at the first `assert` that fails, and each `ok ...` line it prints says what has been shown by then, so the last one printed tells you where to look. The tests with a server first write `dist/racedesk/inc/config.php`, make an empty database and start PHP; `client()` is a person without a browser, and `mailLink()` reads the emails, which are written to a file.

You need Node.js with Playwright, PHP 8.2 or newer with pdo_mysql, zip and dom, MariaDB, and Python 3 with openpyxl and Pillow for the fleet sheet and photo checks. The Joomla tests need a Joomla 5 full package zip, which `test/joomla-site.sh` unpacks into a fresh site.

| Test | Covers |
| --- | --- |
| `t1.js` | Importing a real Sailwave results page |
| `t2.js` | The whole race office workflow in the browser, on an in-memory store |
| `t3.js` | The build without Joomla on a real database: the whole workflow, then attempts to get round the rules |
| `t4.js` | Entry type changes, and telling a competitor they are ready to race |
| `t5.js` | Crew accounts, invitations, crew lists, Person In Charge, double-handed |
| `t6.js` | Payments (against `fakepaypal.php`), the fee cap, race day, the "your race" panel and the entries feed |
| `t7.js` | The Joomla extension on a fresh Joomla site |
| `t8.js` | Behaviour under a host that limits requests. Run it straight after `t7.js` on a fresh site |
| `t9.js` | Entries accepted automatically with no race office page open, and paying without PayPal |
| `t10.js` | Rating look-up, with `lists.js` standing in for the published lists |
| `t11.js` | Register, crew finder, guides, fleet sheet and IRC classes, photos, race documents, safety list |
| `t12.js` | The crew manager: what they can do for an owner, and what they cannot |
| `t13.js` | Race day: every boat in a race, what it still has to do, and recording what the office was told |
| `t14.js` | PayPal's notices (against `fakepaypal.php`): payments settled without the payer coming back, two answers at once, false notices |
| `site.js` | Signed-in checks on an installed test website: race office, owner and crew on an invented race, then clean-up. Never for a live site |
| `phone.js`, `width.js` | Every screen at phone and tablet widths |

`t3.js`, `t5.js`, `t11.js` and `t12.js` share a database and a port, so run them one at a time. Do not point the tests at the real rating lists more than about once a day.

The addresses, names and phone numbers in the tests are made up (`example.com`, `+353 555 ...`).

## Tools

- `tools/format.sh`: lays out all the JavaScript.
- `tools/layout-templates.js`: the part of it that lays long HTML templates out over several lines without changing what the page shows.
- `tools/guides.py`: builds `host/guides-data.js` (owner and crew guides, loaded by every browser) and `host/inc/organizer.php` (organizers' guide, served only to the race office).
- `joomla/tools/add-missing-entries.php`: adds starting data that a site is missing, without changing what is there. Run it dry first.
- `test/seed-entries.js`: works out the 2026 entries in `seed.json` from the published results.
