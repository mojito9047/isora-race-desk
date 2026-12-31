/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// What an owner's record may hold (host/inc/sent.php) and what the race office takes over from it, which races can be
// entered, names in emails and how many invitations are emailed, and what happens to photos. Needs the same test database
// as t3.js.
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

// Alex enters the boat Kittiwake as the pages would. Kim's record is sent with more in it than the pages ever send.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client(),
    alex = client(),
    kim = client(),
    sql = query => execSync('mariadb -N -S /tmp/my/s.sock -uroot rd', { input: query }).toString().trim(),
    mails = () => (fs.existsSync(MAIL) ? fs.readFileSync(MAIL, 'utf8') : '');
  await adm('setup', { key: 'a long set-up phrase', name: 'Office One', email: 'office@example.org', pass: PASSWORD });
  // Makes an account and gives its id.
  const join = async (client, name, email) => {
    await client('register', { name, email, pass: PASSWORD });
    assert.equal((await client('verify', { token: mailLink('verify').split('=')[1] })).s, 200);
    return (await client('me')).j.id;
  };
  const alexId = await join(alex, 'Alex Test', 'alex@example.com'),
    kimId = await join(kim, 'Kim New', 'kim@example.com');
  const docs = async client => (await client('sync&since=0')).j.docs.filter(doc => doc[2]),
    record = async (client, col, id) => (await docs(client)).find(doc => doc[0] === col && doc[1] === id)?.[2],
    save = (path, data) => adm('write', { path, data }),
    send = (client, id, data) => client('write', { path: 'portal/' + id, data });

  // ---------- The season and its races ----------
  const season = await record(adm, 'seasons', '2027'),
    setSeason = changes => save('seasons/2027', { ...season, status: 'open', ...changes }),
    race = (id, changes = {}) =>
      save('races/' + id, {
        seasonId: '2027',
        code: id.toUpperCase(),
        name: 'Test race',
        series: 'O',
        date: day(12),
        time: '08:00',
        entryBy: day(10) + 'T08:00',
        ratingBy: day(10) + 'T08:00',
        declBy: '',
        status: 'scheduled',
        published: true,
        ...changes,
      });
  await setSeason({});
  await race('r1');
  await race('r2', { date: day(20) });
  await race('hidden', { date: day(20), published: false });
  await race('off', { date: day(20), status: 'cancelled' });
  const boat = (name, sail) => ({ name, sail, design: 'J/109', cls: 'IRC', tcc: 1.012, tcc2: null }),
    entry = (raceId, bid, skipper) => ({ raceId, bid, skipper, certs: [], withdrawn: false }),
    profile = (name, email) => ({
      name,
      email,
      mobile: '+353 555 0101',
      address: '1 Quay Street\nHowth',
      shoreName: 'Pat',
      shorePhone: '+353 555 0102',
      age: 'over',
      dob: '',
    }),
    alexs = {
      profile: { ...profile('Alex Test', 'alex@example.com'), ok: true },
      boats: { b1: boat('Kittiwake', 'IRL 1234') },
      entries: { r1__b1: entry('r1', 'b1', 'Alex Test') },
      cats: { '2027_b1': 'single' },
    };
  assert.equal((await send(alex, alexId, alexs)).s, 200);

  // ---------- What is kept of an owner's record ----------
  const kims = {
    profile: { ...profile('Kim New', 'kim@example.com'), ok: true, uid: alexId, id: 'x', shoreRel: ['a'], dob: 'soon' },
    boats: {
      k1: {
        ...boat('Tern', 'IRL 4567'),
        id: 'x',
        list: { k: 'irc', st: 'ok', p: { tcc: 0.7 } },
        skipperId: 'x',
        tcc: 0.1,
      },
      k2: { ...boat({ a: 1 }, 77), cls: 'Any', design: ' Two\n lines ', colour: 'x'.repeat(500), photo: '../x' },
      'a b': boat('Gannet', 'IRL 5678'),
    },
    entries: {
      r1__k1: { ...entry('r1', 'k1', ['Kim']), id: 'x', status: 'accepted' },
      r1__k9: entry('r1', 'k9', 'Kim'),
    },
    cats: { '2027_k1': 'block', '2027_k9': 'block' },
    more: 1,
  };
  assert.equal((await send(kim, kimId, kims)).s, 200);
  const kept = await record(kim, 'portal', kimId);
  assert.deepEqual(Object.keys(kept).sort(), ['boats', 'cats', 'entries', 'profile']);
  assert(!('uid' in kept.profile || 'id' in kept.profile));
  assert.deepEqual([kept.profile.shoreRel, kept.profile.dob, kept.profile.address], ['', '', '1 Quay Street\nHowth']);
  assert.deepEqual(Object.keys(kept.boats), ['k1', 'k2']);
  assert(!['id', 'list', 'skipperId'].some(field => field in kept.boats.k1));
  assert.equal(kept.boats.k1.tcc, null);
  const { name, sail, cls, design, colour, photo } = kept.boats.k2;
  assert.deepEqual([name, sail, cls, design, colour.length, photo], ['', '77', '', 'Two lines', 190, '']);
  assert.deepEqual(Object.keys(kept.entries), ['r1__k1']);
  assert.deepEqual(Object.keys(kept.entries.r1__k1).sort(), ['at', 'bid', 'certs', 'raceId', 'skipper', 'withdrawn']);
  assert.deepEqual(kept.cats, { '2027_k1': 'block' });
  ok('only the fields of the forms are kept, each as text, a number or a date');
  assert.equal((await send(kim, kimId, kims)).s, 200);
  const again = await record(kim, 'portal', kimId);
  assert.deepEqual([again.boats, again.entries], [kept.boats, kept.entries]);
  ok('sending the same again changes nothing');

  // ---------- Which races can be entered ----------
  for (const raceId of ['hidden', 'off', 'none']) {
    const reply = await send(alex, alexId, {
      ...alexs,
      entries: { ...alexs.entries, [raceId + '__b1']: entry(raceId, 'b1', 'Alex Test') },
    });
    assert.deepEqual([reply.s, reply.j.error], [400, 'closed'], raceId);
  }
  await setSeason({ status: 'published' });
  const second = { ...alexs, entries: { ...alexs.entries, r2__b1: entry('r2', 'b1', 'Alex Test') } };
  assert.equal((await send(alex, alexId, second)).s, 400);
  assert.equal((await send(alex, alexId, alexs)).s, 200);
  await setSeason({});
  await race('r1', { published: false });
  assert.equal((await send(alex, alexId, alexs)).s, 200);
  await race('r1');
  ok('a race that is hidden, cancelled, not there or in a closed season cannot be entered, and earlier entries stay');

  // ---------- What the race office takes over ----------
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [],
    office = await browser.newPage({ viewport: { width: 1250, height: 850 } });
  office.on('pageerror', error => errs.push(error.stack || error.message));
  await office.goto(BASE + '/#enter');
  await wait(office);
  if (!(await office.locator('.sign[data-mode=login]').count())) await office.click('text=I already have an account');
  await office.fill('#d-email', 'office@example.org');
  await office.fill('#d-pass', PASSWORD);
  await office.click('.sign .primary');
  await wait(office, 1500);
  // Opens a page of the race office with the newest data.
  const goTo = async hash => {
      await office.evaluate(hash => (location.hash = hash), hash);
      await office.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await wait(office, 1500);
    },
    accept = async kind => {
      await office.locator('.inbox li', { hasText: kind }).locator('button', { hasText: 'Accept' }).first().click();
      await wait(office, 1500);
    };
  await goTo('admin-inbox');
  await accept('Kittiwake');
  await goTo('admin-inbox');
  while (await office.locator('.inbox li', { hasText: 'Kittiwake' }).count()) await accept('Kittiwake');
  const made = async col => (await docs(adm)).filter(doc => doc[0] === col && doc[2].portal),
    alexsBoat = (await made('boats'))[0][1],
    alexsEntry = await record(adm, 'entries', 'r1__' + alexsBoat);
  assert.equal(alexsEntry.portal.uid, alexId);
  // A record saved by an earlier version can still hold more than the forms do.
  sql(`UPDATE racedesk_docs SET rev = (SELECT v + 1 FROM racedesk_meta WHERE k = 'rev'), body = JSON_SET(body,
    '$.boats.k1.id', '${alexsBoat}', '$.boats.k1.list', JSON_OBJECT('st', 'ok'), '$.profile.uid', '${alexId}',
    '$.profile.id', 'x') WHERE col = 'portal' AND id = '${kimId}'`);
  sql("UPDATE racedesk_meta SET v = v + 1 WHERE k = 'rev'");
  await goTo('admin-inbox');
  await accept('Entry: Tern');
  const all = await made('boats'),
    [, kimsBoat, tern] = all.find(doc => doc[2].portal.uid === kimId);
  assert.notEqual(kimsBoat, alexsBoat);
  assert(!('list' in tern && !tern.list.sig), 'what the lists say comes from the server');
  assert.deepEqual(await record(adm, 'entries', 'r1__' + alexsBoat), alexsEntry);
  assert.equal((await record(adm, 'entries', 'r1__' + kimsBoat)).portal.uid, kimId);
  const owners = (await docs(adm)).filter(doc => doc[0] === 'skippers' && doc[2].uid);
  assert.deepEqual(owners.map(doc => [doc[2].name, doc[2].uid]).sort(), [
    ['Alex Test', alexId],
    ['Kim New', kimId],
  ]);
  ok('accepting an entry takes over the fields of the forms and leaves other records alone');
  assert.equal((await send(kim, kimId, { ...kims, profile: { ...kims.profile, mobile: '+353 555 0199' } })).s, 200);
  const copy = (await docs(adm)).filter(doc => doc[0] === 'skippers' && doc[2].uid === kimId);
  assert.deepEqual(
    copy.map(doc => doc[2].mobile),
    ['+353 555 0199'],
  );
  ok('changed details reach the race office under the same account');
  // somebody else with Alex's name, whose boat is accepted by hand
  const lou = client(),
    louId = await join(lou, 'Alex Test', 'lou@example.com');
  await send(lou, louId, {
    profile: { ...profile('Alex Test', 'lou@example.com'), mobile: '+353 555 0333', ok: true },
    boats: { l1: boat('Selkie', 'IRL 3333') },
    entries: {},
    cats: {},
  });
  await goTo('admin-inbox');
  await accept('Selkie');
  const alexes = (await docs(adm)).filter(doc => doc[0] === 'skippers' && doc[2].name === 'Alex Test');
  assert.deepEqual(
    alexes.map(doc => [doc[2].uid, doc[2].mobile]).sort(),
    [
      [alexId, '+353 555 0101'],
      [louId, '+353 555 0333'],
    ].sort(),
  );
  ok('two owners with the same name each have their own record');
  for (const [page, words] of [
    ['admin', /Overview/],
    ['admin-day', /Race day/],
    ['admin-entries', /Tern/],
    ['admin-boats', /Kittiwake/],
  ]) {
    await goTo(page);
    assert.match(await office.innerText('main, #main'), words, page);
  }
  ok('the race office pages show it all');

  // ---------- Names in emails, and how many invitations are emailed ----------
  const messageName = 'Pay https://bad.example.com/pay www.bad.example 192.0.2.7/pay me@bad.example '.repeat(4);
  await send(kim, kimId, {
    ...kims,
    profile: { ...kims.profile, name: messageName },
    boats: { k1: boat(messageName, 'IRL 4567') },
  });
  fs.rmSync(MAIL, { force: true });
  const invite = (client, bid, email, name = 'Lee') => client('crew', { do: 'invite', bid, name, email });
  assert.equal((await invite(kim, 'k1', 'lee@example.com', messageName)).j.mailed, true);
  const text = mails().slice(mails().indexOf('Hello ')),
    [greeting, sentence] = text.split('\n').filter(Boolean);
  assert(greeting.length < 80 && sentence.length < 200, text);
  assert(!/https?:|www\.|bad\.example|\d\.\d|@/.test(text.replace(mailLink('invite'), '')), text);
  ok('a name in an email is short and has no link in it');
  assert.equal(
    (await send(alex, alexId, { ...alexs, profile: { ...alexs.profile, name: "J.P. O'Brien-Smith" } })).s,
    200,
  );
  fs.rmSync(MAIL, { force: true });
  await invite(alex, 'b1', 'joe@example.com', 'Mary St. John');
  assert.match(mails(), /Hello Mary St\. John,\s+J\.P\. O'Brien-Smith has invited you to join the crew of Kittiwake\./);
  ok('and an ordinary one stays as it is');
  // the emails of Crew Match: Kim looks for a boat, Alex asks, and Kim says yes
  const named = {
    ...kims,
    profile: { ...kims.profile, name: messageName, dob: '' },
    boats: { k1: boat('Tern', 'IRL 4567') },
  };
  await send(kim, kimId, named);
  assert.equal((await kim('finder', { do: 'seek', races: [], note: '', level: 'some', where: 'Howth' })).s, 200);
  const found = (await alex('finder')).j.crew[0];
  assert.equal((await alex('finder', { do: 'ask', ref: found.ref, bid: 'b1', msg: '' })).s, 200);
  const asked = JSON.stringify((await kim('finder')).j).match(/"id":"([0-9a-f]{16})"/)[1];
  fs.rmSync(MAIL, { force: true });
  assert.equal((await kim('finder', { do: 'yes', id: asked })).s, 200);
  assert.match(mails(), /is happy to talk/);
  assert(!/bad\.example|https:/.test(mails()), mails());
  ok('the same in the emails of Crew Match');
  const mailed = [];
  for (let n = 0; n < 16; n++) mailed.push((await invite(alex, 'b1', `crew${n}@example.com`)).j);
  assert.deepEqual([mailed.filter(reply => reply.mailed).length, mailed.filter(reply => reply.link).length], [14, 16]);
  sql(`UPDATE racedesk_users SET created = created - 8 * 86400000 WHERE id = '${alexId}'`);
  assert.equal((await invite(alex, 'b1', 'later@example.com')).j.mailed, true);
  ok('a new account can email fifteen invitations a day, and gets the link for the others');

  // ---------- The age for Crew Match ----------
  const seek = async (age, dob) => {
    await send(kim, kimId, { ...kims, profile: { ...kims.profile, age, dob } });
    return (await kim('finder', { do: 'seek', races: [], note: '', level: 'some', where: 'Howth' })).j.error;
  };
  assert.equal(await seek('under', 'soon'), 'profile');
  assert.equal(await seek('under', '2027-02-31'), 'profile');
  assert.equal(await seek('under', day(-14 * 365)), 'age');
  assert.equal(await seek('under', day(-20 * 366)), undefined);
  sql(
    `UPDATE racedesk_docs SET body = JSON_SET(body, '$.profile.dob', 'soon') WHERE col = 'portal' AND id = '${kimId}'`,
  );
  assert.equal((await kim('finder', { do: 'seek', races: [], level: 'some' })).j.error, 'age');
  ok('Crew Match needs a date of birth that exists');

  // ---------- Photos ----------
  const jpeg = fs.readFileSync('/tmp/boat.jpg'),
    note = Buffer.from('Exif\0\0taken at the harbour'),
    head = Buffer.from([0xff, 0xe1, 0, note.length + 2]),
    withNote = Buffer.concat([jpeg.subarray(0, 2), head, note, jpeg.subarray(2)]),
    addPhoto = async data => (await alex('photo', { data: data.toString('base64') })).j.photo,
    fetched = async id => {
      const response = await fetch(BASE + '/api.php?a=photo&id=' + id);
      return response.status === 200 ? Buffer.from(await response.arrayBuffer()) : null;
    },
    first = await addPhoto(withNote);
  assert(withNote.includes('harbour') && !(await fetched(first)).includes('harbour'));
  assert((await fetched(first)).equals(await fetched(await addPhoto(jpeg))));
  const inside = Buffer.concat([Buffer.from([0xff, 0xfe]), head.subarray(2), note]),
    late = Buffer.concat([jpeg.subarray(0, -2), inside, jpeg.subarray(-2), note]);
  assert((await fetched(await addPhoto(late))).equals(await fetched(first)));
  ok('what a camera wrote into a photo is taken out');
  const withPhoto = photo => send(alex, alexId, { ...alexs, boats: { b1: { ...alexs.boats.b1, photo } } }),
    next = await addPhoto(jpeg),
    // The daily look, with the photos so far a day older.
    daily = async () => {
      sql("UPDATE racedesk_docs SET body = JSON_SET(body, '$.at', 1) WHERE col = 'photos' AND gone = 0");
      sql("UPDATE racedesk_meta SET v = 0 WHERE k = 'detailsnext'");
      await alex('ratings', {});
    };
  await withPhoto(first);
  await goTo('admin-inbox');
  await accept('Kittiwake');
  await withPhoto(next);
  await daily();
  assert(await fetched(first), 'the race office still has it');
  assert(await fetched(next));
  await goTo('admin-inbox');
  await accept('Kittiwake');
  await daily();
  assert.equal(await fetched(first), null);
  assert(await fetched(next));
  const justSent = await addPhoto(jpeg);
  sql("UPDATE racedesk_meta SET v = 0 WHERE k = 'detailsnext'");
  await alex('ratings', {});
  assert(await fetched(justSent));
  ok('a photo that was replaced goes once the change is accepted, and one just sent stays');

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
