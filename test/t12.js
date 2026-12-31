/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// The crew manager on the self-hosted version: what they can do for an owner, and what they cannot. Needs the same test
// database as t3.js.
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

// Looks into the database directly, for what no page shows.
const sql = query => execSync('mariadb -N -S /tmp/my/s.sock -uroot rd', { input: query }).toString();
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

// Alex owns Séabhac. Sam and Kim are in the crew, and Sam becomes crew manager. Max has an account and nothing to do with
// the boat. The steps follow each other: each works on what the ones before it left.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client(),
    alex = client(),
    sam = client(),
    kim = client(),
    max = client();
  await adm('setup', { key: 'a long set-up phrase', name: 'Office One', email: 'office@example.org', pass: PASSWORD });
  // Makes an account and gives its id.
  const join = async (client, name, email) => {
    await client('register', { name, email, pass: PASSWORD });
    assert.equal((await client('verify', { token: mailLink('verify').split('=')[1] })).s, 200);
    return (await client('me')).j.id;
  };
  const alexId = await join(alex, 'Alex Test', 'alex@example.com'),
    samId = await join(sam, 'Sam Crew', 'sam@example.com'),
    others = [
      [kim, 'Kim Young', 'kim@example.com'],
      [max, 'Max Other', 'max@example.com'],
    ];
  for (const [client, name, email] of others) await join(client, name, email);

  // ---------- The season, the boat and its crew ----------
  const seasonDoc = (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'seasons' && doc[1] === '2027')[2],
    setSeason = changes => adm('write', { path: 'seasons/2027', data: { ...seasonDoc, status: 'open', ...changes } });
  await setSeason({ fees: { ...seasonDoc.fees, offshore: 150, block: 500 } });
  const race = (id, inDays, changes = {}) =>
    adm('write', {
      path: 'races/' + id,
      data: {
        seasonId: '2027',
        code: id.toUpperCase(),
        name: 'Test race',
        series: 'O',
        date: day(inDays),
        time: '08:00',
        entryBy: day(inDays - 2) + 'T08:00',
        ratingBy: day(inDays - 2) + 'T08:00',
        declBy: '',
        status: 'scheduled',
        published: true,
        ...changes,
      },
    });
  await race('r1', 12);
  await race('r2', 20);
  await race('r3', 26);
  await race('r4', 30);
  await race('closed', 10, { entryBy: day(-1) + 'T08:00', ratingBy: day(-1) + 'T08:00' });
  await race('hidden', 14, { published: false });
  await race('off', 16, { status: 'cancelled' });
  const boat = {
      name: 'Séabhac',
      sail: 'IRL 9999',
      design: 'J/109',
      cls: 'IRC',
      tcc: 1.012,
      tcc2: 0.999,
      colour: 'White',
    },
    profile = {
      name: 'Alex Test',
      email: 'alex@example.com',
      mobile: '+353 555 0101',
      shoreName: 'Pat',
      shorePhone: '+353 555 0102',
      age: 'over',
      dob: '',
    },
    entry = raceId => ({ raceId, bid: 'b1', skipper: 'Alex Test', certs: [], withdrawn: false });
  await alex('write', {
    path: 'portal/' + alexId,
    data: { profile, boats: { b1: boat }, entries: { r1__b1: entry('r1'), closed__b1: entry('closed') } },
  });
  // Alex invites, and the person accepts by the link.
  const invite = async (inviter, name, client, more = {}) => {
    const reply = await inviter('crew', { do: 'invite', bid: 'b1', name, email: '', ...more });
    assert.equal(reply.s, 200);
    if (client) assert.equal((await client('crew', { do: 'join', token: reply.j.link.split('=')[1] })).s, 200);
  };
  await invite(alex, 'Sam', sam);
  await invite(alex, 'Kim', kim);
  await invite(alex, 'Lee');
  // What a request gives: crewOf the owner's own crew, managedBy the boats somebody manages, mine the owner's record.
  const crewOf = async () => (await alex('crew')).j.boats.b1,
    crewId = async name => (await crewOf()).find(person => person.name === name).id,
    managedBy = async client => (await client('managed')).j,
    mine = async () => (await alex('sync&since=0')).j.docs.find(doc => doc[0] === 'portal')[2],
    managers = () => sql("SELECT id FROM racedesk_docs WHERE col='managers' AND gone=0").trim();
  // Sends something about Alex's boat as somebody else, and gives the status.
  const forAlex = async (client, body) => (await client('crew', { owner: alexId, bid: 'b1', ...body })).s;

  // ---------- Naming ----------
  assert.equal((await alex('crew', { do: 'manager', id: await crewId('Lee') })).s, 404);
  assert.equal((await sam('crew', { do: 'manager', id: await crewId('Sam Crew') })).s, 404);
  assert.equal((await adm('crew', { do: 'manager', id: await crewId('Sam Crew') })).s, 404);
  assert.deepEqual(await managedBy(sam), []);
  ok('only the owner names a crew manager, and only somebody who has joined');
  // Everything a crew manager can do, tried by people who are not.
  const theirs = [
    { do: 'invite', name: 'Max' },
    { do: 'enter', races: ['r2'], agree: true },
    { do: 'cert', eid: 'r1__b1', v: 'secondary' },
    { do: 'list', eid: 'r1__b1', people: ['me'], pic: 'me' },
    { do: 'nomanager' },
  ];
  const refused = async client => {
    for (const body of theirs) assert.equal(await forAlex(client, body), 404, body.do);
    assert.equal((await client('day', { do: 'start', owner: alexId, eid: 'r1__b1', v: 'yes' })).s, 404);
    assert.equal((await client('crew', { do: 'leave', id: await crewId('Lee') })).s, 404);
    assert.equal((await client('crew', { do: 'link', id: await crewId('Lee') })).s, 404);
  };
  await refused(sam);
  await refused(max);
  assert.equal(managers(), '');
  ok('nobody else can do any of it, crew or not');

  // ---------- On the pages ----------
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  // Opens a page at a width and signs somebody in.
  const tab = async (width, email, url = BASE + '/#enter') => {
    const page = await (await browser.newContext({ viewport: { width: width, height: 850 } })).newPage();
    page.on('pageerror', error => errs.push(error.stack || error.message));
    page.on(
      'console',
      message => message.type() === 'error' && !/status of 4/.test(message.text()) && errs.push(message.text()),
    );
    await page.goto(url);
    await wait(page);
    if (email) {
      if (!(await page.locator('.sign[data-mode=login]').count())) await page.click('text=I already have an account');
      await page.fill('#d-email', email);
      await page.fill('#d-pass', PASSWORD);
      await page.click('.sign .primary');
      await wait(page, 1500);
    }
    return page;
  };
  // Lets a page ask the server for news, as it does when somebody comes back to it.
  const poke = async page => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await wait(page);
  };
  // the race office's page publishes the season, so it is opened first
  const office = await tab(1250, 'office@example.org');
  await office.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(office, 1500);
  const owner = await tab(390, 'alex@example.com');
  await owner.click('.cards [data-dialog=crew]');
  assert(!/for which you pay/.test(await owner.innerText('#dlg-body')));
  const samRow = owner.locator('.crew li', { hasText: 'Sam Crew' });
  const nameManager = samRow.locator('text=Make crew manager');
  assert.equal(await owner.locator('[data-dialog=crewmanager]').count(), 2);
  await owner.screenshot({ path: '/tmp/m0.png' });
  await owner.setViewportSize({ width: 1000, height: 850 });
  await owner.screenshot({ path: '/tmp/m0w.png' });
  await owner.setViewportSize({ width: 390, height: 844 });
  await nameManager.click();
  assert.match(
    await owner.innerText('#dlg'),
    /Make Sam Crew crew manager\?[^]*enter it in more races, for which you pay/,
  );
  await owner.screenshot({ path: '/tmp/m0b.png' });
  await owner.click('#dlg-foot >> text=Cancel');
  assert.equal(managers(), '', 'nothing happened yet, and the crew is there again');
  await nameManager.click();
  await owner.click('#dlg-save');
  await wait(owner);
  assert(/Crew manager/.test(await samRow.innerText()) && /End crew manager/.test(await samRow.innerText()));
  await owner.screenshot({ path: '/tmp/m1.png' });
  await owner.keyboard.press('Escape');
  assert(/Crew manager: Sam Crew/.test(await owner.innerText('.cards')));
  assert.equal(managers(), `${alexId}~b1`);
  ok('the owner makes somebody crew manager, and sees who it is');

  const page = await tab(390, 'sam@example.com'),
    main = () => page.innerText('main');
  assert(/Boat you manage/i.test(await main()) && /Alex Test has made you crew manager/.test(await main()));
  await page.screenshot({ path: '/tmp/m2.png', fullPage: true });
  // enter races: the fee is shown, and it has to be ticked
  await page.click('[data-dialog=manageenter]');
  assert.deepEqual(await page.locator('#dlg [name=races]').evaluateAll(ticks => ticks.map(tick => tick.value)), [
    'r2',
    'r3',
    'r4',
  ]);
  await page.click('#dlg-save');
  assert(/at least one race/.test(await page.innerText('#dlg-err')));
  await page.check('#dlg [value=r2]');
  const oneMore = await page.innerText('#d-total');
  await page.check('#dlg [value=r3]');
  const twoMore = await page.innerText('#d-total');
  // two races before (300), one more (450), and the block entry fee is the most a season costs (500)
  assert(/150.*450/.test(oneMore) && /200.*500/.test(twoMore), `${oneMore} | ${twoMore}`);
  await page.screenshot({ path: '/tmp/m3.png' });
  await page.click('#dlg-save');
  assert(/owner knows the fee is due/.test(await page.innerText('#dlg-err')));
  await page.check('#d-agree-on');
  await page.click('#dlg-save');
  await wait(page, 1500);
  assert.equal(await page.locator('#dlg[open]').count(), 0);
  assert(/Entered by Sam Crew/.test(await main()));
  await poke(owner);
  assert(/Entered by Sam Crew, your crew manager/.test(await owner.innerText('main')));
  const fee = (await alex('all&since=0')).j.fees.fees['2027_b1'];
  assert(twoMore.includes(String(fee.due)), `${twoMore}, but the server says ${fee.due}`);
  ok('the crew manager enters races after seeing the fee, and the owner sees who did and owes it');
  // going to start, crew list and Person In Charge, certificate
  const raceBox = page.locator('.managed', { hasText: 'R2' });
  await raceBox.locator('[data-dialog=daystart]').click();
  await page.check('#dlg [value=yes]');
  await page.click('#dlg-save');
  await wait(page);
  await raceBox.locator('[data-dialog=crewlist]').click();
  assert(/Alex Test \(owner\)/.test(await page.innerText('#dlg-body')));
  await page.locator('#dlg label.check', { hasText: 'Alex Test' }).click();
  await page.locator('#dlg label.check', { hasText: 'Sam Crew' }).click();
  await page.locator('#dlg label.check', { hasText: 'Kim Young' }).click();
  await page.selectOption('#d-pic', { label: 'Kim Young' });
  await page.check('#d-agree-on');
  await page.screenshot({ path: '/tmp/m4.png' });
  await page.click('#dlg-save');
  await wait(page);
  await raceBox.locator('[data-dialog=managecert]').click();
  await page.check('#dlg [value=secondary]');
  await page.click('#dlg-save');
  await wait(page);
  const box = await raceBox.innerText();
  assert(/Starting/.test(box) && /Person In Charge\s*Kim Young/.test(box) && /Secondary/.test(box), box);
  await page.screenshot({ path: '/tmp/m5.png', fullPage: true });
  await poke(owner);
  const seen = await owner.locator('.entry', { hasText: 'R2' }).first().innerText();
  assert(/Starting/.test(seen) && /Secondary/.test(seen), seen);
  assert.deepEqual(
    (await mine()).entries.r2__b1.certs.map(cert => [cert.v, cert.by]),
    [['secondary', 'manager']],
  );
  ok('says whether the boat starts, confirms the crew list, names the Person In Charge and chooses the certificate');
  await page.click('.entry [data-dialog=crew]');
  assert.equal(await page.locator('[data-dialog=crewmanager], [data-act=nomanager]').count(), 0);
  assert.equal(await page.locator('#dlg .crew li', { hasText: 'Sam Crew' }).locator('[data-act=crewdrop]').count(), 0);
  await page.fill('#d-cname', 'Robin');
  await page.click('[data-act=crewinvite]');
  await wait(page);
  assert(/Send this link to Robin/.test(await page.innerText('#dlg-body')));
  const robinRow = page.locator('.crew li', { hasText: 'Robin' });
  await robinRow.locator('[data-act=crewdrop]').click();
  await robinRow.locator('[data-act=crewdrop]').click();
  await wait(page);
  assert(!/Robin/.test(await page.innerText('#dlg-body .crew')));
  await page.keyboard.press('Escape');
  ok('invites and removes crew');

  // ---------- The limits ----------
  assert.equal(await forAlex(sam, { do: 'enter', races: ['r4'] }), 400);
  assert.equal(await forAlex(sam, { do: 'enter', races: [], agree: true }), 400);
  for (const raceId of ['closed', 'hidden', 'off', 'none'])
    assert.equal(await forAlex(sam, { do: 'enter', races: ['r4', raceId], agree: true }), 400, raceId);
  assert(!(await mine()).entries.r4__b1, 'nothing is entered when one of the races is refused');
  assert.equal(await forAlex(sam, { do: 'cert', eid: 'closed__b1', v: 'secondary' }), 400);
  assert.equal(await forAlex(sam, { do: 'cert', eid: 'r2__b1', v: 'third' }), 400);
  for (const action of ['sign', 'finish', 'retire'])
    assert.equal((await sam('day', { do: action, owner: alexId, eid: 'r2__b1' })).s, 404, action);
  assert.equal((await kim('day', { do: 'start', owner: alexId, eid: 'r2__b1', v: 'yes' })).s, 200);
  assert.equal((await sam('crew', { do: 'manager', id: await crewId('Kim Young') })).s, 404);
  assert.notEqual((await sam('write', { path: 'portal/' + alexId, data: { boats: {} } })).s, 200);
  assert.notEqual((await sam('write', { path: `managers/${alexId}~b1`, data: { uid: samId } })).s, 200);
  assert.notEqual((await adm('write', { path: `managers/${alexId}~b1`, data: { uid: samId } })).s, 200);
  assert.notEqual((await sam('pay', { sid: '2027', bid: 'b1' })).s, 200);
  const known = JSON.stringify([await managedBy(sam), (await sam('all&since=0')).j]);
  assert(!/0101|0102|alex@example/.test(known), 'the owner’s contact details stay with the owner');
  assert(!('fees' in (await managedBy(sam))[0]));
  ok('cannot enter closed races, sign, declare a finish, pay, change the boat or see contact details');
  // an owner whose page is behind saves something else
  const behind = await mine();
  delete behind.entries.r3__b1;
  behind.entries.r2__b1.by = 'Nobody';
  await alex('write', { path: 'portal/' + alexId, data: behind });
  assert.equal((await mine()).entries.r3__b1.by, 'Sam Crew');
  assert.equal((await mine()).entries.r2__b1.by, 'Sam Crew');
  // the owner is told by email, and the crew manager is not
  const confirmations = fs
    .readFileSync(MAIL, 'utf8')
    .split(/^To: /m)
    .filter(mail => mail.includes('This is what we have for') && mail.includes('Sam Crew entered the boat for you'));
  assert(confirmations.length > 0 && confirmations.every(mail => mail.startsWith('alex@example.com')));
  ok('an owner’s save does not lose or rename what the crew manager entered');

  // ---------- The race office ----------
  await poke(office);
  await office.click('text=Accept all');
  await wait(office, 2500);
  await office.evaluate(() => (location.hash = '#admin-crew'));
  await wait(office);
  await office.selectOption('#crace', 'r2');
  await wait(office, 300);
  await office.click('main [data-dialog=crewoffice]');
  await wait(office);
  await office.click('#dlg summary');
  const dialog = await office.innerText('#dlg-body');
  assert(/Crew manager: Sam Crew/.test(dialog) && /Sam Crew \(crew manager\)/.test(dialog), dialog);
  await office.keyboard.press('Escape');
  await wait(office, 300); // the closing dialog empties itself just after
  await office.evaluate(() => {
    const entry = list('entries').find(entry => entry.raceId === 'r2');
    openDlg('entry', { id: entry.id });
  });
  assert(/Entered by Sam Crew, crew manager/.test(await office.innerText('#dlg-body')));
  await office.screenshot({ path: '/tmp/m6.png' });
  ok('the race office sees who manages the boat and who entered it');
  await poke(page);
  assert(/Accepted/.test(await raceBox.innerText()), await raceBox.innerText());

  // ---------- The end of it ----------
  await alex('crew', { do: 'manager', id: await crewId('Kim Young') });
  await refused(sam);
  assert.deepEqual(await managedBy(sam), []);
  assert.equal((await managedBy(kim)).length, 1);
  await poke(page);
  assert(!/you manage/i.test(await main()));
  ok('naming somebody else ends it for the one before, at once');
  assert.equal(await forAlex(kim, { do: 'nomanager' }), 200);
  assert.deepEqual(await managedBy(kim), []);
  await alex('crew', { do: 'manager', id: await crewId('Kim Young') });
  assert.equal((await alex('crew', { do: 'nomanager', bid: 'b1' })).s, 200);
  assert.equal(managers(), '');
  await alex('crew', { do: 'manager', id: await crewId('Kim Young') });
  // somebody drops out: the owner and the crew manager are both emailed, about the race and who was in charge
  const newMail = async work => {
      const before = fs.readFileSync(MAIL, 'utf8').length,
        reply = await work();
      assert.equal(reply.s, 200);
      return { told: reply.j.told, mail: fs.readFileSync(MAIL, 'utf8').slice(before) };
    },
    samInCrew = await crewId('Sam Crew');
  assert.equal((await alex('crew', { do: 'list', eid: 'r1__b1', people: ['me', samInCrew], pic: samInCrew })).s, 200);
  let sent = await newMail(() => sam('crew', { do: 'off', id: samInCrew, eid: 'r1__b1' }));
  assert.equal(sent.told, true);
  assert(/To: alex@/.test(sent.mail) && /To: kim@/.test(sent.mail) && !/To: sam@/.test(sent.mail));
  assert.equal(sent.mail.match(/Sam Crew has said they are not sailing/g).length, 2);
  assert(/Person In Charge, so choose somebody else/.test(sent.mail) && /confirm it again/.test(sent.mail));
  fs.writeFileSync('/tmp/dropout-mail.txt', sent.mail);
  sent = await newMail(() => sam('crew', { do: 'off', id: samInCrew, eid: 'r1__b1' }));
  assert(!sent.told && !sent.mail, 'nothing more after a second press');
  assert.deepEqual((await alex('crew')).j.lists.r1__b1.off, ['Sam Crew']);
  // drafts: nobody but the owner and the crew manager knows, until the crew are emailed
  const saveList = (what, people, mail) => () =>
      alex('crew', { do: what, eid: 'r1__b1', people, pic: people.at(-1), mail }),
    samsRaces = async () => (await sam('crew')).j.aboard[0].races.filter(race => race.eid === 'r1__b1'),
    drafts = async () => (await alex('crew')).j.drafts;
  assert.equal(await forAlex(max, { do: 'draft', eid: 'r1__b1', people: ['me'] }), 404);
  sent = await newMail(saveList('draft', ['me', samInCrew], false));
  assert(!sent.mail);
  assert.deepEqual(await samsRaces(), []);
  assert.equal((await managedBy(kim))[0].entries.r1__b1.draft.people.length, 2);
  assert.equal((await alex('crew')).j.lists.r1__b1.people.length, 1, 'the list itself is as it was');
  assert(!/crewdrafts/.test(JSON.stringify((await adm('sync&since=0')).j)), 'the race office does not get drafts');
  sent = await newMail(saveList('draft', ['me', samInCrew], true));
  assert(
    /To: sam@/.test(sent.mail) &&
      /This is provisional/.test(sent.mail) &&
      /You are the Person In Charge/.test(sent.mail),
  );
  fs.writeFileSync('/tmp/draft-mail.txt', sent.mail);
  assert.deepEqual(await samsRaces(), [{ eid: 'r1__b1', raceId: 'r1', draft: true, pic: true }]);
  assert.equal((await sam('day', { do: 'start', owner: alexId, eid: 'r1__b1', v: 'yes' })).s, 404);
  sent = await newMail(saveList('draft', ['me', samInCrew], true));
  assert(!sent.mail, 'told once');
  ok('a draft crew list, which the crew see once they are emailed, and which gives no rights');
  sent = await newMail(() => sam('crew', { do: 'off', id: samInCrew, eid: 'r1__b1' }));
  assert(sent.told && /To: kim@/.test(sent.mail) && /\(draft\)/.test(sent.mail));
  assert.deepEqual((await drafts()).r1__b1.off, ['Sam Crew']);
  assert.deepEqual(await samsRaces(), []);
  await newMail(saveList('draft', ['me', samInCrew], true));
  sent = await newMail(saveList('draft', ['me'], true));
  assert(/no longer down to sail/.test(sent.mail));
  await newMail(saveList('draft', ['me', samInCrew], true));
  sent = await newMail(saveList('list', ['me', samInCrew], true));
  assert(/You are in the crew/.test(sent.mail) && /has confirmed the crew list/.test(sent.mail));
  assert.equal(sent.mail.match(/^To: /gm).length, 1);
  fs.appendFileSync('/tmp/draft-mail.txt', sent.mail);
  assert.equal(JSON.stringify(await drafts()), '{}');
  sent = await newMail(saveList('list', ['me', samInCrew], true));
  assert(!sent.mail, 'a list confirmed again emails nobody');
  sent = await newMail(saveList('list', ['me'], true));
  assert(/To: sam@/.test(sent.mail) && /Not in the crew/.test(sent.mail));
  fs.appendFileSync('/tmp/draft-mail.txt', sent.mail);
  sent = await newMail(saveList('list', ['me', samInCrew], false));
  assert(!sent.mail, 'and nobody without the tick');
  ok('confirming emails those it changes something for, when that is ticked');
  await invite(alex, 'Lou');
  sent = await newMail(async () => alex('crew', { do: 'leave', id: await crewId('Lou') }));
  assert(!sent.told && !sent.mail, 'nothing when the owner takes somebody out');
  sent = await newMail(async () => kim('crew', { do: 'leave', id: await crewId('Kim Young') }));
  assert(sent.told && /To: alex@/.test(sent.mail) && !/To: kim@/.test(sent.mail));
  assert(/Kim Young has left the crew/.test(sent.mail) && /R2 Test race/.test(sent.mail));
  ok('the owner and the crew manager are emailed when somebody drops out or leaves');
  assert.equal(managers(), '');
  ok('it ends when either of them says so, and when the person leaves the crew');
  await alex('crew', { do: 'manager', id: await crewId('Sam Crew') });
  assert.equal((await adm('manage', { id: samId, do: 'delete' })).s, 200);
  assert.equal(managers(), '');
  await invite(alex, 'Kim', kim);
  await alex('crew', { do: 'manager', id: await crewId('Kim Young') });
  await saveList('draft', ['me'], false)();
  const draftRows = () => +sql("SELECT COUNT(*) FROM racedesk_docs WHERE col='crewdrafts' AND gone=0");
  assert.equal(draftRows(), 1);
  assert.equal((await adm('manage', { id: alexId, do: 'delete' })).s, 200);
  assert.equal(draftRows(), 0);
  assert.equal(managers(), '');
  assert.deepEqual(await managedBy(kim), []);
  ok('and when either account is deleted');
  for (const narrow of [owner, page])
    assert.equal(await narrow.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  console.log(
    'page errors',
    errs,
    fs
      .readFileSync('/tmp/php.log', 'utf8')
      .split('\n')
      .filter(line => /race desk:|PHP (Warn|Fatal|Notice|Depr)/.test(line))
      .slice(0, 5),
  );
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
