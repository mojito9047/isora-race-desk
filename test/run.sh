#!/bin/sh
# Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
# Builds both versions and runs the tests one after another, about 15 minutes in all. They share a database and ports, so
# never run two at once. What each one says goes to /tmp/test-<name>.txt. Run sh test/setup.sh first.
#   sh test/run.sh             all of them
#   sh test/run.sh t3 t13      only these
cd "$(dirname "$0")/.." || exit 1
sh host/build.sh >/dev/null && python3 joomla/build.py >/dev/null || exit 1

# t2 works on what t1 has brought in, and t8 on the Joomla site as t7 leaves it.
tests=${*:-t1 t2 t3 t4 t5 t6 t9 t10 t11 t12 t13 t14 t15 t16 t17 t18 t19 t20 t21 t22 t23 t7 t8}
failed=0
for name in $tests; do
  result=passed
  if [ "$name" = t7 ]; then sh test/joomla-site.sh >/tmp/test-joomla-site.txt 2>&1 || result=FAILED; fi
  node "test/$name.js" >"/tmp/test-$name.txt" 2>&1 || result=FAILED
  [ $result = passed ] || failed=$((failed + 1))
  echo "$name $result, $(grep -c '^ok' "/tmp/test-$name.txt") steps: /tmp/test-$name.txt"
done
echo "$failed failed"
[ $failed = 0 ]
