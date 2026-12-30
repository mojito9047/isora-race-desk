# Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
# Puts a fresh Joomla site in /tmp/jsite and installs dist/pkg_racedesk.zip on it, twice, because the second time is an
# update. Needs the full Joomla package in /tmp/jdl/j.zip and MariaDB (see Tests in docs/DEVELOPING.md). For t7.js.
set -e
REPO=$(cd "$(dirname "$0")/.." && pwd)
mariadb -S /tmp/my/s.sock -uroot -e "DROP DATABASE IF EXISTS jt; CREATE DATABASE jt CHARACTER SET utf8mb4; GRANT ALL ON jt.* TO 'rd'@'127.0.0.1'; GRANT ALL ON jt.* TO 'rd'@'localhost'"
rm -rf /tmp/jsite; mkdir /tmp/jsite; cd /tmp/jsite; unzip -q /tmp/jdl/j.zip
php installation/joomla.php install --no-interaction --site-name="Test club" --admin-user="Office One" --admin-username=office --admin-password='a good password 1A!' --admin-email=office@example.org --db-type=mysqli --db-host=127.0.0.1:3307 --db-user=rd --db-pass=rdpw --db-name=jt --db-prefix=tst_ --db-encryption=0 | tail -3
rm -rf installation
php cli/joomla.php config:set offset=Europe/Dublin sef=true sef_rewrite=true error_reporting=maximum mailonline=false live_site=http://localhost:8097 | tail -2
php cli/joomla.php extension:install --path="$REPO"/dist/pkg_racedesk.zip | tail -4
php cli/joomla.php extension:install --path="$REPO"/dist/pkg_racedesk.zip | tail -4
for u in alex sam; do php cli/joomla.php user:add --username=$u --name="$u Test" --password='a good password 1A!' --email=$u@example.com --usergroup=Registered -n | tail -2; done
mariadb -S /tmp/my/s.sock -uroot jt -e "UPDATE tst_extensions SET enabled=0 WHERE type='plugin' AND element='guidedtours'" # its welcome tour takes over the first page
