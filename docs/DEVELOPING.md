# Working on the race desk

## Make a change

1. Change `app/` (pages) or `host/inc/` (rules). Both builds share them.
2. If you changed `guides/`, run `python3 tools/guides.py`.
3. Build: `python3 joomla/build.py` and `sh host/build.sh`.
4. Run the tests that cover what you changed, then the rest.
5. For a release, raise the version in the four manifests under `joomla/` and add an empty update file named after the version in `joomla/com_racedesk/admin/sql/updates/mysql/`, unless the tables changed.

Conventions:

- No framework and no bundler. Keep it that way unless there is a strong reason.
- Layout: run `npx prettier --write "app/*.js" "host/*.js" "joomla/js/*.js" "test/*.js"` (settings in `.prettierrc.json`), then `node tools/layout-templates.js app/*.js host/*.js`. Prettier does not touch the inside of an `html` template, because white space there can show on the page; the second tool breaks long templates only where a browser ignores the break. Its list of row and grid classes has to match `app/app.css`.
- Every page, dialog, button action and hook has a one-line comment above it saying what it is. Say why, not what, in any comment you add inside.
- A change to what a published entry list holds needs `LISTS_FORMAT` in `host/inc/accept.php` raised by one, so that installed sites rewrite their lists after the update.
- Short names used everywhere: `S` is the page's state, `L` the shared rules in `lib.js`, `r` a race, `e` an entry, `b` a boat, `s` a season, `d` a race day record, `v` the values of a submitted form, `a` the arguments a dialog was opened with.
- Build HTML only with the `html` tagged template, so values are escaped.
- Decide who may see or change something in PHP. The page only reflects it.
- Add page features through `PLUG` hooks in a `host/*.js` file rather than editing `app/` for server-only features.
- Every screen has to work on a phone. `test/width.js` and `test/phone.js` check that nothing scrolls sideways.
- Text is written for sailors, not developers: plain words and full sentences.

## Tests

The tests drive Chromium with Playwright against a real MariaDB and PHP's built-in server. They use Linux paths under `/tmp` and are meant for a Linux machine or container.

You need Node.js with Playwright, PHP 8.1 or newer with pdo_mysql, zip and dom, MariaDB, and Python 3 with openpyxl and Pillow for the fleet sheet and photo checks. The Joomla tests need a Joomla 5 full package zip, which `test/joomla-site.sh` unpacks into a fresh site.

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
| `site.js` | Signed-in checks on an installed test website: race office, owner and crew on an invented race, then clean-up. Never for a live site |
| `phone.js`, `width.js` | Every screen at phone and tablet widths |

`t3.js`, `t5.js` and `t11.js` share a database and a port, so run them one at a time. Do not point the tests at the real rating lists more than about once a day.

The addresses, names and phone numbers in the tests are made up (`example.com`, `+353 555 ...`).

## Tools

- `tools/layout-templates.js`: lays long HTML templates out over several lines without changing what the page shows.
- `tools/guides.py`: builds `host/guides-data.js` (owner and crew guides, loaded by every browser) and `host/inc/organizer.php` (organizers' guide, served only to the race office).
- `joomla/tools/add-missing-entries.php`: adds starting data that a site is missing, without changing what is there. Run it dry first.
- `test/seed-entries.js`: works out the 2026 entries in `seed.json` from the published results.
