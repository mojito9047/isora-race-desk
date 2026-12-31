/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Importing a real Sailwave results page (ISORA's 2026 results) into the race office.
const H = require('./harness'),
  seed = require('./seed'),
  fs = require('fs'),
  assert = require('assert');
(async () => {
  const harness = await H.start({ records: seed });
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
  for (const key of harness.store.keys()) counts[key.split('/')[0]] = (counts[key.split('/')[0]] || 0) + 1;
  console.log(counts);
  assert(counts.results > 0 && counts.standings > 0 && counts.boats > 0);
  await office.waitForTimeout(700);
  const writes = harness.writes();
  await office.waitForTimeout(1500);
  assert.equal(harness.writes(), writes, 'an idle page saves nothing');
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
  assert.deepEqual(office.errors, []);
  console.log('ok a season of results is brought in and published');
  fs.writeFileSync('/tmp/dump.json', JSON.stringify([...harness.store]));
  await harness.stop();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
