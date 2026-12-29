#!/bin/sh
# Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
# Puts the app and the server side together in dist/racedesk. Run from anywhere: sh host/build.sh
set -e
cd "$(dirname "$0")/.."
rm -rf dist/racedesk && mkdir -p dist/racedesk/inc
cp app/app.css app/lib.js app/core.js app/public.js app/admin.js app/admin-*.js host/host.css host/sync.js host/host.js host/crew.js host/pay.js host/raceday.js host/manager.js host/ratings.js host/finder.js host/photo.js host/papers.js host/safety.js host/guides-data.js host/guide.js host/api.php host/index.php host/INSTALL.md dist/racedesk/
cp host/inc/app.php host/inc/rows.php host/inc/crew.php host/inc/manager.php host/inc/pay.php host/inc/raceday.php host/inc/accept.php host/inc/ratings.php host/inc/finder.php host/inc/organizer.php host/inc/fleetsheet.php host/inc/photo.php host/inc/papers.php host/inc/safety.php host/inc/config.sample.php host/inc/.htaccess dist/racedesk/inc/
# YB Tracking's own workbook, theirs and not ISORA's: see THIRD-PARTY.md
if [ -f host/inc/yb-fleetsheet-template.xlsx ]; then cp host/inc/yb-fleetsheet-template.xlsx dist/racedesk/inc/; else echo 'Note: no YB fleet sheet workbook, so this build cannot make YB fleet sheets. See THIRD-PARTY.md.'; fi
cp seed.json dist/racedesk/inc/seed.json
cp -r host/fonts dist/racedesk/fonts
sed -e '/claude:search/d' -e 's#https://fonts.googleapis.com[^"]*#host.css#' -e 's#<script src="admin-share.js"></script>#&\n<script src="sync.js"></script>\n<script src="host.js"></script>\n<script src="crew.js"></script>\n<script src="pay.js"></script>\n<script src="raceday.js"></script>\n<script src="manager.js"></script>\n<script src="ratings.js"></script>\n<script src="finder.js"></script>\n<script src="photo.js"></script>\n<script src="papers.js"></script>\n<script src="safety.js"></script>\n<script src="guides-data.js"></script>\n<script src="guide.js"></script>#' app/index.html > dist/racedesk/page.html
