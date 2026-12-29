/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Importing a real Sailwave results page (ISORA's 2026 results) into the race office, on the in-memory store.
const H = require('./harness'),
  seed = require('./seed'),
  fs = require('fs');
(async () => {
  const harness = await H.start();
  for (const path in seed) harness.store.set(path, seed[path]);
  const office = await harness.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-results' });
  await office.waitForTimeout(1500);
  await office.selectOption('#season', '2026');
  await office.waitForTimeout(200);
  await office.setInputFiles('#swfile', '/tmp/real/339.html');
  await office.waitForTimeout(700);
  console.log((await office.locator('main').innerText()).slice(0, 3800));
  await office.screenshot({ path: '/tmp/s1.png' });
  await office.click('[data-act=impsave]');
  await office.waitForFunction(() => !State.importing, null, { timeout: 60000 });
  await office.waitForTimeout(800);
  await office.click('[data-act=puball]');
  await office.waitForTimeout(3000);
  const counts = {};
  for (const [key, value] of harness.store) {
    const x = key.split('/')[0];
    counts[x] = (counts[x] || 0) + 1;
    if (JSON.stringify(value).length > 60000) console.log(key, JSON.stringify(value).length);
  }
  console.log(counts);
  await office.waitForTimeout(700);
  const writes = harness.writes();
  await office.waitForTimeout(1500);
  console.log('idle writes', harness.writes() - writes, 'errors', office.errors, harness.refused);
  await office.screenshot({ path: '/tmp/s2.png', fullPage: true });
  for (const [name, hash] of [
    ['s3', '#schedule'],
    ['s4', '#results'],
    ['s5', '#race-2026-6o1'],
    ['s6', '#admin'],
    ['s7', '#admin-boats'],
  ]) {
    await office.evaluate(x => (location.hash = x), hash);
    await office.waitForTimeout(400);
    await office.screenshot({ path: `/tmp/${name}.png` });
  }
  console.log(office.errors);
  fs.writeFileSync('/tmp/dump.json', JSON.stringify([...harness.store]));
  await harness.stop();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
