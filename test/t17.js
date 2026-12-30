/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Taking a boat out of an owner's account on the self-hosted version: removing one that was never entered, and hiding
// one that was. Then a boat is sold, and its new owner enters it from their own account. Needs the same test database as t3.js.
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

// Alex has three boats: b1 Kittiwake, which races, b2 Selkie, which never did, and b3 Puffin, whose only entry still waits
// to be accepted. Sam is in the crew of b1 and b2 and is their crew manager. The steps follow each other: each works on
// what the ones before it left.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client(),
    alex = client(),
    sam = client();
  await adm('setup', { key: 'a long set-up phrase', name: 'Office One', email: 'office@example.org', pass: PASSWORD });
  // Makes an account and gives its id.
  const join = async (client, name, email) => {
    await client('register', { name, email, pass: PASSWORD });
    assert.equal((await client('verify', { token: mailLink('verify').split('=')[1] })).s, 200);
    return (await client('me')).j.id;
  };
  const alexId = await join(alex, 'Alex Test', 'alex@example.com');
  await join(sam, 'Sam Crew', 'sam@example.com');

  // ---------- The season, the boats and their crew ----------
  const season = (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'seasons' && doc[1] === '2027')[2],
    setSeason = changes => adm('write', { path: 'seasons/2027', data: { ...season, status: 'open', ...changes } });
  await setSeason({ auto: 'now' });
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
  const boat = (name, sail) => ({ name, sail, design: 'J/109', cls: 'IRC', tcc: 1.012, tcc2: null }),
    entry = (raceId, bid) => ({ raceId, bid, skipper: 'Alex Test', certs: [], withdrawn: false }),
    profile = {
      name: 'Alex Test',
      email: 'alex@example.com',
      mobile: '+353 555 0101',
      shoreName: 'Pat',
      shorePhone: '+353 555 0102',
      age: 'over',
      dob: '',
    };
  // What Alex's page would send: everything it has. Later steps send it again, as a page left open would.
  const sent = {
    profile,
    boats: { b1: boat('Kittiwake', 'IRL 1234'), b2: boat('Selkie', 'IRL 2345') },
    entries: { r1__b1: entry('r1', 'b1') },
    cats: { '2027_b1': 'single', '2027_b2': 'block' },
  };
  const send = (data = sent) => alex('write', { path: 'portal/' + alexId, data });
  await send();
  await setSeason({ auto: 'off' });
  await send({
    ...sent,
    boats: { ...sent.boats, b3: boat('Puffin', 'IRL 3456') },
    entries: { r2__b3: entry('r2', 'b3') },
  });
  // Sam joins the crew of a boat and becomes its crew manager.
  const nameSam = async bid => {
    const invited = await alex('crew', { do: 'invite', bid, name: 'Sam', email: '' });
    await sam('crew', { do: 'join', token: invited.j.link.split('=')[1] });
    const id = (await alex('crew')).j.boats[bid].find(person => person.joined).id;
    assert.equal((await alex('crew', { do: 'manager', id })).s, 200);
  };
  await nameSam('b1');
  await nameSam('b2');
  // mine: Alex's record as their page gets it. boat: asks for something to be done with a boat, and gives the answer.
  const docs = async client => (await client('sync&since=0')).j.docs.filter(doc => doc[2]),
    mine = async () => (await docs(alex)).find(doc => doc[0] === 'portal')[2],
    boatDo = (client, what, bid) => client('boat', { do: what, bid }),
    managed = async () => (await sam('managed')).j.map(boat => boat.bid),
    onFile = async () => (await docs(adm)).filter(doc => doc[0] === 'boats').map(doc => doc[2].name);

  // ---------- Removing ----------
  assert.equal((await boatDo(sam, 'remove', 'b2')).s, 404);
  assert.equal((await boatDo(alex, 'burn', 'b2')).s, 400);
  assert.equal((await client()('boat', { do: 'remove', bid: 'b2' })).s, 401);
  ok('only the owner can do anything with a boat');
  for (const bid of ['b1', 'b3']) {
    const reply = await boatDo(alex, 'remove', bid);
    assert.equal(reply.s, 400);
    assert.match(JSON.stringify(reply.j), /raced[^]*hide it instead/);
  }
  assert.deepEqual(Object.keys((await mine()).boats).sort(), ['b1', 'b2', 'b3']);
  ok('a boat with an entry stays, also when the entry still waits to be accepted');
  // The race office has Selkie on file, and an entry for it that Alex did not send.
  await adm('write', {
    path: 'boats/office2',
    data: { ...boat('Selkie', 'IRL 2345'), portal: { uid: alexId, bid: 'b2' } },
  });
  await adm('write', {
    path: 'entries/old__office2',
    data: { raceId: 'old', seasonId: '2027', boatId: 'office2', cls: 'IRC', status: 'accepted', src: 'results' },
  });
  assert.equal((await boatDo(alex, 'remove', 'b2')).s, 400);
  await adm('write', { path: 'entries/old__office2', delete: true });
  await adm('write', { path: 'accounts/2027__office2', data: { cat: 'block', payments: [{ amt: 10, date: day(0) }] } });
  assert.equal((await boatDo(alex, 'remove', 'b2')).s, 400);
  sql("DELETE FROM racedesk_docs WHERE col='accounts' AND id='2027__office2'"); // no page can: payments stay
  ok('so does one in old results, or with a payment');
  assert((await onFile()).includes('Selkie'));
  assert.equal((await boatDo(alex, 'remove', 'b2')).s, 200);
  let now = await mine();
  assert.deepEqual(Object.keys(now.boats).sort(), ['b1', 'b3']);
  assert.deepEqual(now.cats, { '2027_b1': 'single' });
  assert(!(await onFile()).includes('Selkie'));
  assert.deepEqual(await managed(), ['b1']);
  assert.equal(sql("SELECT COUNT(*) FROM racedesk_crew WHERE bid='b2'").trim(), '0');
  assert.equal((await boatDo(alex, 'remove', 'b2')).s, 404);
  ok('a boat that was never entered goes, with its crew and the race office copy');
  await send({ ...sent, entries: { ...sent.entries, r2__b2: entry('r2', 'b2') } });
  now = await mine();
  assert(!now.boats.b2 && !now.entries.r2__b2 && !now.cats['2027_b2']);
  ok('a page that was still open does not bring it back');
  await send({ ...sent, removed: {}, hidden: { b1: 1 } });
  now = await mine();
  assert(now.removed.b2 > 0 && !now.hidden?.b1);
  ok('and a page cannot change what is hidden or removed by saving');

  // ---------- Hiding ----------
  assert.match(JSON.stringify((await boatDo(alex, 'hide', 'b1')).j), /not started yet/);
  await race('r2', 20, { status: 'cancelled' });
  assert.equal((await boatDo(alex, 'hide', 'b3')).s, 200);
  assert.equal((await boatDo(alex, 'show', 'b3')).s, 200);
  await race('r2', 20);
  ok('a boat with a race ahead cannot be hidden, unless the race is cancelled');
  assert.equal((await alex('day', { do: 'start', owner: alexId, eid: 'r1__b1', v: 'no' })).s, 200);
  assert.equal((await boatDo(alex, 'hide', 'b1')).s, 200);
  assert.equal((await boatDo(alex, 'show', 'b1')).s, 200);
  await alex('day', { do: 'start', owner: alexId, eid: 'r1__b1', v: 'yes' });
  await race('r1', -1);
  assert.equal((await boatDo(alex, 'hide', 'b1')).s, 200);
  now = await mine();
  assert(now.hidden.b1 > 0 && now.boats.b1 && now.entries.r1__b1);
  assert((await onFile()).includes('Kittiwake'));
  assert((await docs(adm)).some(doc => doc[0] === 'entries' && doc[2].portal?.eid === 'r1__b1'));
  assert.equal(Object.values((await alex('fees')).j.fees).find(fee => fee.bid === 'b1').boat, 'Kittiwake');
  ok('a boat that is not starting or has raced can, and its entry and fee stay');
  assert.deepEqual(await managed(), []);
  assert.equal((await sam('crew', { do: 'enter', owner: alexId, bid: 'b1', races: ['r2'], agree: true })).s, 400);
  assert.equal((await boatDo(alex, 'show', 'b1')).s, 200);
  assert.deepEqual(await managed(), ['b1']);
  ok('its crew manager cannot enter it, until it is shown again');
  await boatDo(alex, 'hide', 'b1');
  await send({ ...sent, entries: { ...sent.entries, r2__b1: entry('r2', 'b1') } });
  assert(!(await mine()).hidden.b1);
  ok('a hidden boat shows again when an open page enters it in another race');

  // ---------- On the pages ----------
  await race('r2', -1);
  await send({ ...sent, boats: { ...sent.boats, b4: boat('Tern', 'IRL 4567') } });
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [],
    page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  page.on('pageerror', error => errs.push(error.message));
  await page.goto(BASE + '/#enter');
  await wait(page);
  if (!(await page.locator('.sign[data-mode=login]').count())) await page.click('text=I already have an account');
  await page.fill('#d-email', 'alex@example.com');
  await page.fill('#d-pass', PASSWORD);
  await page.click('.sign .primary');
  await wait(page, 1500);
  const boats = page.locator('.cards article').nth(1);
  // Opens "Edit boat" for a boat and presses the button that takes it away.
  const takeAway = async (name, button) => {
    await page
      .locator('.cards article:nth-of-type(2) p', { hasText: name })
      .locator('+ .act button', { hasText: 'Edit boat' })
      .click();
    await page.click(`#dlg-foot >> text=${button}`);
    await wait(page, 300);
    await page.screenshot({ path: `/tmp/boat-${button.split(' ')[0]}.png` });
    await page.click('#dlg-save');
    await wait(page, 1500);
  };
  await takeAway('Tern', 'Remove boat');
  assert(!(await boats.innerText()).includes('Tern'));
  assert.equal(await page.locator('#dlg[open]').count(), 0);
  ok('an owner removes a boat on a phone');
  await takeAway('Kittiwake', 'Hide boat');
  assert.match(await boats.innerText(), /Hidden[^]*Kittiwake IRL 1234/);
  assert.equal(await page.locator('.cards article:nth-of-type(2) .act', { hasText: 'Edit boat' }).count(), 1);
  const line = await page.locator('.stowed').evaluate(element => ({
    letters: parseFloat(getComputedStyle(element).fontSize),
    button: element.querySelector('button').getBoundingClientRect().height,
  }));
  assert(line.letters <= 13 && line.button >= 40, 'small print, with a button that can be pressed');
  await page.screenshot({ path: '/tmp/boat-hidden.png', fullPage: true });
  await page.click('text=Show again');
  await wait(page, 1500);
  assert.equal(await page.locator('.cards article:nth-of-type(2) .act', { hasText: 'Edit boat' }).count(), 2);
  ok('hides one, and shows it again');
  // The race office has old results for this boat, which the owner's page does not know of: the page offers to hide the boat instead.
  await send({ ...sent, boats: { ...sent.boats, b5: boat('Gannet', 'IRL 5678') } });
  await page.reload();
  await wait(page, 1500);
  await adm('write', {
    path: 'boats/office5',
    data: { ...boat('Gannet', 'IRL 5678'), portal: { uid: alexId, bid: 'b5' } },
  });
  await adm('write', {
    path: 'entries/old__office5',
    data: { raceId: 'old', seasonId: '2027', boatId: 'office5', cls: 'IRC', status: 'accepted', src: 'results' },
  });
  await takeAway('Gannet', 'Remove boat');
  assert.match(await page.locator('#dlg').innerText(), /Hide Gannet\?[^]*hide it instead/);
  await page.click('#dlg-save');
  await wait(page, 1500);
  assert.match(await boats.innerText(), /Hidden[^]*Gannet/);
  ok('and is offered to hide a boat that the race office has results for');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);

  // ---------- Sold ----------
  // Alex sells Kittiwake, which raced in r1 and r2 on a block entry, and Kim enters her in r3. The season accepts entries by itself.
  const kim = client(),
    kimId = await join(kim, 'Kim New', 'kim@example.com'),
    feeOf = async (client, bid) => Object.values((await client('fees')).j.fees).find(fee => fee.bid === bid),
    entriesOf = async uid =>
      (await docs(adm)).filter(doc => doc[0] === 'entries' && doc[2].portal?.uid === uid).map(doc => doc[2].raceId);
  await send({
    ...sent,
    boats: { ...sent.boats, b5: boat('Gannet', 'IRL 5678') },
    cats: { ...sent.cats, '2027_b1': 'block' },
  });
  await race('r3', 10);
  await race('r4', 15);
  await setSeason({ auto: 'now', fees: { coastal: 25, offshore: 50, block: 200, sponsor: 0 } });
  assert.equal((await boatDo(alex, 'hide', 'b1')).s, 200);
  const before = [await feeOf(alex, 'b1'), await entriesOf(alexId)];
  assert.equal(before[0].due, 200);
  const kims = {
    profile: { ...profile, name: 'Kim New', email: 'kim@example.com' },
    boats: { k1: boat('Kittiwake', 'irl1234') },
    entries: { r3__k1: { ...entry('r3', 'k1'), skipper: 'Kim New' } },
    cats: { '2027_k1': 'single' },
  };
  await kim('write', { path: 'portal/' + kimId, data: kims });
  assert.deepEqual(await entriesOf(kimId), []);
  ok('the first entry of a boat with a sail number from another account waits');
  const officeContext = await browser.newContext({ viewport: { width: 390, height: 850 } }),
    office = await officeContext.newPage();
  office.on('pageerror', error => errs.push(error.message));
  await office.goto(BASE + '/#enter');
  await wait(office);
  if (!(await office.locator('.sign[data-mode=login]').count())) await office.click('text=I already have an account');
  await office.fill('#d-email', 'office@example.org');
  await office.fill('#d-pass', PASSWORD);
  await office.click('.sign .primary');
  await wait(office, 1500);
  await office.goto(BASE + '/#admin-inbox');
  await wait(office);
  const row = office.locator('.inbox li', { hasText: 'New boat: Kittiwake' });
  assert.match(
    await row.innerText(),
    /Same sail number as a boat in another account: Kittiwake, Alex Test\. That owner has hidden it\. Has it been sold\?/,
  );
  assert.equal(await office.locator('text=Same sail number').count(), 1);
  assert.equal(await office.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await row.screenshot({ path: '/tmp/boat-sold.png' });
  ok('the race office sees whose boat has the same sail number');
  await row.locator('text=Accept').click();
  await wait(office, 1500);
  await office.locator('.inbox li', { hasText: 'Owner Kim New' }).locator('text=Accept').click();
  await wait(office, 1500);
  assert.deepEqual(await entriesOf(kimId), ['r3']);
  assert.deepEqual([await feeOf(alex, 'b1'), await entriesOf(alexId)], before);
  assert.equal((await feeOf(kim, 'k1')).due, 50);
  assert.equal((await onFile()).filter(name => name === 'Kittiwake').length, 2);
  assert(!JSON.stringify(await docs(kim)).includes('alex@example.com'));
  assert.equal((await kim('fees')).j.fees && Object.keys((await kim('fees')).j.fees).length, 1);
  ok('the entries and fees stay with the old owner, and the new one starts with their own');
  kims.entries.r4__k1 = { ...entry('r4', 'k1'), skipper: 'Kim New' };
  await kim('write', { path: 'portal/' + kimId, data: kims });
  assert.deepEqual((await entriesOf(kimId)).sort(), ['r3', 'r4']);
  ok('the next entry is accepted by itself');
  // The results name a boat by sail number only: in r3 it is Kim's, in r1 it was Alex's.
  await wait(office, 1500);
  const warned = await office.evaluate(() => {
    const table = { title: 'IRC', cols: ['Boat', 'SailNo', 'Place'], rows: [{ c: ['Kittiwake', 'IRL1234', '1'] }] };
    return ['r1', 'r3'].map(raceId =>
      Admin.warnings({
        boats: [{ key: 'IRL1234', sail: 'IRL1234', to: Admin.findBoat('IRL1234').id }],
        races: [{ raceId, label: raceId, tables: [table] }],
      }).map(warning => warning.join(' ')),
    );
  });
  assert.deepEqual(warned, [[], []]);
  ok('results of either owner are not taken for a boat without an entry');
  await office.goto(BASE + '/#admin-boats');
  await wait(office);
  for (const index of [0, 1]) {
    await office.locator('#t-boats button', { hasText: 'Kittiwake' }).nth(index).click();
    await office.fill('#d-colour', 'Blue');
    await office.click('#dlg-save');
    await wait(office, 1500);
    assert.equal(await office.locator('#dlg[open]').count(), 0);
  }
  ok('and the race office can still change both boats');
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
