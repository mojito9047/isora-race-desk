# Working on the race desk

## Make a change

1. Change `app/` (pages) or `host/inc/` (rules). Both builds share them.
2. If you changed `guides/`, run `python3 tools/guides.py`.
3. Build: `python3 joomla/build.py` and `sh host/build.sh`.
4. Run the tests that cover what you changed, then the rest.
5. For a release, raise the version in the five manifests under `joomla/` (`grep -rl '<version>' joomla --include=*.xml`; the build stops if they differ, and puts the version at the bottom of every page) and add an update file named after the version, holding only a comment like the earlier ones, in `joomla/com_racedesk/admin/sql/updates/mysql/`, unless the tables changed.

Conventions:

- No framework and no bundler. Keep it that way unless there is a strong reason.
- Layout: run `sh tools/format.sh` after changing JavaScript or CSS. It needs `npm install -g prettier typescript@6`: version 7 of TypeScript has no parser that other tools can load. It runs Prettier (settings in `.prettierrc.json`) for the code and `tools/layout-templates.js` for the HTML inside `html` templates, in turn, until neither changes anything. PHP is laid out with Prettier's PHP plugin (`npm install @prettier/plugin-php`): `prettier --write --plugin @prettier/plugin-php --php-version 8.2 --tab-width 4 --print-width 120 --single-quote --brace-style per-cs --trailing-comma-php <files>`.
- Write templates over as many lines as you like. The `html` tag drops each line break and the indentation after it, so they never add a space to the page. Where a space has to show, keep both sides of it on one line.
- PHP follows PSR-12 at 120 columns. Prettier's PHP plugin (`@prettier/plugin-php`, four spaces, single quotes, `per-cs` braces) laid it out.
- Comments are written for someone who knows sailing and some programming but has never seen this code:
  - Every file starts with what it is for, how it fits with the others and the main data it works with.
  - Every function, page, dialog and button action has a comment saying what it does, what it is given and what it gives back when that is not plain from its name.
  - Inside a longer function, a comment stands before each step, and says which ISORA rule it follows and why. The rules themselves are in [RULES.md](RULES.md).
  - A word has one meaning. For example, a draft is a crew list saved in `crewdrafts`; a list that is not confirmed is unconfirmed.
  - The shape of a saved record is described once, in [RECORDS.md](RECORDS.md), and every hook in [HOOKS.md](HOOKS.md). Keep both current.
  - Say why, and what is not obvious. Do not repeat the line of code in words.
- The public schedule and entry lists are written only by `host/inc/publish.php`, and what owners are told only by `host/inc/answers.php`. A change to what one of these records holds needs `LISTS_FORMAT` there and `LISTS` in `host/sync.js` raised by one. Installed sites then rewrite them after the update, and pages still open from before it ask to be loaded again.
- Use whole words for names. The shared ones: `State` is what the page knows (signed-in person, data, filters), `Rules` the shared rules in `lib.js`, `Store` reads and saves, `ROUTE` and `VIEW` the pages, `DLG` the dialogs, `ACT` the button actions, `PLUG` the hooks. A `race`, `entry`, `boat`, `season` or `owner` is one saved record; `values` is a submitted form, `args` what a dialog was opened with, `data` a button's `data-` values. `$('#id')` finds an element, `x` is one item in a short test such as `find(x => x.id === id)`, and `a, b` are the two sides of a sort.
- Saved records keep the short field names they have always had, because sites hold data in them: `bid`, `eid`, `sid` and `uid` are the ids of a boat, entry, season and account; `cls` a class, `tcc` a rating, `decl` a declaration, `cat` how an entry is paid; in lists `v` is a value, `at` and `by` when and who, `st` a state. Do not rename them without an update that rewrites the data. The entries feed and the web addresses are fixed too.
- When a template or function grows past a screen or two, move a part into a named function with a comment of its own, as `submissionRow` in `app/admin-inbox.js` does. A comment cannot stand inside a template, so this is also how a long page is explained.
- Build HTML only with the `html` tagged template, so values are escaped.
- Decide who may see or change something in PHP. The page only reflects it.
- Add page features through `PLUG` hooks in a `host/*.js` file rather than editing `app/` for server-only features.
- Every screen has to work on a phone. `test/width.js` and `test/phone.js` check that nothing scrolls sideways.
- Text is written for sailors, not developers: plain words and full sentences.

## Adding a file

The files are listed by name, in the order the browser loads them, because a later file builds on the earlier ones.

- **A page script, `app/*.js`:** add it to `app/index.html` and to `SCRIPTS` in `joomla/build.py`. `host/build.sh` reads its list from `app/index.html`.
- **A script that needs the server, `host/*.js`:** add it to `SCRIPTS` in `host/build.sh` and in `joomla/build.py`, at the same place in both. If it replaces hooks that another file fills too, it has to come after that file and call the earlier version, as `host/raceday.js` does.
- **Server code, `host/inc/*.php`:** a new trait needs a `require` and a `use` in `host/inc/app.php`. Both builds copy the whole folder.
- Add the file to the tables in [ARCHITECTURE.md](ARCHITECTURE.md).

## Tests

The tests drive Chromium with Playwright against a real MariaDB and PHP's built-in server. They keep everything under `/tmp` and are meant for a Linux machine or container, not for one that does other work.

You need:

