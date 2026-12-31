/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Entries accepted automatically, with no race office page open, and paying without PayPal, on the separate version.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  Lists = require('./lists.js'),
  assert = require('assert');
const DIST = __dirname + '/../dist/racedesk',
  BASE = 'http://localhost:8099',
  MAIL = '/tmp/mails.txt',
  ok = message => console.log('ok', message),
  Rules = require('../app/lib.js');
fs.writeFileSync(
  DIST + '/inc/config.php',
  `<?php return ['dsn'=>'mysql:host=127.0.0.1;port=3307;dbname=rd;charset=utf8mb4','user'=>'rd','password'=>'rdpw','prefix'=>'racedesk_','url'=>'${BASE}','mail_from'=>'racing@example.org',${Lists.CONFIG},'setup_key'=>'a long set-up phrase','paypal'=>['mode'=>'sandbox','client_id'=>'id','secret'=>'secret','api'=>'http://localhost:8098']];`,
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
const CONF = DIST + '/inc/config.php',
  FULL = fs.readFileSync(CONF, 'utf8');
fs.writeFileSync(CONF, FULL.replace(/'client_id'\s*=>\s*'[^']*'/, "'client_id'=>''"));
Lists.start({ irc: Lists.SEABHAC });

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client(),
    ownerApi = client(),
    kim = client(),
    eve = client(),
    docs = async (client, col) =>
      Object.fromEntries((await adm('sync&since=0')).j.docs.filter(doc => doc[0] === col).map(doc => [doc[1], doc[2]]));
  assert.equal(
    (
      await adm('setup', {
        key: 'a long set-up phrase',
        name: 'Office One',
        email: 'office@example.org',
        pass: PASSWORD,
      })
    ).s,
    200,
  );
  const join = async (client, name, email) => {
    await client('register', { name, email, pass: PASSWORD });
    assert.equal((await client('verify', { token: mailLink('verify').split('=')[1] })).s, 200);
    return (await client('me')).j.id;
  };
  const userIds = {
      sk: await join(ownerApi, 'Alex Test', 'alex@example.com'),
      kim: await join(kim, 'Kim Young', 'kim@example.com'),
      eve: await join(eve, 'Eve Other', 'eve@example.com'),
    },
    clients = { sk: ownerApi, kim, eve },
    names = { sk: 'Alex Test', kim: 'Kim Young', eve: 'Eve Other' };
  const write = async (path, data) => {
      const result = await adm('write', { path, data });
      assert.equal(result.s, 200, path);
    },
    season = async x => write('seasons/2027', { ...(await docs(adm, 'seasons'))['2027'], status: 'open', ...x });
  const race = (id, code, x = {}) =>
    write('races/' + id, {
      seasonId: '2027',
      code,
      name: 'Test race',
      series: 'CI',
      date: day(12),
      time: '08:00',
      entryBy: day(5) + 'T08:00',
      ratingBy: day(5) + 'T08:00',
      declBy: '',
      status: 'scheduled',
      published: true,
      ...x,
    });
  await season({});
  await race('r1', '01O1');
  await race('r2', '02O2');
  await race('r3', '03O3');
  await race('late', '04O4', { entryBy: day(-1) + 'T08:00' });
  await write('boats/old', { name: 'Old Friend', sail: 'IRL 1234', cls: 'IRC', ratings: [], skipperId: '' });
  const send = (who, boat, ids, x = {}) =>
    clients[who]('write', {
      path: 'portal/' + userIds[who],
      data: {
        profile: {
          name: names[who],
          email: who + '@example.com',
          mobile: '+353 555 0101',
          shoreName: 'Pat',
          shorePhone: '+353 555 0102',
          age: 'over',
          dob: '',
        },
        cats: x.cats,
        boats: { b1: { design: 'J/109', cls: 'IRC', tcc: 1.012, tcc2: 0.998, ...boat } },
        entries: Object.fromEntries(
          ids.map(id => [
            id + '__b1',
            { raceId: id, bid: 'b1', skipper: names[who], certs: [], withdrawn: false, ...x.e },
          ]),
        ),
      },
    });
  const mineOf = async who =>
      Object.values(await docs(adm, 'entries'))
        .filter(entry => entry.portal?.uid === userIds[who])
        .map(entry => entry.raceId + ' ' + entry.status)
        .sort()
        .join(),
    anonList = async id => (await client()('sync&since=0')).j.docs.find(doc => doc[1] === 'e_' + id)?.[2].items;

  // The confirmations of entries emailed so far to one address, the newest last.
  const confirmations = to =>
    fs
      .readFileSync(MAIL, 'utf8')
      .split(/^To: /m)
      .filter(mail => mail.startsWith(to) && mail.includes('This is what we have for'));
  await send('sk', { name: 'Séabhac', sail: 'IRL 9999' }, ['r1']);
  assert.equal(await mineOf('sk'), '');
  const [first] = confirmations('alex@example.com');
  for (const words of [
    'Hello Alex Test',
    'Séabhac (IRL 9999, J/109, IRC) in ISORA 2027',
    '01O1 TEST RACE',
    'first warning signal 08:00',
    'Entry: waiting for the race office to accept it',
    'Certificate: primary, unless',
    'Entry type: per race',
    'Fee for all races entered: €75',
    'To pay: €75',
  ])
    assert(first.includes(words), words + ' is not in ' + first);
  ok('off by default: waits');
  await season({ auto: 'now' });
  assert.equal(await mineOf('sk'), 'r1 accepted');
  await send('sk', { name: 'Séabhac', sail: 'IRL 9999' }, ['r1', 'r2', 'late']);
  assert.equal(await mineOf('sk'), 'r1 accepted,r2 accepted');
  const [, second, ...more] = confirmations('alex@example.com');
  assert.equal(more.length, 0);
  assert(!second.includes('01O1') && /02O2 TEST RACE[^]*Entry: accepted[^]*04O4 TEST RACE[^]*waiting/.test(second));
  assert(second.includes('Fee for all races entered: €225'));
  ok('the owner gets one email for each time they enter, with the new races, how each stands and the fee');
  await eve('ratings', {});
  assert.deepEqual((({ id, ref, ...x }) => x)((await anonList('r1'))[0]), {
    boat: 'Séabhac',
    sail: 'IRL 9999',
    design: 'J/109',
    club: '',
    cls: 'IRC',
    skipper: 'Alex Test',
    rating: 1.012,
    cert: 'primary',
    band: 'IRC Class 1',
    decl: false,
    status: 'accepted',
  });
  // Changes one record as the race office would, looks at the published list of r1, and puts the record back.
  const changing = async (col, id, change, look) => {
    const record = (await docs(adm, col))[id];
    await write(`${col}/${id}`, { ...record, ...change });
    look(await anonList('r1'));
    await write(`${col}/${id}`, record);
  };
  const followsEveryChange = async () => {
    const before = await anonList('r1'),
      entryId = before[0].id,
      entry = (await docs(adm, 'entries'))[entryId];
    await changing('boats', entry.boatId, { sail: 'IRL 1234', club: 'Howth YC' }, ([item]) =>
      assert.deepEqual([item.sail, item.club], ['IRL 1234', 'Howth YC']),
    );
    await changing('skippers', entry.skipperId, { name: 'Alexandra Test' }, ([item]) =>
      assert.equal(item.skipper, 'Alexandra Test'),
    );
    await changing('entries', entryId, { status: 'rejected' }, list => assert.equal(list, undefined));
    await changing('races', 'r1', { published: false }, list => assert.equal(list, undefined));
    await changing('seasons', '2027', { status: 'draft' }, list => assert.equal(list, undefined));
    await changing('seasons', '2027', { bands: [1.02, 1.0] }, ([item]) => assert.equal(item.band, 'IRC Class 1'));
    await changing('seasons', '2027', { bands: [1.01, 1.0] }, ([item]) => assert.equal(item.band, 'IRC Class 0'));
    assert.deepEqual(await anonList('r1'), before);
  };
  // The schedule as visitors get it, and what the owner is told.
  const schedule = async () =>
    (await client()('sync&since=0')).j.docs.find(([col, id]) => col === 'public' && id === 'site')[2];
  const answers = async () => (await ownerApi('sync&since=0')).j.docs.find(([col]) => col === 'feedback')[2];
  // Changes the schedule as the race office would. Every change shows at once, and nothing private does.
  const scheduleFollows = async () => {
    const before = await schedule(),
      race = (await docs(adm, 'races')).r1,
      season = (await docs(adm, 'seasons'))['2027'],
      raceNow = async () => (await schedule()).races.find(item => item.id === 'r1');
    assert(!('published' in (await raceNow())));
    await write('races/r1', { ...race, name: 'Renamed' });
    assert.equal((await raceNow()).name, 'Renamed');
    await write('races/r1', { ...race, published: false });
    assert.equal(await raceNow(), undefined);
    await write('races/r1', race);
    await write('seasons/2027', { ...season, internal: 'for the office' });
    assert(!JSON.stringify(await schedule()).includes('for the office'));
    await write('seasons/2027', { ...season, status: 'draft' });
    assert(!(await schedule()).races.some(item => item.id === 'r1'));
    await write('seasons/2027', season);
    await write('clubs/zz', { name: 'Zebra SC' });
    assert.equal((await schedule()).clubs.at(-1), 'Zebra SC');
    assert.equal((await adm('write', { path: 'clubs/zz', delete: true })).s, 200);
    assert.deepEqual(await schedule(), before);
  };
  // Decides about the owner's entry and records a payment as the race office would. The owner is told at once.
  const ownerIsTold = async () => {
    const before = await answers(),
      entry = Object.entries(await docs(adm, 'entries')).find(([, item]) => item.portal?.eid === 'r1__b1'),
      { boatId } = entry[1];
    await write('entries/' + entry[0], { ...entry[1], status: 'rejected', note: 'Sail number missing' });
    const { status, note } = (await answers()).entries.r1__b1;
    assert.deepEqual([status, note], ['rejected', 'Sail number missing']);
    assert.equal((await adm('write', { path: 'entries/' + entry[0], delete: true })).s, 200);
    assert(!('r1__b1' in (await answers()).entries));
    await write('entries/' + entry[0], entry[1]);
    assert.deepEqual(await answers(), before);
    const account = { seasonId: '2027', boatId, cat: 'single', payments: [{ amt: 40, at: 1 }] };
    await write('accounts/2027__' + boatId, account);
    assert.equal((await answers()).accounts['2027_b1'].paid, before.accounts['2027_b1'].paid + 40);
  };
  // an update that changes what a list holds rewrites the published lists by itself, with no race office page open
  sql(
    `UPDATE racedesk_docs SET body = REPLACE(body, '"band":"IRC Class 1",', '') WHERE col='public' AND id='e_r1'; UPDATE racedesk_meta SET v=1 WHERE k='listsfmt'`,
  );
  assert.equal((await anonList('r1'))[0].band, 'IRC Class 1');
  assert.equal(+sql("SELECT v FROM racedesk_meta WHERE k='listsfmt'"), 9);
  console.log('ok published lists are rewritten once after an update');
  // Only the server writes these records. What a page still open from before 0.26 sends for them is left aside.
  const LISTS = +/const LISTS = (\d+)/.exec(fs.readFileSync(__dirname + '/../host/sync.js', 'utf8'))[1],
    published = await anonList('r1');
  assert.equal(LISTS, 9, 'the page and the server have to agree');
  assert.equal((await adm('sync&since=0')).j.lists, LISTS);
  for (const change of [{ data: { raceId: 'r1', items: [{ ...published[0], boat: 'Old page' }] } }, { delete: true }]) {
    assert.equal((await adm('write', { path: 'public/e_r1', ...change })).s, 200);
    assert.deepEqual(await anonList('r1'), published);
  }
  const shown = [await schedule(), await answers()],
    ownerId = published[0].ref.split('/')[0];
  for (const path of ['public/site', 'feedback/' + ownerId])
    for (const change of [{ data: { seasons: [] } }, { delete: true }]) {
      assert.equal((await adm('write', { path, ...change })).s, 200);
      assert.deepEqual([await schedule(), await answers()], shown);
    }
  ok('a page cannot replace or delete a published list, the schedule or what an owner is told');
  await followsEveryChange();
  await scheduleFollows();
  await ownerIsTold();
  ok('lists, schedule and answers follow every change the race office makes, with no page of it open');
  // a rating taken from old results, with no certificate on record: the server says nothing about it
  const [oldId] = (await anonList('r1')).map(item => item.id),
    recorded = sql(`SELECT body FROM racedesk_docs WHERE col='entries' AND id='${oldId}'`).trim();
  const setEntry = body =>
    sql(
      `UPDATE racedesk_docs SET body='${body.replace(/\\/g, '\\\\').replace(/'/g, "''")}' WHERE col='entries' AND id='${oldId}'`,
    );
  setEntry(JSON.stringify({ ...JSON.parse(recorded), lock: { tcc: 1.012, by: 'results' } }));
  sql("UPDATE racedesk_meta SET v=3 WHERE k='listsfmt'");
  const [oldItem] = await anonList('r1');
  assert.equal(oldItem.rating, 1.012);
  assert(!('cert' in oldItem));
  setEntry(recorded);
  sql("UPDATE racedesk_meta SET v=3 WHERE k='listsfmt'");
  assert.equal((await anonList('r1'))[0].cert, 'primary');
  console.log('ok no certificate is published where none was recorded');
  assert.equal(
    (await ownerApi('sync&since=0')).j.docs.find(doc => doc[0] === 'feedback')[2].entries.r1__b1.status,
    'accepted',
  );
  assert.equal(Object.keys(await docs(adm, 'skippers')).length > 0, true);
  ok('straight away: accepted, public and told to the skipper, late entry waits, no office page open');
  await send('sk', { name: 'Séabhac', sail: 'IRL 9999' }, ['r1'], { e: { withdrawn: true } });
  assert.equal((await anonList('r1'))[0].status, 'accepted');
  assert.equal((await anonList('r2')).length, 1);
  await send('sk', { name: 'Séabhac', sail: 'IRL 9999' }, ['r1']);
  assert.equal((await anonList('r1'))[0].status, 'accepted');
  assert.equal(confirmations('alex@example.com').length, 2);
  ok('a withdrawal sent by a skipper is ignored: the entry stands, and saving it again sends no email');

  await send('eve', { name: 'Old Friend', sail: 'irl-1234' }, ['r1']);
  assert.equal(await mineOf('eve'), '');
  assert.equal((await docs(adm, 'boats')).old.portal, undefined);
  await send('eve', { name: 'Copycat', sail: 'IRL9999' }, ['r1']);
  assert.equal(await mineOf('eve'), '');
  await send('eve', { name: '', sail: 'X1' }, ['r1']);
  await send('eve', { name: 'X', sail: 'X1', cls: '<b>' }, ['r1']);
  assert.equal(await mineOf('eve'), '');
  ok('a boat already on file, or incomplete, waits for the office');
  // declined and deleted entries stay that way
  await send('eve', { name: 'New One', sail: 'GBR 77' }, ['r1', 'r2']);
  assert.equal(await mineOf('eve'), 'r1 accepted,r2 accepted');
  const eveEntries = Object.entries(await docs(adm, 'entries')).filter(
    ([, entry]) => entry.portal?.uid === userIds.eve,
  );
  await write('entries/' + eveEntries[0][0], { ...eveEntries[0][1], status: 'rejected' });
  await adm('write', { path: 'entries/' + eveEntries[1][0], delete: true });
  await send('eve', { name: 'New One', sail: 'GBR 77' }, ['r1', 'r2'], { e: { skipper: 'Someone Else' } });
  await season({ auto: 'now', name: 'ISORA 2027' });
  assert.equal(await mineOf('eve'), eveEntries[0][1].raceId + ' rejected');
  ok('declined or deleted by the office: never accepted again by itself');

  // copies for volunteers, each on its own
  await write('settings/entrymail', { to: ['helper@example.org', 'not an address', 'second@example.org'] });
  // once paid, without and then with PayPal
  await season({ auto: 'paid', payNote: 'Bank transfer to ISORA.\nReference: your sail number.' });
  await send('kim', { name: 'Kestrel', sail: 'GBR 88' }, ['r1']);
  assert.equal(await mineOf('kim'), '');
  const oncePaid = confirmations('kim@example.com')[0];
  assert(
    /waiting for the entry fee[^]*How to pay: Bank transfer to ISORA\.\s+Reference: your sail/.test(oncePaid),
    oncePaid,
  );
  const [copy] = confirmations('helper@example.org');
  assert(
    /^Subject: Copy: ISORA entry: Kestrel, 01O1/m.test(copy) &&
      copy.includes('This is a copy') &&
      copy.includes('To pay: €75'),
  );
  assert.equal(confirmations('second@example.org').length, 1);
  for (const secret of ['kim@example.com', 'second@', '555 010', 'Pat']) assert(!copy.includes(secret), secret);
  ok('volunteers get a copy of their own, with no contact details in it');
  let fees = (await kim('fees')).j;
  assert.equal(fees.mode, '');
  assert.equal(fees.fees['2027_b1'].due, 75);
  assert(/Bank transfer/.test(fees.how['2027']));
  assert(!/Bank transfer/.test(JSON.stringify((await client()('sync&since=0')).j)));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const tab = async (width, email) => {
    const page = await (await browser.newContext({ viewport: { width, height: 850 } })).newPage();
    page.on('pageerror', error => errs.push(error.stack));
    page.on(
      'console',
      message => message.type() === 'error' && !/status of 4/.test(message.text()) && errs.push(message.text()),
    );
    await page.goto(BASE + '/#enter');
    await wait(page);
    if (!(await page.locator('.sign[data-mode=login]').count())) await page.click('text=I already have an account');
    await page.fill('#d-email', email);
    await page.fill('#d-pass', PASSWORD);
    await page.click('.sign .primary');
    await wait(page, 1500);
    return page;
  };
  const office = await tab(1250, 'office@example.org');
  await wait(office, 2500);
  const owner = await tab(390, 'kim@example.com'),
    txt = page => page.innerText('main'),
    goTo = async (page, hash) => {
      await page.evaluate(hash => (location.hash = hash), hash);
      await wait(page, 600);
    };
  let text = await txt(owner);
  assert(/€75(\.00)? due/.test(text), text);
  assert(/How to pay\s+Bank transfer to ISORA\.\s+Reference: your sail number\./.test(text));
  assert(/Accepted once paid/.test(text));
  await owner.screenshot({ path: '/tmp/a1.png', fullPage: true });
  await owner.click('text=Choose races');
  await wait(owner, 400);
  assert(/accepted once it is paid/.test(await owner.innerText('#dlg-body')));
  await owner.check('[name=races][value=r2]');
  await owner.click('#dlg-save');
  await wait(owner, 2500);
  text = await owner.innerText('#dlg');
  assert(/€150(\.00)? is due now/.test(text) && /Bank transfer/.test(text), text);
  await owner.screenshot({ path: '/tmp/a2.png' });
  await owner.click('#dlg [data-act=close]');
  ok('skipper sees the amount and how to pay without PayPal');
  await goTo(office, '#admin-fees');
  text = await txt(office);
  assert(/PayPal is not set up, so owners cannot pay online/.test(text) && /Bank transfer/.test(text));
  await office.screenshot({ path: '/tmp/a3.png' });
  await office.click('text=Change this');
  await office.fill('#d-payNote', 'Ask the treasurer.');
  await office.click('#dlg-save');
  await wait(office, 1500);
  assert(/Ask the treasurer/.test(await txt(office)));
  await goTo(office, '#admin-inbox');
  assert(/accepts entries automatically once they are paid/.test(await txt(office)));
  await office.click('text=Change who gets a copy');
  await office.fill('#d-to', 'helper@example.org, nonsense');
  await office.click('#dlg-save');
  assert(/Check this address: nonsense/.test(await office.innerText('#dlg-err')));
  await office.fill('#d-to', 'helper@example.org\nthird@example.org');
  await office.click('#dlg-save');
  await wait(office, 1200);
  assert(/A copy goes to helper@example.org, third@example.org/.test(await txt(office)));
  assert.deepEqual((await docs(adm, 'settings')).entrymail.to, ['helper@example.org', 'third@example.org']);
  assert(!JSON.stringify((await kim('sync&since=0')).j).includes('helper@example.org'));
  await office.screenshot({ path: '/tmp/a4.png', fullPage: true });
  await goTo(office, '#admin-season');
  await office.click('text=Edit season');
  await wait(office, 400);
  assert.equal(await office.inputValue('#d-auto'), 'paid');
  await office.locator('#d-auto').scrollIntoViewIfNeeded();
  await office.screenshot({ path: '/tmp/a5.png' });
  await office.click('#dlg-save');
  await wait(office, 1500);
  assert.equal((await docs(adm, 'seasons'))['2027'].auto, 'paid');
  assert.equal(await mineOf('kim'), '');
  ok('race office is told PayPal is missing, and can change the note and the setting');
  const before = JSON.stringify(await docs(adm, 'public'));
  await wait(office, 3000);
  assert.equal(JSON.stringify(await docs(adm, 'public')), before);
  await office.context().close();
  await owner.context().close();
  fs.writeFileSync(CONF, FULL);
  await new Promise(resolve => setTimeout(resolve, 4500));
  const id = (await kim('pay', { sid: '2027', bid: 'b1' })).j.go.split('=')[1];
  await fetch('http://localhost:8098/approve?token=' + id, { redirect: 'manual' });
  assert.equal(await mineOf('kim'), '');
  const inAnHour = Date.now() + 36e5;
  sql(`UPDATE racedesk_meta SET v = ${inAnHour} WHERE k = 'ratenext'`);
  assert.equal((await kim('paid', { order: id })).j.status, 'paid');
  assert.notEqual(
    +sql("SELECT v FROM racedesk_meta WHERE k = 'ratenext'"),
    inAnHour,
    'its rating is looked up at once',
  );
  assert.equal(await mineOf('kim'), 'r1 accepted,r2 accepted');
  assert.equal(
    (await anonList('r2')).some(x => x.boat === 'Kestrel'),
    true,
  );
  ok('paid through PayPal: accepted at once');
  await send('kim', { name: 'Kestrel', sail: 'GBR 88' }, ['r1', 'r2', 'r3']);
  assert.equal(await mineOf('kim'), 'r1 accepted,r2 accepted');
  const bid = Object.entries(await docs(adm, 'boats')).find(([, boat]) => boat.sail === 'GBR 88')[0];
  await write('accounts/2027__' + bid, {
    cat: 'single',
    payments: [{ amt: 75, date: day(0), method: 'Cash', ref: '' }],
  });
  assert.equal(await mineOf('kim'), 'r1 accepted,r2 accepted,r3 accepted');
  ok('another race waits for its fee; a payment the office records lets it in');
  console.log(
    'page errors',
    errs,
    fs
      .readFileSync('/tmp/php.log', 'utf8')
      .split('\n')
      .filter(line => /race desk:|PHP (Warn|Fatal|Notice|Depr)/.test(line))
      .slice(0, 9),
  );
  assert(!errs.length);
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
