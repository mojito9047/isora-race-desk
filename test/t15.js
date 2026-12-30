/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// People's own details, confirmed once a year: the question and its button, the race office's page, the reminders, what is
// deleted and what never is, and the privacy notice. On the self-hosted version. Needs the same test database as t3.js.
//
// The server's clock cannot be moved, so the test moves what is on file instead: a day to confirm by that is close, and
// details and reminders that look older than they are (age and reminded below).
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
const sql = query =>
  execSync('mariadb --default-character-set=utf8mb4 -N -S /tmp/my/s.sock -uroot rd', { input: query }).toString();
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
const DAY = 864e5,
  day = days => new Date(Date.now() + days * DAY).toISOString().slice(0, 10),
  PASSWORD = 'a good password';
Lists.start({ irc: Lists.SEABHAC });

// Alex owns a boat and Kim is crew without one. The steps follow each other: each works on what the ones before it left.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client(),
    alex = client(),
    kim = client(),
    guest = client();
  await adm('setup', { key: 'a long set-up phrase', name: 'Office One', email: 'office@example.org', pass: PASSWORD });
  // Makes an account and gives its id.
  const join = async (client, name, email) => {
    await client('register', { name, email, pass: PASSWORD });
    assert.equal((await client('verify', { token: mailLink('verify').split('=')[1] })).s, 200);
    return (await client('me')).j.id;
  };
  const alexId = await join(alex, 'Alex Test', 'alex@example.com'),
    kimId = await join(kim, 'Kim Crew', 'kim@example.com');

  // ---------- The season, a race, and two people with details ----------
  const seasonDoc = (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'seasons' && doc[1] === '2027')[2];
  // The round the server is in now, whichever year the test runs. Its season is the one people are asked for.
  const round = async () => (await adm('all')).j.details,
    year = (await round()).year;
  const setSeason = status =>
    adm('write', { path: 'seasons/2027', data: { ...seasonDoc, year, status, auto: 'now', declaration: 'I agree.' } });
  await setSeason('open');
  const setRace = inDays =>
    adm('write', {
      path: 'races/r1',
      data: {
        seasonId: '2027',
        code: 'R1',
        name: 'Test race',
        series: 'O',
        date: day(inDays),
        time: '08:00',
        entryBy: day(9) + 'T08:00',
        ratingBy: day(9) + 'T08:00',
        declBy: '',
        status: 'scheduled',
        published: true,
      },
    });
  await setRace(12);
  const details = (name, email) => ({
      name,
      email,
      mobile: '+353 555 0101',
      address: '1 Test Quay',
      country: 'Ireland',
      shoreName: 'Pat Ashore',
      shorePhone: '+353 555 0102',
      age: 'under',
      dob: '2005-05-05',
      plb: '1D1234567890ABC',
      aisMob: '',
    }),
    boat = { name: 'Séabhac', sail: 'IRL 9999', design: 'J/109', cls: 'IRC', tcc: 1.012, colour: 'White' },
    entry = { raceId: 'r1', bid: 'b1', skipper: 'Alex Test', certs: [], withdrawn: false };
  const save = (client, id, data) => client('write', { path: 'portal/' + id, data });
  assert.equal(
    (
      await save(alex, alexId, {
        profile: { ...details('Alex Test', 'alex@example.com'), ok: true },
        boats: { b1: boat },
        entries: { r1__b1: entry },
      })
    ).s,
    200,
  );
  await save(kim, kimId, { profile: { ...details('Kim Crew', 'kim@example.com'), ok: true } });

  // What is on file: one record, the race office's copy of Alex, and how a person's own page sees it.
  const record = (col, id) =>
      JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='${col}' AND id='${id}' AND gone=0`) || 'null'),
    profile = id => record('portal', id).profile,
    officeCopy = () => {
      const id = sql("SELECT id FROM racedesk_docs WHERE col='skippers' AND gone=0 AND body LIKE '%Alex Test%'").trim();
      return record('skippers', id);
    },
    mine = async client => (await client('all')).j.details;
  // Changes a record behind the server's back.
  const change = (col, id, path, value) =>
    sql(`UPDATE racedesk_docs SET body=JSON_SET(body, '${path}', ${value}) WHERE col='${col}' AND id='${id}'`);
  // Makes somebody's details look confirmed so many days ago.
  const age = (id, days) => change('portal', id, '$.profile.ok', Date.now() - days * DAY);
  // Makes the last reminder somebody got, and the day it named, look so many days older.
  const reminded = (id, days) => {
    const last = record('reminders', id).sent.length - 1,
      { at, until } = record('reminders', id).sent[last];
    change('reminders', id, `$.sent[${last}].at`, at - days * DAY);
    if (until) change('reminders', id, `$.sent[${last}].until`, until - days * DAY);
  };
  // Lets the server look at once, as it otherwise does once a day.
  const look = async () => {
    sql("UPDATE racedesk_meta SET v=0 WHERE k='detailsnext'");
    assert.equal((await guest('ratings', {})).s, 200);
  };
  // Sets what happens, the day to confirm by and the day of the first email, both counted from today.
  const setRule = (mode, inDays, remindIn = -2) =>
    adm('write', {
      path: 'settings/details',
      data: { mode, by: day(inDays).slice(5), remind: day(remindIn).slice(5) },
    });
  // The reminders sent so far, to one address.
  const mails = to =>
    fs
      .readFileSync(MAIL, 'utf8')
      .split(/^To: /m)
      .filter(mail => mail.startsWith(to) && mail.includes('still right'));

  // ---------- Confirming ----------
  assert.equal((await mine(alex)).ask, false);
  assert(Date.now() - profile(alexId).ok < 60000);
  assert.equal(officeCopy().mobile, '+353 555 0101');
  await save(kim, kimId, { profile: { ...details('Kim Crew', 'kim@example.com'), ok: 4e12 } });
  assert(profile(kimId).ok < Date.now());
  ok('new details count as confirmed, by the server’s clock and not the browser’s');
  age(alexId, 400);
  assert.equal((await mine(alex)).ask, true);
  await save(alex, alexId, record('portal', alexId));
  assert.equal((await mine(alex)).ask, true);
  await setSeason('draft');
  assert.equal((await mine(alex)).ask, true);
  await setSeason('open');
  ok('a year later they are asked again, also before the season is open; saving something else does not confirm');
  await save(alex, alexId, { profile: { ...profile(alexId), mobile: '+353 555 0999', ok: true } });
  assert.equal((await mine(alex)).ask, false);
  assert.equal(officeCopy().mobile, '+353 555 0999');
  assert.equal(officeCopy().name, 'Alex Test');
  ok('confirmed or corrected details reach the race office’s copy at once');

  // ---------- Nothing is sent or deleted by itself ----------
  age(alexId, 900);
  age(kimId, 900);
  await look();
  assert.equal(mails('').length, 0);
  assert.equal((await mine(kim)).until, 0);
  assert(profile(kimId) && profile(alexId));
  ok('unless the race office asks for it, nobody gets an email and nothing is deleted');
  await setRule('remind', 9, 3);
  await look();
  assert.equal(mails('').length, 0);
  await setRule('remind', 9);
  await look();
  await look();
  assert.equal(mails('kim@example.com').length, 1);
  assert(!mails('kim@example.com')[0].includes('delete'));
  reminded(kimId, 15);
  await look();
  await look();
  assert.equal(mails('kim@example.com').length, 2);
  reminded(kimId, 60);
  await setRule('remind', -1);
  await look();
  assert(profile(kimId));
  assert.equal(mails('kim@example.com').length, 2);
  ok('with reminders only, two emails from the day that was set, two weeks apart, and nothing is deleted');

  // ---------- Deleting ----------
  await setRule('delete', -1);
  await look();
  assert(profile(kimId), 'the emails that did not speak of deleting are no warning');
  const warnings = () => mails('kim@example.com').filter(mail => mail.includes('delete'));
  assert.equal(warnings().length, 1);
  assert((await mine(kim)).until > Date.now() + 27 * DAY);
  reminded(kimId, 60);
  await look();
  assert(profile(kimId), 'one warning is not enough');
  assert.equal(warnings().length, 2);
  await look();
  assert(profile(kimId), 'the day in the second email has not come yet');
  assert((await mine(kim)).until > Date.now() + 13 * DAY);
  reminded(alexId, 60);
  await look();
  reminded(alexId, 60);
  ok('deleting needs two emails that say so, each with two weeks to answer, even when the day has long passed');
  sql(
    `INSERT INTO racedesk_crew (id, owner, bid, name, email, expires) VALUES ('old', '${alexId}', 'b1', 'Lee', 'lee@example.com', ${Date.now() - 20 * DAY}), ('new', '${alexId}', 'b1', 'Jo', 'jo@example.com', ${Date.now() + DAY})`,
  );
  reminded(kimId, 60);
  const before = record('portal', kimId);
  await look();
  assert.equal(profile(kimId), undefined);
  assert(record('portal', kimId).cleared);
  assert.equal(record('reminders', kimId), null);
  assert.equal(sql('SELECT id FROM racedesk_crew').trim(), 'new');
  ok('then the details go, and so does an invitation nobody accepted');
  assert(profile(alexId), 'Alex has a race ahead');
  ok('nobody loses their details with a race ahead');
  await save(kim, kimId, before);
  assert.equal(profile(kimId), undefined);
  assert(record('portal', kimId).cleared);
  ok('a page that was still open does not bring them back');
  await setRace(-20);
  await look();
  assert.equal(profile(alexId), undefined);
  assert.deepEqual(Object.keys(officeCopy()).sort(), ['name', 'uid']);
  assert.equal(record('portal', alexId).boats.b1.name, 'Séabhac');
  assert(record('portal', alexId).entries.r1__b1);
  assert(sql("SELECT id FROM racedesk_docs WHERE col='entries' AND gone=0").trim());
  assert.equal((await alex('me')).j.id, alexId);
  ok('after the race the owner’s go too, also from the race office’s copy; account, boat and entry stay');

  // ---------- A race at the end of the year ----------
  // Both warnings came last year, and the day has passed.
  await save(kim, kimId, { profile: { ...details('Kim Crew', 'kim@example.com'), ok: true } });
  age(kimId, 900);
  await adm('write', { path: 'settings/details', data: { mode: 'delete' } });
  await setRace(5);
  await save(alex, alexId, { profile: { ...details('Alex Test', 'alex@example.com'), ok: true } });
  age(alexId, 900);
  const warnedLastYear = JSON.stringify({
    year: year - 1,
    sent: [
      { at: Date.now() - 300 * DAY, until: Date.now() - 60 * DAY },
      { at: Date.now() - 286 * DAY, until: Date.now() - 60 * DAY },
    ],
  });
  for (const id of [alexId, kimId])
    sql(
      `REPLACE INTO racedesk_docs (col, id, rev, gone, body) SELECT 'reminders', '${id}', v, 0, '${warnedLastYear}' FROM racedesk_meta WHERE k='rev'`,
    );
  const sentBefore = mails('').length;
  await look();
  assert.equal(profile(kimId), undefined);
  assert(profile(alexId));
  assert.equal(mails('').length, sentBefore);
  await setRace(-20);
  await look();
  assert.equal(profile(alexId), undefined);
  ok('after the last day of the year the details go, and for somebody with a race two weeks after that race');

  // ---------- Emails that cannot be sent ----------
  await setRule('delete', 9);
  await save(kim, kimId, { profile: { ...details('Kim Crew', 'kim@example.com'), ok: true } });
  assert.equal(record('portal', kimId).cleared, undefined);
  age(kimId, 900);
  const FAKE = '/tmp/tools/fakemail',
    working = fs.readFileSync(FAKE);
  fs.writeFileSync(FAKE, '#!/bin/sh\nexit 1\n');
  await look();
  assert(record('settings', 'details').failed);
  assert.equal(record('reminders', kimId), null);
  fs.writeFileSync(FAKE, working);
  await look();
  assert.equal(record('settings', 'details').failed, undefined);
  assert.equal(record('reminders', kimId).sent.length, 1);
  ok('an email that could not be sent does not count, and the race office is told');
  const seen = (await kim('sync&since=0')).j.docs;
  assert(!seen.some(doc => doc[0] === 'reminders' || doc[0] === 'settings'));
  assert(!(await adm('sync&since=0')).j.docs.some(doc => doc[0] === 'reminders'));
  assert.equal((await mine(kim)).reminded, undefined);
  assert.equal((await kim('write', { path: 'settings/details', data: { mode: 'ask' } })).s, 403);
  ok('only the race office sees who was reminded, and only it can change the rule');

  // ---------- In the browser ----------
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  // Opens the race desk signed in as somebody.
  const open = async (email, width) => {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.on('pageerror', error => errs.push(error.message));
    await page.goto(BASE);
    await page.evaluate(
      body =>
        fetch('api.php?a=login', {
          method: 'POST',
          headers: { 'X-Race-Desk': '1', 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      { email, pass: PASSWORD },
    );
    await page.goto(BASE + '/?details=1');
    await wait(page, 1500);
    return page;
  };
  const phone = await open('kim@example.com', 390);
  assert(phone.url().endsWith('#enter') && !phone.url().includes('details'));
  const question = phone.locator('#confirmdetails');
  assert.match(await question.innerText(), /1 Test Quay, Ireland[^]*Pat Ashore[^]*1D1234567890ABC[^]*deleted/);
  await phone.screenshot({ path: '/tmp/details-phone.png' });
  await phone.goto(BASE + '/#schedule');
  await wait(phone);
  assert.match(await phone.locator('.mynow').innerText(), /Are your details still right/);
  assert(!(await phone.locator('#main').innerText()).includes('Pat Ashore'));
  await phone.click('text=Check them');
  await wait(phone);
  await phone.click('text=These are still right');
  await wait(phone);
  assert.equal(await question.count(), 0);
  assert.equal((await mine(kim)).ask, false);
  ok('one press on My entries confirms; the schedule only asks, and shows no details');
  const owner = await open('alex@example.com', 1280);
  assert.match(await owner.locator('.mynow').innerText(), /Your details were deleted/);
  ok('somebody whose details were deleted is told why');

  const office = await open('office@example.org', 1280);
  await office.goto(BASE + '/#admin-details');
  await wait(office);
  await office.screenshot({ path: '/tmp/details-office.png', fullPage: true });
  assert.match(await office.locator('#main').innerText(), /Everyone has confirmed/);
  await office.selectOption('#detailswho', 'all');
  assert.match(await office.locator('#main').innerText(), /Kim Crew/);
  await setRule('ask', 5);
  await office.reload();
  await wait(office, 1500);
  await office.click('text=Change this');
  await office.selectOption('#d-mode', 'delete');
  await office.click('#dlg-save');
  assert.match(await office.innerText('#dlg-err'), /committee has agreed/);
  await office.screenshot({ path: '/tmp/details-rule.png' });
  await office.selectOption('#d-mode', 'remind');
  await office.fill('#d-by', `${year - 1}-11-02`);
  await office.fill('#d-remind', `${year - 1}-11-20`);
  await office.click('#dlg-save');
  assert.match(await office.innerText('#dlg-err'), /after the first email/);
  await office.fill('#d-by', `${year}-10-15`);
  await office.click('#dlg-save');
  await wait(office);
  assert.deepEqual(record('settings', 'details'), { mode: 'remind', remind: '11-20', by: '10-15' });
  ok('the race office sees who confirmed; deleting can only be chosen with the committee’s agreement ticked');

  // ---------- The privacy notice ----------
  await setRace(12);
  await save(alex, alexId, { profile: { ...details('Alex Test', 'alex@example.com'), ok: true } });
  // The tick beside the start declaration, as the owner sees it.
  const tick = async () => {
    await owner.goto(BASE + '/#enter');
    await owner.reload();
    await wait(owner, 1500);
    await owner.locator('[data-dialog=sign]').first().click();
    return owner.locator('label:has(#d-privacy-on)');
  };
  assert.match(await (await tick()).innerText(), /I consent to ISORA/);
  await office.click('text=Add the notice');
  await office.fill(
    '#d-text',
    '## Who we are\n\nISORA **keeps** this.\n\n- One <b>thing</b>\n- [Us](https://www.isora.org)',
  );
  await office.click('#dlg-save');
  await wait(office);
  const label = await tick();
  assert.equal((await label.innerText()).trim(), 'I have read the privacy notice.');
  await owner.fill('#d-signed', 'Alex Test');
  const [noticePage] = await Promise.all([owner.context().waitForEvent('page'), label.locator('a').click()]);
  await wait(noticePage, 1500);
  assert.match(await noticePage.locator('#main').innerText(), /Privacy notice[^]*Who we are[^]*One <b>thing<\/b>/);
  assert.equal(await owner.inputValue('#d-signed'), 'Alex Test');
  assert.equal(await owner.isChecked('#d-privacy-on'), false);
  await owner.check('#d-agree-on');
  await owner.click('#dlg-save');
  assert.match(await owner.innerText('#dlg-err'), /Tick both/);
  await owner.check('#d-privacy-on');
  await owner.screenshot({ path: '/tmp/details-sign.png' });
  await owner.click('#dlg-save');
  await wait(owner);
  assert.equal(record('portal', alexId).entries.r1__b1.decl.name, 'Alex Test');
  ok('once there is a privacy notice, people say they have read it instead of consenting');
  await noticePage.goto(BASE + '/#register');
  await wait(noticePage);
  assert.equal(await noticePage.locator('a[href="#privacy"]').count(), 1);
  await office.click('text=Change the notice');
  await office.fill('#d-text', '');
  await office.click('#dlg-save');
  await wait(office);
  await noticePage.reload();
  await wait(noticePage, 1500);
  assert.equal(await noticePage.locator('a[href="#privacy"]').count(), 0);
  ok('it is linked from Register, and taking it down removes the links');
  assert.equal((await adm('manage', { id: alexId, do: 'delete' })).s, 200);
  assert.equal(record('reminders', alexId), null);
  for (const page of [phone, owner, office])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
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
