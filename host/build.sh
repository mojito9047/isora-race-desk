#!/bin/sh
# Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
# Puts the app and the server side together in dist/racedesk, the build without Joomla. Run from anywhere:
#   sh host/build.sh
# The Joomla package has a script of its own, joomla/build.py. A new file in host/ has to be added to both: see
# "Add a file" in docs/DEVELOPING.md.
set -e
cd "$(dirname "$0")/.."
OUT=dist/racedesk

# The page parts that need the server, in the order they have to load. docs/HOOKS.md says why the order matters.
SCRIPTS="sync host crew crew-member crew-owner crew-office crew-sheets details entrymail boats pay raceday manager ratings finder photo papers safety guides-data guide privacy"

rm -rf $OUT
mkdir -p $OUT/inc

# The pages, and the files that answer them.
cp app/app.css app/*.js host/host.css host/api.php host/index.php host/INSTALL.md $OUT/
for name in $SCRIPTS; do cp "host/$name.js" $OUT/; done
cp -r host/fonts $OUT/fonts

# The rules, the settings file to fill in, and the starting data. A filled-in config.php is never copied.
for file in host/inc/*.php; do
  [ "$file" = host/inc/config.php ] || cp "$file" $OUT/inc/
done
cp host/inc/.htaccess seed.json $OUT/inc/

# YB Tracking's own workbook, theirs and not ISORA's: see THIRD-PARTY.md
if [ -f host/inc/yb-fleetsheet-template.xlsx ]; then
  cp host/inc/yb-fleetsheet-template.xlsx $OUT/inc/
else
  echo 'Note: no YB fleet sheet workbook, so this build cannot make YB fleet sheets. See THIRD-PARTY.md.'
fi

# page.html is app/index.html with our own copy of the fonts (host.css) in place of Google's, and with the scripts
# above after the last one of the app. The version, the same as the Joomla package's, goes at the bottom.
tags=
version=$(sed -n 's#.*<version>\(.*\)</version>.*#\1#p' joomla/pkg_racedesk/pkg_racedesk.xml)
for name in $SCRIPTS; do tags="$tags\\n<script src=\"$name.js\"></script>"; done
sed -e 's#https://fonts.googleapis.com[^"]*#host.css#' \
  -e "s#<main id=\"main\"></main>#&\n<p class=\"version\">Version $version</p>#" \
  -e "s#<script src=\"admin-share.js\"></script>#&$tags#" app/index.html > $OUT/page.html
