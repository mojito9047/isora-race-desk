/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// What is decided about an entry holds at once and for good: two people who accept the same new boat, a page that is closed
// straight after a decline, and an owner's account that is deleted while the entry still waits. Nor does a form that was
// opened before somebody else's change undo it: the payment form, and the crew list forms. Needs the same test database as
// t3.js.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  Lists = require('./lists.js'),
  assert = require('assert');
const DIST = __dirname + '/../dist/racedesk',
  BASE = 'http://localhost:8099',
  MAIL = '/tmp/mails.txt',
  ok = message => console.log('ok', message);
fs.writeFileSync(
  DIST + '/inc/config.php',
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${BASE}','mail_from'=>'racing@example.org',${Lists.CONFIG},'setup_key'=>'a long set-up phrase'];`,
);

// Emails are not sent but added to a file, where the test reads the links in them.
fs.writeFileSync('/tmp/tools/fakemail', '#!/bin/sh\ncat >> ' + MAIL + '\n', { mode: 0o755 });
fs.rmSync(MAIL, { force: true });

// A new, empty database.
execSync('mariadb -S /tmp/my/s.sock -uroot -e "DROP DATABASE rd; CREATE DATABASE rd"');

// PHP's own small web server, serving the build in dist/racedesk.
const srv = spawn('php', ['-d', 'sendmail_path=/tmp/tools/fakemail', '-S', 'localhost:8099', '-t', DIST], {
  env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
  detached: true,
  stdio: ['ignore', 'ignore', fs.openSync('/tmp/php.log', 'w')],
});

// mailLink: the newest link of one kind (verify, reset, crew) in the emails sent so far. wait: gives the page time to
// ask the server and draw.
const mailLink = kind =>
    [...fs.readFileSync(MAIL, 'utf8').matchAll(new RegExp(`${BASE}/\\?${kind}=\\w+`, 'g'))].pop()[0],
  wait = (page, ms = 900) => page.waitForTimeout(ms);

