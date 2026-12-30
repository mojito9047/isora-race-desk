#!/bin/sh
# Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
# Makes everything the tests expect on a Linux machine or container, all of it under /tmp: a MariaDB of their own on port
# 3307, folders for the stand-ins, and pictures and documents to upload. Run it once, and again after a restart.
# See Tests in docs/DEVELOPING.md for what has to be installed, and for the two files it cannot make.
#   sh test/setup.sh
set -e
DATA=/tmp/my
SOCKET=$DATA/s.sock
mkdir -p /tmp/tools /tmp/fakelists /tmp/jdl /tmp/real

# The database, apart from any other on the machine.
if [ ! -d "$DATA/mysql" ]; then
  mariadb-install-db --no-defaults --user="$(id -un)" --datadir=$DATA --auth-root-authentication-method=normal >/dev/null
fi
if ! mariadb-admin -S $SOCKET -uroot ping >/dev/null 2>&1; then
  rm -f $SOCKET
  setsid nohup mariadbd --no-defaults --user="$(id -un)" --datadir=$DATA --socket=$SOCKET --port=3307 \
    --bind-address=127.0.0.1 >/tmp/my.log 2>&1 &
  for second in 1 2 3 4 5 6 7 8 9 10; do
    mariadb-admin -S $SOCKET -uroot ping >/dev/null 2>&1 && break
    sleep 1
  done
fi
mariadb -S $SOCKET -uroot -e "
  CREATE DATABASE IF NOT EXISTS rd;
  CREATE USER IF NOT EXISTS 'rd'@'127.0.0.1' IDENTIFIED BY 'rdpw', 'rd'@'localhost' IDENTIFIED BY 'rdpw';
  GRANT ALL ON rd.* TO 'rd'@'127.0.0.1', 'rd'@'localhost';"

# A small photo, one too large to send as it is, and two different PDFs.
python3 - <<'PYTHON'
import os
from PIL import Image

Image.new("RGB", (300, 200), "steelblue").save("/tmp/boat.jpg")
size = (1600, 1000)
blur = Image.frombytes("RGB", (32, 20), os.urandom(32 * 20 * 3)).resize(size)
blur.save("/tmp/boat.png")
for name in ("si", "ra"):
    # The comment at the end makes the file about as long as a short real one, and each one different.
    body = (
        "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
        "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n%" + os.urandom(20000).hex()
        + "\ntrailer<</Root 1 0 R>>\n%%EOF\n"
    )
    open(f"/tmp/{name}.pdf", "w").write(body)
PYTHON
echo "Ready. Next: sh test/run.sh"
