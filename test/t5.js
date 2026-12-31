/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Crew accounts and crew lists on the self-hosted version. Needs the same test database as t3.js.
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
assert.equal(Rules.crewBy({}, { date: '2027-05-08' }), '2027-05-06T12:00');
assert.equal(Rules.crewBy({ crew: { day: 6, time: '18:00' } }, { date: '2027-05-08' }), '2027-05-01T18:00');
assert.equal(Rules.crewBy({ crew: { hours: 36 } }, { date: '2027-05-08', time: '08:00' }), '2027-05-06T20:00');
assert.equal(Rules.crewBy({ crew: { off: true } }, { date: '2027-05-08', crewBy: '2027-05-01T10:00' }), '');
ok('deadline rule');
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

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client(),
    ownerApi = client(),
    sam = client(),
    kim = client(),
    anon = client(),
    // the first boat on a race's public entry list
    listed = async id => (await anon('sync&since=0')).j.docs.find(doc => doc[1] === 'e_' + id)[2].items[0];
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
  const skid = await join(ownerApi, 'Alex Test', 'alex@example.com'),
    samid = await join(sam, 'Sam Crew', 'sam@example.com'),
    kimid = await join(kim, 'Kim Young', 'kim@example.com');
  const site = (await adm('sync&since=0')).j.docs,
    S27 = site.find(doc => doc[0] === 'seasons' && doc[1] === '2027')[2];
  await adm('write', { path: 'seasons/2027', data: { ...S27, status: 'open' } });
  const race = (id, code, date) =>
    adm('write', {
      path: 'races/' + id,
      data: {
        seasonId: '2027',
        code,
        name: 'Test race',
        series: 'O',
        date,
        time: '08:00',
        entryBy: day(-1) + 'T08:00',
        ratingBy: day(-1) + 'T08:00',
        declBy: '',
        status: 'scheduled',
        published: true,
      },
    });
  await race('r1', '01O1', day(12));
  await race('r2', '02O2', day(20));
  await race('r0', '00O9', day(-2));
  const boat = {
      name: 'Séabhac',
      sail: 'IRL 9999',
      design: 'J/109',
      cls: 'IRC',
      tcc: 1.012,
      tcc2: null,
      colour: 'White',
      mmsi: '232001',
    },
    ent = id => ({ raceId: id, bid: 'b1', skipper: 'Alex Test', certs: [], withdrawn: false });
  const prof = {
    name: 'Alex Test',
    email: 'alex@example.com',
    mobile: '+353 555 0101',
    shoreName: 'Pat',
    shorePhone: '+353 555 0102',
    age: 'over',
    dob: '',
  };
  await ownerApi('write', {
    path: 'portal/' + skid,
    data: { profile: prof, boats: { b1: boat }, entries: { r1__b1: ent('r1'), r2__b1: ent('r2'), r0__b1: ent('r0') } },
  });

  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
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
  const poke = async page => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await wait(page);
  };
  const office = await tab(1250, 'office@example.org');
  await office.evaluate(() => (location.hash = '#admin-inbox'));
  await wait(office);
  await office.click('text=Accept all');
  await wait(office, 2500);
  const owner = await tab(390, 'alex@example.com');
  assert(/Crew list\s*Not confirmed/.test(await owner.innerText('.entry:has-text("01O1")')));
  ok('skipper sees the crew list as outstanding');
  // invite by email, for someone with an account, and by link for someone without
  await owner.click('.cards [data-dialog=crew]');
  await owner.fill('#d-cname', 'Sam');
  await owner.fill('#d-cemail', 'SAM@example.com');
  await owner.click('[data-act=crewinvite]');
  await wait(owner);
  assert(/emailed to Sam/.test(await owner.innerText('#dlg-body')));
  const samLink = await owner.inputValue('#d-invlink');
  await owner.fill('#d-cname', 'Lee');
  await owner.click('[data-act=crewinvite]');
  await wait(owner);
  const leeLink = await owner.inputValue('#d-invlink');
  assert(/Send this link to Lee/.test(await owner.innerText('#dlg-body')));
  await owner.screenshot({ path: '/tmp/k1.png' });
  await owner.click('text=Close');
  // Sam opens the link in the email, so the page knows the invitation twice: by the link and by Sam's address
  const crewPage = await tab(390, 'sam@example.com');
  await crewPage.goto(samLink);
  await wait(crewPage);
  assert(/Alex Test has invited you[\s\S]*Your details/.test(await crewPage.innerText('main')), 'above all else');
  assert.equal(await crewPage.locator('[data-act=crewjoin]').count(), 1);
  await crewPage.screenshot({ path: '/tmp/k2.png', fullPage: true });
  await crewPage.click('[data-act=crewjoin]');
  await wait(crewPage);
  assert(/You are in the crew of Séabhac/.test(await crewPage.innerText('#dlg[open]')));
  await crewPage.screenshot({ path: '/tmp/k2b.png' });
  assert.equal(await crewPage.locator('[data-act=crewjoin]').count(), 0, 'the accepted invitation is gone');
  assert.equal(await crewPage.inputValue('#d-email'), 'sam@example.com', 'the account fills in what it knows');
  assert.notEqual(await crewPage.inputValue('#d-name'), '');
  await crewPage.fill('#d-mobile', '+353 555 0201');
  await crewPage.fill('#d-name', 'Sam Crew');
  await crewPage.selectOption('#d-age', 'under');
  await crewPage.fill('#d-shoreName', 'Jo');
  await crewPage.fill('#d-shorePhone', '+353 555 0202');
  await crewPage.click('#dlg-save');
  assert(/date of birth/.test(await crewPage.innerText('#dlg-err')));
  await crewPage.fill('#d-dob', '2006-03-04');
  await crewPage.click('#dlg-save');
  await wait(crewPage);
  assert(/not on a crew list/.test(await crewPage.innerText('main')));
  assert(/You are in the crew of Séabhac[\s\S]*nothing more to accept/.test(await crewPage.innerText('main')));
  await crewPage.screenshot({ path: '/tmp/k2c.png', fullPage: true });
  await crewPage.reload();
  await wait(crewPage);
  assert.equal(await crewPage.locator('[data-act=crewjoin]').count(), 0, 'and does not come back');
  ok('invited by email, joined once, told so, details filled in by the crew member');
  const lee = await tab(390, null, leeLink);
  assert(/Join the crew of Séabhac[\s\S]*Alex Test has invited you/.test(await lee.innerText('main')));
  await lee.screenshot({ path: '/tmp/k3.png' });
  await lee.click('text=Join with a new account');
  await wait(lee, 300);
  await lee.fill('#d-name', 'Lee New');
  await lee.fill('#d-email', 'lee@example.com');
  await lee.fill('#d-pass', PASSWORD);
  await lee.click('.sign .primary');
  await wait(lee);
  // a link opened by the wrong person: putting it away, or joining a crew they are in already, does not use it up
  await crewPage.goto(leeLink);
  await wait(crewPage);
  await crewPage.screenshot({ path: '/tmp/k2d.png', fullPage: true });
  await crewPage.click('text=This is not for me');
  await wait(crewPage);
  assert.equal(await crewPage.locator('[data-act=crewjoin]').count(), 0);
  await crewPage.goto(BASE + '/');
  await crewPage.goto(leeLink);
  await wait(crewPage);
  await crewPage.click('[data-act=crewjoin]');
  await wait(crewPage);
  assert.equal(await crewPage.locator('[data-act=crewjoin]').count(), 0);
  // Lee said yes before registering, so confirming the address is all that is left
  await lee.goto(mailLink('verify'));
  await wait(lee, 2500);
  assert(/You are in the crew of Séabhac/.test(await lee.innerText('#dlg[open]')));
  await lee.keyboard.press('Escape');
  ok('invited by link, account created, joined');
  // pick for the race
  await poke(owner);
  const card = owner.locator('.entry', { hasText: '01O1' });
  await card.locator('[data-dialog=crewlist]').click();
  assert(/Lee New[\s\S]*Details missing/.test(await owner.innerText('#dlg-body')));
  await owner.locator('label.check', { hasText: 'Sam Crew' }).click();
  await owner.locator('label.check', { hasText: 'Lee New' }).click();
  await owner.click('#dlg-save');
  assert(/Tick to say/.test(await owner.innerText('#dlg-err')));
  await owner.check('#d-agree-on');
  await owner.screenshot({ path: '/tmp/k4.png' });
  await owner.click('#dlg-save');
  await wait(owner);
  assert(/Some details missing/.test(await card.innerText()));
  ok('list confirmed, missing details flagged');
  const own = JSON.stringify([(await ownerApi('crew')).j, (await ownerApi('sync&since=0')).j]);
  assert(!/0201|0202|2006-03|sam@example/.test(own));
  assert(!/0201|2006-03|Sam Crew/.test(JSON.stringify([(await anon('sync&since=0')).j, (await anon('feed')).j])));
  ok('skipper and public never get crew contact details');
  await poke(crewPage);
  assert(/You are on the crew list/.test(await crewPage.innerText('main')));
  await crewPage.screenshot({ path: '/tmp/k5.png', fullPage: true });
  await crewPage.click('text=I am not sailing');
  await crewPage.click('text=Press again');
  await wait(crewPage);
  assert(/The owner has been emailed/.test(await crewPage.innerText('#toast')));
  assert(/To: alex@example.com[\s\S]*Sam Crew is not sailing on S[\s\S]*01O1/.test(fs.readFileSync(MAIL, 'utf8')));
  await poke(owner);
  assert(/confirm again: Sam Crew off the list/.test(await card.innerText()));
  await owner.screenshot({ path: '/tmp/k5b.png', fullPage: true });
  assert.equal((await adm('safety&race=r1')).j.boats[0].list, 'unconfirmed');
  await office.evaluate(() => (location.hash = '#admin-safety-r1'));
  await wait(office);
  assert(/Crew list not confirmed/.test(await office.innerText('main')));
  ok('crew can come off a list, and the skipper has to confirm again');
  // a draft for the other race, emailed to the crew
  const second = owner.locator('.entry', { hasText: '02O2' });
  await second.locator('[data-dialog=crewlist]').click();
  await owner.locator('label.check', { hasText: 'Sam Crew' }).click();
  await owner.screenshot({ path: '/tmp/d1.png' });
  await owner.click('[data-act=crewdraft]');
  await owner.screenshot({ path: '/tmp/d2.png' });
  await owner.click('#dlg-foot >> text=Cancel');
  assert(await owner.locator('label.check', { hasText: 'Sam Crew' }).locator('input').isChecked(), 'the choices stay');
  await owner.click('[data-act=crewdraft]');
  await owner.check('#d-mail-on');
  await owner.click('#dlg-save');
  await wait(owner);
  assert.equal(await owner.locator('#dlg[open]').count(), 0);
  assert(/Draft saved. 1 person emailed/.test(await owner.innerText('#toast')));
  assert(/Draft not confirmed/.test(await second.innerText()));
  await second.locator('[data-dialog=crewlist]').click();
  assert(/This is the draft of/.test(await owner.innerText('#dlg-body')));
  await owner.screenshot({ path: '/tmp/d3.png' });
  await owner.click('#dlg-foot >> text=Cancel');
  await poke(crewPage);
  assert(
    /02O2[\s\S]*You are down to sail, but the crew list is not confirmed yet/.test(await crewPage.innerText('main')),
  );
  await crewPage.screenshot({ path: '/tmp/d4.png', fullPage: true });
  await crewPage.click('text=I am not sailing');
  await crewPage.click('text=Press again');
  await wait(crewPage);
  await poke(owner);
  assert(/Draft not confirmed: Sam Crew off the list/.test(await second.innerText()));
  ok('a draft crew list, emailed to the crew, who can say they are not sailing');
  await card.locator('[data-dialog=crewlist]').click();
  await owner.locator('label.check', { hasText: 'Sam Crew' }).click();
  await owner.locator('label.check', { hasText: 'Lee New' }).click();
  await owner.check('#d-agree-on');
  await owner.click('#dlg-save');
  await wait(owner);
  assert(/Crew list\s*Confirmed/.test(await card.innerText()));
  assert(!/off the list/.test(await card.innerText()));
  // race office
  await poke(office);
  await office.evaluate(() => (location.hash = '#admin-crew'));
  await wait(office);
  await office.selectOption('#crace', 'r1');
  await wait(office, 300);
  const text = await office.innerText('main');
  assert(/Séabhac/.test(text) && /Confirmed/.test(text) && /Alex Test, Sam Crew/.test(text));
  await office.screenshot({ path: '/tmp/k6.png' });
  await office.click('main [data-dialog=crewoffice]');
  await wait(office);
  await office.screenshot({ path: '/tmp/k7.png' });
  assert(/0201/.test(await office.innerText('#dlg-body')));
  await office.locator('#d-who label.check', { hasText: 'Lee New' }).click();
  await office.click('#dlg-save');
  await wait(office, 1500);
  assert(/Lee New/.test(await office.innerText('main')));
  ok('race office sees the list and can change it');
  await office.click('main [data-dialog=crewoffice]');
  await wait(office);
  await office.click('[data-act=crewsheet]');
  await wait(office);
  assert(!(await office.locator('#dlg[open]').count()) && /Séabhac/.test(await office.innerText('main')));
  await office.click('text=Back to crew lists');
  await wait(office);
  await office.click('text=Emergency sheets');
  await wait(office);
  const sheetText = await office.innerText('main');
  assert(/4 Mar 2006/.test(sheetText) && /\+353 555 0202/.test(sheetText) && /missing/.test(sheetText));
  await office.emulateMedia({ media: 'print' });
  await office.screenshot({ path: '/tmp/k8.png' });
  await office.emulateMedia({ media: 'screen' });
  ok('emergency sheet');
  // deadline settings
  await office.evaluate(() => (location.hash = '#admin-season'));
  await wait(office, 400);
  await office.click('text=Edit season');
  // so long before the start, like the declarations; the race follows, also when it is moved
  assert(await office.isVisible('#d-crewDay'));
  assert(!(await office.isVisible('#d-crew')));
  await office.selectOption('#d-crewMode', 'before');
  assert(!(await office.isVisible('#d-crewDay')));
  await office.click('#dlg-save');
  assert(/Give the time crew lists are due/.test(await office.innerText('#dlg-err')));
  await office.fill('#d-crew', '2');
  await office.selectOption('#d-crewUnit', '24');
  await office.screenshot({ path: '/tmp/crewdue.png' });
  await office.click('#dlg-save');
  await wait(office, 1800);
  assert(/crew lists due 2 days before it/.test(await office.innerText('main')));
  const twoDays = await office.evaluate(() => {
    const race = get('races', 'r1'),
      season = get('seasons', race.seasonId);
    return [Rules.crewBy(season, race), Rules.shiftHours(Rules.raceStart(race), -48), JSON.stringify(season.crew)];
  });
  assert.equal(twoDays[0], twoDays[1]);
  assert.equal(twoDays[2], '{"hours":48}');
  ok('crew lists due so long before the start');
  await office.click('text=Edit season');
  assert.equal(await office.inputValue('#d-crewUnit'), '24');
  await office.selectOption('#d-crewMode', 'weekday');
  await office.selectOption('#d-crewDay', '5');
  await office.fill('#d-crewTime', '18:00');
  await office.click('#dlg-save');
  await wait(office, 1800);
  await office.click('main [data-dialog=race][data-id=r1]');
  assert(/18:00/.test(await office.innerText('#dlg-body')));
  await office.fill('#d-crewBy', day(-1) + 'T09:00');
  await office.click('#dlg-save');
  await wait(office, 1800);
  assert(
    /Friday|18:00/.test(
      JSON.stringify((await anon('sync&since=0')).j.docs.find(doc => doc[1] === 'site')[2].seasons.map(x => x.crew)),
    ),
  );
  await poke(owner);
  await card.locator('[data-dialog=crewlist]').click();
  assert(/marked as late/.test(await owner.innerText('#dlg-body')));
  await owner.check('#d-agree-on');
  await owner.click('#dlg-save');
  await wait(owner);
  await poke(office);
  await office.evaluate(() => (location.hash = '#admin-crew'));
  await wait(office);
  assert(/After the deadline/.test(await office.innerText('main')));
  ok('deadline set for season and race, late changes marked');
  // getting round the rules
  const crew = async (client, body) => await client('crew', body),
    mem = (await ownerApi('crew')).j.boats.b1,
    samc = mem.find(x => x.name === 'Sam Crew').id;
  assert.equal((await crew(ownerApi, { do: 'list', eid: 'r0__b1', people: ['me'] })).j.error, 'closed');
  assert.equal((await crew(adm, { do: 'list', owner: skid, eid: 'r0__b1', people: ['me', samc] })).s, 200);
  ok('after the start only the race office changes a list');
  assert.equal((await crew(kim, { do: 'list', owner: skid, eid: 'r1__b1', people: ['me'] })).s, 404);
  assert.equal((await crew(kim, { do: 'leave', id: samc })).s, 404);
  assert.equal((await crew(kim, { do: 'off', id: samc, eid: 'r1__b1' })).s, 404);
  assert.equal((await crew(ownerApi, { do: 'list', eid: 'r1__b1', people: ['me', kimid] })).s, 400);
  assert.equal((await crew(ownerApi, { do: 'invite', bid: 'nope', name: 'x' })).s, 404);
  assert.equal((await kim('crewof&owner=' + skid + '&bid=b1')).s, 404);
  assert.equal((await anon('crew')).s, 404);
  assert.equal((await crew(anon, { do: 'invite' })).s, 401);
  assert.equal((await kim('write', { path: `crewlists/${skid}~r1__b1`, data: {} })).s, 403);
  assert.equal((await adm('write', { path: `crewlists/${skid}~r1__b1`, data: {} })).s, 403);
  ok('nobody else can change a crew, and no one can be listed without joining');
  const tok = leeLink.split('=')[1];
  assert.equal((await crew(kim, { do: 'join', token: tok })).s, 400);
  assert.equal((await crew(kim, { do: 'join', id: samc })).s, 400);
  const inv = (await crew(ownerApi, { do: 'invite', bid: 'b1', name: 'Kim', email: 'other@example.com' })).j;
  const pend = (await ownerApi('crew')).j.boats.b1.find(x => !x.joined).id;
  assert.equal((await crew(kim, { do: 'join', id: pend })).s, 400);
  assert.equal((await crew(ownerApi, { do: 'join', token: inv.link.split('=')[1] })).s, 400);
  const inv2 = (await crew(ownerApi, { do: 'link', id: pend })).j;
  assert.equal((await crew(kim, { do: 'join', token: inv.link.split('=')[1] })).s, 400);
  assert.equal((await crew(kim, { do: 'join', token: inv2.link.split('=')[1] })).s, 200);
  assert.equal((await crew(kim, { do: 'join', token: inv2.link.split('=')[1] })).s, 400);
  ok('invitations work once, for the right person');
  // the Person In Charge
  assert.equal((await crew(ownerApi, { do: 'list', eid: 'r1__b1', people: ['me'], pic: samc })).s, 400);
  assert.equal((await crew(ownerApi, { do: 'list', eid: 'r1__b1', people: ['me', samc], pic: samc })).s, 200);
  {
    const doc = () => JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='crewlists' AND id='${skid}~r1__b1'`));
    assert.equal(doc().pic, samid);
    assert.equal((await ownerApi('crew')).j.lists.r1__b1.pic, samc);
    assert.equal((await sam('crew')).j.aboard[0].races.find(x => x.eid === 'r1__b1').pic, true);
    const as = { owner: skid, eid: 'r1__b1' };
    assert.equal((await kim('day', { ...as, do: 'start', v: 'yes' })).s, 404);
    assert.equal((await sam('day', { owner: skid, eid: 'r2__b1', do: 'start', v: 'yes' })).s, 404);
    assert.equal((await sam('day', { ...as, do: 'start', v: 'yes' })).s, 200);
    assert.equal((await sam('day', { ...as, do: 'sign', agree: true, privacy: true, name: '' })).s, 400);
    assert.equal((await sam('day', { ...as, do: 'sign', agree: true, privacy: true, name: 'Sam Crew' })).s, 200);
    assert.equal((await sam('day', { ...as, do: 'sign', agree: true, privacy: true, name: 'Sam Crew' })).s, 400);
    const entry = JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='portal' AND id='${skid}'`)).entries.r1__b1;
    assert.equal(entry.decl.name, 'Sam Crew');
    assert.equal(entry.decl.pic, samid);
    const day = JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='raceday' AND id='${skid}~r1__b1'`));
    assert.equal(day.start.v, 'yes');
    assert(/Person In Charge/.test(day.start.by));
    await ownerApi('write', {
      path: 'portal/' + skid,
      data: {
        profile: prof,
        boats: { b1: boat },
        entries: { r1__b1: ent('r1'), r2__b1: ent('r2'), r0__b1: ent('r0') },
      },
    });
    assert.equal(
      JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='portal' AND id='${skid}'`)).entries.r1__b1.decl.name,
      'Sam Crew',
    );
    assert.equal((await crew(ownerApi, { do: 'list', eid: 'r1__b1', people: ['me', samc] })).s, 200);
    assert.equal(doc().pic, samid);
    await crewPage.reload();
    await wait(crewPage, 2500);
    const panel = await crewPage.locator('.mynow').innerText();
    assert(
      /You are Person In Charge/i.test(panel) &&
        /Séabhac IRL 9999/.test(panel) &&
        /Start declaration signed/.test(panel) &&
        /Change start/.test(panel),
      panel,
    );
    await crewPage.screenshot({ path: '/tmp/pic1.png' });
    await owner.reload();
    await wait(owner, 1500);
    await owner.locator('.entry', { hasText: '01O1' }).locator('[data-dialog=crewlist]').click();
    await wait(owner, 400);
    assert.equal(await owner.locator('#d-pic').inputValue(), samc);
    await owner.screenshot({ path: '/tmp/pic2.png' });
    await owner.click('#dlg-foot button:not(.primary)');
    await wait(owner, 300);
    ok('the owner names a Person In Charge, who can sign and say whether the boat starts for that race only');
  }
  // declarations stay open after the start, until the race office closes them; both for the Person In Charge and the owner
  {
    const as = { owner: skid, eid: 'r0__b1' },
      signed = () => JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='portal' AND id='${skid}'`)).entries,
      raceDoc = async id => (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'races' && doc[1] === id)[2],
      ownerSigns = async id =>
        await ownerApi('write', {
          path: 'portal/' + skid,
          data: {
            profile: prof,
            boats: { b1: boat },
            entries: {
              r1__b1: ent('r1'),
              r2__b1: ent('r2'),
              r0__b1: ent('r0'),
              [id + '__b1']: { ...ent(id), decl: { name: 'Alex Test', ver: 1 } },
            },
          },
        }),
      race2 = await raceDoc('r2'),
      setRace2 = more => adm('write', { path: 'races/r2', data: { ...race2, ...more } });
    await setRace2({ declClosed: true });
    let answer = await ownerSigns('r2');
    assert.equal(answer.s, 400);
    assert.equal(answer.j.error, 'closed');
    await setRace2({ declBy: day(-1) + 'T08:00' });
    assert.equal((await ownerSigns('r2')).j.error, 'closed');
    assert(!signed().r2__b1.decl);
    await setRace2({ declBy: day(1) + 'T08:00' });
    assert.equal((await ownerSigns('r2')).s, 200);
    assert.equal(signed().r2__b1.decl.name, 'Alex Test');
    // what was signed in time can still be saved along with everything else after closing
    await setRace2({ declClosed: true });
    assert.equal((await ownerSigns('r2')).s, 200);
    await setRace2({});
    ok('the server refuses an owner who signs after declarations have closed, and only then');
    assert.equal((await crew(adm, { ...as, do: 'list', people: ['me', samc], pic: samc })).s, 200);
    await crewPage.reload();
    await wait(crewPage, 2500);
    assert(/Start declaration not signed/.test(await crewPage.innerText('main')), await crewPage.innerText('main'));
    await crewPage.locator('[data-dialog=picsign][data-eid=r0__b1]').first().click();
    await crewPage.screenshot({ path: '/tmp/pic3.png' });
    await crewPage.click('#dlg-foot button:not(.primary)');
    assert.equal((await sam('day', { ...as, do: 'sign', agree: true, privacy: true, name: 'Sam Crew' })).s, 200);
    assert.equal(signed().r0__b1.decl.name, 'Sam Crew');
    assert.equal((await listed('r0')).decl, true, 'the public list says so at once');
    await crewPage.reload();
    await wait(crewPage, 2500);
    assert.equal(await crewPage.locator('[data-dialog=picsign][data-eid=r0__b1]').count(), 0);
    assert(await crewPage.locator('[data-dialog=dayfinish]').count());
    ok('the Person In Charge can sign after the start as well');
    // They declare the end once. The owner can correct it, and an old page of theirs cannot undo that.
    const ended = { ...as, time: day(-1) + 'T18:00:00' };
    assert.equal((await sam('day', { ...ended, do: 'retire' })).s, 200);
    assert.equal((await ownerApi('day', { ...ended, do: 'retire', note: 'Torn sail' })).s, 200);
    const again = { ...ended, do: 'finish', correct: true, name: 'Sam Crew', pen: 'none', told: 'no' };
    assert.equal((await sam('day', again)).j.error, 'done');
    ok('the Person In Charge cannot undo a correction');
  }
  // moving a race: every deadline keeps its gap to the start, and one that has passed is asked about
  {
    const raceDoc = async () =>
        (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'races' && doc[1] === 'r2')[2],
      back = await raceDoc(),
      setRace = async more => {
        await adm('write', { path: 'races/r2', data: { ...back, ...more } });
        await poke(office);
      },
      openRace = async () => {
        await office.evaluate(() => (location.hash = '#admin-season'));
        await wait(office, 500);
        await office.click('main [data-dialog=race][data-id=r2]');
      },
      // what the dialog's fields hold, and what its box says
      shown = key => office.inputValue('#d-' + key),
      box = () => office.innerText('#d-moves'),
      saveRace = async () => {
        await office.click('#dlg-save');
        await wait(office, 1500);
        return raceDoc();
      };
    // the race is on day(20) at 08:00: entries on the default of seven days, ratings by hand, the crew list by hand
    await setRace({
      entryBy: day(13) + 'T08:00',
      ratingBy: day(16) + 'T12:00',
      declBy: '',
      crewBy: day(18) + 'T21:00',
    });
    await openRace();
    assert.equal(await box(), '');
    await office.fill('#d-date', day(25));
    assert.equal(await shown('entryBy'), day(18) + 'T08:00');
    assert.equal(await shown('ratingBy'), day(21) + 'T12:00');
    assert.equal(await shown('crewBy'), day(23) + 'T21:00');
    assert.equal(await shown('declBy'), '');
    assert(/Rating and certificate:.*12:00, was .*12:00/.test(await box()), await box());
    await office.screenshot({ path: '/tmp/move1.png' });
    // back to the old date, then another date and time with one deadline typed by hand
    await office.fill('#d-date', day(20));
    assert.equal(await shown('ratingBy'), day(16) + 'T12:00');
    assert.equal(await box(), '');
    await office.fill('#d-entryBy', day(10) + 'T10:00');
    await office.fill('#d-date', day(21));
    await office.fill('#d-time', '09:30');
    let now = await saveRace();
    assert.equal(now.date, day(21));
    assert.equal(now.entryBy, day(10) + 'T10:00');
    assert.equal(now.ratingBy, day(17) + 'T13:30');
    assert.equal(now.crewBy, day(19) + 'T22:30');
    assert.equal(now.declBy, '');
    ok('moving a race moves its deadlines by as much, shows them first, and leaves a typed one alone');
    // entries and ratings have closed: nothing is saved until the race office has said what to do about each
    await setRace({ date: day(4), entryBy: day(-3) + 'T08:00', ratingBy: day(-2) + 'T08:00', declBy: '', crewBy: '' });
    await openRace();
    await office.fill('#d-date', day(14));
    assert.equal(await shown('entryBy'), day(-3) + 'T08:00');
    await office.click('#dlg-save');
    await wait(office, 600);
    assert.equal((await raceDoc()).date, day(4));
    await office.selectOption('[data-deadline=entryBy]', { index: 2 });
    await office.selectOption('[data-deadline=ratingBy]', { index: 1 });
    await office.screenshot({ path: '/tmp/move2.png' });
    now = await saveRace();
    assert.equal(now.date, day(14));
    assert.equal(now.entryBy, day(7) + 'T08:00');
    assert.equal(now.ratingBy, day(-2) + 'T08:00');
    // a move so small that they would have closed all the same changes nothing and asks nothing
    await setRace({ date: day(4), entryBy: day(-3) + 'T08:00', ratingBy: day(-3) + 'T08:00', declBy: '', crewBy: '' });
    await openRace();
    await office.fill('#d-date', day(5));
    assert.equal(await office.locator('[data-deadline]').count(), 0);
    assert(/That stays/.test(await box()));
    now = await saveRace();
    assert.equal(now.entryBy, day(-3) + 'T08:00');
    ok('a deadline that has passed opens again only when the race office says so');
    await setRace({});
    await office.evaluate(() => (location.hash = '#admin-crew'));
  }
  // double-handed
  {
    const kimc = (await ownerApi('crew')).j.boats.b1.find(x => x.name === 'Kim Young').id,
      doc = () => JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='crewlists' AND id='${skid}~r1__b1'`));
    const three = await crew(ownerApi, { do: 'list', eid: 'r1__b1', people: ['me', samc, kimc], pic: 'me', two: true });
    assert.equal(three.s, 400);
    assert.equal(three.j.error, 'two');
    assert.equal(
      (await crew(ownerApi, { do: 'list', eid: 'r1__b1', people: ['me', samc], pic: 'me', two: true })).s,
      200,
    );
    assert.equal(doc().two, true);
    assert.equal((await listed('r1')).two, true, 'the public list says so at once');
    assert.equal((await ownerApi('crew')).j.lists.r1__b1.two, true);
    assert.equal((await crew(ownerApi, { do: 'list', eid: 'r1__b1', people: ['me', samc, kimc], pic: 'me' })).s, 400);
    assert.equal(doc().people.length, 2);
    await owner.reload();
    await wait(owner, 1500);
    await owner.locator('.entry', { hasText: '01O1' }).locator('[data-dialog=crewlist]').click();
    await wait(owner, 400);
    assert(await owner.isChecked('#d-two-on'));
    await owner.screenshot({ path: '/tmp/two.png' });
    await owner.click('#dlg-foot button:not(.primary)');
    await wait(owner, 300);
    assert.equal(
      (await crew(ownerApi, { do: 'list', eid: 'r1__b1', people: ['me', samc, kimc], pic: samc, two: false })).s,
      200,
    );
    assert.equal(doc().two, false);
    assert.equal(
      (await crew(ownerApi, { do: 'list', eid: 'r1__b1', people: ['me', samc], pic: samc, two: true })).s,
      200,
    );
    ok('a boat can say it sails double-handed, and its list then holds two people at most');
  }
  // leaving, and deleting an account
  await crew(sam, { do: 'leave', id: samc });
  let crewList = JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='crewlists' AND id='${skid}~r1__b1'`));
  assert(!crewList.people.some(person => person.uid === samid) && !crewList.confirmed && !crewList.pic);
  let past = JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='crewlists' AND id='${skid}~r0__b1'`));
  assert(past.people.some(person => person.uid === samid));
  ok('leaving takes them off races ahead, past lists stay');
  // the race office's copies of two owners: this one, and one whose account is gone already. A third was typed by the
  // race office for somebody without an account
  const details = { mobile: '+353 555 0101', shorePhone: '+353 555 0102', plb: '1D0EA08C52FFBFF', aisMob: '972123456' };
  await adm('write', { path: 'skippers/s1', data: { name: 'Alex Test', ...details, uid: skid } });
  await adm('write', { path: 'skippers/s2', data: { name: 'Gone Before', ...details, uid: 'nobody' } });
  await adm('write', { path: 'skippers/s3', data: { name: 'No Account', ...details } });
  const officeCopy = id => JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='skippers' AND id='${id}'`));
  // an update clears the copy of anybody whose account is gone, and of nobody else
  sql("UPDATE racedesk_meta SET v=2 WHERE k='listsfmt'");
  await anon('sync&since=0');
  assert.deepEqual(officeCopy('s2'), { name: 'Gone Before' });
  assert.equal(officeCopy('s1').mobile, details.mobile);
  // three entries on file: one the owner signed, one declined, and one with a declaration on paper
  const fileEntry = (id, more) =>
      adm('write', {
        path: `entries/${id}__x`,
        data: {
          ...{ raceId: id, boatId: 'x', seasonId: '2027', skipperId: 's1', cls: 'IRC', certs: [], decl: null },
          ...{ portal: { uid: skid, eid: id + '__b1' }, status: 'accepted', ...more },
        },
      }),
    entryOf = id => JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='entries' AND id='${id}__x'`)),
    signedBefore = JSON.parse(sql(`SELECT body FROM racedesk_docs WHERE col='portal' AND id='${skid}'`)).entries,
    paper = { name: 'Alex Test', at: 5, ver: 1, by: 'office', how: 'on paper' };
  // the owner chose the secondary certificate for one race. The first choice is the race office's
  const chosen = { v: 'secondary', at: 7 },
    officeChoice = { v: 'primary', at: 3, by: 'office' };
  sql(
    `UPDATE racedesk_docs SET body=JSON_SET(body, '$.entries.r0__b1.certs', JSON_EXTRACT('${JSON.stringify([chosen])}', '$')) WHERE col='portal' AND id='${skid}'`,
  );
  assert(signedBefore.r0__b1.decl.pic && signedBefore.r2__b1.decl && signedBefore.r1__b1.decl);
  // they take the place of the entries accepted earlier, because an owner's entry can be on file only once
  for (const [col, id, entry] of (await adm('sync&since=0')).j.docs)
    if (col === 'entries' && entry.portal?.uid === skid) await adm('write', { path: 'entries/' + id, delete: true });
  await fileEntry('r0', { certs: [officeChoice] });
  await fileEntry('r1', { status: 'rejected' });
  await fileEntry('r2', { decl: paper });
  assert.equal((await adm('manage', { id: skid, do: 'delete' })).s, 200);
  const { name, at, ver } = signedBefore.r0__b1.decl;
  assert.deepEqual(entryOf('r0').decl, { name, at, ver, by: 'portal' });
  assert.deepEqual(entryOf('r0').certs, [officeChoice, { ...chosen, by: 'portal' }]);
  assert.equal(entryOf('r1').decl, null);
  assert.deepEqual(entryOf('r2').decl, paper);
  ok('the declaration somebody signed stays with the entry when their account is deleted: name, time and wording only');
  ok('so do their certificate choices');
  assert.deepEqual(officeCopy('s1'), { name: 'Alex Test' });
  assert.equal(officeCopy('s3').mobile, details.mobile);
  const kept = sql("SELECT col, id FROM racedesk_docs WHERE body LIKE '%0101%' OR body LIKE '%0102%'").trim();
  assert.equal(kept, 'skippers\ts3');
  ok("deleting an account clears the race office's copy of the person's details, but for the name");
  assert.equal(sql('SELECT COUNT(*) FROM racedesk_crew').trim(), '0');
  assert.deepEqual((await kim('crew')).j.aboard, []);
  // The race office keeps the crew lists until two weeks after the race. Then the daily look clears them.
  const listCount = () => +sql("SELECT COUNT(*) FROM racedesk_docs WHERE col='crewlists' AND gone=0"),
    dailyLook = async () => {
      sql("UPDATE racedesk_meta SET v=0 WHERE k='detailsnext'");
      assert.equal((await kim('ratings', {})).s, 200);
    };
  const datesOf = days =>
    sql(`UPDATE racedesk_docs SET body=JSON_SET(body, '$.date', '${day(days)}') WHERE col='races' AND gone=0`);
  assert(listCount() > 0);
  datesOf(-13);
  await dailyLook();
  assert(listCount() > 0, 'still there 13 days after the race');
  datesOf(-15);
  await dailyLook();
  assert.equal(listCount(), 0);
  ok('deleting an account removes its crew, and its crew lists two weeks after the race');
  // switched off, and a site installed before crew lists existed
  sql("DROP TABLE racedesk_crew; DELETE FROM racedesk_meta WHERE k='crew'");
  assert.equal((await kim('crew')).s, 200);
  ok('older installs add the crew table by themselves');
  await adm('write', { path: 'seasons/2027', data: { ...S27, status: 'open', crew: { off: true } } });
  await poke(office);
  await office.selectOption('#season', '2027').catch(() => {});
  await wait(office);
  assert(/not collected here/.test(await office.innerText('main')));
  ok('can be switched off');
  for (const path of [crewPage, lee])
    assert.equal(await path.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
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
