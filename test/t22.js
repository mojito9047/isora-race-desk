/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Results from Sailwave on the server: a file is saved whole or not at all, and only the server publishes. t1.js brings in
// a real season.
const H = require('./harness'),
  assert = require('assert');

const CLOCK = Date.UTC(2027, 4, 20, 12),
  RACE = { seasonId: '2027', series: 'CI', time: '08:00', status: 'scheduled', published: true };
const RECORDS = {
  'seasons/2027': {
    name: 'ISORA 2027',
    year: 2027,
    status: 'open',
    currency: 'EUR',
    fees: { coastal: 75, offshore: 150, block: 650, sponsor: 1500 },
    hours: { entry: 168, rating: 168, decl: null },
    crew: { off: true },
  },
  'races/r1': { ...RACE, code: '01CI1', name: 'One', date: '2027-05-08' },
  'races/r2': { ...RACE, code: '02CI2', name: 'Two', date: '2027-05-15' },
  'boats/onfile': { name: 'Seabhac', sail: 'IRL 9999', cls: 'IRC', skipperId: 'ann', ratings: [] },
  'skippers/ann': { name: 'Ann Byrne' },
};
// Rows as Sailwave exports them: race number, class, sail number, boat, owner.
const csv = (...rows) =>
  ['raceno,class,sailno,boat,helmname,rating,start,finish,points', ...rows.map(row => row + ',08:00,16:00,1')].join(
    '\n',
  );

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  const harness = await H.start({ records: RECORDS }),
    { store } = harness,
    ok = message => console.log('ok', message);
  const first = await harness.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-results', clock: CLOCK }),
    second = await harness.open({ id: 'admin2', level: 'admin' }, { hash: '#admin-results', clock: CLOCK }),
    owner = await harness.open({ id: 'comp1', level: 'interact' }, { hash: '#results', clock: CLOCK });
  const count = collection => store.keys().filter(key => key.startsWith(collection + '/')).length,
    boatNamed = name => Object.values(store.all()).find(record => record.name === name && 'sail' in record);
  // Reads rows as if they were pasted, up to the page where they are checked.
  const read = (page, text) => page.evaluate(text => Admin.take(text, 'pasted'), text);
  // Presses a button and gives what the page then says at the bottom.
  const press = async (page, action) => {
    await page.evaluate(() => ($('#toast').textContent = ''));
    await page.locator(`main [data-act=${action}]`).first().click();
    await page.waitForFunction(() => $('#toast').textContent);
    await page.waitForTimeout(300);
    return page.innerText('#toast');
  };
  // Sends something to the server as this page's person. Gives 'ok' or why it was refused.
  const send = (page, action, body) =>
    page.evaluate(
      ([action, body]) =>
        Host.api(action, body).then(
          () => 'ok',
          error => error.code,
        ),
      [action, body],
    );

  // ---------- One go ----------
  const requests = [];
  first.on('request', request => request.method() === 'POST' && requests.push(/a=(\w+)/.exec(request.url())[1]));
  await read(
    first,
    csv(
      '1,IRC,IRL 9999,Seabhac,Ann Byrne,1.01',
      '1,YTC,GBR 1,Tern,Bob Hill,0.9',
      '2,IRC,GBR 2,Gull,bob hill,1.02',
      '2,IRC,IRL 9999,Seabhac,Ann Byrne,1.01',
    ),
  );
  assert.match(await press(first, 'impsave'), /Saved as draft/);
  // with a boat added the page then has the server look up its rating
  assert.deepEqual(
    requests.filter(action => action !== 'ratings'),
    ['import'],
  );
  assert.deepEqual([count('boats'), count('skippers'), count('results')], [3, 2, 2]);
  const tern = boatNamed('Tern');
  assert.deepEqual([tern.cls, tern.ratings[0].p, tern.ratings[0].src], ['YTC', 0.9, 'import']);
  assert.equal(tern.skipperId, boatNamed('Gull').skipperId, 'the same owner, written another way');
  assert.deepEqual(boatNamed('Seabhac').ratings, [], 'a boat on file stays as it was');
  assert.deepEqual([store.get('results/r1').seasonId, store.get('results/r1').source], ['2027', 'pasted']);
  assert.equal(count('public'), 1, 'only the schedule');
  ok('a file is saved in one go: its new boats with their owners, and a draft for each race');

  // ---------- All or nothing ----------
  await H.poke(second);
  await read(second, csv('1,IRC,GBR 3,Petrel,Cat Reid,1.0', '2,IRC,GBR 4,Skua,Dan Owen,1.0'));
  store.set('races/r2', { ...store.get('races/r2'), seasonId: '2026' });
  const before = store.get('results/r1').at;
  assert.match(await press(second, 'impsave'), /One of the races has been changed or deleted by somebody else/);
  assert.deepEqual([count('boats'), count('skippers'), store.get('results/r1').at], [3, 2, before]);
  store.set('races/r2', { ...store.get('races/r2'), seasonId: '2027' });
  await H.poke(second);
  ok('when one part cannot be saved, no boat, owner or result is');

  store.set('boats/another', { name: 'Petrel', sail: 'GBR3', cls: 'IRC', skipperId: '', ratings: [] });
  assert.match(await press(second, 'impsave'), /just added a boat with the sail number GBR 3, so nothing was saved/);
  assert.equal(count('boats'), 4);
  const file = await second.evaluate(() => fileToSave(State.importing));
  assert.deepEqual(
    file.boats.map(boat => boat.name),
    ['Skua'],
    'the page has matched the other one by now',
  );
  assert.match(await press(second, 'impsave'), /Saved as draft/);
  assert.equal(count('boats'), 5);
  assert.equal(await send(second, 'import', file), 'ok');
  assert.equal(count('boats'), 5);
  ok('a boat somebody else has just added is not added again, nor are the boats of a request that arrives twice');

  // ---------- Publishing ----------
  await H.poke(first);
  assert.match(await press(first, 'puball'), /Published/);
  const { source, at, ...shown } = store.get('results/r1');
  assert.deepEqual(store.get('public/r_r1'), shown);
  assert(store.has('public/r_r2'));
  assert.equal(await first.locator('main [data-act=pubset]').count(), 0);
  await H.poke(owner);
  assert.match(await owner.innerText('main'), /Petrel|Skua/);
  ok('all drafts are published in one go, without the file’s name');

  await first.locator('main [data-act=provis]').first().click();
  await first.waitForTimeout(800);
  assert.equal(store.get('results/r1').provisional, false);
  assert.equal(store.get('public/r_r1').provisional, true);
  assert.match(await first.innerText('main'), /Changed since publishing/);
  const stale = await first.evaluate(() => resultSet('results', 'r1'));
  await read(second, csv('1,IRC,IRL 9999,Seabhac,Ann Byrne,1.01'));
  await press(second, 'impsave');
  assert.equal(await send(first, 'results', { do: 'publish', items: [stale] }), 'dealt');
  assert.equal(store.get('public/r_r1').provisional, true);
  ok('results brought in again meanwhile are not published by somebody who has not seen them');

  await H.poke(first);
  const now = await first.evaluate(() => resultSet('results', 'r1'));
  assert.equal(await send(first, 'results', { do: 'remove', items: [now] }), 'dealt', 'it is still public');
  assert.equal(await send(first, 'results', { do: 'takedown', items: [now] }), 'ok');
  assert(!store.has('public/r_r1') && store.has('results/r1'));
  assert.equal(await send(first, 'results', { do: 'remove', items: [now] }), 'ok');
  assert(!store.has('results/r1'));
  ok('results are taken down first, and the draft can then be deleted');

  // ---------- Who may ----------
  const today = store.get('public/r_r2');
  assert.equal(
    await send(owner, 'results', { do: 'takedown', items: [{ collection: 'results', id: 'r2' }] }),
    'not_found',
  );
  assert.equal(await send(owner, 'import', file), 'not_found');
  assert.equal(await send(first, 'write', { path: 'public/r_r2', data: {} }), 'dealt');
  assert.equal(await send(first, 'write', { path: 'public/s_x', delete: true }), 'dealt');
  assert.equal(
    await send(first, 'results', { do: 'takedown', items: [{ collection: 'boats', id: 'r2' }] }),
    'invalid_argument',
  );
  assert.deepEqual(store.get('public/r_r2'), today);
  ok('only the race office can do this, and only this way');

  // ---------- A list of boats ----------
  await read(first, 'sailno,boat,helmname,rating\nIRL 9999,Seabhac,Ann Byrne,1.015\nGBR 5,Fulmar,Eve Lee,0.95');
  assert.match(await press(first, 'impsave'), /1 boats added/);
  assert.equal(boatNamed('Seabhac').ratings.at(-1).p, 1.015);
  assert.equal(boatNamed('Fulmar').ratings[0].p, 0.95);
  ok('a list of boats brings new ratings for the boats on file as well');

  // the page notes each refusal in the browser's console
  const faults = [...first.errors, ...second.errors, ...owner.errors].filter(text => !text.includes('dealt'));
  assert.deepEqual(faults, []);
  await harness.stop();
  process.exit();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
