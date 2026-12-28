# ISORA race desk

Race entry and race management for ISORA, the Irish Sea Offshore Racing Association. It is a Joomla extension that adds a schedule, entry lists, results, online entry, crew lists, race day check-ins, declarations and a race office to an existing Joomla website. A second build runs the same pages on plain PHP hosting without Joomla.

Status: under test on a copy of the ISORA website. It has not been installed on isora.org.

**To install it**, download `pkg_racedesk.zip` from the [Releases page](https://github.com/mojito9047/isora-race-desk/releases) and follow [joomla/INSTALL.md](joomla/INSTALL.md). No building is needed.

## What it does

**For everyone**

- Season schedule by series and month, with each race's deadlines.
- Entry lists and results for each race, and season standings.
- A Register page with two routes: to race as a skipper, or to sail as crew.
- Guides for skippers and for crew, built into the pages.

**For skippers**

- One account holds the skipper's details, the boat, its rating certificates, tracker and photo, and is reused for every race.
- Enter single races or a whole season. The entry fee is shown on entry and can be paid by PayPal.
- Say which rating certificate is in use, confirm the crew list, say whether the boat is going to start, report a retirement or a finish time, and sign the declaration after the race.
- Crew are invited by link. Each crew member has their own account and keeps their own details.

**For crew**

- An account of their own with contact and emergency details, shared with a boat only when they join it.
- A crew finder: people looking for a boat, and boats looking for crew. Contact details are shown only after both sides agree.

**For the race office**

- Seasons, races, series, fees and deadlines. Deadlines are set as a number of days or hours before each race and can be changed per race.
- Submissions arrive for checking, or are accepted automatically when a season allows it.
- Ratings are looked up on the published IRC and YTC lists just after each race's rating deadline. The race office can override a rating, with a reason.
- Race day view: who is going to start, crew lists, retirements, finish times and missing declarations.
- Results imported from Sailwave, published per race, with season standings.
- Sailing instructions and the race officer's risk assessment for each race, as an uploaded PDF or a link, shown on the race's page.
- A fleet sheet for YB Tracking as an Excel download for each race.
- A safety list for each race: every boat with its call sign, MMSI and EPIRB, and everyone aboard with their PLB and AIS MOB device, ready to print.
- A read-only entries feed, protected by a key, for another club's race office software. See `host/ENTRIES-FEED.md`.
- An organizers' guide that only race office users can read.

## How it is put together

| Here | What it is |
| --- | --- |
| `app/` | The pages, in plain JavaScript and CSS with no framework and no build step |
| `host/inc/` | The rules, in PHP: entries, acceptance, crew, payments, race day, ratings, crew finder, photos, fleet sheet |
| `host/*.js` | Page parts that talk to the server: sync, crew, payments, race day, ratings, crew finder, photos, guides |
| `host/api.php`, `host/host.js`, `host/index.php` | Only for the build without Joomla: its own sign-in and accounts |
| `joomla/` | The Joomla package: a component, a user plugin and a scheduled task plugin. They wrap the same `app/` and `host/inc/` files |
| `guides/` | The text of the skipper, crew and organizers' guides, in Markdown |
| `seed.json` | Starting data: clubs, the 2026 season with its published results, and a draft 2027 season |
| `test/` | Automated checks that drive a real browser against a real database |
| `tools/` | `guides.py` turns the guides into what the pages load |
| `docs/` | `ARCHITECTURE.md` and `DEVELOPING.md` |

More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Install

Most people should install a release and do not need to build anything:

1. Download `pkg_racedesk.zip` from the newest entry on the [Releases page](https://github.com/mojito9047/isora-race-desk/releases), under Assets.
2. In Joomla's administrator area, open System, Install, Extensions and upload the file.
3. Follow [joomla/INSTALL.md](joomla/INSTALL.md) for the menu items, permissions, accounts, updating and checking that it worked.

It needs Joomla 5, PHP 8.1 or newer and MySQL or MariaDB. Take a backup first, and try it on a test copy of the website.

## Build from source

You need Python 3 for the Joomla package and a POSIX shell for the other build.

```
python3 tools/guides.py     # only after changing guides/
python3 joomla/build.py     # makes dist/pkg_racedesk.zip
sh host/build.sh            # makes dist/racedesk, the build without Joomla
```

- The Joomla package is then `dist/pkg_racedesk.zip`. Install it as above.
- Without Joomla: follow [INSTALL.md](INSTALL.md), which goes into that build.
- The YB fleet sheet fills in YB Tracking's own workbook, which is theirs and not under this project's licence. See [THIRD-PARTY.md](THIRD-PARTY.md).

How to run the tests and make a change is in [docs/DEVELOPING.md](docs/DEVELOPING.md).

## Personal data

The system holds names, contact details, emergency contacts and dates of birth for skippers and crew. Keep these points in mind when installing or changing it.

- Never commit a filled-in `config.php`, a database dump or a backup. `config.php` holds the database password and is in `.gitignore`.
- PayPal keys go in the extension's Options in Joomla, or in `inc/config.php`. They never go in the repository.
- The public pages show boat, sail number, skipper's name, club and rating, as ISORA's published entry lists and results do. Contact details are shown only to the person, the boats they have joined and the race office.
- The entries feed carries no contact or crew details.
- The data in `seed.json` comes from ISORA's published 2026 schedule and results. It has no contact details.

## Copyright and licence

Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).

This program is free software; you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation; either version 2 of the License, or (at your option) any later version. See [LICENSE](LICENSE). Joomla extensions are distributed under this licence.

Parts that belong to others are listed in [THIRD-PARTY.md](THIRD-PARTY.md).
