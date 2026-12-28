/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Entry type changes sent on their own, and when a competitor is told they are ready to race.
const H = require('./harness'),
  assert = require('assert'),
  fs = require('fs');
(async () => {
  const h = await H.start(),
    clock = Date.UTC(2027, 2, 1, 12),
    wait = (p, ms = 900) => p.waitForTimeout(ms),
    ok = m => console.log('ok', m);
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
  h.store.set('seasons/2027', {
    name: 'ISORA 2027',
    year: 2027,
    status: 'open',
    currency: 'EUR',
    fees: { coastal: 75, offshore: 150, block: 650, sponsor: 1500 },
    hours: { entry: 168, rating: 168, decl: null },
    declaration: 'I agree',
    declVer: 1,
  });
  h.store.set('races/r1', race);
  h.store.set('races/r2', { ...race, code: '02CI2', date: '2027-05-15' });
  h.store.set('portal/comp1', {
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
  const a = await h.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-inbox', clock }),
    c = await h.open({ id: 'comp1', level: 'interact' }, { hash: '#enter', clock, w: 390 });
  await wait(c, 1500);
  const badge = () => c.innerText('.entry header .chip'),
    account = () => [...h.store].find(([k]) => k.startsWith('accounts/'))?.[1],
    inbox = () => a.innerText('main');
  assert.equal(await badge(), 'Awaiting acceptance');
  await a.click('text=Accept all');
  await wait(a, 2000);
  assert.equal(await badge(), '1 outstanding');
  await a.evaluate(() => (location.hash = '#admin-fees'));
  await wait(a, 300);
  await a.click('text=Testboat');
  await a.fill('#d-amt', '75');
  await a.click('#dlg-save');
  await wait(a, 1500);
  assert.equal(await badge(), 'Ready to race');
  ok('ready only once accepted, and paid');
  const ask = async cat => {
    await c.click('text=Choose races');
    await c.selectOption('#d-cat', cat);
    await c.click('#dlg-save');
    await wait(c, 1200);
  };
  await ask('block');
  assert(/Entry type sent/.test(await c.innerText('#toast')));
  await a.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(a);
  assert(/Per race to Block entry, €650/.test(await inbox()));
  assert.equal(account().cat, 'single');
  await a.screenshot({ path: '/tmp/cat.png' });
  await a.click('main [data-act=accept]');
  await wait(a, 1500);
  assert.equal(account().cat, 'block');
  assert.equal(account().payments.length, 1);
  assert(/Nothing is waiting/.test(await inbox()));
  assert(/€575 due/.test(await c.innerText('.entry')));
  ok('block entry reaches the fees page, payments kept');
  await ask('sponsor');
  await wait(a);
  await a.click('main [data-act=decline]');
  await wait(a, 1500);
  assert.equal(account().cat, 'block');
  assert(/Nothing is waiting/.test(await inbox()));
  ok('declined change leaves the fee alone');
  await a.evaluate(() => (location.hash = '#admin-fees'));
  await wait(a, 300);
  assert(/Block entry/.test(await inbox()));
  await a.click('text=Testboat');
  await a.selectOption('#d-cat', 'single');
  await a.click('#dlg-save');
  await wait(a, 1200);
  await a.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(a, 300);
  assert(/Nothing is waiting/.test(await inbox()));
  await c.click('text=Choose races');
  await c.check('#d-races-r2');
  await c.click('#dlg-save');
  await wait(c, 1200);
  await wait(a);
  await a.click('main [data-act=accept]');
  await wait(a, 1500);
  assert.equal([...h.store.keys()].filter(k => k.startsWith('entries/')).length, 2);
  assert.equal(account().cat, 'single');
  ok('an office change is not undone by the next entry');
  // an account from before the change, and a boat with an entry type but no race
  const [k, v] = [...h.store].find(([k]) => k.startsWith('accounts/'));
  h.store.set(k, { cat: 'sponsor', payments: v.payments });
  h.store.set('portal/comp2', {
    profile: { name: 'Pat Test', at: 1 },
    boats: { b2: { name: 'Second', sail: 'IRL 8888', design: 'J/80', cls: 'IRC', tcc: 0.95, tcc2: null, at: 1 } },
    entries: {},
    cats: { '2027_b2': 'block' },
  });
  const a2 = await h.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-inbox', clock });
  await wait(a2, 1200);
  const t = await a2.innerText('main');
  assert(!/Testboat/.test(t) && /Entry type: Second/.test(t));
  await a2.click('text=Accept all');
  await wait(a2, 1500);
  assert(/Nothing is waiting/.test(await a2.innerText('main')));
  await a2.evaluate(() => (location.hash = '#admin-fees'));
  await wait(a2, 300);
  assert(/Second[\s\S]*€650/.test(await a2.innerText('main')));
  ok('older accounts quiet; a block entry with no race is charged');
  h.store.set('portal/comp3', {
    profile: { name: 'Lee Test', at: 1 },
    boats: { b3: { name: 'Third', sail: 'IRL 7777', design: 'J/80', cls: 'IRC', tcc: 0.95, tcc2: null, at: 1 } },
    entries: { r1__b3: { raceId: 'r1', bid: 'b3', skipper: 'Lee Test', certs: [], withdrawn: false, at: 2 } },
    cats: { '2027_b3': 'block' },
  });
  const a3 = await h.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-inbox', clock });
  await wait(a3, 1200);
  assert(!/Entry type: Third/.test(await a3.innerText('main')));
  await a3.click('main [data-act=decline]');
  await wait(a3, 1500);
  assert(/Entry type: Third/.test(await a3.innerText('main')));
  assert(
    ![...h.store].some(
      ([k, v]) =>
        k.startsWith('accounts/') &&
        v.asked === 'block' &&
        k.endsWith([...h.store].find(([k, v]) => k.startsWith('boats/') && v.name === 'Third')[0].slice(6)),
    ),
  );
  const l = await h.open({ id: 'comp3', level: 'interact' }, { hash: '#enter', clock });
  await wait(l);
  assert.equal(await l.innerText('.entry header .chip'), 'Declined');
  ok('a declined entry brings no fee and says so');
  await a2.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(a2, 300);
  assert.deepEqual([a.errors, a2.errors, a3.errors, c.errors, h.refused], [[], [], [], [], []]);
  await h.stop();
  ok('no page errors');
})().catch(e => {
  console.error(e);
  process.exit(1);
});
