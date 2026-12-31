/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// What the server does when the race office decides about submissions: which records it makes, what it takes over from
// the owner, and what it refuses.
const H = require('./harness'),
  assert = require('assert');

const CLOCK = Date.UTC(2027, 2, 1, 12),
  RACE = {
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
// The records at the start. The boat and the owner on file are not linked to an account yet.
const RECORDS = {
  'seasons/2027': {
    name: 'ISORA 2027',
    year: 2027,
    status: 'open',
    currency: 'EUR',
    fees: { coastal: 75, offshore: 150, block: 650, sponsor: 1500 },
    crew: { off: true },
  },
  'races/r1': RACE,
  'races/r2': { ...RACE, code: '02CI2', date: '2027-05-15' },
  'races/closed': { ...RACE, code: '03CI3', entryBy: '2027-02-01T08:00' },
  'boats/onfile': { name: 'Old name', sail: 'irl-1111', cls: 'IRC', colour: 'Red', ratings: [], skipperId: 'ann' },
  'skippers/ann': { name: 'Ann Byrne', mobile: '1' },
};
// An owner's record as the server keeps it, with boats (by the owner's id) and the races each is entered in.
const owner = (name, boats, more = {}) => ({
  profile: { name, email: 'owner@example.com', mobile: '0101', at: 1, ok: 1 },
  boats: Object.fromEntries(
    Object.entries(boats).map(([bid, boat]) => [
      bid,
      { design: 'J/109', cls: 'IRC', tcc: 1.01, tcc2: null, at: 1, ...boat, races: undefined },
    ]),
  ),
  cats: {},
  entries: Object.fromEntries(
    Object.entries(boats).flatMap(([bid, { races }]) =>
      races.map(raceId => [`${raceId}__${bid}`, { raceId, bid, skipper: name, certs: [], withdrawn: false, at: 2 }]),
    ),
  ),
  ...more,
});

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  const harness = await H.start({ records: RECORDS }),
    { store } = harness,
    ok = message => console.log('ok', message);
  const office = await harness.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-inbox', clock: CLOCK }),
    alex = await harness.open({ id: 'comp1', level: 'interact' }, { hash: '#enter', clock: CLOCK });
  // Has the race office's page catch up with the server.
  const catchUp = async () => {
    await H.poke(office);
    await office.waitForTimeout(900);
  };
  // Asks the server for a decision as one of the pages, and gives 'ok' or the reason it was refused.
  const decide = (page, answer, keys) =>
    page.evaluate(
      ([answer, keys]) =>
        Host.api('decide', { answer, keys }).then(
          () => 'ok',
          error => error.code,
        ),
      [answer, keys],
    );
  // The keys of what waits, as the race office's page has them now: "entry~comp1~r1__b1~Ann Byrne|Ann Byrne||2|1".
  const waiting = async () => {
    await catchUp();
    return office.evaluate(() => Admin.inbox().map(item => item.key));
  };
  // The race office's records made from an owner's boat or entry, as [id, record].
  const madeFrom = (collection, uid) =>
    Object.entries(store.all())
      .filter(([path, record]) => path.startsWith(collection + '/') && record.portal?.uid === uid)
      .map(([path, record]) => [path.split('/')[1], record]);

  // ---------- Who may, and what is refused ----------
  store.set(
    'portal/comp1',
    owner('Ann Byrne', { b1: { name: 'New name', sail: 'IRL 1111', races: ['r1', 'closed'] } }),
  );
  const [boatKey, ...entryKeys] = await waiting();
  assert.deepEqual(
    [boatKey, ...entryKeys],
    [
      'boat~comp1~b1~Ann Byrne|1',
      'entry~comp1~r1__b1~Ann Byrne|Ann Byrne||2|1',
      'entry~comp1~closed__b1~Ann Byrne|Ann Byrne||2|1',
    ],
  );
  assert.equal(await decide(alex, 'accept', [boatKey]), 'not_found');
  assert.equal(await decide(office, 'accept', []), 'invalid_argument');
  assert.equal(await decide(office, 'perhaps', [boatKey]), 'invalid_argument');
  for (const key of [
    '',
    'boat',
    'boat~nobody~b1~1',
    'boat~comp1~zz~1',
    'entry~comp1~zz~2-1',
    'crew~comp1~b1~1',
    { a: 1 },
  ])
    assert.equal(await decide(office, 'accept', [key]), 'dealt', String(key));
  // the owner changes something after the page was drawn: nothing of the lot is accepted
  const sent = store.get('portal/comp1');
  for (const change of [
    { cats: { '2027_b1': 'sponsor' } },
    { profile: { ...sent.profile, name: 'Somebody Else' } },
    { entries: { ...sent.entries, r1__b1: { ...sent.entries.r1__b1, skipper: 'Somebody Else' } } },
  ]) {
    store.set('portal/comp1', { ...sent, ...change });
    assert.equal(await decide(office, 'accept', [entryKeys[0]]), 'dealt', JSON.stringify(change));
  }
  store.set('portal/comp1', { ...sent, boats: { b1: { ...sent.boats.b1, sail: 'IRL 1111', colour: 'Blue', at: 3 } } });
  assert.equal(await decide(office, 'accept', [entryKeys[0]]), 'dealt');
  assert.equal(await decide(office, 'accept', [boatKey, ...entryKeys]), 'dealt');
  assert.deepEqual([madeFrom('boats', 'comp1'), madeFrom('entries', 'comp1')], [[], []]);
  ok('only the race office decides, only about what still waits, and only as it was shown');

  // ---------- Accepting ----------
  assert.equal(await decide(office, 'accept', await waiting()), 'ok');
  const boat = store.get('boats/onfile');
  assert.deepEqual([boat.name, boat.colour, boat.skipperId, boat.portalAt], ['New name', 'Blue', 'ann', 3]);
  assert.deepEqual(boat.portal, { uid: 'comp1', bid: 'b1' });
  assert.deepEqual(boat.ratings, [{ p: 1.01, s: null, at: 3, src: 'portal' }]);
  const ann = store.get('skippers/ann');
  assert.deepEqual([ann.uid, ann.mobile], ['comp1', '0101']);
  assert.deepEqual(
    madeFrom('entries', 'comp1').map(([id, entry]) => [id, entry.status, entry.skipperId]),
    [
      ['closed__onfile', 'accepted', 'ann'],
      ['r1__onfile', 'accepted', 'ann'],
    ],
  );
  assert.deepEqual(await waiting(), []);
  assert.equal(await decide(office, 'accept', entryKeys), 'dealt');
  ok('a boat and an owner on file without an account are linked, and a late entry can be accepted');

  const namesake = await harness.open({ id: 'comp3', level: 'interact' }, { hash: '#enter', clock: CLOCK }),
    otherCarl = { name: 'Carl Test', mobile: '2', uid: 'comp3' };
  store.set('skippers/other', otherCarl);
  store.set('portal/comp2', owner('Carl Test', { b1: { name: 'Carl’s', sail: 'IRL 2222', races: ['r1'] } }));
  assert.equal(await decide(office, 'accept', await waiting()), 'ok');
  assert.deepEqual(store.get('skippers/other'), otherCarl);
  const [[, carlsEntry]] = madeFrom('entries', 'comp2');
  assert.equal(store.get('skippers/' + carlsEntry.skipperId).uid, 'comp2');
  ok('an owner of the same name with another account gets a record of their own');

  // an entry the race office made itself is renewed, and keeps what was recorded in it
  store.set('entries/r2__onfile', {
    ...{ raceId: 'r2', boatId: 'onfile', seasonId: '2027', cls: 'IRC', status: 'pending', decl: null },
    certs: [{ v: 'secondary', at: 1 }],
    lock: { tcc: 1.02, cert: 'secondary', by: 'office', at: 1 },
    log: [{ at: 1, msg: 'Entry added by the race office' }],
  });
  const annSent = store.get('portal/comp1');
  store.set('portal/comp1', {
    ...annSent,
    cats: { '2027_b1': 'block' },
    entries: { ...annSent.entries, r2__b1: { ...annSent.entries.r1__b1, raceId: 'r2', skipper: 'Dee Friend' } },
  });
  await catchUp();
  await office.click('main [data-act=accept]');
  await office.waitForTimeout(1200);
  const renewed = store.get('entries/r2__onfile');
  assert.deepEqual([renewed.status, renewed.certs.length, renewed.lock.tcc], ['accepted', 1, 1.02]);
  assert.deepEqual(
    renewed.log.map(line => line.msg),
    ['Entry added by the race office', 'Entry accepted from the portal'],
  );
  const friend = store.get('skippers/' + renewed.skipperId);
  assert.deepEqual([friend.name, friend.uid, friend.mobile], ['Dee Friend', undefined, undefined]);
  const account = store.get('accounts/2027__onfile');
  assert.deepEqual([account.cat, account.asked], ['block', 'block']);
  assert.equal(store.get('feedback/comp1').accounts['2027_b1'].due, 650);
  ok('an entry on file is renewed, with the way of paying, and the owner is told what it costs');

  // ---------- Declining, and ways of paying ----------
  store.set('portal/comp3', {
    ...owner('Carl Test', { b1: { name: 'Third', sail: 'IRL 3333', races: ['r1'] } }),
    cats: { '2027_b1': 'block' },
  });
  const [thirdBoat, thirdEntry] = await waiting();
  assert.equal(await decide(office, 'decline', [thirdBoat]), 'invalid_argument');
  assert.equal(await decide(office, 'decline', [thirdEntry]), 'ok');
  const [[thirdId]] = madeFrom('boats', 'comp3'),
    [[, declined]] = madeFrom('entries', 'comp3');
  assert.deepEqual([declined.status, declined.log.at(-1).msg], ['rejected', 'Entry declined']);
  assert.equal(store.get('feedback/comp3').entries.r1__b1.status, 'rejected');
  assert.equal(store.get('accounts/2027__' + thirdId), undefined);
  assert(!store.get('public/e_r1').items.some(item => item.boat === 'Third'));
  const [typeKey, ...others] = await waiting();
  assert.deepEqual([typeKey, others], ['cat~comp3~2027_b1~Carl Test|block|1', []]);
  ok('a declined entry stays on record, the owner is told, and the way of paying is still open');

  assert.equal(await decide(office, 'decline', [typeKey]), 'ok');
  const kept = store.get('accounts/2027__' + thirdId);
  assert.deepEqual([kept.cat, kept.asked], ['single', 'block']);
  assert.deepEqual(await waiting(), []);
  store.set('portal/comp3', { ...store.get('portal/comp3'), cats: { '2027_b1': 'sponsor' } });
  assert.equal(await decide(office, 'accept', await waiting()), 'ok');
  assert.equal(store.get('accounts/2027__' + thirdId).cat, 'sponsor');
  ok('another way of paying is declined once, and can be asked for again');

  // a boat and an owner on file, and somebody without a link to them whose entry is declined
  const onFile = { name: 'Known', sail: 'IRL 7777', cls: 'IRC', ratings: [], skipperId: 'eve' };
  store.set('boats/known', onFile);
  store.set('skippers/eve', { name: 'Eve Known' });
  await harness.open({ id: 'comp4', level: 'interact' }, { hash: '#enter', clock: CLOCK });
  store.set('portal/comp4', {
    ...owner('Eve Known', { b1: { name: 'Stranger', sail: 'IRL 7777', races: ['r1', 'r2'] } }),
    cats: { '2027_b1': 'block' },
  });
  const strangers = await waiting();
  assert.equal((await office.innerText('main')).split('Matches a boat on file by sail number').length - 1, 3);
  assert.equal(await decide(office, 'decline', [strangers.find(key => key.includes('r1__b1'))]), 'ok');
  const { list: whatTheListSays, ...known } = store.get('boats/known');
  assert.deepEqual([known, store.get('skippers/eve')], [onFile, { name: 'Eve Known' }]);
  assert.equal(madeFrom('boats', 'comp4').length, 1);
  // also in a season that accepts by itself, the boat's other entry waits for the race office
  const season = store.get('seasons/2027');
  await office.evaluate(season => Store.set('seasons', '2027', season, get('seasons', '2027')), {
    ...season,
    auto: 'now',
  });
  assert.deepEqual(
    madeFrom('entries', 'comp4').map(([, entry]) => entry.status),
    ['rejected'],
  );
  assert.equal(await decide(office, 'decline', await waiting()), 'ok');
  await office.evaluate(season => Store.set('seasons', '2027', season, get('seasons', '2027')), season);
  assert.equal(await decide(office, 'decline', await waiting()), 'ok');
  assert.deepEqual(await waiting(), []);
  ok('declining links nobody to a boat or an owner on file');

  // ---------- Accept all ----------
  const fleet = Object.fromEntries(
    [...Array(12).keys()].map(n => ['f' + n, { name: 'Fleet ' + n, sail: 'IRL 50' + n, races: ['r1', 'r2'] }]),
  );
  store.set('portal/comp2', owner('Carl Test', { b1: { name: 'Carl’s', sail: 'IRL 2222', races: ['r1'] }, ...fleet }));
  await catchUp();
  await office.click('text=Accept all 36');
  await office.waitForSelector('text=All 36 accepted');
  assert.equal(madeFrom('entries', 'comp2').length, 25);
  assert.equal(store.get('public/e_r2').items.length, 13);
  assert.deepEqual(await waiting(), []);
  ok('everything that waits is accepted in one go');

  assert.deepEqual(
    [office, alex, namesake].flatMap(page => page.errors),
    [],
  );
  await harness.stop();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
