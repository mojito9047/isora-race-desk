/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Boats on the public entry lists before they are accepted, the short list on My entries, the race tracker link, the
// colours of the results, and declining an invitation to a crew without an account.
const H = require('./harness'),
  assert = require('assert');

const CLOCK = Date.UTC(2027, 4, 20, 12),
  RACE = { seasonId: '2027', series: 'CI', time: '08:00', status: 'scheduled', published: true },
  race = (code, date, more = {}) => ({ ...RACE, code, name: 'Race ' + code, date, entryBy: '', ...more }),
  boat = (name, sail) => ({ name, sail, design: 'J/109', club: 'Howth YC', cls: 'IRC', mmsi: '250000001', at: 1 }),
  entry = (raceId, bid, more = {}) => ({ raceId, bid, skipper: 'Ann Byrne', certs: [], at: 1, ...more });
const RECORDS = {
  'seasons/2027': {
    name: 'ISORA 2027',
    year: 2027,
    status: 'open',
    currency: 'EUR',
    fees: { coastal: 75, offshore: 150, block: 650, sponsor: 1500 },
    hours: { entry: 168, rating: 168, decl: null },
    crew: { hours: 24 },
    bands: [1.07, 1.01],
  },
  'races/r1': race('01CI1', '2027-05-08'),
  'races/r2': race('02CI2', '2027-06-12', { trackUrl: 'https://tracker.example.org/r2' }),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['races/s' + i, race(`1${i}CI1`, `2027-07-${10 + i}`)])),
  'boats/onfile': { name: 'Tern', sail: 'GBR 77', cls: 'IRC', skipperId: 'ann', ratings: [] },
  'skippers/ann': { name: 'Bob Hill' },
  'entries/r2__onfile': { raceId: 'r2', boatId: 'onfile', seasonId: '2027', cls: 'IRC', status: 'accepted', certs: [] },
  'public/s_test': {
    title: 'Overall',
    seasonId: '2027',
    tables: [
      {
        title: 'IRC',
        cols: ['Rank', 'Boat', 'Race 1', 'Race 2', 'Race 3', 'Total', 'Nett'],
        rows: [
          { c: ['1st', 'Ada', '40', '(20)', '30 DNF', '90', '70'] },
          { c: ['2nd', 'Bee', '30', '40', '20', '90', '60'] },
          { c: ['3rd', 'Cat', '20', '30', '10', '60', '50'] },
          { c: ['4th', 'Dog', '10', '10', '40', '60', '40'] },
        ],
      },
    ],
  },
};

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  const harness = await H.start({ records: RECORDS }),
    { store } = harness,
    ok = message => console.log('ok', message);
  const visitor = await harness.open({}, { hash: '#entries', clock: CLOCK }),
    office = await harness.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-inbox', clock: CLOCK }),
    owner = await harness.open({ id: 'ann', level: 'interact' }, { hash: '#enter', w: 390, clock: CLOCK });
  const main = page => page.innerText('main'),
    items = raceId => store.get('public/e_' + raceId)?.items || [],
    waiting = raceId => items(raceId).filter(item => item.status === 'waiting');
  const goTo = async (page, hash) => {
    await page.evaluate(hash => (location.hash = hash), hash);
    await page.waitForTimeout(500);
  };
  // What Ann has sent, saved as the server would after a press on Enter.
  const sent = {
    profile: { name: 'Ann Byrne', email: 'ann@example.org', mobile: '+353 555 0101', shoreName: 'Pat', ok: true },
    boats: { b1: boat('Kittiwake', 'IRL 1234'), b2: boat('Tern again', 'GBR77'), b3: boat('Puffin', 'IRL 3') },
    hidden: { b3: 5 },
    entries: {
      r1__b1: entry('r1', 'b1'),
      r2__b1: entry('r2', 'b1'),
      r2__b2: entry('r2', 'b2'),
      r2__b3: entry('r2', 'b3'),
      s0__b2: entry('s0', 'b2', { withdrawn: true }),
      ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`s${i}__b1`, entry('s' + i, 'b1')])),
    },
    cats: {},
  };
  store.set('portal/ann', sent);

  // ---------- The entry lists ----------
  assert.deepEqual(
    waiting('r2').map(item => item.boat),
    ['Kittiwake'],
    'not a hidden boat, nor one that is in the race already by its sail number',
  );
  assert.deepEqual(waiting('s0').length, 1, 'not a withdrawn entry');
  const shown = JSON.stringify(waiting('r2'));
  assert(!/Ann|Byrne|250000001|353/.test(shown), 'only what describes the boat: ' + shown);
  await H.poke(visitor);
  assert.match(await main(visitor), /2 boats, 1 not yet accepted/);
  assert.match(await main(visitor), /Kittiwake[\s\S]*Not yet accepted/);
  await goTo(visitor, '#race-r2');
  const row = await visitor.locator('main tr', { hasText: 'Kittiwake' }).innerText();
  assert(/Not yet accepted/.test(row) && !/Due|confirmed/.test(row), row);
  await visitor.screenshot({ path: '/tmp/w1.png', fullPage: true });
  await goTo(visitor, '#race-r1');
  assert(!/Kittiwake/.test(await main(visitor)), 'not once the race has started');
  await goTo(visitor, '#schedule');
  assert.match(await visitor.locator('main tr', { hasText: '02CI2' }).innerText(), /\b1\b/, 'and not counted');
  const feed = await (await visitor.request.get('http://localhost:8099/api.php?a=feed')).json();
  assert(!/Kittiwake/.test(JSON.stringify(feed)), 'and not in the feed for other websites');
  ok('a boat that waits is on the entry list, marked, without its owner');

  // the race office declines one entry and accepts another
  await H.poke(office);
  const decide = (answer, raceId) =>
    office.evaluate(
      ([answer, raceId]) => {
        const item = Admin.inbox().find(item => item.kind === 'entry' && item.entry.raceId === raceId);
        return Store.decide(answer, [item.key]);
      },
      [answer, raceId],
    );
  await decide('decline', 's1');
  await decide('accept', 's2');
  assert.deepEqual(items('s1'), [], 'a declined boat is not shown');
  assert.deepEqual(
    items('s2').map(item => [item.boat, item.status]),
    [['Kittiwake', 'accepted']],
  );
  ok('a declined entry goes from the list, and an accepted one is on it once');

  // ---------- Turning it off ----------
  await goTo(office, '#admin-season');
  await office.locator('[data-dialog=season]').first().click();
  assert(await office.isChecked('#d-showWaiting-on'));
  await office.uncheck('#d-showWaiting-on');
  await office.click('#dlg-save');
  await office.waitForTimeout(900);
  assert.equal(store.get('seasons/2027').hideWaiting, true);
  assert.deepEqual([waiting('r2').length, waiting('s5').length, items('r2').length], [0, 0, 1]);
  store.set('seasons/2027', { ...store.get('seasons/2027'), hideWaiting: false });
  assert.equal(waiting('r2').length, 1);
  // an account that is deleted takes its waiting entries along
  store.delete('portal/ann');
  assert.deepEqual([waiting('r2').length, waiting('s5').length], [0, 0]);
  store.set('portal/ann', sent);
  ok('the race office can turn it off for a season, and a deleted account leaves nothing behind');

  // ---------- The short list on My entries ----------
  await H.poke(owner);
  const list = owner.locator('.entered-list').first();
  assert.equal(await list.locator('li').count(), 8);
  assert.match(
    await main(owner),
    /Races you have entered[\s\S]*4 more ahead[\s\S]*1 already started[\s\S]*Your details/,
  );
  await owner.screenshot({ path: '/tmp/w2.png', fullPage: true });
  await owner.click('#entered-more summary');
  assert.match(await owner.innerText('#entered-more'), /19CI1/);
  await owner.evaluate(() => render());
  assert(await owner.locator('#entered-more[open]').count(), 'it stays open when the page is drawn again');
  await owner.locator('#entered-more [data-act=showentry]').last().click();
  await owner.waitForTimeout(300);
  assert(await owner.locator('.entry[data-entry=s9__b1]').evaluate(card => card.getBoundingClientRect().top < 850));
  ok('My entries begins with every race that was entered, and leads to each');

  // ---------- The tracker link and the colours of the results ----------
  await goTo(visitor, '#race-r2');
  assert.equal(await visitor.getAttribute('main a:has-text("Race tracker")', 'href'), 'https://tracker.example.org/r2');
  await goTo(visitor, '#race-s3');
  assert.equal(await visitor.locator('main a:has-text("Race tracker")').count(), 0);
  await goTo(visitor, '#results');
  const colours = await visitor
    .locator('main .res tbody tr')
    .evaluateAll(rows =>
      rows.map(row => [...row.cells].map(cell => /place(\d)/.exec(cell.className)?.[1] || '-').join('')),
    );
  // the columns: rank, boat, three races, total, nett
  assert.deepEqual(colours, ['1-13---', '2-212--', '3-323--', '----1--']);
  await visitor.screenshot({ path: '/tmp/w3.png', fullPage: true });
  ok('a race links to its tracker, and first, second and third have their colours');

  // ---------- An invitation, declined without an account ----------
  const invite = name => owner.evaluate(name => Host.api('crew', { do: 'invite', bid: 'b1', name, email: '' }), name);
  const { link } = await invite('Sam');
  await goTo(visitor, '#schedule');
  await visitor.goto(link);
  await visitor.waitForTimeout(900);
  assert.match(await main(visitor), /Join the crew of Kittiwake\?[\s\S]*Join with a new account[\s\S]*Decline/);
  await visitor.screenshot({ path: '/tmp/w4.png' });
  await visitor.click('[data-act=crewno]');
  assert.match(await visitor.innerText('[data-act=crewno]'), /Press again/);
  await visitor.click('[data-act=crewno]');
  await visitor.waitForTimeout(1500);
  assert.match(await main(visitor), /You have declined the invitation/);
  await visitor.goto(link);
  await visitor.waitForTimeout(900);
  assert.match(await main(visitor), /has been used, declined/);
  await invite('Kim');
  await owner.evaluate(() => Host.sync());
  await owner.locator('.entry[data-entry=r2__b1] [data-dialog=crewlist]').click();
  const form = await owner.innerText('#dlg-body');
  assert(/Kim\s*Invited/.test(form) && /Sam\s*Declined/.test(form), form);
  assert.equal(await owner.locator('#dlg .check.waiting input:disabled').count(), 2);
  await owner.screenshot({ path: '/tmp/w5.png' });
  await owner.keyboard.press('Escape');
  // a new link for the same person works again
  const again = await owner.evaluate(async () => {
    const person = Crew.mine.boats.b1.find(person => person.name === 'Sam');
    return Host.api('crew', { do: 'link', id: person.id });
  });
  await visitor.goto(again.link);
  await visitor.waitForTimeout(900);
  assert.match(await main(visitor), /Join the crew of Kittiwake\?/);
  ok('an invitation is declined without an account, the owner sees that, and can ask again');

  for (const page of [visitor, office, owner]) assert.deepEqual(page.errors, []);
  await harness.stop();
  process.exit(0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
