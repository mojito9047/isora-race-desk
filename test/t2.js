/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// The whole race office workflow in the browser, on the in-memory store: season, races, entries, results.
const H = require('./harness'),
  L = require('../app/lib.js'),
  fs = require('fs'),
  assert = require('assert');
(async () => {
  const h = await H.start();
  for (const [k, v] of JSON.parse(fs.readFileSync('/tmp/dump.json'))) h.store.set(k, v);
  const clock = Date.UTC(2027, 2, 1, 12),
    wait = (p, ms = 700) => p.waitForTimeout(ms),
    ok = m => console.log('ok', m);
  let a = await h.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-season', clock });
  await wait(a, 1200);
  await a.selectOption('#season', '2027');
  await wait(a, 300);
  await a.click('text=Copy races from another season');
  await a.click('#dlg-save');
  await wait(a, 2500);
  const o1 = h.store.get('races/2027-6o1');
  console.log(o1.date, o1.entryBy, o1.ratingBy, o1.declBy);
  assert.equal(new Date(o1.date).getUTCDay(), 6);
  assert(!JSON.stringify(h.store.get('public/site')).includes('2027-6o1'));
  ok('drafts hidden');
  await a.click('text=Edit season');
  await a.selectOption('#d-declMode', 'after');
  await a.fill('#d-decl', '1');
  await a.selectOption('#d-declUnit', '24');
  await a.click('#dlg-save');
  await wait(a, 2500);
  assert.equal(h.store.get('races/2027-6o1').declBy, '2027-05-09T08:00');
  assert.equal(h.store.get('races/2027-6o1').ratingBy, '2027-05-01T08:00');
  assert.equal(h.store.get('races/2026-6o1').ratingBy, '2026-05-02T08:00');
  ok('defaults move upcoming races');
  await a.click('text=Edit season');
  await a.selectOption('#d-declMode', 'open');
  await a.click('#dlg-save');
  await wait(a, 2500);
  assert.equal(h.store.get('races/2027-6o1').declBy, '');
  await a.click('text=Publish all races');
  await wait(a, 2000);
  await a.click('text=Edit season');
  await a.selectOption('#d-status', 'open');
  await a.click('#dlg-save');
  await wait(a, 1500);
  assert(JSON.stringify(h.store.get('public/site')).includes('2027-6o1'));
  ok('season open');
  // competitor
  let c = await h.open({ id: 'comp1', level: 'interact' }, { hash: '#enter', clock, w: 390, h: 844 });
  await wait(c);
  assert.equal(await c.locator('text=Race office').count(), 0);
  await c.click('text=Add your details');
  for (const [k, v] of Object.entries({
    name: 'Alex <b>Test</b>',
    email: 'a@example.com',
    mobile: '+353 555 0101',
    shoreName: 'Sam',
    shorePhone: '+353 555 0102',
  }))
    await c.fill('#d-' + k, v);
  await c.click('#dlg-save');
  await wait(c);
  await c.click('text=Add your boat');
  for (const [k, v] of Object.entries({
    name: 'Testboat',
    sail: 'IRL 9999',
    design: 'J/109',
    tcc: '1.012',
    tcc2: '0.998',
  }))
    await c.fill('#d-' + k, v);
  await c.screenshot({ path: '/tmp/c0.png' });
  await c.click('#dlg-save');
  await wait(c);
  await c.click('text=Choose races');
  await c.check('#d-races-2027-6o1');
  await c.check('#d-races-2027-2ci1');
  console.log('fee', await c.innerText('#d-total'));
  assert.equal(await c.innerText('#d-total'), '€225');
  await c.click('#dlg-save');
  await wait(c);
  await c.locator('[data-dialog=sign]').first().click();
  await c.fill('#d-signed', 'Alex Test');
  await c.click('#dlg-save');
  assert(await c.innerText('#dlg-err'));
  await c.check('#d-agree-on');
  await c.check('#d-privacy-on');
  await c.check('#d-all-on');
  await c.click('#dlg-save');
  await wait(c);
  const el = c.locator('.entry', { hasText: '06O1' });
  await el.locator('[data-dialog=mycert]').click();
  await c.check('#d-v-secondary');
  await c.click('#dlg-save');
  await wait(c);
  await c.screenshot({ path: '/tmp/c1.png', fullPage: true });
  // admin accepts
  await a.click('text=Submissions');
  await wait(a, 300);
  await a.screenshot({ path: '/tmp/a1.png' });
  await a.click('text=Accept all');
  await wait(a, 2500);
  console.log(
    a.errors,
    h.refused,
    [...h.store.keys()].filter(k => /^(entries|portal|accounts)/.test(k)),
    await a.innerText('#toast'),
  );
  const en = Object.fromEntries([...h.store].filter(([k]) => k.startsWith('entries/')));
  assert.equal(Object.keys(en).length, 2);
  console.log(h.store.get('public/e_2027-6o1').items[0], h.store.get('feedback/comp1'));
  assert(!JSON.stringify([...h.store].filter(([k]) => k.startsWith('public/'))).includes('example.com'));
  ok('no contacts public');
  await a.evaluate(() => (location.hash = '#admin-entries'));
  await wait(a, 300);
  await a.selectOption('#erace', '');
  await wait(a, 300);
  await a.screenshot({ path: '/tmp/a2.png' });
  // admin adds a boat already on file
  await a.selectOption('#erace', '2027-6o1');
  await a.click('text=Add entries');
  const pn = await a.evaluate(() => list('boats').find(b => b.name === 'Pata Negra').id);
  await a.check('#d-boats-' + pn);
  await a.click('#dlg-save');
  await wait(a, 1500);
  // payment
  await a.evaluate(() => (location.hash = '#admin-fees'));
  await wait(a, 300);
  await a.click('text=Testboat');
  await a.fill('#d-amt', '225');
  await a.click('#dlg-save');
  await wait(a, 1200);
  assert.equal(
    h.store.get('feedback/comp1').accounts['2027_' + Object.keys(h.store.get('portal/comp1').boats)[0]].paid,
    225,
  );
  ok('payment reaches competitor');
  // competitor changes rating after the deadline; capture must use the earlier one
  const after = L.toMs(o1.ratingBy) + 3600e3;
  await a.context().close();
  await c.context().close();
  c = await h.open({ id: 'comp1', level: 'interact' }, { hash: '#enter', clock: after });
  await wait(c);
  await c.locator('[data-dialog=myboat]').first().click();
  await c.fill('#d-tcc2', '0.950');
  await c.click('#dlg-save');
  await wait(c);
  a = await h.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-inbox', clock: after + 60e3 });
  await wait(a, 1500);
  await a.locator('[data-act=accept]').first().click();
  await wait(a, 2000);
  const lock = [...h.store].filter(([k]) => k.startsWith('entries/2027-6o1')).map(x => x[1].lock);
  console.log(lock);
  assert(lock.some(l => l?.tcc === 0.998 && l.cert === 'secondary'));
  assert(lock.some(l => l?.cert === 'primary'));
  ok('rating captured as at deadline');
  await a.evaluate(() => (location.hash = '#admin'));
  await wait(a, 400);
  await a.screenshot({ path: '/tmp/a3.png' });
  await wait(c);
  await c.screenshot({ path: '/tmp/c2.png' });
  // override needs a reason
  await a.evaluate(() => {
    location.hash = '#admin-entries';
    State.filters.erace = '2027-6o1';
  });
  await wait(a, 400);
  await a.locator('main [data-dialog=entry]').first().click();
  await a.fill('#d-otcc', '1.2');
  await a.click('#dlg-save');
  assert(/reason/.test(await a.innerText('#dlg-err')));
  await a.screenshot({ path: '/tmp/a4.png' });
  await a.click('text=Cancel');
  ok('override needs reason');
  // race CSV with a wrong rating
  await a.evaluate(() => (location.hash = '#admin-results'));
  await wait(a, 300);
  await a.click('text=Paste instead');
  await a.fill(
    '#d-text',
    'raceno,class,sailno,boat,rating,start,finish,points\n6,IRC,IRL9999,Testboat,1.012,08:00,16:05,100\n6,IRC,IRL 1234,Ghost,1.0,08:00,16:15,90',
  );
  await a.click('#dlg-save');
  await wait(a, 400);
  const t = await a.innerText('.note');
  console.log(t);
  assert(
    /scored on 1.012, but 0.998/.test(t) &&
      /Ghost has a result but no entry/.test(t) &&
      /Pata Negra entered but/.test(t),
  );
  await a.screenshot({ path: '/tmp/a5.png' });
  await a.click('text=Save as draft');
  await wait(a, 1500);
  assert(!h.store.has('public/r_2027-6o1'));
  assert(h.store.has('results/2027-6o1'));
  ok('draft not public');
  await a.click('[data-act=pubset]');
  await wait(a);
  assert(h.store.has('public/r_2027-6o1'));
  ok('published');
  await c.evaluate(() => {
    document.querySelector('[data-act=mywithdraw]')?.click();
  });
  // declarations after the start, until the office closes them
  const day2 = L.toMs(o1.date + 'T08:00') + 86400e3;
  const pd = h.store.get('portal/comp1'),
    k6 = Object.keys(pd.entries).find(k => k.startsWith('2027-6o1'));
  delete pd.entries[k6].decl;
  pd.entries[k6].withdrawn = false;
  h.store.set('portal/comp1', pd);
  const late = await h.open({ id: 'comp1', level: 'interact' }, { hash: '#enter', clock: day2 });
  await wait(late);
  const card = late.locator('.entry', { hasText: '06O1' });
  assert.equal(await card.locator('[data-dialog=sign]').count(), 1);
  assert.equal(await card.locator('[data-act=mywithdraw]').count(), 0);
  await late.screenshot({ path: '/tmp/late.png' });
  await card.locator('[data-dialog=sign]').click();
  await late.fill('#d-signed', 'Alex Test');
  await late.check('#d-agree-on');
  await late.check('#d-privacy-on');
  await late.click('#dlg-save');
  await wait(late);
  assert(h.store.get('portal/comp1').entries[k6].decl.at > day2);
  ok('signed after the start');
  const pd2 = h.store.get('portal/comp1');
  delete pd2.entries[k6].decl;
  h.store.set('portal/comp1', pd2);
  await a.evaluate(() => (location.hash = '#admin-season'));
  await wait(a, 300);
  await a.click('[data-dialog=race][data-id="2027-6o1"]');
  await a.check('#d-declClosed-on');
  await a.click('#dlg-save');
  await wait(a, 1500);
  await wait(late);
  assert.equal(await card.locator('[data-dialog=sign]').count(), 0);
  assert(/Closed, contact/.test(await card.innerText()));
  ok('office closes declarations');
  // viewer and signed out
  const v = await h.open({ id: 'v', level: 'view' }, { hash: '#enter', clock });
  await wait(v);
  assert(/not switched on/.test(await v.innerText('main')));
  await v.evaluate(() => (location.hash = '#admin-boats'));
  await wait(v, 300);
  assert(/for ISORA race administrators/.test(await v.innerText('main')));
  assert.equal(await v.evaluate(() => State.all.boats.size), 0);
  const x = await h.open({ signedOut: true }, {});
  await wait(x);
  console.log(await x.innerText('main'));
  for (const [n, hash] of [
    ['m0', '#schedule'],
    ['m1', '#race-2027-6o1'],
    ['m2', '#results'],
    ['m3', '#admin-entries'],
  ]) {
    const m = await h.open({ id: 'admin1', level: 'admin' }, { hash, clock: after, w: 380, h: 800, dark: n === 'm1' });
    await wait(m);
    await m.screenshot({ path: `/tmp/${n}.png` });
    console.log(n, 'overflow', await m.evaluate(() => document.documentElement.scrollWidth - innerWidth), m.errors);
  }
  const w = h.writes();
  await wait(a, 2000);
  console.log('idle writes', h.writes() - w, 'refused', h.refused, a.errors, c.errors, v.errors, x.errors);
  await h.stop();
})().catch(e => {
  console.error(e);
  process.exit(1);
});
