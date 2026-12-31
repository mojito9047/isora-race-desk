/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Entry type changes sent on their own, and when a competitor is told they are ready to race.
const H = require('./harness'),
  assert = require('assert'),
  fs = require('fs');

// The boats on the published IRC list. Only Fourth has a second certificate.
const RATED = [
  ['TESTBOAT', 'IRL9999', 1.012, 0.99, 'C-1'],
  ['SECOND', 'IRL8888', 0.95, 0.94, 'C-2'],
  ['THIRD', 'IRL7777', 0.95, 0.94, 'C-3'],
  ['FOURTH', 'IRL6666', 0.95, 0.94, 'C-4'],
  ['FOURTH - SEC', 'IRL6666', 0.93, 0.92, 'C-5', '01/02/2026', 'SEC'],
];

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  const harness = await H.start({ lists: { irc: RATED } }),
    clock = Date.UTC(2027, 2, 1, 12),
    wait = (page, ms = 900) => H.poke(page).then(() => page.waitForTimeout(ms)),
    ok = message => console.log('ok', message);
  const race = {
    id: 'r1',
    seasonId: '2027',
    code: '01CI1',
    name: 'Test',
    series: 'CI',
    date: '2027-05-08',
    time: '08:00',
    entryBy: '2027-05-01T08:00',
    ratingBy: '2027-05-01T08:00',
    declBy: '',
    status: 'scheduled',
    published: true,
  };
  harness.store.set('seasons/2027', {
    name: 'ISORA 2027',
    year: 2027,
    status: 'open',
    currency: 'EUR',
    fees: { coastal: 75, offshore: 150, block: 650, sponsor: 1500 },
    hours: { entry: 168, rating: 168, decl: null },
    declaration: 'I agree',
    declVer: 1,
    crew: { off: true },
  });
  harness.store.set('races/r1', race);
  harness.store.set('races/r2', { ...race, code: '02CI2', date: '2027-05-15' });
  harness.store.set('portal/comp1', {
    profile: { name: 'Alex Test', at: 1 },
    boats: { b1: { name: 'Testboat', sail: 'IRL 9999', design: 'J/109', cls: 'IRC', tcc: 1.012, tcc2: null, at: 1 } },
    entries: {
      r1__b1: {
        raceId: 'r1',
        bid: 'b1',
        skipper: 'Alex Test',
        certs: [],
        decl: { name: 'Alex Test', at: 2, ver: 1 },
        withdrawn: false,
        at: 2,
      },
    },
    cats: { '2027_b1': 'single' },
  });
  const office = await harness.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-inbox', clock }),
    owner = await harness.open({ id: 'comp1', level: 'interact' }, { hash: '#enter', clock, w: 390 });
  await wait(owner, 1500);
  const badge = () => owner.innerText('.entry header .chip'),
    entryText = () => owner.innerText('.entry'),
    account = () => [...harness.store].find(([key]) => key.startsWith('accounts/'))?.[1],
    inbox = () => office.innerText('main');
  assert.match(await entryText(), /Entry\s+With the race office[\s\S]*Entry fee\s+€75 due/);
  // the Fees page counts what waits under Submissions, also for a boat that is not on file yet
  await office.evaluate(() => (location.hash = '#admin-fees'));
  await wait(office, 300);
  assert(/Testboat[\s\S]*1 under Submissions[\s\S]*€75/.test(await inbox()), await inbox());
  await office.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(office, 300);
  ok('an entry under Submissions is on the Fees page');
  await office.click('text=Accept all');
  await wait(office, 1500);
  await wait(owner);
  assert.match(await entryText(), /Entry\s+Accepted[\s\S]*Rating\s+1\.012[\s\S]*Entry fee\s+€75 due/);
  await office.evaluate(() => (location.hash = '#admin-fees'));
  await wait(office, 300);
  await office.click('text=Testboat');
  await office.fill('#d-amt', '75');
  await office.click('#dlg-save');
  await wait(office, 1500);
  await owner.click('.entry >> text=Going to start?');
  await owner.check('#d-v-yes');
  await owner.click('#dlg-save');
  await wait(owner);
  assert.equal(await badge(), 'Ready to race');
  ok('ready only once accepted, and paid');
  // Sends the owner's form "Choose races". After it the page may show the fee, in a dialog that is closed here.
  const sendForm = async () => {
    await owner.click('#dlg-save');
    await owner.waitForTimeout(1500);
    const said = await owner.innerText('#toast');
    await owner.keyboard.press('Escape');
    await wait(owner, 300);
    return said;
  };
  const ask = async cat => {
    await owner.click('text=Choose races');
    await owner.selectOption('#d-cat', cat);
    return sendForm();
  };
  assert.match(await ask('block'), /Entry type sent/);
  await office.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(office);
  assert(/Per race to Block entry, €650/.test(await inbox()));
  assert.equal(account().cat, 'single');
  await office.screenshot({ path: '/tmp/cat.png' });
  await office.click('main [data-act=accept]');
  await wait(office, 1500);
  assert.equal(account().cat, 'block');
  assert.equal(account().payments.length, 1);
  assert(/Nothing is waiting/.test(await inbox()));
  await wait(owner);
  assert(/€575 due/.test(await entryText()));
  ok('block entry reaches the fees page, payments kept');
  await ask('sponsor');
  await wait(office);
  await office.click('main [data-act=decline]');
  assert.equal(await office.innerText('main [data-act=decline]'), 'Press again to decline');
  assert(!/Nothing is waiting/.test(await inbox()), 'one press declines nothing');
  await office.click('main [data-act=decline]');
  await wait(office, 1500);
  assert.equal(account().cat, 'block');
  assert(/Nothing is waiting/.test(await inbox()));
  ok('declined change leaves the fee alone');
  await office.evaluate(() => (location.hash = '#admin-fees'));
  await wait(office, 300);
  assert(/Block entry/.test(await inbox()));
  await office.click('text=Testboat');
  await office.selectOption('#d-cat', 'single');
  await office.click('#dlg-save');
  await wait(office, 1200);
  await office.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(office, 300);
  assert(/Nothing is waiting/.test(await inbox()));
  await owner.click('text=Choose races');
  await owner.check('#d-races-r2');
  await sendForm();
  await wait(office);
  await office.evaluate(() => (location.hash = '#admin-fees'));
  await wait(office, 300);
  assert(/Testboat[\s\S]*2\s*1 under Submissions[\s\S]*€150/.test(await inbox()), await inbox());
  await office.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(office, 300);
  await office.click('main [data-act=accept]');
  await wait(office, 1500);
  assert.equal([...harness.store.keys()].filter(key => key.startsWith('entries/')).length, 2);
  assert.equal(account().cat, 'single');
  ok('an office change is not undone by the next entry');
  // an account from before the change, and a boat with an entry type but no race
  const [key, value] = [...harness.store].find(([key]) => key.startsWith('accounts/'));
  harness.store.set(key, { cat: 'sponsor', payments: value.payments });
  harness.store.set('portal/comp2', {
    profile: { name: 'Pat Test', at: 1 },
    boats: { b2: { name: 'Second', sail: 'IRL 8888', design: 'J/80', cls: 'IRC', tcc: 0.95, tcc2: null, at: 1 } },
    entries: {},
    cats: { '2027_b2': 'block' },
  });
  const officeAgain = await harness.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-inbox', clock });
  await wait(officeAgain, 1200);
  const text = await officeAgain.innerText('main');
  assert(!/Testboat/.test(text) && /Entry type: Second/.test(text));
  await officeAgain.click('text=Accept all');
  await wait(officeAgain, 1500);
  assert(/Nothing is waiting/.test(await officeAgain.innerText('main')));
  await officeAgain.evaluate(() => (location.hash = '#admin-fees'));
  await wait(officeAgain, 300);
  assert(/Second[\s\S]*€650/.test(await officeAgain.innerText('main')));
  ok('older accounts quiet; a block entry with no race is charged');
  harness.store.set('portal/comp3', {
    profile: { name: 'Lee Test', at: 1 },
    boats: { b3: { name: 'Third', sail: 'IRL 7777', design: 'J/80', cls: 'IRC', tcc: 0.95, tcc2: null, at: 1 } },
    entries: { r1__b3: { raceId: 'r1', bid: 'b3', skipper: 'Lee Test', certs: [], withdrawn: false, at: 2 } },
    cats: { '2027_b3': 'block' },
  });
  const officeLater = await harness.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-inbox', clock });
  await wait(officeLater, 1200);
  assert(!/Entry type: Third/.test(await officeLater.innerText('main')));
  await officeLater.dblclick('main [data-act=decline]');
  await wait(officeLater, 1500);
  assert(/Entry type: Third/.test(await officeLater.innerText('main')));
  assert(
    ![...harness.store].some(
      ([key, value]) =>
        key.startsWith('accounts/') &&
        value.asked === 'block' &&
        key.endsWith(
          [...harness.store].find(([key, value]) => key.startsWith('boats/') && value.name === 'Third')[0].slice(6),
        ),
    ),
  );
  const lateOwner = await harness.open({ id: 'comp3', level: 'interact' }, { hash: '#enter', clock });
  await wait(lateOwner);
  assert.equal(await lateOwner.innerText('.entry header .chip'), 'Declined');
  assert(/You have 0 races ahead/.test(await lateOwner.innerText('main')));
  ok('a declined entry brings no fee, says so, and is not counted as a race ahead');
  await officeAgain.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(officeAgain, 300);

  // A boat entered in two races of one season and one of another season of the same year, with a second certificate.
  harness.store.set('seasons/2027w', { ...harness.store.get('seasons/2027'), name: 'Winter 2027' });
  harness.store.set('races/w1', { ...race, id: 'w1', seasonId: '2027w', code: '01W1', date: '2027-11-13' });
  const boat = { design: 'J/80', cls: 'IRC', tcc: 0.95, tcc2: 0.93, at: 1 },
    sent = raceId => ({ raceId, bid: 'b4', skipper: 'Mo Test', certs: [], withdrawn: false, at: 3 });
  harness.store.set('portal/comp4', {
    profile: { name: 'Mo Test', at: 1 },
    boats: { b4: { ...boat, name: 'Fourth', sail: 'IRL 6666' } },
    entries: { r1__b4: sent('r1'), r2__b4: sent('r2'), w1__b4: sent('w1') },
    cats: { '2027_b4': 'block' },
  });
  const officeLast = await harness.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-inbox', clock });
  await wait(officeLast, 1200);
  const idOf = name =>
      [...harness.store].find(([key, value]) => key.startsWith('boats/') && value.name === name)[0].slice(6),
    entriesOf = name =>
      [...harness.store].filter(([key, value]) => key.startsWith('entries/') && value.boatId === idOf(name));
  // The first press accepts the entry, and the second comes from the same button before the page is drawn again.
  await officeLast.click('main li:has-text("New boat: Fourth") [data-act=accept]');
  await wait(officeLast, 1500);
  await officeLast.evaluate(async () => {
    const button = document.querySelector('main [data-act=accept]').cloneNode(true);
    await ACT.accept(button.dataset, button);
    await ACT.accept(button.dataset, button);
    await ACT.decline(button.dataset, button);
    await ACT.decline(button.dataset, button);
  });
  await wait(officeLast, 1500);
  assert.deepEqual(
    entriesOf('Fourth').map(([, entry]) => entry.status),
    ['accepted'],
  );
  assert(/dealt with already/.test(await officeLast.innerText('#toast')));
  ok('a second press on the same button never reaches the next submission');

  await officeLast.click('text=Accept all');
  await wait(officeLast, 1500);
  assert.equal(entriesOf('Fourth').length, 3);
  const fourth = { id: 'comp4', level: 'interact' },
    signer = await harness.open(fourth, { hash: '#enter', clock });
  await wait(signer);
  await signer.locator('.entry', { hasText: '01CI1' }).locator('[data-dialog=sign]').click();
  assert(/my other 1 unsigned race this season/.test(await signer.innerText('#dlg-body')));
  ok('signing for the other races stays in the season');

  // After the rating deadline an owner who chose nothing sees what the race office sees, with nothing to do.
  const later = await harness.open(fourth, { hash: '#enter', clock: Date.UTC(2027, 4, 2, 12) });
  await wait(later);
  const card = later.locator('.entry', { hasText: '01CI1' });
  assert.match(await card.innerText(), /Rating\s+0\.950 final\s+Certificate in use\s+Primary\s/);
  assert.equal(await card.locator('[data-dialog=mycert]').count(), 0);
  ok('the primary certificate by default is nothing to do');

  // A cancelled race leaves only the fee.
  harness.store.set('races/r2', { ...harness.store.get('races/r2'), status: 'cancelled' });
  await officeLast.reload();
  await wait(officeLast, 2500);
  const afterwards = await harness.open(fourth, { hash: '#enter', clock });
  await wait(afterwards);
  const cancelled = afterwards.locator('.entry', { hasText: '02CI2' });
  assert.equal(await cancelled.locator('header .chip').innerText(), 'Race cancelled');
  assert.equal(await cancelled.locator('button').count(), 0);
  assert(!/Start declaration|Rating/.test(await cancelled.innerText()));
  ok('nothing but the fee is asked for in a cancelled race');

  // The race office takes all the boat's entries out: the block entry is not charged any more.
  const fees = async () => {
    await officeLast.evaluate(() => (location.hash = '#admin-fees'));
    await wait(officeLast, 300);
    return officeLast.evaluate(boatId => Admin.account('2027', boatId).due, idOf('Fourth'));
  };
  assert.equal(await fees(), 650);
  for (const [key, entry] of entriesOf('Fourth')) harness.store.set(key, { ...entry, status: 'withdrawn' });
  await officeLast.reload();
  await wait(officeLast, 2500);
  assert.equal(await fees(), 0);
  ok('a block entry is not charged once every entry was taken out');

  assert.deepEqual(
    [office, officeAgain, officeLater, officeLast, owner, signer, later, afterwards].flatMap(page => page.errors),
    [],
  );
  await harness.stop();
  ok('no page errors');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
