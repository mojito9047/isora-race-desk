#!/bin/sh
# Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
# Lays out the styles and the JavaScript: Prettier for the code and tools/layout-templates.js for the HTML inside it, in turn, until
# neither changes anything. Needs Prettier and TypeScript (npm install -g prettier typescript@6).
#   sh tools/format.sh
cd "$(dirname "$0")/.." || exit 1
export NODE_PATH="${NODE_PATH:-$(npm root -g)}"
PAGES=$(ls app/*.js host/*.js joomla/js/*.js | grep -v guides-data)
pretty() { prettier --log-level warn --write "app/*.js" "host/*.js" "joomla/js/*.js" "joomla/com_racedesk/media/*.js" "test/*.js" "tools/*.js" "app/*.css" "host/*.css" "joomla/css/*.css"; }
pretty
for pass in 1 2 3 4 5 6 7 8 9 10 11 12; do
  changed=$(node tools/layout-templates.js $PAGES) || exit 1
  pretty
  echo "pass $pass: $changed templates laid out"
  [ "$changed" = 0 ] && break
done