// A person without a browser: gives a function that sends one request to the server and keeps its cookie, so that
// several people can be signed in at once. It gives { s: the status, j: the answer }.
const client = () => {
  let cookie = '';
  return async (action, body) => {
    const response = await fetch(BASE + '/api.php?a=' + action, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(cookie && { cookie: cookie }),
        ...(body && { 'X-Race-Desk': '1', 'content-type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    return { s: response.status, j: await response.json().catch(() => null) };
  };
};

// day(3) is the date in three days, as text.
const day = days => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10),
  PASSWORD = 'a good password';
Lists.start({ irc: Lists.SEABHAC });

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client(),
    alex = client(),
    ben = client(),
    sam = client();
  await adm('setup', { key: 'a long set-up phrase', name: 'Office One', email: 'office@example.org', pass: PASSWORD });
  // Makes an account and gives its id.
  const join = async (person, name, email) => {
    await person('register', { name, email, pass: PASSWORD });
    assert.equal((await person('verify', { token: mailLink('verify').split('=')[1] })).s, 200);
    return (await person('me')).j.id;
  };
  const alexId = await join(alex, 'Alex Test', 'alex@example.com'),
    benId = await join(ben, 'Ben Test', 'ben@example.com');

  // ---------- The season, two races, and two boats ----------
  const records = async () => (await adm('sync&since=0')).j.docs,
    record = async (col, id) => (await records()).find(doc => doc[0] === col && doc[1] === id)?.[2],
    save = (path, data) => adm('write', { path, data });
  const season = {
    ...(await record('seasons', '2027')),
    status: 'open',
    currency: 'EUR',
    fees: { coastal: 10, offshore: 10, block: 0, sponsor: 0 },
    hours: { entry: 168, rating: 168, decl: null },
  };
  await save('seasons/2027', season);
  const race = (id, inDays, changes = {}) =>
    save('races/' + id, {
      seasonId: '2027',
      code: id.toUpperCase(),
      name: 'Test race',
      series: 'CI',
      date: day(inDays),
      time: '08:00',
      entryBy: day(inDays - 7) + 'T08:00',
      ratingBy: day(inDays - 7) + 'T08:00',
      declBy: '',
      status: 'scheduled',
      published: true,
      ...changes,
    });
  await race('r1', 12);
  await race('r2', 20);
  // An owner's record with one boat, entered in these races.
  const portal = (name, boat, races) => ({
    profile: { name, email: 'x@example.com', mobile: '+353 555 0101', shoreName: 'Pat', shorePhone: '1', age: 'over' },
    boats: { b1: { design: 'J/109', cls: 'IRC', ...boat } },
    entries: Object.fromEntries(
      races.map(raceId => [raceId + '__b1', { raceId, bid: 'b1', skipper: name, certs: [], withdrawn: false }]),
    ),
  });

  const sendEntry = (person, uid, name, boat, races) =>
      person('write', { path: 'portal/' + uid, data: portal(name, boat, races) }),
    SEABHAC = { name: 'Séabhac', sail: 'IRL 9999' },
    BOREALIS = { name: 'Borealis', sail: 'IRL 1202', epirb: '1D0EA08C52FFBFF' };
  // The race office's records made from one person's boat or entries, as [id, record].
  const madeFrom = async (col, uid) =>
      (await records()).filter(doc => doc[0] === col && doc[2]?.portal?.uid === uid).map(([, id, doc]) => [id, doc]),
    publicBoats = async id => (await record('public', 'e_' + id))?.items.map(item => item.boat),
    safety = async id =>
      (await adm('safety&race=' + id)).j.boats.map(boat => [boat.boat, boat.waiting, boat.people.length]);

  // ---------- The race office's pages ----------
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const tab = async (email, width = 1250) => {
    const page = await (await browser.newContext({ viewport: { width, height: 850 } })).newPage();
    page.on('pageerror', error => errs.push(error.stack || error.message));
    await page.goto(BASE + '/#enter');
    await wait(page);
    if (!(await page.locator('.sign[data-mode=login]').count())) await page.click('text=I already have an account');
    await page.fill('#d-email', email);
    await page.fill('#d-pass', PASSWORD);
    await page.click('.sign .primary');
    await wait(page, 1500);
    return page;
  };
  const goTo = async (page, hash) => {
      await page.evaluate(hash => (location.hash = hash), hash);
      await wait(page);
    },
    // Has the page ask the server for news.
    poke = async page => {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await wait(page, 1500);
    };
  const office = await tab('office@example.org'),
    colleague = await tab('office@example.org');

  // ---------- Two people accept the same new boat ----------
  assert.equal((await sendEntry(alex, alexId, 'Alex Test', SEABHAC, ['r1', 'r2'])).s, 200);
  assert.equal((await alex('crew', { do: 'list', eid: 'r1__b1', people: ['me'], pic: 'me' })).s, 200);
  for (const page of [office, colleague]) {
    await poke(page);
    await goTo(page, 'admin-inbox');
  }
  const toastShown = page =>
    page
      .waitForFunction(() => /was dealt with already, so nothing was saved/.test(document.body.innerText), null, {
        timeout: 5000,
      })
      .then(() => true)
      .catch(() => false);
  const told = [toastShown(office), toastShown(colleague)];
  await Promise.all([office, colleague].map(page => page.click('text=Accept all')));
  assert.deepEqual((await Promise.all(told)).sort(), [false, true], 'one of the two is told');
  const [[boatId, boatRecord], ...moreBoats] = await madeFrom('boats', alexId),
    entries = await madeFrom('entries', alexId);
  assert.deepEqual([moreBoats.length, entries.length], [0, 2]);
  assert.deepEqual(await safety('r1'), [['Séabhac', false, 1]]);
  assert.deepEqual(await publicBoats('r1'), ['Séabhac']);
  for (const page of [office, colleague]) assert.match(await page.innerText('main'), /Nothing is waiting/);
  ok('a new boat that two people accept at the same moment is recorded once, and both pages then show the same');
  {
    const [entryId, entry] = entries[0];
    assert.equal((await save('boats/another', boatRecord)).s, 409);
    assert.equal((await save(`entries/${entry.raceId}__another`, { ...entry, boatId: 'another' })).s, 409);
    assert.equal((await save('boats/' + boatId, { ...boatRecord, colour: 'Blue' })).s, 200);
    assert.equal((await save('entries/' + entryId, { ...entry, note: 'Seen' })).s, 200);
    ok('the server refuses a second copy of a boat or an entry, and still saves changes to the first');
  }

  // ---------- A boat that an older version recorded twice ----------
  {
    const sql = [
      `INSERT INTO racedesk_docs SELECT col, 'copy', rev, gone, body FROM racedesk_docs WHERE col = 'boats' AND id = '${boatId}'`,
      `INSERT INTO racedesk_docs SELECT col, 'r1__copy', rev, gone, REPLACE(body, '${boatId}', 'copy') FROM racedesk_docs WHERE col = 'entries' AND id = 'r1__${boatId}'`,
    ];
    execSync('mariadb -S /tmp/my/s.sock -uroot rd', { input: sql.join(';\n') });
    assert.equal((await safety('r1')).length, 2);
    const payment = (id, amt) => ({ id, amt, date: day(0), method: 'Cash', ref: '' });
    await save('accounts/2027__copy', { cat: 'single', payments: [payment('p1', 10)] });
    const fresh = await tab('office@example.org');
    // Opens a dialog and presses Delete twice.
    const deleteIn = async (name, id) => {
      await fresh.evaluate(([name, id]) => openDlg(name, { id }), [name, id]);
      await wait(fresh, 300);
      const button = fresh.locator('#dlg button', { hasText: 'elete' });
      await button.click();
      await wait(fresh, 200);
      await button.click();
      await wait(fresh, 2000);
    };
    await deleteIn('entry', 'r1__copy');
    assert.deepEqual(await safety('r1'), [['Séabhac', false, 1]]);
    assert.deepEqual(await publicBoats('r1'), ['Séabhac']);
    await goTo(fresh, 'admin-inbox');
    assert.match(await fresh.innerText('main'), /Nothing is waiting/, 'the entry does not come back');
    await deleteIn('boat', 'copy');
    assert(await record('boats', 'copy'), 'money is recorded for it');
    assert.match(await fresh.evaluate(() => document.body.innerText), /Payments are recorded for this boat/);
    await fresh.keyboard.press('Escape');
    await save('accounts/2027__copy', { cat: 'single', payments: [payment('p2', -10)] });
    await save('accounts/2027__' + boatId, { cat: 'single', payments: [payment('p3', 10)] });
    await deleteIn('boat', 'copy');
    assert(!(await record('boats', 'copy')));
    assert.equal((await alex('fees')).j.fees['2027_b1'].paid, 10);
    ok(
      'a boat recorded twice before can be put right: move the payment, delete the copy of the entry, then of the boat',
    );
  }

  // ---------- A payment is recorded while a colleague changes how the boat pays ----------
  {
    await save('seasons/2027', { ...(await record('seasons', '2027')), fees: { ...season.fees, block: 65 } });
    const accountPath = 'accounts/2027__' + boatId,
      account = () => record('accounts', '2027__' + boatId),
      openFees = async page => {
        await page.evaluate(bid => openDlg('account', { sid: '2027', bid }), boatId);
        await wait(page, 300);
      },
      saveFees = async page => {
        await page.click('#dlg button.primary');
        await wait(page, 1500);
      };
    for (const page of [office, colleague]) {
      await poke(page);
      await openFees(page);
    }
    await colleague.selectOption('#dlg [name=cat]', 'block');
    await saveFees(colleague);
    await office.fill('#dlg [name=amt]', '5');
    await saveFees(office);
    assert.equal((await account()).cat, 'block');
    const fee = (await alex('fees')).j.fees['2027_b1'];
    assert.deepEqual([fee.due, fee.paid], [65, 15]);
    ok('recording a payment does not undo a colleague’s change to block entry, and both are kept');

    await openFees(office);
    await office.selectOption('#dlg [name=cat]', 'single');
    await saveFees(office);
    assert.equal((await account()).cat, 'single', 'a change made on purpose is saved');
    await save(accountPath, { cat: 'sponsor', asked: 'sponsor', payments: [] });
    await save(accountPath, { payments: [] });
    const { cat, asked, payments } = await account();
    assert.deepEqual([cat, asked, payments.length], ['sponsor', 'sponsor', 2]);
    await save(accountPath, { cat: 'single', payments: [] });
    ok('how a boat pays changes only when a page says so');
  }

  // ---------- Somebody drops out while the crew list is open ----------
  {
    await join(sam, 'Sam Crew', 'sam@example.com');
    const link = (await alex('crew', { do: 'invite', bid: 'b1', name: 'Sam Crew' })).j.link;
    assert.equal((await sam('crew', { do: 'join', token: link.split('invite=')[1] })).s, 200);
    const samInCrew = (await alex('crew')).j.boats.b1[0].id,
      both = { eid: 'r1__b1', people: ['me', samInCrew], pic: samInCrew },
      mine = async () => (await alex('crew')).j,
      names = crewList => crewList.people.map(person => person.name),
      dropOut = async () => {
        const place = (await sam('crew')).j.aboard[0].id;
        assert.equal((await sam('crew', { do: 'off', id: place, eid: 'r1__b1' })).s, 200);
      };
    const owner = await tab('alex@example.com', 900),
      openList = async () => {
        await poke(owner);
        await owner.evaluate(() => openDlg('crewlist', { eid: 'r1__b1' }));
        await wait(owner, 300);
      },
      ticked = () => owner.locator('#dlg [name=who]:checked').count(),
      confirm = async () => {
        await owner.check('#dlg [name=agree]');
        await owner.click('#dlg button.primary');
        await wait(owner, 1500);
      };

    assert.equal((await alex('crew', { do: 'list', ...both })).s, 200);
    await openList();
    assert.equal(await ticked(), 2);
    await dropOut();
    await poke(owner); // the page knows by now, but the form is still the old one
    await confirm();
    assert.match(await owner.innerText('#dlg-err'), /has changed since you opened it.*No longer sailing: Sam Crew/);
    let crewList = (await mine()).lists.r1__b1;
    assert.deepEqual([names(crewList), crewList.confirmed, crewList.pic], [['Alex Test'], false, '']);
    ok('an old crew list form does not put somebody back who has dropped out since');

    // The old form saved as a draft is refused as well, also after going back from there to the form.
    const saveDraft = async () => {
      await owner.click('#dlg [data-act=crewdraft]');
      await wait(owner, 300);
      await owner.click('#dlg button.primary');
      await wait(owner, 1500);
    };
    await saveDraft();
    assert.match(await owner.innerText('#dlg-err'), /has changed since you opened it/);
    assert.equal((await mine()).drafts.r1__b1, undefined);
    await openList();
    assert.equal(await ticked(), 1);
    await confirm();
    crewList = (await mine()).lists.r1__b1;
    assert.deepEqual([names(crewList), crewList.confirmed], [['Alex Test'], true]);
    ok('the form opened again shows who is left, and can be confirmed');

    // A draft that somebody drops out of.
    assert.equal((await alex('crew', { do: 'draft', ...both, mail: true })).s, 200);
    await openList();
    assert.equal(await ticked(), 2);
    await dropOut();
    await confirm();
    assert.match(await owner.innerText('#dlg-err'), /No longer sailing: Sam Crew/);
    assert.deepEqual(names((await mine()).lists.r1__b1), ['Alex Test']);
    await openList();
    await saveDraft();
    assert.deepEqual(names((await mine()).drafts.r1__b1), ['Alex Test']);
    await openList();
    await confirm();
    assert.equal((await mine()).drafts.r1__b1, undefined, 'confirming ends the draft');
    ok('the same goes for a draft');

    // The race office's own form.
    assert.equal((await alex('crew', { do: 'list', ...both })).s, 200);
    const openOffice = async () => {
        await poke(office);
        await office.evaluate(id => openDlg('crewoffice', { id }), 'r1__' + boatId);
        await office.waitForSelector('#dlg [name=who]');
      },
      saveOffice = async () => {
        await office.click('#dlg button.primary');
        await wait(office, 1500);
      };
    await openOffice();
    await dropOut();
    await saveOffice();
    assert.match(await office.innerText('#dlg-err'), /No longer sailing: Sam Crew/);
    assert.deepEqual(names((await mine()).lists.r1__b1), ['Alex Test']);
    await openOffice();
    await saveOffice();
    crewList = (await mine()).lists.r1__b1;
    assert.deepEqual([names(crewList), crewList.confirmed], [['Alex Test'], true]);
    await owner.context().close();
    ok('and for the race office’s form');
  }

  // ---------- The office's browser is closed straight after a decision ----------
  for (const page of [office, colleague]) await page.context().close();
  {
    const entryId = 'r2__' + boatId,
      entry = await record('entries', entryId);
    assert.deepEqual(await publicBoats('r2'), ['Séabhac']);
    await save('entries/' + entryId, { ...entry, status: 'rejected' });
    assert.equal(await publicBoats('r2'), undefined, 'it was the only boat');
    await save('entries/' + entryId, entry);
    assert.deepEqual(await publicBoats('r2'), ['Séabhac']);
    ok('a declined boat leaves the public list with the decision itself, also when it was the only one');
  }

  // ---------- The owner's account is deleted while the entry waits ----------
  {
    assert.equal((await sendEntry(ben, benId, 'Ben Test', BOREALIS, ['r1', 'r2'])).s, 200);
    assert.equal((await ben('crew', { do: 'list', eid: 'r1__b1', people: ['me'], pic: 'me' })).s, 200);
    const both = [
      ['Séabhac', false, 1],
      ['Borealis', true, 1],
    ];
    assert.deepEqual(await safety('r1'), both);
    assert.equal((await adm('manage', { id: benId, do: 'delete' })).s, 200);
    assert.deepEqual(await safety('r1'), both);
    const row = (await adm('safety&race=r1')).j.boats[1];
    assert.deepEqual(
      [row.epirb, row.skipper, row.people[0].name, row.people[0].mobile, row.people[0].shore],
      [BOREALIS.epirb, 'Ben Test', 'Ben Test', '', ''],
      'the contact details are gone',
    );
    assert.deepEqual((await safety('r2')).at(-1), ['Borealis', true, 0], 'also without a crew list');
    const kept = () =>
      execSync(
        `mariadb -S /tmp/my/s.sock -uroot rd -Ne "SELECT COUNT(*) FROM racedesk_docs WHERE col IN ('leftboats', 'crewlists') AND gone = 0 AND id LIKE '${benId}~%'"`,
      )
        .toString()
        .trim();
    assert.equal(kept(), '3');
    assert(!(await records()).some(doc => doc[0] === 'leftboats'), 'no page gets this record');
    ok('a boat that waits stays on the safety list when its owner’s account is deleted, without contact details');

    // The daily look at old records, first ten days after the race and then fifteen.
    const daily = async () => {
      execSync(`mariadb -S /tmp/my/s.sock -uroot rd -e "UPDATE racedesk_meta SET v = 0 WHERE k = 'detailsnext'"`);
      await adm('ratings', {});
      await new Promise(resolve => setTimeout(resolve, 1500));
    };
    await race('r1', -10);
    await race('r2', -10);
    await daily();
    assert.equal(kept(), '3');
    await race('r1', -15);
    await race('r2', -15);
    await daily();
    assert.equal(kept(), '0');
    assert.deepEqual(await safety('r1'), [['Séabhac', false, 1]]);
    ok('and goes two weeks after the race');
  }

  assert.deepEqual(errs, []);
  await browser.close();
})()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      process.kill(-srv.pid);
    } catch {}
    setTimeout(() => process.exit(), 300);
  });