- Node.js, with `playwright-core` in `/opt/node-tools/node_modules` and Chrome or Chromium at `/usr/bin/google-chrome`;
- PHP 8.2 or newer with pdo_mysql, mysqli, zip and dom;
- MariaDB, and `mariadb-install-db` with it;
- Python 3 with openpyxl and Pillow;
- for `t7.js`, `t8.js` and `width.js`: the full package of Joomla 5, saved as `/tmp/jdl/j.zip`;
- for `t1.js` and `t2.js`: a Sailwave results page of ISORA's 2026 season, saved from its website as `/tmp/real/339.html`. `t3.js` uses it too, but skips that step without it.

```sh
sh test/setup.sh          # once: the database, and pictures and documents to upload
sh test/run.sh            # builds both versions and runs every test, about 15 minutes
sh test/run.sh t3 t13     # builds, and runs only these
```

`run.sh` runs them one at a time, and they have to be: they share the database `rd` and the ports 8096 to 8099. `t2.js` works on what `t1.js` brought in, and `t8.js` and `width.js` on the Joomla site as `t7.js` leaves it. Do not build while a test runs, and do not start `t6.js` shortly before midnight UTC: it works with today's date.

Each test is one story told in order: every step works on what the steps before it left. It stops at the first `assert` that fails, and each `ok ...` line it prints says what has been shown by then, so the last one printed tells you where to look. The tests with a server first write `dist/racedesk/inc/config.php`, make an empty database and start PHP; `client()` is a person without a browser, and `mailLink()` reads the emails, which are written to a file.

What they share: `harness.js` with `records.php` and `clock.php` (the build without Joomla with made-up records and another date, for `t1.js`, `t2.js`, `t4.js`, `t20.js`, `t21.js`, `t22.js` and `t23.js`), `seed.js` (made-up starting data), `lists.js` (stands in for the published rating lists), `fakepaypal.php` (stands in for PayPal) and `joomla-site.sh` (a fresh Joomla site). The opening of each test with a server is repeated in each file.

| Test | Covers |
| --- | --- |
| `t1.js` | Importing a real Sailwave results page |
| `t2.js` | The whole race office workflow in the browser |
| `t3.js` | The build without Joomla on a real database: the whole workflow, then attempts to get round the rules |
| `t4.js` | Entry type changes, and telling a competitor they are ready to race |
| `t5.js` | Crew accounts, invitations, crew lists, Person In Charge, double-handed |
| `t6.js` | Payments (against `fakepaypal.php`), the fee cap, race day, the "your race" panel and the entries feed |
| `t7.js` | The Joomla extension on a fresh Joomla site |
| `t8.js` | Behaviour under a host that limits requests. Run it straight after `t7.js` on a fresh site |
| `t9.js` | Entries accepted automatically and the public entry lists, with no race office page open, paying without PayPal, and the email that confirms an entry |
| `t10.js` | Rating look-up, with `lists.js` standing in for the published lists |
| `t11.js` | Register, Crew Match, guides, fleet sheet and IRC classes, photos, race documents, safety list |
| `t12.js` | The crew manager: what they can do for an owner, and what they cannot |
| `t13.js` | Race day: every boat in a race, what it still has to do, and recording what the office was told |
| `t14.js` | PayPal's notices (against `fakepaypal.php`): payments settled without the payer coming back, two answers at once, false notices |
| `t15.js` | Details confirmed once a year: the question, reminders, what is deleted and what never is, and the privacy notice |
| `t16.js` | Two people at work at once, or an old page: nothing somebody else recorded is lost, collected twice or opened again. Also the safety list, deleting a race and the sail number match |
| `t17.js` | Removing a boat that was never entered, hiding one that was, and a boat that is sold to somebody with their own account |
| `t18.js` | Decisions about entries: two people accept the same new boat, a boat recorded twice is put right, the public list after a decline, a waiting boat whose owner's account is deleted, and payment and crew list forms opened before somebody else's change |
| `t19.js` | What an owner's record may hold and what the race office takes over from it, which races can be entered, names in emails, how many invitations are emailed, and photos nobody uses |
| `t20.js` | What the server records when the race office decides about a submission, and what it refuses |
| `t21.js` | Two people in the race office with the same season, race, boat, owner or entry open: what is kept, and what the second one is told |
| `t22.js` | Results from Sailwave: a file is saved whole or not at all, and publishing, taking down and deleting |
| `t23.js` | Boats on the entry lists before they are accepted, the short list on My entries, the tracker link, the colours of the results, and declining a crew invitation without an account |
| `site.js` | Signed-in checks on an installed test website: race office, owner and crew on an invented race, then clean-up. Never for a live site |
| `width.js` | On the Joomla site: nothing in any page or dialog wider than its box, at 320, 360, 820 and 1300 px |
| `phone.js` | Every screen as a phone shows it |

Do not point the tests at the real rating lists more than about once a day.

The addresses, names and phone numbers in the tests are made up (`example.com`, `+353 555 ...`).

## Tools

- `tools/format.sh`: lays out all the JavaScript and CSS.
- `tools/layout-templates.js`: the part of it that lays long HTML templates out over several lines without changing what the page shows.
- `tools/guides.py`: builds `host/guides-data.js` (owner and crew guides, loaded by every browser) and `host/inc/organizer.php` (organizers' guide, served only to the race office).
- `joomla/tools/add-missing-entries.php`: adds starting data that a site is missing, without changing what is there. Run it dry first.
- `test/seed-entries.js`: works out the 2026 entries in `seed.json` from the published results.
