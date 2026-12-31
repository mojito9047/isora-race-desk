/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// The whole race office workflow in the browser: season, races, entries, results.
const H = require('./harness'),
  Rules = require('../app/lib.js'),
  fs = require('fs'),
  assert = require('assert');

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  const records = Object.fromEntries(JSON.parse(fs.readFileSync('/tmp/dump.json'))),
    pata = Object.values(records).find(record => record.name === 'Pata Negra');
  const harness = await H.start({
    records,
    lists: {
      irc: [
        ['TESTBOAT', 'IRL9999', 1.012, 0.99, 'C-1'],
        ['TESTBOAT - SEC', 'IRL9999', 0.998, 0.98, 'C-2', '01/02/2026', 'SEC'],
        ['PATA NEGRA', pata.sail.replace(/ /g, ''), 1.05, 1.03, 'C-3'],
      ],
    },
  });
  const clock = Date.UTC(2027, 2, 1, 12),
    wait = (page, ms = 700) => H.poke(page).then(() => page.waitForTimeout(ms)),
    ok = message => console.log('ok', message);
  let office = await harness.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-season', clock });
  await wait(office, 1200);
  await office.selectOption('#season', '2027');
  await wait(office, 300);
  await office.click('text=Copy races from another season');
  await office.click('#dlg-save');
  await wait(office, 2500);
  const firstRace = harness.store.get('races/2027-6o1');
  console.log(firstRace.date, firstRace.entryBy, firstRace.ratingBy, firstRace.declBy);
  assert.equal(new Date(firstRace.date).getUTCDay(), 6);
  assert(!JSON.stringify(harness.store.get('public/site')).includes('2027-6o1'));
  ok('drafts hidden');
  await office.click('text=Edit season');
  await office.selectOption('#d-declMode', 'after');
  await office.fill('#d-decl', '1');
  await office.selectOption('#d-declUnit', '24');
  await office.click('#dlg-save');
  await wait(office, 2500);
  assert.equal(harness.store.get('races/2027-6o1').declBy, '2027-05-09T08:00');
  assert.equal(harness.store.get('races/2027-6o1').ratingBy, '2027-05-01T08:00');
  assert.equal(harness.store.get('races/2026-6o1').ratingBy, '2026-05-02T08:00');
  ok('defaults move upcoming races');
  await office.click('text=Edit season');
  await office.selectOption('#d-declMode', 'open');
  await office.click('#dlg-save');
  await wait(office, 2500);
  assert.equal(harness.store.get('races/2027-6o1').declBy, '');
  await office.click('text=Publish all races');
  await wait(office, 2000);
  await office.click('text=Edit season');
  await office.selectOption('#d-status', 'open');
  await office.click('#dlg-save');
  await wait(office, 1500);
  assert(JSON.stringify(harness.store.get('public/site')).includes('2027-6o1'));
  ok('season open');
  // competitor
  let owner = await harness.open({ id: 'comp1', level: 'interact' }, { hash: '#enter', clock, w: 390, h: 844 });
  await wait(owner);
  assert.equal(await owner.locator('text=Race office').count(), 0);
  await owner.click('text=Add your details');
  for (const [key, value] of Object.entries({
    name: 'Alex <b>Test</b>',
    email: 'a@example.com',
    mobile: '+353 555 0101',
    shoreName: 'Sam',
    shorePhone: '+353 555 0102',
  }))
    await owner.fill('#d-' + key, value);
  await owner.selectOption('#d-age', 'over');
  await owner.click('#dlg-save');
  await wait(owner);
  await owner.click('text=Add your boat');
  for (const [key, value] of Object.entries({
    name: 'Testboat',
    sail: 'IRL 9999',
    design: 'J/109',
    tcc: '1.012',
    tcc2: '0.998',
  }))
    await owner.fill('#d-' + key, value);
  await owner.screenshot({ path: '/tmp/c0.png' });
  await owner.click('#dlg-save');
  await wait(owner);
  await owner.click('text=Choose races');
  await owner.check('#d-races-2027-6o1');
  await owner.check('#d-races-2027-2ci1');
  console.log('fee', await owner.innerText('#d-total'));
  assert.equal(await owner.innerText('#d-total'), '€225');
  await owner.click('#dlg-save');
  await wait(owner);
  await owner.click('#dlg [data-act=close]'); // what is due now
  await owner.locator('[data-dialog=sign]').first().click();
  await owner.fill('#d-signed', 'Alex Test');
  await owner.click('#dlg-save');
  assert(await owner.innerText('#dlg-err'));
  await owner.check('#d-agree-on');
  await owner.check('#d-privacy-on');
  await owner.check('#d-all-on');
  await owner.click('#dlg-save');
  await wait(owner);
  const el = owner.locator('.entry', { hasText: '06O1' });
  await el.locator('[data-dialog=mycert]').click();
  await owner.check('#d-v-secondary');
  await owner.click('#dlg-save');
  await wait(owner);
  await owner.screenshot({ path: '/tmp/c1.png', fullPage: true });
  // admin accepts
  await office.click('text=Submissions');
  await wait(office, 300);
  await office.screenshot({ path: '/tmp/a1.png' });
  await office.click('text=Accept all');
  await wait(office, 2500);
  console.log(
    office.errors,
    [...harness.store.keys()].filter(key => /^(entries|portal|accounts)/.test(key)),
    await office.innerText('#toast'),
  );
  const entries = Object.fromEntries([...harness.store].filter(([key]) => key.startsWith('entries/')));
  assert.equal(Object.keys(entries).length, 2);
  console.log(harness.store.get('public/e_2027-6o1').items[0], harness.store.get('feedback/comp1'));
  assert(!JSON.stringify([...harness.store].filter(([key]) => key.startsWith('public/'))).includes('example.com'));
  ok('no contacts public');
  await office.evaluate(() => (location.hash = '#admin-entries'));
  await wait(office, 300);
  await office.selectOption('#erace', '');
  await wait(office, 300);
  await office.screenshot({ path: '/tmp/a2.png' });
  // admin adds a boat already on file
  await office.selectOption('#erace', '2027-6o1');
  await office.click('text=Add entries');
  const pataNegra = await office.evaluate(() => list('boats').find(boat => boat.name === 'Pata Negra').id);
  await office.check('#d-boats-' + pataNegra);
  await office.click('#dlg-save');
  await wait(office, 1500);
  // payment
  await office.evaluate(() => (location.hash = '#admin-fees'));
  await wait(office, 300);
  await office.click('text=Testboat');
  await office.fill('#d-amt', '225');
  await office.click('#dlg-save');
  await wait(office, 1200);
  assert.equal(
    harness.store.get('feedback/comp1').accounts['2027_' + Object.keys(harness.store.get('portal/comp1').boats)[0]]
      .paid,
    225,
  );
  ok('payment reaches competitor');
  // The rating is fixed from the list as it was at the deadline. What the owner types afterwards does not change it.
  const after = Rules.toMs(firstRace.ratingBy) + 3600e3;
  await office.context().close();
  await owner.context().close();
  owner = await harness.open({ id: 'comp1', level: 'interact' }, { hash: '#enter', clock: after });
  await wait(owner);
  await owner.locator('[data-dialog=myboat]').first().click();
  await owner.fill('#d-tcc2', '0.950');
  await owner.click('#dlg-save');
  await wait(owner);
  assert(/Your last change is waiting for the race office/.test(await owner.innerText('main')));
  office = await harness.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-inbox', clock: after + 60e3 });
  await wait(office, 1500);
  await office.locator('[data-act=accept]').first().click();
  await wait(office, 2000);
  const lock = [...harness.store].filter(([key]) => key.startsWith('entries/2027-6o1')).map(x => x[1].lock);
  console.log(lock);
  assert(lock.some(x => x?.tcc === 0.998 && x.cert === 'secondary'));
  assert(lock.some(x => x?.cert === 'primary'));
  ok('rating fixed from the list as at the deadline');
  await office.evaluate(() => (location.hash = '#admin'));
  await wait(office, 400);
  await office.screenshot({ path: '/tmp/a3.png' });
  await wait(owner);
  await owner.screenshot({ path: '/tmp/c2.png' });
  // override needs a reason
  await office.evaluate(() => {
    location.hash = '#admin-entries';
    State.filters.erace = '2027-6o1';
  });
  await wait(office, 400);
  await office.locator('main [data-dialog=entry]').first().click();
  await office.click('dialog summary:has-text("Set the rating yourself")');
  await office.fill('#d-otcc', '1.2');
  await office.click('#dlg-save');
  assert(/reason/.test(await office.innerText('#dlg-err')));
  await office.screenshot({ path: '/tmp/a4.png' });
  await office.click('text=Cancel');
  ok('override needs reason');
  // race CSV with a wrong rating
  await office.evaluate(() => (location.hash = '#admin-results'));
  await wait(office, 300);
  await office.click('text=Paste instead');
  await office.fill(
    '#d-text',
    'raceno,class,sailno,boat,rating,start,finish,points\n6,IRC,IRL9999,Testboat,1.012,08:00,16:05,100\n6,IRC,IRL 1234,Ghost,1.0,08:00,16:15,90',
  );
  await office.click('#dlg-save');
  await wait(office, 400);
  const text = await office.innerText('.note');
  console.log(text);
  assert(
    /scored on 1.012, but 0.998/.test(text) &&
      /Ghost has a result but no entry/.test(text) &&
      /Pata Negra entered but/.test(text),
  );
  await office.screenshot({ path: '/tmp/a5.png' });
  await office.click('text=Save as draft');
  await wait(office, 1500);
  assert(!harness.store.has('public/r_2027-6o1'));
  assert(harness.store.has('results/2027-6o1'));
  ok('draft not public');
  await office.click('[data-act=pubset]');
  await wait(office);
  assert(harness.store.has('public/r_2027-6o1'));
  ok('published');
  await office.evaluate(() => (location.hash = '#admin-boats'));
  await wait(office, 400);
  await wait(owner);
  assert(!/waiting for the race office to accept|The race office has this boat as/.test(await owner.innerText('main')));
  // The race office corrects a sail number: the owner's own page keeps the old one and says so, until both agree.
  const setSail = async sail => {
    await office.click('main [data-dialog=boat]:has-text("Testboat")');
    await office.fill('#d-sail', sail);
    const form = await office.innerText('dialog');
    await office.click('#dlg-save');
    await wait(office, 1500);
    await wait(owner, 1000);
    return form;
  };
  const ownSail = await owner.evaluate(() => Object.values(State.mine.boats)[0].sail);
  assert(!/The owner has this boat as/.test(await setSail('IRL 8888')));
  assert(/The race office has this boat as Testboat IRL 8888/.test(await owner.innerText('main')));
  assert(/The owner has this boat as Testboat/.test(await setSail(ownSail)));
  assert(!/The race office has this boat as/.test(await owner.innerText('main')));
  ok('the owner sees what the race office has on file');
  // Two records with the same number, as after an old import: each can still be saved, but no third can take the number.
  const twin = { ...[...harness.store].find(([key, doc]) => key.startsWith('boats/') && doc.name === 'Testboat')[1] };
  delete twin.portal;
  harness.store.set('boats/twin', { ...twin, id: 'twin', name: 'Twin' });
  await office.reload();
  await wait(office, 1500);
  await office.evaluate(() => (location.hash = '#admin-boats'));
  await wait(office, 400);
  await office.click('main [data-dialog=boat]:has-text("Twin")');
  await office.fill('#d-design', 'Changed');
  await office.click('#dlg-save');
  await wait(office, 1000);
  assert.equal(harness.store.get('boats/twin').design, 'Changed');
  await office.click('main [data-dialog=boat]:has-text("Pata Negra")');
  await office.fill('#d-sail', twin.sail);
  await office.click('#dlg-save');
  assert(/already has that sail number/.test(await office.innerText('#dlg-err')));
  await office.click('text=Cancel');
  harness.store.delete('boats/twin');
  ok('boats that share a number already can be saved');
  await owner.evaluate(() => {
    document.querySelector('[data-act=mywithdraw]')?.click();
  });
  // declarations after the start, until the office closes them
  const day2 = Rules.toMs(firstRace.date + 'T08:00') + 86400e3;
  const portal = harness.store.get('portal/comp1'),
    entryKey = Object.keys(portal.entries).find(key => key.startsWith('2027-6o1'));
  delete portal.entries[entryKey].decl;
  portal.entries[entryKey].withdrawn = false;
  harness.store.set('portal/comp1', portal);
  const late = await harness.open({ id: 'comp1', level: 'interact' }, { hash: '#enter', clock: day2 });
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
  assert(harness.store.get('portal/comp1').entries[entryKey].decl.at > day2);
  ok('signed after the start');
  // new wording: the old text is kept, and the entry shows the one that was signed
  const signedFor = harness.store.get('seasons/2027');
  await office.evaluate(() => (location.hash = '#admin-season'));
  await wait(office, 300);
  await office.click('text=Edit season');
  await office.fill('#d-declaration', 'New wording for the test.');
  await office.click('#dlg-save');
  await wait(office, 1500);
  const reworded = harness.store.get('seasons/2027');
  assert.equal(reworded.declVer, signedFor.declVer + 1);
  assert.equal(reworded.wordings.at(-1).ver, signedFor.declVer);
  assert.equal(reworded.wordings.at(-1).text, signedFor.declaration);
  assert(!JSON.stringify(harness.store.get('public/site')).includes('"wordings"'));
  await office.evaluate(() => (location.hash = '#admin-entries'));
  await wait(office, 300);
  await office.selectOption('#erace', '2027-6o1');
  await wait(office, 300);
  // the race office's own id of the entry the owner signed for
  const [officePath] = [...harness.store].find(
    ([path, record]) => path.startsWith('entries/') && record.portal?.eid === entryKey,
  );
  await office.click(`main [data-dialog=entry][data-id="${officePath.split('/')[1]}"]`);
  await office.click('dialog summary:has-text("Wording version")');
  const shownWording = await office.locator('dialog details:has-text("Wording version") .terms').innerText();
  assert(shownWording.includes(signedFor.declaration.split('\n')[0].trim()));
  assert(!shownWording.includes('New wording'));
  await office.screenshot({ path: '/tmp/wording.png' });
  await office.click('dialog [data-act=close]');
  ok('earlier wordings kept');
  const pd2 = harness.store.get('portal/comp1');
  delete pd2.entries[entryKey].decl;
  harness.store.set('portal/comp1', pd2);
  await office.evaluate(() => (location.hash = '#admin-season'));
  await wait(office, 300);
  await office.click('[data-dialog=race][data-id="2027-6o1"]');
  await office.check('#d-declClosed-on');
  await office.click('#dlg-save');
  await wait(office, 1500);
  await wait(late);
  assert.equal(await card.locator('[data-dialog=sign]').count(), 0);
  assert(/Closed, contact/.test(await card.innerText()));
  ok('office closes declarations');
  // a visitor
  const visitor = await harness.open({}, { hash: '#admin-boats', clock });
  await wait(visitor);
  assert.match(await visitor.innerText('main'), /for ISORA race administrators/);
  assert.equal(await visitor.evaluate(() => State.all.boats.size), 0);
  for (const [name, hash] of [
    ['m0', '#schedule'],
    ['m1', '#race-2027-6o1'],
    ['m2', '#results'],
    ['m3', '#admin-entries'],
  ]) {
    const office = await harness.open(
      { id: 'admin1', level: 'admin' },
      { hash, clock: after, w: 380, h: 800, dark: name === 'm1' },
    );
    await wait(office);
    await office.screenshot({ path: `/tmp/${name}.png` });
    console.log(
      name,
      'overflow',
      await office.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      office.errors,
    );
  }
  const writes = harness.writes();
  await wait(office, 2000);
  assert.equal(harness.writes(), writes, 'an idle page saves nothing');
  assert.deepEqual(
    [office, owner, late, visitor].flatMap(page => page.errors),
    [],
  );
  ok('no page errors');
  await harness.stop();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
