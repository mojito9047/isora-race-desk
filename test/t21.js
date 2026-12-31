/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Two people in the race office who have the same season, race, boat, owner or entry open: what both changed is kept, and
// where they changed the same thing, the second is told what the first one did.
const H = require('./harness'),
  assert = require('assert');

const CLOCK = Date.UTC(2027, 2, 1, 12),
  RACE = {
    seasonId: '2027',
    code: '01CI1',
    name: 'Coastal one',
    series: 'CI',
    date: '2027-05-08',
    time: '08:00',
    entryBy: '2027-05-01T08:00',
    ratingBy: '2027-05-01T08:00',
    declBy: '',
    status: 'scheduled',
    published: true,
  };
const RECORDS = {
  'seasons/2027': {
    name: 'ISORA 2027',
    year: 2027,
    status: 'open',
    currency: 'EUR',
    fees: { coastal: 75, offshore: 150, block: 650, sponsor: 1500 },
    hours: { entry: 168, rating: 168, decl: null },
    crew: { off: true },
    declaration: 'I agree.',
    declVer: 1,
  },
  'races/r1': RACE,
  'races/r2': { ...RACE, code: '02CI2', name: 'Coastal two', date: '2027-05-15', published: false },
  'boats/b1': { name: 'Seabhac', sail: 'IRL 9999', design: 'J/109', cls: 'IRC', ratings: [], skipperId: 'ann' },
  'skippers/ann': { name: 'Ann Byrne', mobile: '1' },
  'skippers/ben': { name: 'Ben Test' },
  'entries/r1__b1': {
    raceId: 'r1',
    seasonId: '2027',
    boatId: 'b1',
    cls: 'IRC',
    skipperId: 'ann',
    status: 'accepted',
    certs: [],
    decl: null,
    log: [{ at: 1, msg: 'Entry added by the race office' }],
  },
};

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  const harness = await H.start({ records: RECORDS }),
    { store } = harness,
    ok = message => console.log('ok', message);
  const first = await harness.open({ id: 'admin1', level: 'admin' }, { hash: '#admin-races', clock: CLOCK }),
    second = await harness.open({ id: 'admin2', level: 'admin' }, { hash: '#admin-races', clock: CLOCK });

  const openDialog = (page, name, args) => page.evaluate(([name, args]) => openDlg(name, args), [name, args]);
  // Fills in fields of the open dialog, { name: value }, and saves. Gives the message shown, '' when it was saved.
  const saveDialog = async (page, values) => {
    for (const [name, value] of Object.entries(values)) {
      const input = page.locator('#d-' + name);
      if (await input.evaluate(element => element.tagName === 'SELECT')) await input.selectOption(value);
      else await input.fill(value);
    }
    await page.click('#dlg-save');
    await page.waitForFunction(() => !dlg || $('#dlg-err').textContent);
    return page.evaluate(() => (dlg ? $('#dlg-err').textContent : ''));
  };
  // Both open the same dialog, then the first saves these values and the second those. Gives the second's message.
  const both = async (name, args, firstValues, secondValues) => {
    for (const page of [first, second]) await openDialog(page, name, args);
    assert.equal(await saveDialog(first, firstValues), '');
    return saveDialog(second, secondValues);
  };
  // Closes the second person's dialog. The page empties it a moment later.
  const cancel = async () => {
    await second.click('#dlg-foot button:has-text("Cancel")');
    await second.waitForFunction(() => !dlg);
  };
  // Closes it, opens it again and saves these values, as the message asks.
  const again = async (name, args, values) => {
    await cancel();
    await openDialog(second, name, args);
    return saveDialog(second, values);
  };

  // ---------- Different fields ----------
  assert.equal(await both('race', { id: 'r1' }, { from: 'Dublin' }, { to: 'Pwllheli' }), '');
  assert.equal(await both('boat', { id: 'b1' }, { colour: 'Red' }, { callsign: 'EI1' }), '');
  assert.equal(await both('skipper', { id: 'ann' }, { mobile: '2' }, { email: 'ann@example.com' }), '');
  assert.equal(await both('season', { id: '2027' }, { name: 'Season 2027' }, { norUrl: 'https://example.org/' }), '');
  assert.equal(await both('season', { id: '2027' }, { block: '700' }, { norUrl: 'https://example.org/2' }), '');
  assert.equal(await both('entry', { id: 'r1__b1' }, { status: 'pending' }, { note: 'Bring the form' }), '');
  {
    const race = store.get('races/r1'),
      boat = store.get('boats/b1'),
      owner = store.get('skippers/ann'),
      season = store.get('seasons/2027'),
      entry = store.get('entries/r1__b1');
    assert.deepEqual([race.from, race.to, race.name], ['Dublin', 'Pwllheli', 'Coastal one']);
    assert.deepEqual([boat.colour, boat.callsign, boat.skipperId], ['Red', 'EI1', 'ann']);
    assert.deepEqual([owner.mobile, owner.email], ['2', 'ann@example.com']);
    assert.deepEqual([season.name, season.fees.block, season.norUrl], ['Season 2027', 700, 'https://example.org/2']);
    assert.deepEqual([entry.status, entry.note, entry.log.length], ['pending', 'Bring the form', 2]);
  }
  ok('two people change different things in the same race, boat, owner, season or entry, and both changes are kept');

  assert.equal(await both('entry', { id: 'r1__b1' }, { status: 'accepted' }, { cert: 'secondary' }), '');
  {
    const entry = store.get('entries/r1__b1');
    assert.equal(entry.status, 'accepted');
    assert.deepEqual(
      entry.log.map(line => line.msg),
      [
        'Entry added by the race office',
        'Status set to Awaiting review',
        'Status set to Accepted',
        'Secondary certificate recorded',
      ],
    );
  }
  ok('an entry’s history gets the lines of both');

  // ---------- The same field ----------
  let told = await both('race', { id: 'r1' }, { fee: '20', name: 'Bay race' }, { fee: '30' });
  assert.match(told, /Somebody else has changed the race “Bay race” since you opened it, so nothing was saved/);
  assert.match(told, /What they changed: fee, now “20”\. Close it/);
  assert.equal(store.get('races/r1').fee, 20);
  await second.screenshot({ path: '/tmp/merge.png' });
  assert.match(await saveDialog(second, {}), /fee, now “20”/, 'pressing Save again does not help');
  assert.equal(await again('race', { id: 'r1' }, { fee: '30' }), '');
  assert.deepEqual([store.get('races/r1').fee, store.get('races/r1').name], [30, 'Bay race']);
  ok('when both change the same field, the second is told what it is now, and can change it after opening it again');

  told = await both('boat', { id: 'b1' }, { skipperId: 'ben', sail: 'IRL 1' }, { skipperId: '', sail: 'IRL 2' });
  assert.match(told, /the boat “Seabhac”.*: sail number, now “IRL 1”; owner, now “Ben Test”\./);
  await cancel();
  told = await both('skipper', { id: 'ann' }, { mobile: '' }, { mobile: '3' });
  assert.match(told, /the owner “Ann Byrne”.*: mobile, now empty\./);
  await cancel();
  told = await both('entry', { id: 'r1__b1' }, { status: 'rejected' }, { status: 'withdrawn' });
  assert.match(told, /the entry of “Seabhac”.*: status, now “declined”\./);
  await cancel();
  assert.equal(store.get('boats/b1').sail, 'IRL 1');
  assert.equal(store.get('entries/r1__b1').log.length, 5);
  assert.equal(await both('paynote', { sid: '2027' }, { payNote: 'By card' }, { payNote: 'By card' }), '');
  assert.match(await both('paynote', { sid: '2027' }, { payNote: 'In cash' }, { payNote: 'By bank' }), /“In cash”/);
  await cancel();
  ok('so it is for a boat, an owner, an entry and how to pay, and nobody is stopped when both made the same change');

  // ---------- A season with its races ----------
  told = await both('season', { id: '2027' }, { name: 'ISORA 2027', entry: '5' }, { name: '2027', entry: '3' });
  assert.match(told, /the season “ISORA 2027”.*name, now “ISORA 2027”.*default deadlines/);
  assert.equal(store.get('races/r1').entryBy, '2027-05-03T08:00', 'five days before, as the first one said');
  assert.equal(store.get('seasons/2027').hours.entry, 120);
  await cancel();
  ok('a season that is refused moves no race’s deadline either');

  // ---------- What the server changes by itself ----------
  await openDialog(second, 'boat', { id: 'b1' });
  store.set('boats/b1', { ...store.get('boats/b1'), list: { k: 'irc', st: 'none' } });
  assert.equal(await saveDialog(second, { colour: 'Blue' }), '');
  assert.deepEqual([store.get('boats/b1').list.st, store.get('boats/b1').colour], ['none', 'Blue']);
  ok('a rating the server looked up while the dialog was open stays');

  // ---------- Added or deleted meanwhile ----------
  const added = { code: '03CI3', name: 'New race', date: '2027-06-05' };
  assert.match(
    await both('race', { sid: '2027' }, added, { ...added, name: 'Other race' }),
    /Somebody else has just added the same race|That race code is already in this season/,
    'the server says the first, and a page that has heard of the race already says the second',
  );
  const refusal = await second.evaluate(() =>
    Host.api('write', { path: 'races/r1', data: { seasonId: '2027', name: 'Another' }, was: null }).catch(
      error => error.text,
    ),
  );
  assert.match(refusal, /Somebody else has just added the same race/);
  assert.equal(store.get('races/2027-3ci3')?.name, 'New race');
  await cancel();
  await openDialog(second, 'race', { id: '2027-3ci3' });
  store.delete('races/2027-3ci3');
  assert.match(await saveDialog(second, { name: 'Late' }), /Somebody else has deleted the race “New race”/);
  assert(!store.has('races/2027-3ci3'));
  await cancel();
  ok('a race that somebody else has just added is not replaced, and a deleted one does not come back');

  // ---------- The same request twice ----------
  const twiceSaved = await second.evaluate(async () => {
    const was = get('races', 'r2'),
      send = () => Host.api('write', { path: 'races/r2', data: { ...was, id: undefined, notes: 'Hello' }, was });
    await send();
    await send();
    return get('races', 'r2').notes;
  });
  assert.equal(twiceSaved, 'Hello');
  ok('a save that arrives twice, because the first answer was lost, is not refused');

  // the page notes each refusal in the browser's console
  const faults = [...first.errors, ...second.errors].filter(text => !text.includes('dealt'));
  assert.deepEqual(faults, []);
  await harness.stop();
  process.exit();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
