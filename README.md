# ISORA Race Desk

Race entry and race management for ISORA, the Irish Sea Offshore Racing Association. It is a Joomla extension that adds a schedule, entry lists, results, online entry, crew lists, race day check-ins, start and finish declarations and a race office to an existing Joomla website. A second build runs the same pages on plain PHP hosting without Joomla.

Status: under test on a copy of the ISORA website. It has not been installed on isora.org.

**To install it**, download `pkg_racedesk.zip` from the [Releases page](https://github.com/mojito9047/isora-race-desk/releases) and follow [joomla/INSTALL.md](joomla/INSTALL.md). No building is needed.

## What it does

**For everyone**

- Season schedule by series and month, with each race's deadlines.
- Entry lists and results for each race, and season standings.
- A Register page with two routes: to enter a boat as its owner, or to sail as crew.
- Guides for owners and for crew, built into the pages.
- On a phone the race desk fills the screen, and it can be added to the home screen.

**For owners** (whoever manages a boat's entries; the code and some file names still say "skipper")

- One account holds the owner's details, the boat, its rating certificates, tracker and photo, and is reused for every race.
- Enter single races or a whole season. The fee is due once the entry is sent and can be paid by PayPal. Paying race by race never costs more than the season's block entry.
- A panel at the top shows the race under way or the next race, with everything still to do for it.
- Say which rating certificate is in use, confirm the crew list, sign the start declaration, say whether the boat is going to start, and report a retirement or a finish with its finish declaration.
- The crew list names one Person In Charge for the race, the owner unless they choose someone else aboard. That person can sign and declare for the boat in that race from their own account.
- An owner can name one of the crew as crew manager, who then looks after the crew and crew lists, the certificate and starting, and can enter the boat in races. The fee stays the owner's.
- The crew list can say the boat is sailing double-handed, which limits it to two people.
- Crew are invited by link. Each crew member has their own account and keeps their own details.

**For crew**

- An account of their own with contact and emergency details, which only they and the race office can see.
- A crew finder: people looking for a boat, and boats looking for crew. Contact details are shown only after both sides agree.

**For the race office**

- Seasons, races, series, fees and deadlines. Deadlines are set as a number of days or hours before each race and can be changed per race.
- IRC Class 0, 1 and 2 worked out from each boat's rating for the race, using rating bands set for the season.
- An overview with a list of things to do and a summary of the next race.
- Submissions arrive for checking, or are accepted automatically when a season allows it.
- A Fees page: what each boat owes and has paid through PayPal, which tells the website about each payment, and payments recorded by hand.
- Ratings are looked up on the published IRC and YTC lists just after each race's rating deadline. The race office can override a rating, with a reason.
- Race day: every boat in one race with what it still has to do, from the entry and the fee to the crew list, the start declaration and the finish declaration.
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
| `host/inc/` | The rules, in PHP: entries, acceptance, crew, payments, race day, ratings, crew finder, photos, race documents, safety list, fleet sheet |
| `host/*.js` | Page parts that talk to the server: sync, crew, payments, race day, ratings, crew finder, photos, race documents, safety, guides |
| `host/api.php`, `host/host.js`, `host/index.php` | Only for the build without Joomla: its own sign-in and accounts |
| `joomla/` | The Joomla package: a component, a user plugin, a sign-in plugin and a scheduled task plugin. They wrap the same `app/` and `host/inc/` files |
| `guides/` | The text of the owner (`skipper.md`), crew and organizers' guides, in Markdown |
| `seed.json` | Starting data: clubs, the 2026 season with its published results, and a draft 2027 season |
| `test/` | Automated checks that drive a real browser, most of them against a real database |
| `tools/` | `guides.py` turns the guides into what the pages load; `format.sh` lays out the JavaScript, the CSS and, with `layout-templates.js`, the HTML templates |
| `docs/` | `RULES.md` (what the system does and why), `ARCHITECTURE.md` (how the code is put together), `RECORDS.md` (every saved record and field), `HOOKS.md` (how the parts are joined), `DEVELOPING.md`, a PDF summary, and in `guides/` the PDFs listed below |

PDFs to read or print:

- [Guide for owners](docs/guides/isora-guide-for-owners.pdf)
- [Guide for crew](docs/guides/isora-guide-for-crew.pdf)
- [Running a season](docs/guides/isora-season-handbook.pdf), a handbook for race organizers
- [For experienced race organizers](docs/guides/isora-for-experienced-organizers.pdf)
- [Manual for the website administrator](docs/guides/isora-manual-for-website-administrator.pdf)
- [Summary of what the race desk does](docs/isora-race-desk-summary.pdf)

They are not made from this repository, so they can be a version behind.

The rules it applies to entries, classes, ratings, fees, crew lists and declarations are set out in plain words in [docs/RULES.md](docs/RULES.md). How the code is put together is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Install

Most people should install a release and do not need to build anything:

1. Download `pkg_racedesk.zip` from the newest entry on the [Releases page](https://github.com/mojito9047/isora-race-desk/releases), under Assets.
2. In Joomla's administrator area, open System, Install, Extensions and upload the file.
3. Follow [joomla/INSTALL.md](joomla/INSTALL.md) for the menu items, permissions, accounts, updating and checking that it worked.

It needs Joomla 5, PHP 8.2 or newer and MySQL or MariaDB. Take a backup first, and try it on a test copy of the website.

## Build from source

You need Python 3 for the Joomla package and a POSIX shell for the other build.

```
python3 tools/guides.py     # only after changing guides/
python3 joomla/build.py     # makes dist/pkg_racedesk.zip
sh host/build.sh            # makes dist/racedesk, the build without Joomla
```

- The Joomla package is then `dist/pkg_racedesk.zip`. Install it as above.
- Without Joomla: follow [host/INSTALL.md](host/INSTALL.md), which goes into that build.
- The YB fleet sheet fills in YB Tracking's own workbook, which is theirs and not under this project's licence. See [THIRD-PARTY.md](THIRD-PARTY.md).

How to run the tests and make a change is in [docs/DEVELOPING.md](docs/DEVELOPING.md).

## Personal data

The system holds names, contact details, emergency contacts, dates of birth and safety device numbers for owners and crew. Keep these points in mind when installing or changing it.

- Never commit a filled-in `config.php`, a database dump or a backup. `config.php` holds the database password and is in `.gitignore`.
- PayPal keys go in the extension's Options in Joomla, or in `inc/config.php`. They never go in the repository.
- The public pages show boat, sail number, design, owner's name, club, class, rating, certificate in use, entry status, and whether the boat sails double-handed and has signed its start declaration.
- Contact details are shown only to the person and the race office. A boat's owner and crew manager see of each crew member only the name, whether their details are complete, and their PLB and AIS MOB numbers. Two people in the crew finder see each other's mobile and email once one asks and the other agrees.
- The entries feed carries no contact or crew details.
- The data in `seed.json` comes from ISORA's published 2026 schedule and results. It has no contact details.

## Copyright and licence

Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association).

This program is free software; you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation; either version 2 of the License, or (at your option) any later version. See [LICENSE](LICENSE). Joomla extensions are distributed under this licence.

Parts that belong to others are listed in [THIRD-PARTY.md](THIRD-PARTY.md).
