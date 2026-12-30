/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// The race office's page "Race day" on the self-hosted version: every boat in a race, what each still has to do, and how it ended.
// Needs the same test database as t3.js.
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

execSync('mariadb -S /tmp/my/s.sock -uroot -e "DROP DATABASE rd; CREATE DATABASE rd"');

// PHP's own small web server, serving the build in dist/racedesk.
const srv = spawn('php', ['-d', 'sendmail_path=/tmp/tools/fakemail', '-S', 'localhost:8099', '-t', DIST], {
  env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
  detached: true,
  stdio: ['ignore', 'ignore', fs.openSync('/tmp/php.log', 'w')],
});

// verifyLink: the token in the newest email that confirms an address. wait: gives the page time to ask the server and draw.
const verifyLink = () => [...fs.readFileSync(MAIL, 'utf8').matchAll(/\?verify=(\w+)/g)].pop()[1],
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

// Five owners with a boat each, in one race: Ann's boat has done everything but pay, Ben's has done nothing, Cat's still
// waits under Submissions, Dan's is not starting, and Eve's entry is declined.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client();
  await adm('setup', { key: 'a long set-up phrase', name: 'Office One', email: 'office@example.org', pass: PASSWORD });
  const seasonDoc = (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'seasons' && doc[1] === '2027')[2];
  await adm('write', { path: 'seasons/2027', data: { ...seasonDoc, status: 'open' } });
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
        declBy: day(inDays) + 'T07:00',
        status: 'scheduled',
        published: true,
        ...changes,
      },
    });
  await race('r1', 12);
  await race('r2', 20);

  // Makes an owner with a boat, entered in r1. The boats have the names and sail numbers given.
  const enter = async (name, boatName, sail, entry = {}) => {
    const owner = client(),
      email = name.toLowerCase() + '@example.com';
    await owner('register', { name: name + ' Owner', email, pass: PASSWORD });
    assert.equal((await owner('verify', { token: verifyLink() })).s, 200);
    const id = (await owner('me')).j.id;
    const profile = {
      name: name + ' Owner',
      email,
      mobile: '+353 555 01' + sail.slice(-2),
      shoreName: 'Pat',
      shorePhone: '+353 555 0199',
      age: 'over',
      dob: '',
    };
    const saved = await owner('write', {
      path: 'portal/' + id,
      data: {
        profile,
        boats: { b1: { name: boatName, sail, design: 'J/109', cls: 'IRC' } },
        entries: {
          r1__b1: { raceId: 'r1', bid: 'b1', skipper: profile.name, certs: [], withdrawn: false, ...entry },
        },
      },
    });
    assert.equal(saved.s, 200);
    return owner;
  };
  const ann = await enter('Ann', 'Séabhac', 'IRL 9999', { certs: [{ v: 'primary', at: Date.now() - 1000 }] });
  await enter('Ben', 'Borealis', 'IRL 1202');
  const dan = await enter('Dan', 'Dawn', 'IRL 1204');
  const eve = await enter('Eve', 'Echo', 'IRL 1205');

  // ---------- The pages ----------
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const tab = async (width, email = 'office@example.org') => {
    const page = await (await browser.newContext({ viewport: { width, height: 850 } })).newPage();
    page.on('pageerror', error => errs.push(error.stack || error.message));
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
  const poke = async page => {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await wait(page, 1500);
    },
    goTo = async (page, hash) => {
      await page.evaluate(hash => (location.hash = hash), hash);
      await wait(page);
    };
  const office = await tab(1250);
  await goTo(office, 'admin-inbox');
  await office.click('text=Accept all');
  await wait(office, 2500);
  await office.evaluate(async () => {
    const entry = list('entries').find(x => boatName(x.boatId) === 'Echo');
    await Store.patch('entries', entry.id, { status: 'rejected' });
  });
  const cat = await enter('Cat', 'Celtic Mist', 'IRL 1203');
  // Ann confirms the crew list, says that the boat starts, and signs. Dan says that his does not start.
  assert.equal((await ann('crew', { do: 'list', eid: 'r1__b1', people: ['me'], pic: 'me' })).s, 200);
  assert.equal((await ann('day', { do: 'start', eid: 'r1__b1', v: 'yes' })).s, 200);
  assert.equal((await dan('day', { do: 'start', eid: 'r1__b1', v: 'no' })).s, 200);
  assert.equal((await eve('day', { do: 'start', eid: 'r1__b1', v: 'yes' })).s, 409, 'her entry was declined');
  const signed = (await ann('sync&since=0')).j.docs.find(doc => doc[0] === 'portal');
  signed[2].entries.r1__b1.decl = { name: 'Ann Owner', at: Date.now(), ver: 1 };
  assert.equal((await ann('write', { path: 'portal/' + signed[1], data: signed[2] })).s, 200);
  await poke(office);

  // The table as { boat's name: { column: text } }.
  const read = page =>
    page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll('#t-race tbody tr')].map(line => [
          line.querySelector('b').textContent,
          Object.fromEntries([...line.children].map(cell => [cell.dataset.label, cell.innerText.trim()])),
        ]),
      ),
    );
  await office.click('#desk >> text=Race day');
  await wait(office);
  let boats = await read(office);
  console.log(boats);
  assert.deepEqual(Object.keys(boats), ['Borealis', 'Celtic Mist', 'Dawn', 'Séabhac']);
  const seabhac = boats['Séabhac'];
  // the things to do are in the order they are done in, in the columns and in the totals
  const ORDER = [
    'Race entry',
    'Fee',
    'Certificate',
    'Rating',
    'Crew list',
    'Going to start',
    'Start declaration',
    'Finish declaration',
  ];
  assert.deepEqual(Object.keys(seabhac).slice(3), ORDER);
  assert.equal(seabhac.Boat, 'Séabhac\nIRL 9999', 'the sail number is below the name');
  assert.equal(seabhac.Status, '1 to do');
  assert(/due/.test(seabhac.Fee) && seabhac['Start declaration'] === 'Signed' && seabhac['Crew list'] === 'Confirmed');
  assert(/^Starting\s+Edit$/.test(seabhac['Going to start']) && /^\d\.\d{3}/.test(seabhac.Rating));
  assert(/Ann Owner\s+\+353 555 0199/.test(seabhac.Owner));
  assert(/^Not said/.test(boats.Borealis['Going to start']));
  assert(!/Edit/.test(boats['Celtic Mist']['Going to start']), 'nothing to edit before the entry is accepted');
  assert(/1 starting, 1 not starting\./.test(await office.innerText('main')));
  assert.equal(boats.Borealis['Start declaration'], 'Due');
  // the finish has its column before the start too, but is nothing to do yet
  assert.equal(seabhac['Finish declaration'], 'Not due');
  assert.equal(boats['Celtic Mist']['Finish declaration'], 'Not due');
  assert.equal(boats.Dawn['Finish declaration'], 'Not needed');
  assert(!/Finish declaration/.test(await office.innerText('.figs')), 'no total for the finish before the start');
  assert.equal(await office.locator('#rneed option[value=finish]').count(), 0);
  ok('every boat in the race, with what is done and what is still to do');
  assert.equal(boats['Celtic Mist']['Race entry'], 'To accept');
  assert.equal(boats['Celtic Mist'].Rating, 'Once accepted');
  assert(/due/.test(boats['Celtic Mist'].Fee));
  assert.equal(boats.Dawn.Status, '1 to do', 'only the fee');
  assert.equal(boats.Dawn['Crew list'] + boats.Dawn['Start declaration'], 'Not neededNot needed');
  {
    // Dan himself is asked for no more than the race office shows, and neither is he counted on the page Entries.
    const dansPage = await tab(390, 'dan@example.com'),
      card = await dansPage.locator('.entry', { hasText: 'Going to start' }).innerText();
    assert(/Not starting/.test(card) && !/Start declaration|Certificate in use|Rating/.test(card), card);
    assert.equal(await dansPage.locator('[data-dialog=sign]').count(), 0);
    await dansPage.context().close();
    const need = await office.evaluate(() => Admin.need(Admin.entries(entry => boatName(entry.boatId) === 'Dawn')[0]));
    assert.deepEqual([need.open, need.decl[1], need.out], [1, 'Not needed', true]);
  }
  assert(/Echo \(declined\)/.test(await office.innerText('main')));
  ok('entries to accept are there too; a boat not starting only owes the fee; declined ones are named below');
  const figures = await office.innerText('.figs');
  const places = ORDER.slice(0, -1).map(label => figures.indexOf(label));
  assert.deepEqual(
    places,
    [...places].sort((x, y) => x - y),
  );
  assert(places[0] >= 0);
  assert(/3 of 4\s*Race entry/.test(figures) && /2 of 4\s*Start declaration/.test(figures), figures);
  await office.screenshot({ path: '/tmp/r1.png', fullPage: true });
  // the totals stay in one row on a computer, also in a narrow window, and none runs into the next
  for (const width of [700, 1000, 1250]) {
    await office.setViewportSize({ width, height: 900 });
    const row = await office.$$eval('.figs > div', all =>
      all.map(x => ({ top: x.offsetTop, fits: x.scrollWidth <= x.clientWidth })),
    );
    assert.equal(new Set(row.map(x => x.top)).size, 1, `the totals wrap at ${width}`);
    assert(
      row.every(x => x.fits),
      `the totals overlap at ${width}`,
    );
  }
  await office.selectOption('#rneed', 'decl');
  assert.deepEqual(Object.keys(await read(office)), ['Borealis', 'Celtic Mist']);
  await office.selectOption('#rneed', '');
  await office.fill('#rsq', 'ann');
  assert.deepEqual(Object.keys(await read(office)), ['Séabhac']);
  await office.fill('#rsq', '');
  ok('totals, and only the boats that still have one thing to do');

  // from a waiting entry to Submissions, and a boat's own dialog
  await office.click('#t-race >> text=To accept');
  await wait(office);
  assert(office.url().endsWith('#admin-inbox'));
  await goTo(office, 'admin-day-r1');
  await office.click('#t-race >> text=Borealis');
  assert(/Borealis/.test(await office.innerText('#dlg')));
  await office.keyboard.press('Escape');
  // another race goes into the address, and a race without boats says so
  await office.selectOption('#drace', 'r2');
  await wait(office);
  assert(office.url().endsWith('#admin-day-r2'));
  assert(/No boats have entered this race yet/.test(await office.innerText('main')));
  await goTo(office, 'admin-season');
  await office.click('a[href="#admin-day-r1"]');
  await wait(office);
  assert.equal(Object.keys(await read(office)).length, 4);
  // the address of the page this one took over from, and the race stays chosen when coming back from the menu
  await goTo(office, 'admin-race-r2');
  assert(office.url().endsWith('#admin-day-r2'));
  assert.equal(await office.locator('#desk a[aria-current]').innerText(), 'Race day');
  await goTo(office, 'admin-fees');
  await office.click('#desk >> text=Race day');
  await wait(office);
  assert.equal(await office.inputValue('#drace'), 'r2');
  await goTo(office, 'admin-day-r1');
  ok('reached from Season and races, one address for each race');

  // when everything is done the boat is ready; the page follows by itself
  await office.evaluate(async () => {
    const entry = list('entries').find(x => boatName(x.boatId) === 'Séabhac');
    await Store.set('accounts', '2027__' + entry.boatId, {
      ...Admin.account('2027', entry.boatId),
      payments: [{ amt: 5000, at: Date.now(), how: 'Bank' }],
    });
  });
  await wait(office);
  assert.equal((await read(office))['Séabhac'].Status, 'Ready');
  await office.selectOption('#rneed', 'none');
  assert.deepEqual(Object.keys(await read(office)), ['Séabhac']);
  await office.selectOption('#rneed', '');
  ok('a boat with nothing left to do is ready');

  // a choice that the race no longer has counts as all boats
  await office.selectOption('#rneed', 'start');
  assert.deepEqual(Object.keys(await read(office)), ['Borealis', 'Celtic Mist']);
  // after the start the finish column says how the race ended, and the one for the start goes away
  await race('r1', -1, { declBy: '' });
  await poke(office);
  boats = await read(office);
  assert(
    /^Due\s+Said it would start\s+Edit$/.test(boats['Séabhac']['Finish declaration']),
    boats['Séabhac']['Finish declaration'],
  );
  assert(/^Did not start/.test(boats.Dawn['Finish declaration']));
  assert(!('Going to start' in boats.Dawn));
  assert.equal(await office.inputValue('#rneed'), '');
  assert(/Finish declaration/.test(await office.innerText('.figs')));
  assert(
    /1 starting, 1 not starting, 0 finished, 0 retired\.\s+2 not accounted for/.test(await office.innerText('main')),
  );
  assert.equal(await office.locator('[data-act=daycsv]').count(), 0);
  // what a boat says by radio is recorded from its row
  await office.click('#t-race tr:has-text("Borealis") >> text=Edit');
  await office.click('#dlg [data-dialog=dayretire]');
  await office.fill('#d-note', 'Torn sail, going to Pwllheli');
  await office.click('#dlg-save');
  await wait(office, 1500);
  boats = await read(office);
  assert.equal(boats.Borealis['Finish declaration'], 'Retired');
  await office.click('#t-race tr:has-text("Borealis") >> text=Retired');
  const told = await office.innerText('#dlg');
  assert(/Time retired/.test(told) && /Torn sail, going to Pwllheli/.test(told) && /Edit retirement/.test(told), told);
  await office.screenshot({ path: '/tmp/r6.png' });
  await office.keyboard.press('Escape');
  await wait(office, 300);
  assert(/1 retired\.\s+1 not accounted for/.test(await office.innerText('main')));
  assert.equal(await office.locator('[data-act=daycsv]').count(), 1);
  await office.keyboard.press('Escape');
  await wait(office, 300);
  await office.screenshot({ path: '/tmp/r3.png', fullPage: true });
  await race('r1', 12, { status: 'cancelled' });
  await poke(office);
  boats = await read(office);
  assert.equal(boats.Borealis['Start declaration'], 'Not needed');
  assert(/^Not needed/.test(boats.Borealis['Going to start']) && boats.Borealis['Finish declaration'] === 'Not needed');
  assert(/This race is cancelled/.test(await office.innerText('main')));
  await race('r1', 12);
  ok('after the start, and when the race is cancelled');

  // The overview sums up the next race with the same numbers as Race day, and any other within three days of it.
  const figuresNow = () => office.$$eval('.figs', all => all.map(x => x.innerText.replace(/\s+/g, ' ')));
  await poke(office);
  await goTo(office, 'admin-day-r1');
  const [ofRace] = await figuresNow();
  const overview = async () => {
    await poke(office);
    await goTo(office, 'admin');
    return office.$$eval('.brief h2', all => all.map(x => x.innerText.slice(0, 2)));
  };
  assert.deepEqual(await overview(), ['R1']);
  assert.deepEqual(await figuresNow(), [ofRace]);
  assert(
    /4 boats, 1 with nothing left to do\. See the 3/.test(await office.innerText('.brief')),
    await office.innerText('.brief'),
  );
  await race('r2', 15);
  assert.deepEqual(await overview(), ['R1', 'R2']);
  assert(/No boats have entered/.test(await office.locator('.brief').nth(1).innerText()));
  // a race that was sailed yesterday stays beside the one of today, but not one of three days ago
  await race('r1', -1);
  await race('r2', 1);
  assert.deepEqual(await overview(), ['R1', 'R2']);
  assert(/not accounted for/.test(await office.innerText('.brief')));
  // To do names the race. Ann's boat has signed and Dan's is not starting, so Ben's and Cat's are counted.
  await race('r1', -1, { declBy: '' });
  await overview();
  const unsigned = 'R1: 2 boats have not signed their start declaration';
  assert((await office.innerText('.todo')).includes(unsigned), await office.innerText('.todo'));
  await office.screenshot({ path: '/tmp/r7.png', fullPage: true });
  await office.click('.todo >> text=' + unsigned);
  await wait(office);
  assert(office.url().endsWith('#admin-day-r1'));
  assert.equal(await office.inputValue('#rneed'), 'decl');
  assert.deepEqual(Object.keys(await read(office)), ['Borealis', 'Celtic Mist']);
  await office.selectOption('#rneed', '');
  // Ben's boat has two certificates and he never says which one it uses. That is to do until the rating deadline.
  // From then on the primary counts, so nothing is left to choose.
  await office.evaluate(async () => {
    const boat = list('boats').find(x => x.name === 'Borealis');
    await Store.patch('boats', boat.id, { ratings: [{ p: 1.01, s: 0.99, at: Date.now(), src: 'office' }] });
  });
  const certificate = async inDays => {
    await race('r1', inDays, { declBy: '' });
    await poke(office);
    const boat = (await read(office)).Borealis,
      total = (await office.innerText('.figs')).match(/(\d) of 4\s*Certificate/)[1];
    return { says: boat.Certificate, todo: parseInt(boat.Status), total: +total };
  };
  const before = await certificate(5),
    after = await certificate(1);
  assert.equal(before.says, 'Not said');
  assert.equal(after.says, 'Primary, by default');
  assert.equal(after.total, before.total + 1, 'the certificate counts as done');
  assert.equal(after.todo, before.todo - 1);
  await office.screenshot({ path: '/tmp/r8.png', fullPage: true });
  await race('r1', -3);
  assert.deepEqual(await overview(), ['R2']);
  await race('r1', -1);
  // It goes once every boat is accounted for. Ann finishes, but Cat never said anything, so the race stays until she does.
  const ended = { eid: 'r1__b1', time: day(-1) + 'T18:00:00', name: 'The Owner', correct: true };
  const finished = await ann('day', { ...ended, do: 'finish', pen: 'none', told: 'no' });
  assert.equal(finished.s, 200, JSON.stringify(finished.j));
  assert.deepEqual(await overview(), ['R1', 'R2']);
  assert.equal((await cat('day', { ...ended, do: 'retire', note: 'No wind' })).s, 200);
  assert.deepEqual(await overview(), ['R2']);
  await race('r1', 12);
  await race('r2', 14);
  await overview();
  ok('the overview shows the next race, or two that are close together');
  // the deadlines are one line each: four, or all
  assert.equal(await office.locator('.due li').count(), 4);
  await office.screenshot({ path: '/tmp/r4.png', fullPage: true });
  await office.click('text=/Show all \\d+ deadlines/');
  assert((await office.locator('.due li').count()) > 4);
  await office.click('text=Show only the next four');
  assert.equal(await office.locator('.due li').count(), 4);
  await office.click('text=/See the \\d+ with something to do/');
  await wait(office);
  assert(office.url().endsWith('#admin-day-r1'));
  assert.deepEqual(Object.keys(await read(office)), ['Borealis', 'Celtic Mist', 'Dawn']);
  await office.selectOption('#rneed', '');
  ok('from the overview to the boats with something to do, and to all the deadlines');

  const phone = await tab(390);
  await goTo(phone, 'admin-day-r1');
  await phone.screenshot({ path: '/tmp/r2.png', fullPage: true });
  // the name and the sail number are two lines there too, both from the left
  assert.equal((await read(phone)).Borealis.Boat, 'Borealis\nIRL 1202');
  assert.equal(await phone.locator('#t-race button > span > br').count(), 3);
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  // the number of things to do is not covered by another label
  const [status, entry] = await Promise.all(
    ['Status', 'Race entry'].map(label => phone.locator(`#t-race [data-label="${label}"]`).first().boundingBox()),
  );
  assert(
    status.y + status.height <= entry.y + 1 || entry.y + entry.height <= status.y + 1,
    'Status and Race entry overlap',
  );
  await goTo(phone, 'admin');
  await phone.screenshot({ path: '/tmp/r5.png', fullPage: true });
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  ok('fits a phone');
  // the safety list says so when it cannot be loaded, and Refresh tries again
  await office.route(/a=safety/, route => route.abort());
  await goTo(office, 'admin-safety-r1');
  assert(/could not be loaded/.test(await office.innerText('#main')), await office.innerText('#main'));
  await office.unroute(/a=safety/);
  await office.click('text=Refresh');
  await wait(office);
  assert(/on crew lists/.test(await office.innerText('#main')), await office.innerText('#main'));
  while (errs.length && /ERR_FAILED/.test(errs.at(-1))) errs.pop(); // the browser's own line about the failed request
  ok('a safety list that cannot be loaded says so');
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
