/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Importing a real Sailwave results page (ISORA's 2026 results) into the race office, on the in-memory store.
const H = require('./harness'),
  seed = require('./seed'),
  fs = require('fs');
(async () => {
  const h = await H.start();
  for (const k in seed) h.store.set(k, seed[k]);
  const p = await h.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-results' });
  await p.waitForTimeout(1500);
  await p.selectOption('#season', '2026');
  await p.waitForTimeout(200);
  await p.setInputFiles('#swfile', '/tmp/real/339.html');
  await p.waitForTimeout(700);
  console.log((await p.locator('main').innerText()).slice(0, 3800));
  await p.screenshot({ path: '/tmp/s1.png' });
  await p.click('[data-act=impsave]');
  await p.waitForFunction(() => !State.importing, null, { timeout: 60000 });
  await p.waitForTimeout(800);
  await p.click('[data-act=puball]');
  await p.waitForTimeout(3000);
  const c = {};
  for (const [k, v] of h.store) {
    const x = k.split('/')[0];
    c[x] = (c[x] || 0) + 1;
    if (JSON.stringify(v).length > 60000) console.log(k, JSON.stringify(v).length);
  }
  console.log(c);
  await p.waitForTimeout(700);
  const w = h.writes();
  await p.waitForTimeout(1500);
  console.log('idle writes', h.writes() - w, 'errors', p.errors, h.refused);
  await p.screenshot({ path: '/tmp/s2.png', fullPage: true });
  for (const [n, hash] of [
    ['s3', '#schedule'],
    ['s4', '#results'],
    ['s5', '#race-2026-6o1'],
    ['s6', '#admin'],
    ['s7', '#admin-boats'],
  ]) {
    await p.evaluate(x => (location.hash = x), hash);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `/tmp/${n}.png` });
  }
  console.log(p.errors);
  fs.writeFileSync('/tmp/dump.json', JSON.stringify([...h.store]));
  await h.stop();
})().catch(e => {
  console.error(e);
  process.exit(1);
});
