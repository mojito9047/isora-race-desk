/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Entry type changes sent on their own, and when a competitor is told they are ready to race.
const H = require('./harness'),
  assert = require('assert'),
  fs = require('fs');

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  const harness = await H.start(),
    clock = Date.UTC(2027, 2, 1, 12),
    wait = (page, ms = 900) => page.waitForTimeout(ms),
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
    account = () => [...harness.store].find(([key]) => key.startsWith('accounts/'))?.[1],
    inbox = () => office.innerText('main');
  assert.equal(await badge(), 'Awaiting acceptance');
  // the Fees page counts what waits under Submissions, also for a boat that is not on file yet
  await office.evaluate(() => (location.hash = '#admin-fees'));
  await wait(office, 300);
  assert(/Testboat[\s\S]*1 under Submissions[\s\S]*€75/.test(await inbox()), await inbox());
  await office.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(office, 300);
  ok('an entry under Submissions is on the Fees page');
  await office.click('text=Accept all');
  await wait(office, 2000);
  assert.equal(await badge(), '1 outstanding');
  await office.evaluate(() => (location.hash = '#admin-fees'));
  await wait(office, 300);
  await office.click('text=Testboat');
  await office.fill('#d-amt', '75');
  await office.click('#dlg-save');
  await wait(office, 1500);
  assert.equal(await badge(), 'Ready to race');
  ok('ready only once accepted, and paid');
  const ask = async cat => {
    await owner.click('text=Choose races');
    await owner.selectOption('#d-cat', cat);
    await owner.click('#dlg-save');
    await wait(owner, 1200);
  };
  await ask('block');
  assert(/Entry type sent/.test(await owner.innerText('#toast')));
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
  assert(/€575 due/.test(await owner.innerText('.entry')));
  ok('block entry reaches the fees page, payments kept');
  await ask('sponsor');
  await wait(office);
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
  await owner.click('#dlg-save');
  await wait(owner, 1200);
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
  await officeLater.click('main [data-act=decline]');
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
  ok('a declined entry brings no fee and says so');
  await officeAgain.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(officeAgain, 300);
  assert.deepEqual(
    [office.errors, officeAgain.errors, officeLater.errors, owner.errors, harness.refused],
    [[], [], [], [], []],
  );
  await harness.stop();
  ok('no page errors');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
