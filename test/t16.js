/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Two people at work at once, or one old page: nothing that somebody else recorded may be lost, counted twice or opened
// again by it. Payments, the safety list, deleting a race, the certificate, ratings and deadlines. Needs the same test
// database as t3.js. fakepaypal.php stands in for PayPal.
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
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${BASE}','mail_from'=>'racing@example.org',${Lists.CONFIG},'setup_key'=>'a long set-up phrase','paypal'=>['mode'=>'sandbox','client_id'=>'id','secret'=>'secret','api'=>'http://localhost:8098']];`,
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
fs.rmSync('/tmp/fakepp.json', { force: true });

// The stand-in for PayPal, and a way to talk to it.
const pps = spawn('php', ['-S', 'localhost:8098', __dirname + '/fakepaypal.php'], { detached: true, stdio: 'ignore' }),
  paypal = async (page, body) =>
    (await fetch('http://localhost:8098' + page, body && { method: 'POST', body: JSON.stringify(body) })).json();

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
// Borealis is on the list only with another country's letters, and her own full number belongs to another boat.
Lists.start({
  irc: [
    ...Lists.SEABHAC,
    ['OTHER BOAT', 'IRL1202', 1.012, 0.99, 'C-300'],
    ['BOREALIS', 'GBR1202', 1.082, 1.07, 'C-400'],
  ],
});

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client(),
    alex = client(),
    sam = client(),
    ben = client();
  await adm('setup', { key: 'a long set-up phrase', name: 'Office One', email: 'office@example.org', pass: PASSWORD });
  // Makes an account and gives its id.
  const join = async (person, name, email) => {
    await person('register', { name, email, pass: PASSWORD });
    assert.equal((await person('verify', { token: mailLink('verify').split('=')[1] })).s, 200);
    return (await person('me')).j.id;
  };
  const alexId = await join(alex, 'Alex Test', 'alex@example.com'),
    benId = await join(ben, 'Ben Test', 'ben@example.com');
  await join(sam, 'Sam Crew', 'sam@example.com');

  // ---------- The season, five races of 10 each, and two boats ----------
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
  await race('soon', 5);
  await race('unused', 30);
  // An owner's record with one boat, entered in these races.
  const portal = (name, boat, races) => ({
    profile: { name, email: 'x@example.com', mobile: '+353 555 0101', shoreName: 'Pat', shorePhone: '1', age: 'over' },
    boats: { b1: { design: 'J/109', cls: 'IRC', ...boat } },
    entries: Object.fromEntries(
      races.map(raceId => [raceId + '__b1', { raceId, bid: 'b1', skipper: name, certs: [], withdrawn: false }]),
    ),
  });
  const alexSends = races =>
      alex('write', {
        path: 'portal/' + alexId,
        data: portal('Alex Test', { name: 'Séabhac', sail: 'IRL 9999' }, races),
      }),
    alexEntry = async () => (await record('portal', alexId)).entries.r1__b1;
  assert.equal((await alexSends(['r1'])).s, 200);

  // ---------- PayPal: two orders open for the same fees ----------
  const fee = async () => (await alex('fees')).j.fees['2027_b1'],
    order = async () => (await alex('pay', { sid: '2027', bid: 'b1' })).j.go.split('=')[1],
    approve = id => fetch('http://localhost:8098/approve?token=' + id, { redirect: 'manual' }),
    settle = id => alex('paid', { order: id }),
    collected = async () => (await paypal('/dump')).caps;
  {
    const orders = [await order(), await order()];
    for (const id of orders) await approve(id);
    const replies = await Promise.all(orders.map(settle));
    assert.deepEqual(replies.map(reply => reply.s).sort(), [200, 409]);
    assert.deepEqual([await collected(), (await fee()).paid], [1, 10]);
    ok('two orders for the same fees, approved in two windows at the same moment, are collected once');
  }
  {
    await alexSends(['r1', 'r2']);
    const [first, second] = [await order(), await order()];
    for (const id of [first, second]) await approve(id);
    await paypal('/set', { mode: 'lost' }); // the money is taken, but the answer never comes, and then PayPal is down
    assert.equal((await settle(first)).s, 502);
    assert.equal((await settle(second)).s, 502, 'nothing more is collected while the first is in doubt');
    assert.equal(await collected(), 2);
    await paypal('/set', { mode: '' });
    assert.equal((await settle(second)).s, 409);
    assert.deepEqual([await collected(), (await fee()).paid], [2, 20], 'and asking about the second settled the first');
    ok('nor is a second order collected while nobody knows how the first one ended');
  }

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
    open = async (page, name, args) => {
      await page.evaluate(([name, args]) => openDlg(name, args), [name, args]);
      await wait(page, 300);
    },
    // Presses the dialog's own button and waits for the server.
    press = async page => {
      await page.click('#dlg button.primary');
      await wait(page, 1800);
    },
    // Has the page ask the server for news.
    poke = async page => {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await wait(page, 1500);
    };
  const office = await tab('office@example.org'),
    colleague = await tab('office@example.org');
  await goTo(office, 'admin-inbox');
  await office.click('text=Accept all');
  await wait(office, 2500);
  const boatId = (await records()).find(doc => doc[0] === 'boats' && doc[2].portal?.uid === alexId)[1],
    entryId = 'r1__' + boatId,
    accountId = '2027__' + boatId;

  // ---------- Payments recorded by hand ----------
  await poke(colleague);
  const recorded = async () => (await record('accounts', accountId)).payments.map(payment => payment.amt);
  for (const [page, amount] of [
    [office, '3'],
    [colleague, '4'],
  ]) {
    await open(page, 'account', { sid: '2027', bid: boatId });
    await page.fill('#d-amt', amount);
  }
  await press(office);
  await press(colleague);
  assert.deepEqual(await recorded(), [3, 4]);
  ok('two people record a payment for the same boat at once, and both stay');
  {
    const account = await record('accounts', accountId),
      again = { ...account, payments: [account.payments[1]] };
    assert.equal((await save('accounts/' + accountId, again)).s, 200);
    assert.deepEqual(
      await recorded(),
      [3, 4],
      'the same payment sent again is not a new one, and none can be left out',
    );
    const changed = { ...account, payments: [{ ...account.payments[0], amt: 300 }] };
    await save('accounts/' + accountId, changed);
    assert.deepEqual(await recorded(), [3, 4], 'nor can an amount be changed');
    // a page from before payments had an id
    const old = { amt: 5, method: 'Cash' };
    for (const payments of [[old], [old], [old, old]]) await save('accounts/' + accountId, { ...account, payments });
    assert.deepEqual(await recorded(), [3, 4, 5, 5]);
    assert.equal((await adm('write', { path: 'accounts/' + accountId, delete: true })).s, 409);
    ok('a payment on file cannot be removed, changed or recorded twice');
  }
  assert.equal((await save('seasons/2027', { ...season, currency: 'GBP' })).s, 409);
  await poke(office);
  await open(office, 'season', { id: '2027' });
  assert.deepEqual(await office.locator('#d-currency option').allInnerTexts(), ['EUR']);
  assert.match(await office.innerText('#dlg'), /payments have been recorded/);
  await office.keyboard.press('Escape');
  ok('the currency is fixed once somebody has paid');

  // ---------- A boat that nobody has accepted yet ----------
  await ben('write', {
    path: 'portal/' + benId,
    data: portal('Ben Test', { name: 'Borealis', sail: 'IRL 1202' }, ['r1']),
  });
  assert.equal((await ben('crew', { do: 'list', eid: 'r1__b1', people: ['me'], pic: 'me' })).s, 200);
  const safety = async () => (await adm('safety&race=r1')).j.boats;
  assert.deepEqual(
    (await safety()).map(boat => [boat.boat, boat.waiting, boat.list, boat.people.length]),
    [
      ['Séabhac', false, 'none', 0],
      ['Borealis', true, 'confirmed', 1],
    ],
  );
  await poke(office);
  await goTo(office, 'admin-day-r1');
  assert.match(await office.innerText('main'), /1 boat still waits to be accepted/);
  await goTo(office, 'admin-safety-r1');
  await wait(office);
  assert.match(
    await office.innerText('main'),
    /1 boat has not been accepted[^]*Séabhac[^]*Borealis[^]*NOT ACCEPTED YET/,
  );
  await office.screenshot({ path: '/tmp/safety.png', fullPage: true });
  ok('a boat that still waits under Submissions is on the safety list, with its crew, and marked');

  // ---------- Deleting a race ----------
  const remove = id => adm('write', { path: 'races/' + id, delete: true });
  const deleteButtons = async id => {
    await open(office, 'race', { id });
    const count = await office.locator('#dlg [data-act=delrace]').count();
    await office.keyboard.press('Escape');
    return count;
  };
  await ben('write', {
    path: 'portal/' + benId,
    data: portal('Ben Test', { name: 'Borealis', sail: 'IRL 1202' }, ['r1', 'soon']),
  });
  await poke(office);
  assert.equal(await deleteButtons('soon'), 0, 'only an entry under Submissions');
  assert.equal(await deleteButtons('unused'), 1);
  const refusal = await remove('soon');
  assert.equal(refusal.s, 409);
  assert.match(refusal.j.text, /Cancelled/);
  assert(await record('races', 'soon'));
  assert.equal((await remove('unused')).s, 200);
  ok('a race that a boat has entered cannot be deleted, also when the entry still waits');

  // ---------- The certificate: a crew manager chooses while the owner's form is open ----------
  {
    const link = (await alex('crew', { do: 'invite', bid: 'b1', name: 'Sam Crew' })).j.link;
    assert.equal((await sam('crew', { do: 'join', token: link.split('invite=')[1] })).s, 200);
    const member = (await alex('crew')).j.boats.b1[0].id;
    assert.equal((await alex('crew', { do: 'manager', id: member })).s, 200);
    const choices = async () => (await alexEntry()).certs.map(choice => choice.v);
    const before = await record('portal', alexId),
      owner = await tab('alex@example.com', 390);
    await open(owner, 'mycert', { eid: 'r1__b1' });
    await owner.check('#d-v-secondary');
    assert.equal((await sam('crew', { do: 'cert', owner: alexId, eid: 'r1__b1', v: 'primary' })).s, 200);
    await press(owner);
    assert.deepEqual(await choices(), ['primary', 'secondary']);
    // the same from a page that never heard of the manager's choice, and once more, as after a lost answer
    await sam('crew', { do: 'cert', owner: alexId, eid: 'r1__b1', v: 'primary' });
    before.entries.r1__b1.certs = [{ v: 'secondary', at: Date.now() + 1000 }];
    await new Promise(resolve => setTimeout(resolve, 1200));
    for (let i = 0; i < 2; i++) assert.equal((await alex('write', { path: 'portal/' + alexId, data: before })).s, 200);
    assert.deepEqual(await choices(), ['primary', 'secondary', 'primary', 'secondary']);
    // but a page that only saves something else brings no old choice back
    await sam('crew', { do: 'cert', owner: alexId, eid: 'r1__b1', v: 'primary' });
    await alex('write', { path: 'portal/' + alexId, data: before });
    assert.equal((await choices()).at(-1), 'primary');
    ok("the owner's later choice of certificate counts, although the crew manager chose while the form was open");
  }

  // ---------- Default deadlines that would open passed ones again ----------
  // The race "soon" is in five days, so with seven days its deadlines passed two days ago.
  const deadlinesOf = async id => {
      const { entryBy, ratingBy } = await record('races', id);
      return [entryBy, ratingBy];
    },
    passed = day(-2) + 'T08:00',
    again = day(3) + 'T08:00';
  const giveTwoDays = async () => {
    await open(office, 'season', { id: '2027' });
    for (const key of ['entry', 'rating']) {
      await office.fill('#d-' + key, '2');
      await office.locator('#d-' + key).blur();
    }
  };
  // the page has to know first that a race was deleted above: a season is not saved together with a race that is gone
  await poke(office);
  await giveTwoDays();
  const questions = office.locator('#d-moves select');
  assert.equal(await questions.count(), 2, 'one for each deadline of the one race where it matters');
  await office.locator('#d-moves').screenshot({ path: '/tmp/season.png' });
  await press(office);
  assert.equal((await record('seasons', '2027')).hours.entry, 168, 'nothing is saved without an answer');
  await questions.nth(0).selectOption('keep');
  await questions.nth(1).selectOption('open');
  await press(office);
  assert.equal((await record('seasons', '2027')).hours.entry, 48);
  assert.deepEqual(await deadlinesOf('soon'), [passed, again]);
  assert.deepEqual(await deadlinesOf('r1'), [day(10) + 'T08:00', day(10) + 'T08:00']);
  ok("new default deadlines ask before they open a race's passed deadline again");

  // ---------- A sail number that belongs to another boat ----------
  await goTo(office, 'admin-inbox');
  await office.click('text=Accept all');
  await wait(office, 2500);
  const benEntry = async () =>
    (await records()).find(doc => doc[0] === 'entries' && doc[2].portal?.uid === benId && doc[2].raceId === 'soon')[2];
  await save('races/soon', { ...(await record('races', 'soon')), ratingBy: passed });
  execSync(`mariadb -S /tmp/my/s.sock -uroot rd -e "UPDATE racedesk_meta SET v=0 WHERE k='ratenext'"`);
  await adm('ratings', {});
  const { look, lock } = await benEntry();
  assert.deepEqual([look.st, look.near.length, lock], ['check', 2, undefined]);
  ok('a rating is not taken from a row with other country letters when the full sail number is another boat’s');

  // ---------- Said not to start, and finished all the same ----------
  await save('races/r1', { ...(await record('races', 'r1')), date: day(-1), ratingBy: day(-3) + 'T08:00' });
  const says = input => adm('day', { entry: entryId, ...input }),
    starting = async () => (await safety()).find(boat => boat.boat === 'Séabhac').starting;
  assert.equal((await says({ do: 'start', v: 'no' })).s, 200);
  assert.equal(await starting(), 'no');
  const finish = {
    do: 'finish',
    time: day(-1) + 'T13:45:37',
    correct: true,
    pen: 'none',
    told: 'no',
    name: 'Alex Test',
  };
  assert.equal((await says(finish)).s, 200);
  assert.equal(await starting(), '');
  const key = (await adm('feedkey', { on: true })).j.key,
    feed = await (await fetch(BASE + '/api.php?a=race&id=r1', { headers: { 'X-Api-Key': key } })).json();
  const inFeed = feed.entries?.find(boat => boat.boat === 'Séabhac');
  assert.equal(inFeed.starting, 'yes');
  assert(inFeed.finished_at);
  await poke(office);
  await goTo(office, 'admin-day-r1');
  assert.match(await office.innerText('main'), /0 not starting, 1 finished/);
  assert.equal((await says({ do: 'start', v: 'no' })).s, 409);
  assert.equal((await says({ do: 'clear' })).s, 200);
  assert.equal(await starting(), 'no', 'a finish entered for the wrong boat changes nothing once it is cleared');
  ok('a boat that finished did start, on every list, whatever was said before');

  assert.deepEqual(errs, []);
  await browser.close();
})()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const x of [srv, pps])
      try {
        process.kill(-x.pid);
      } catch {}
    setTimeout(() => process.exit(), 300);
  });
