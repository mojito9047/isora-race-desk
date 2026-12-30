/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Registering and Crew Match on the self-hosted version. Needs the same test database as t3.js. Pictures go in /tmp/finder.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  Lists = require('./lists.js'),
  assert = require('assert');
const DIST = __dirname + '/../dist/racedesk',
  BASE = 'http://localhost:8099',
  MAIL = '/tmp/mails.txt',
  OUT = '/tmp/finder',
  ok = message => console.log('ok', message),
  PASSWORD = 'a good password';
fs.mkdirSync(OUT, { recursive: true });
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
const mails = () => (fs.existsSync(MAIL) ? fs.readFileSync(MAIL, 'utf8') : ''),
  mailLink = kind => [...mails().matchAll(new RegExp(`${BASE}/\\?${kind}=\\w+`, 'g'))].pop()[0],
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
const day = days => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
Lists.start({ irc: Lists.SEABHAC });

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 700));
  const adm = client(),
    ownerApi = client(),
    sam = client(),
    kid = client(),
    anon = client(),
    zed = client();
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
    kidid = await join(kid, 'Kit Young', 'kit@example.com'),
    zedid = await join(zed, 'Zed Other', 'zed@example.com');
  const S27 = (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'seasons' && doc[1] === '2027')[2];
  await adm('write', { path: 'seasons/2027', data: { ...S27, status: 'open' } });
  for (const [id, code, name] of [
    ['r1', '01O1', 12],
    ['r2', '02O2', 20],
    ['r3', '03O3', 30],
    ['r0', '00O9', -2],
  ])
    await adm('write', {
      path: 'races/' + id,
      data: {
        seasonId: '2027',
        code,
        name: 'Test race',
        series: 'O',
        date: day(name),
        time: '08:00',
        entryBy: day(5) + 'T08:00',
        ratingBy: day(5) + 'T08:00',
        declBy: '',
        status: 'scheduled',
        published: true,
      },
    });
  const boat = {
      name: 'Séabhac',
      sail: 'IRL 9999',
      design: 'J/109',
      club: 'Test Club',
      cls: 'IRC',
      tcc: 1.012,
      tcc2: null,
    },
    ent = (id, bid = 'b1') => ({ raceId: id, bid, skipper: 'Alex Test', certs: [], withdrawn: false });
  const prof = (name, email, x = {}) => ({
    name,
    email,
    mobile: '+353 555 0101',
    shoreName: 'Pat',
    shorePhone: '+353 555 0102',
    age: 'over',
    dob: '',
    ...x,
  });
  await ownerApi('write', {
    path: 'portal/' + skid,
    data: {
      profile: prof('Alex Test', 'alex@example.com'),
      boats: { b1: boat },
      entries: { r1__b1: ent('r1'), r2__b1: ent('r2') },
    },
  });
  await zed('write', {
    path: 'portal/' + zedid,
    data: {
      profile: prof('Zed Other', 'zed@example.com'),
      boats: { b1: { ...boat, name: 'Unknown', sail: 'GBR 1' } },
      entries: { r1__b1: ent('r1') },
    },
  });

  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const tab = async (width, url = BASE + '/') => {
    const page = await (await browser.newContext({ viewport: { width: width, height: 850 } })).newPage();
    page.on('pageerror', error => errs.push(error.stack));
    page.on(
      'console',
      message => message.type() === 'error' && !/status of 4/.test(message.text()) && errs.push(message.text()),
    );
    await page.goto(url);
    await wait(page);
    return page;
  };
  const signIn = async (page, email) => {
    await page.goto(BASE + '/#enter');
    await wait(page, 300);
    if (!(await page.locator('.sign[data-mode=login]').count())) await page.click('text=I already have an account');
    await page.fill('#d-email', email);
    await page.fill('#d-pass', PASSWORD);
    await page.click('.sign .primary');
    await wait(page, 1700);
  };
  const goTo = async (page, hash) => {
      await page.evaluate(hash => {
        location.hash = hash;
      }, hash);
      await wait(page, 400);
    },
    poke = async page => {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await wait(page);
    },
    main = page => page.innerText('#main'),
    shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });

  // a race office page publishes the races
  const office = await tab(1250);
  await signIn(office, 'office@example.org');
  await goTo(office, 'admin');
  await wait(office, 2500);
  // a visitor
  const crewPage = await tab(360);
  assert(/Register/.test(await crewPage.innerText('#nav')) && !/My entries/.test(await crewPage.innerText('#nav')));
  await shot(crewPage, 'schedule-360');
  await crewPage.click('text=Register to race');
  await wait(crewPage, 300);
  assert(/I own or manage a boat[\s\S]*I'm crew/.test(await main(crewPage)));
  await crewPage.click('text=Read the crew guide');
  await wait(crewPage, 300);
  assert(
    /#guide-crew$/.test(crewPage.url()) &&
      /guide for crew[\s\S]*Join a boat that has invited you/.test(await main(crewPage)),
  );
  assert.equal(await crewPage.locator('#main ol').count(), 6);
  assert(!/\*\*|##/.test(await main(crewPage)));
  await shot(crewPage, 'guide-360');
  await crewPage.click('text=Read the owner guide');
  await wait(crewPage, 300);
  assert(/10\. Say whether you will start/.test(await main(crewPage)));
  await crewPage.click('.guide nav >> text=Find crew');
  await wait(crewPage, 300);
  assert(await crewPage.evaluate(() => document.querySelector('#g-find-crew').getBoundingClientRect().top < 200));
  await crewPage.setViewportSize({ width: 1200, height: 850 });
  await shot(crewPage, 'guide-1200');
  await crewPage.setViewportSize({ width: 360, height: 850 });
  await goTo(crewPage, 'guide-nothing');
  assert(/Crew guide[\s\S]*Owner guide/.test(await main(crewPage)));
  await goTo(crewPage, 'register');
  await shot(crewPage, 'register-360');
  await goTo(crewPage, 'finder');
  assert(/Register/.test(await main(crewPage)));
  const visitor = await tab(1200, BASE + '/#register');
  await shot(visitor, 'register-1200');
  await visitor.click('text=Register as a boat owner');
  await wait(visitor, 400);
  assert(/Create an account/.test(await main(visitor)));
  await goTo(crewPage, 'register');
  await crewPage.click('text=Register as crew');
  await wait(crewPage, 400);
  await crewPage.fill('#d-name', 'Sam Crew');
  await crewPage.fill('#d-email', 'sam@example.com');
  await crewPage.fill('#d-pass', PASSWORD);
  await crewPage.click('.sign .primary');
  await wait(crewPage, 1200);
  await crewPage.goto(mailLink('verify'));
  await wait(crewPage, 2200);
  assert(/#finder$/.test(crewPage.url()), crewPage.url());
  assert(
    /My entries[\s\S]*Crew Match/.test(await crewPage.innerText('#nav')) &&
      !/Register/.test(await crewPage.innerText('#nav')),
  );
  ok('visitors see Register, and someone who registers as crew lands on Crew Match');
  await sam('login', { email: 'sam@example.com', pass: PASSWORD });
  const samid = (await sam('me')).j.id;

  // who may do what
  assert.equal((await anon('finder')).s, 404);
  assert.equal((await anon('finder', { do: 'seek' })).s, 401);
  assert.equal((await sam('finder', { do: 'seek', level: 'some' })).j.error, 'profile');
  await crewPage.click('text=Add your details');
  for (const [key, value] of Object.entries({
    name: 'Sam Crew',
    email: 'sam@example.com',
    mobile: '+353 555 0199',
    shoreName: 'Lee',
    shorePhone: '+353 555 0103',
  }))
    await crewPage.fill('#d-' + key, value);
  await crewPage.selectOption('#d-age', 'over');
  await crewPage.click('#dlg-save');
  await wait(crewPage);
  await kid('write', {
    path: 'portal/' + kidid,
    data: { profile: prof('Kit Young', 'kit@example.com', { age: 'under', dob: day(-365 * 16) }) },
  });
  assert.equal((await kid('finder', { do: 'seek', level: 'new' })).j.error, 'age');
  ok('details needed, and nobody under 18');
  await crewPage.click('text=List myself as crew');
  await crewPage.selectOption('#d-level', 'regular');
  await crewPage.fill('#d-where', 'Pwllheli');
  await crewPage.fill('#d-note', 'Bowman, 6 seasons.');
  await crewPage.check('#d-races-r1');
  await crewPage.check('#d-races-r3');
  await shot(crewPage, 'seek-360');
  await crewPage.click('#dlg-save');
  await wait(crewPage);
  assert(/Showing/.test(await main(crewPage)));
  const secret = json => /555 0199|sam@example/.test(JSON.stringify(json));
  let view = (await ownerApi('finder')).j;
  assert(!view.sees && !view.crew.length && !view.boats.length);
  assert.equal((await ownerApi('finder', { do: 'offer', bid: 'b1', n: 1, races: ['r1'] })).j.error, 'boat');
  ok('a skipper whose entry is not accepted sees no crew and can offer nothing');
  await poke(office);
  await goTo(office, 'admin-inbox');
  const row = office.locator('.inbox li', { hasText: 'Séabhac' });
  for (let i = 0; i < 6; i++) {
    if (await row.locator('[data-act=accept]').count()) await row.locator('[data-act=accept]').first().click();
    await wait(office, 1300);
  }
  view = (await ownerApi('finder')).j;
  assert(view.sees);
  assert.deepEqual(view.boats[0].races.sort(), ['r1', 'r2']);
  assert.equal(view.crew[0].name, 'Sam Crew');
  assert.deepEqual(view.crew[0].races.sort(), ['r1', 'r3']);
  assert(!secret(view) && !JSON.stringify(view).includes(samid));
  assert(!(await zed('finder')).j.sees);
  assert(!(await adm('sync&since=0')).j.docs.some(doc => ['seekers', 'places', 'asks'].includes(doc[0])));
  ok('once accepted, the skipper sees the crew, without phone, email or account');

  // the skipper asks, the crew says yes, and joins the boat
  const owner = await tab(1200);
  await signIn(owner, 'alex@example.com');
  await goTo(owner, 'finder');
  await owner.click('text=Offer a place');
  assert(!(await owner.locator('#d-races-r3').count()));
  await owner.fill('#d-n', '2');
  await owner.fill('#d-note', 'Two for the foredeck.');
  await owner.check('#d-races-r1');
  await shot(owner, 'offer-1200');
  await owner.click('#dlg-save');
  await wait(owner);
  assert.equal((await zed('finder', { do: 'ask', ref: view.crew[0].ref, bid: 'b1' })).s, 403);
  await owner.click('[data-dialog=fask]');
  await owner.fill('#d-msg', 'We need a bowman <b>now</b>.');
  await owner.click('#dlg-save');
  await wait(owner);
  assert(/They have not answered yet/.test(await main(owner)));
  await shot(owner, 'skipper-1200');
  assert(!secret((await ownerApi('finder')).j));
  assert(/alex@example|To: sam@example.com[\s\S]*Crew Match/i.test(mails()) && !/bowman/.test(mails()));
  await poke(crewPage);
  assert(/Crew Match\s*1/.test(await crewPage.innerText('#nav')));
  assert(/<b>now<\/b>/.test(await main(crewPage)));
  await shot(crewPage, 'asked-360');
  assert.equal((await sam('finder', { do: 'ask', ref: (await sam('finder')).j.places[0].ref })).j.error, 'again');
  await crewPage.click('text=Yes, share my number');
  await wait(crewPage);
  assert(/0101/.test(await main(crewPage)));
  await poke(owner);
  assert(/0199[\s\S]*sam@example.com/.test(await main(owner)));
  await shot(owner, 'yes-1200');
  await owner.click("text=Invite to Séabhac's crew");
  await wait(owner);
  assert(/Invited to the crew/.test(await main(owner)));
  await poke(crewPage);
  await goTo(crewPage, 'enter');
  await crewPage.click('text=Join the crew');
  await wait(crewPage);
  assert.equal((await ownerApi('crew')).j.boats.b1[0].name, 'Sam Crew');
  ok('asked, answered, details shared both ways, invited and in the crew');
  const id = (await ownerApi('finder')).j.asks[0].id;
  assert.equal((await zed('finder', { do: 'drop', id })).s, 404);
  assert.equal((await sam('finder', { do: 'drop', id })).s, 200);
  view = (await ownerApi('finder')).j;
  assert(!secret(view));
  assert.equal(view.asks[0].state, 'no');
  assert.equal((await ownerApi('finder', { do: 'ask', ref: view.crew[0].ref, bid: 'b1' })).j.error, 'again');
  ok('details can be taken back, and a no is final');

  // the organizers' guide: the race office only, and in no file a browser can fetch
  const PHRASE = 'Deal with submissions';
  assert.equal((await anon('guide')).s, 404);
  assert.equal((await sam('guide')).s, 404);
  assert.equal((await ownerApi('guide')).s, 404);
  assert((await adm('guide')).j.text.includes(PHRASE));
  for (const file of fs.readdirSync(DIST))
    if (fs.statSync(DIST + '/' + file).isFile())
      assert(!fs.readFileSync(DIST + '/' + file, 'utf8').includes(PHRASE), file);
  assert(!(await (await fetch(BASE + '/inc/organizer.php')).text()).includes(PHRASE));
  await goTo(crewPage, 'admin-guide');
  assert(!(await main(crewPage)).includes(PHRASE));
  await goTo(crewPage, 'finder');
  await goTo(office, 'admin-guide');
  await wait(office, 1500);
  assert(
    (await main(office)).includes(PHRASE) &&
      /Who can do what/.test(await office.innerText('.guide nav')) &&
      !/\*\*|##/.test(await main(office)),
  );
  await shot(office, 'office-guide-1250');
  await office.setViewportSize({ width: 360, height: 850 });
  await wait(office, 300);
  assert(await office.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await shot(office, 'office-guide-360');
  await office.setViewportSize({ width: 1250, height: 850 });
  ok("the organizers' guide is in the race office, and nobody else can read it");
  // the YB fleet sheet: the race office only, YB's own workbook with this race's boats
  const workbook = async (cookieOf, race) => {
    const response = await fetch(BASE + '/api.php?a=fleetsheet&race=' + race, { headers: { cookie: cookieOf } });
    return {
      s: response.status,
      type: response.headers.get('content-type'),
      name: response.headers.get('content-disposition'),
      buf: Buffer.from(await response.arrayBuffer()),
    };
  };
  const cookies = async page => (await page.context().cookies()).map(x => `${x.name}=${x.value}`).join('; ');
  assert.equal((await workbook('', 'r1')).s, 404);
  assert.equal((await workbook(await cookies(owner), 'r1')).s, 404);
  assert.equal((await workbook(await cookies(office), 'nothing')).s, 404);
  await ownerApi('write', {
    path: 'portal/' + skid,
    data: { boats: { b1: { ...boat, tracker: 'Own YB tracker', trackerNo: 'YB-4411' } } },
  });
  await poke(office);
  await goTo(office, 'admin-inbox');
  for (let i = 0; i < 3; i++) {
    if (await office.locator('[data-act=accept]').count()) await office.locator('[data-act=accept]').first().click();
    await wait(office, 1300);
  }
  const x = await workbook(await cookies(office), 'r1');
  assert.equal(x.s, 200);
  assert(/spreadsheetml/.test(x.type));
  assert.equal(x.name, `attachment; filename="${day(12).slice(0, 4)}_ISORA_01O1_Test_race_Fleetsheet.xlsx"`);
  fs.writeFileSync(OUT + '/fleet.xlsx', x.buf);
  const cells = JSON.parse(
    execSync(
      `python3 -c "import openpyxl,json,sys; w=openpyxl.load_workbook(sys.argv[1]); s=w['Fleet Info']; print(json.dumps([[c.value for c in r] for r in s.iter_rows(min_row=5,max_row=9)])); assert w.sheetnames==['Fleet Info','Lookups']" ${OUT}/fleet.xlsx`,
    ).toString(),
  );
  assert.deepEqual(cells[0].slice(17, 23), [
    'Line Honours',
    'IRC Overall',
    'IRC Class 0',
    'IRC Class 1',
    'IRC Class 2',
    'IRC 2-Handed',
  ]);
  assert.equal(cells[0][2], 'Yacht Name');
  const frow = cells[2];
  assert.deepEqual(frow.slice(0, 13), [
    null,
    'YB-4411',
    'Séabhac',
    1.012,
    null,
    null,
    'Alex Test',
    'Alex Test',
    'MEDIUM MONOHULL',
    'J/109',
    null,
    'IRL 9999',
    null,
  ]);
  assert.deepEqual(frow.slice(17, 23), ['X', 'X', null, 'X', null, null]);
  assert.equal(cells[3][2], 'Unknown');
  assert.equal(cells[3][1], null);
  assert.equal(
    cells[4].every(value => value == null),
    true,
  );
  await goTo(office, 'admin-day');
  assert.equal(await office.locator('#main a[download]').count(), 1);
  assert(/a=fleetsheet&race=/.test(await office.locator('#main a[download]').getAttribute('href')));
  await shot(office, 'day-1250');
  ok("the YB fleet sheet has the race's boats in YB's layout, for the race office only");
  // the season's own rating bands decide the IRC class
  {
    const cur = async () =>
        (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'seasons' && doc[1] === '2027')[2],
      col = async () => {
        const y = await workbook(await cookies(office), 'r1');
        fs.writeFileSync(OUT + '/fleet2.xlsx', y.buf);
        return JSON.parse(
          execSync(
            `python3 -W ignore -c "import openpyxl,json,sys; s=openpyxl.load_workbook(sys.argv[1])['Fleet Info']; print(json.dumps([c.value for c in list(s.iter_rows(min_row=7,max_row=7))[0]][17:23]))" ${OUT}/fleet2.xlsx`,
          ).toString(),
        );
      };
    await adm('write', { path: 'seasons/2027', data: { ...(await cur()), bands: [1.2, 1.1] } });
    assert.deepEqual(await col(), ['X', 'X', null, null, 'X', null]);
    await adm('write', { path: 'seasons/2027', data: { ...(await cur()), bands: [1.0, 0.95] } });
    assert.deepEqual(await col(), ['X', 'X', 'X', null, null, null]);
    const feed = (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'public' && doc[1] === 'e_r1');
    const seasonBefore = await cur();
    delete seasonBefore.bands;
    await adm('write', { path: 'seasons/2027', data: seasonBefore });
    assert.deepEqual(await col(), ['X', 'X', null, 'X', null, null]);
    ok("the IRC class comes from the season's rating bands");
  }
  // a boat's photo: added by the skipper, fetched by anyone who has its address, and in the fleet sheet
  const jpg = fs.readFileSync('/tmp/boat.jpg').toString('base64');
  assert.equal((await anon('photo', { data: jpg })).s, 401);
  assert.equal((await ownerApi('photo', { data: Buffer.from('<?php echo 1;').toString('base64') })).j.error, 'photo');
  assert.equal(
    (await ownerApi('photo', { data: fs.readFileSync('/tmp/boat.png').toString('base64').slice(0, 200000) })).j.error,
    'photo',
  );
  await poke(owner);
  await goTo(owner, 'enter');
  await owner.click('text=Edit boat');
  await owner.setInputFiles('#d-photofile', '/tmp/boat.png');
  await wait(owner, 1500);
  const pid = await owner.inputValue('#d-photo');
  assert(/^[0-9a-f]{32}$/.test(pid), pid);
  await owner.locator('#d-photobox').scrollIntoViewIfNeeded();
  await shot(owner, 'photo-1200');
  await owner.click('#dlg-save');
  await wait(owner, 1200);
  assert.equal(await owner.locator('#main img.thumb').count(), 1);
  const got = await fetch(BASE + '/api.php?a=photo&id=' + pid);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'image/jpeg');
  const pic = Buffer.from(await got.arrayBuffer());
  assert(pic[0] === 0xff && pic[1] === 0xd8 && pic.length < 190000);
  fs.writeFileSync(OUT + '/got.jpg', pic);
  assert.equal(
    execSync(`python3 -c "from PIL import Image; print(max(Image.open('${OUT}/got.jpg').size))"`).toString().trim(),
    '1200',
  );
  assert.equal((await fetch(BASE + '/api.php?a=photo&id=' + '0'.repeat(32))).status, 404);
  assert.equal((await fetch(BASE + '/api.php?a=photo&id=../x')).status, 404);
  assert(!JSON.stringify((await adm('sync&since=0')).j).includes('/9j/'));
  const cellM7 = async file => {
    fs.writeFileSync(OUT + file, (await workbook(await cookies(office), 'r1')).buf);
    return execSync(
      `python3 -W ignore -c "import openpyxl; print(openpyxl.load_workbook('${OUT}${file}')['Fleet Info']['M7'].value)"`,
    )
      .toString()
      .trim();
  };
  assert.equal(await cellM7('/fleet1.xlsx'), 'None'); // not in the sheet until the race office has accepted the change
  await poke(office);
  await goTo(office, 'admin-inbox');
  await wait(office, 1200);
  await office.locator('#main [data-act=accept]').first().click();
  await wait(office, 1800);
  fs.writeFileSync(OUT + '/fleet2.xlsx', (await workbook(await cookies(office), 'r1')).buf);
  assert.equal(
    execSync(
      `python3 -W ignore -c "import openpyxl; print(openpyxl.load_workbook('${OUT}/fleet2.xlsx')['Fleet Info']['M7'].value)"`,
    )
      .toString()
      .trim(),
    BASE + '/api.php?a=photo&id=' + pid,
  );
  await owner.click('text=Edit boat');
  await owner.setInputFiles('#d-photofile', '/tmp/boat.jpg');
  await wait(owner, 1500);
  const pid2 = await owner.inputValue('#d-photo');
  assert(pid2 !== pid);
  await owner.setInputFiles('#d-photofile', '/tmp/boat.png');
  await wait(owner, 1500);
  assert.equal((await fetch(BASE + '/api.php?a=photo&id=' + pid2)).status, 404);
  await owner.click('[data-act=photodrop]');
  await owner.click('#dlg-save');
  await wait(owner, 1200);
  assert.equal(await owner.locator('#main img.thumb').count(), 0);
  await poke(office);
  await goTo(office, 'admin-boats');
  await office.locator('#main td button', { hasText: 'Séabhac' }).click();
  await office.setInputFiles('#d-photofile', '/tmp/boat.jpg');
  await wait(office, 1500);
  const pid3 = await office.inputValue('#d-photo');
  await office.click('#dlg-save');
  await wait(office, 1500);
  assert.equal(
    (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'boats' && doc[2]?.name === 'Séabhac')[2].photo,
    pid3,
  );
  fs.writeFileSync(OUT + '/fleet3.xlsx', (await workbook(await cookies(office), 'r1')).buf);
  assert(
    execSync(
      `python3 -W ignore -c "import openpyxl; print(openpyxl.load_workbook('${OUT}/fleet3.xlsx')['Fleet Info']['M7'].value)"`,
    )
      .toString()
      .trim()
      .endsWith(pid3),
  );
  ok('a boat photo is made small, kept, shown to anyone with its address, and listed in the fleet sheet');

  // The entry lists show a small copy of it, all of them fetched in one request.
  const pictures = async ids => (await (await fetch(BASE + '/api.php?a=pictures&ids=' + ids)).json()).pictures,
    smallOf = (await pictures([pid3, '0'.repeat(32), '../x']))[pid3];
  assert.deepEqual(Object.keys(await pictures([pid3, '0'.repeat(32), '../x'])), [pid3]);
  assert(smallOf.startsWith('/9j/') && smallOf.length < 12000, 'a small JPEG');
  assert.deepEqual(await pictures(''), {});
  sql(`UPDATE racedesk_docs SET body = JSON_REMOVE(body, '$.small') WHERE col = 'photos' AND id = '${pid3}'`);
  assert.equal((await pictures(pid3))[pid3], smallOf, 'a photo from an earlier version');
  // the race office's page and the server publish the same list, so that they do not keep replacing each other's
  await adm('write', {
    path: 'entries/r1__plain',
    data: { raceId: 'r1', seasonId: '2027', boatId: 'plain', cls: 'IRC', status: 'accepted', certs: [], log: [] },
  });
  await adm('write', { path: 'boats/plain', data: { name: 'Plain', sail: 'IRL 1', cls: 'IRC', ratings: [] } });
  await poke(office);
  await wait(office, 2500);
  const list1 = (await adm('sync&since=0')).j.docs.find(doc => doc[0] === 'public' && doc[1] === 'e_r1')[2];
  assert.equal(list1.items.find(item => item.boat === 'Séabhac').photo, pid3);
  assert.equal(JSON.stringify(await office.evaluate(() => Admin.projection().e_r1)), JSON.stringify(list1));
  for (const [width, name] of [
    [1200, 'wide'],
    [390, 'phone'],
  ]) {
    const reader = await tab(width),
      asked = [];
    reader.on('request', request => /a=(pictures|photo)/.test(request.url()) && asked.push(request.url()));
    await reader.goto(BASE + '/#entries');
    await wait(reader, 2500);
    assert.equal(await reader.locator('#t-season .pic img').count(), 1);
    assert(await reader.locator('#t-season .pic img').evaluate(image => image.complete && image.naturalWidth <= 120));
    await shot(reader, 'pictures-season-' + name);
    await reader.selectOption('#race', 'r1');
    await wait(reader, 500);
    assert.equal(await reader.locator('#t-plist .pic img').count(), 1);
    assert.equal(await reader.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    assert.equal(asked.length, 1, 'one request for all the pictures');
    // the boats' names stand in line, with a picture or without
    const starts = await reader
      .locator('#t-plist td:first-child b')
      .evaluateAll(names => new Set(names.map(name => Math.round(name.getBoundingClientRect().left))).size);
    if (width > 1000) assert.equal(starts, 1);
    await shot(reader, 'pictures-race-' + name);
    await reader.close();
  }
  await adm('write', { path: 'entries/r1__plain', delete: true });
  await adm('write', { path: 'boats/plain', delete: true });
  await poke(office);
  await wait(office, 1500);
  ok('small pictures in the entry lists, in one request');

  // a race's papers: the race office uploads a PDF or gives a link, and anyone can open them from the race's page
  assert.equal(
    (await ownerApi('paper', { n: 0, parts: 1, name: 'x.pdf', data: Buffer.from('%PDF-1.4 x').toString('base64') })).s,
    404,
  );
  assert.equal(
    (await adm('paper', { n: 0, parts: 1, name: 'x.pdf', data: Buffer.from('<html>').toString('base64') })).j.error,
    'paper',
  );
  // before that, a race ahead says where they will be, and a race already sailed says nothing
  const early = await tab(390, BASE + '/#race-r1');
  await wait(early, 1500);
  assert.deepEqual(await early.locator('#main .papers .awaited').allInnerTexts(), [
    'Sailing instructions: not published yet',
    'Risk assessment: not published yet',
  ]);
  const tops = () =>
    early
      .locator('#main .papers > *')
      .evaluateAll(all => new Set(all.map(one => one.getBoundingClientRect().top)).size);
  assert.equal(await tops(), 1, 'side by side on a phone');
  await shot(early, 'papers-none');
  await goTo(early, 'race-r0');
  assert.equal(await early.locator('#main .papers').count(), 0);
  await early.close();
  await poke(office);
  await goTo(office, 'admin-season');
  await office.locator('#main td button', { hasText: '01O1' }).click();
  await office.setInputFiles('.paper input[data-kind=si]', '/tmp/si.pdf');
  await office.waitForFunction(() => /^[0-9a-f]{32}$/.test(document.querySelector('#d-siFile')?.value || ''), null, {
    timeout: 30000,
  });
  const sid1 = await office.inputValue('#d-siFile');
  await office.fill('#d-raUrl', 'https://example.org/risk.pdf');
  await office.locator('#d-sibox').scrollIntoViewIfNeeded();
  await shot(office, 'papers-office');
  await office.click('#dlg-save');
  await wait(office, 2500);
  const pdf = await fetch(BASE + '/api.php?a=paper&id=' + sid1);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert(Buffer.from(await pdf.arrayBuffer()).equals(fs.readFileSync('/tmp/si.pdf')));
  assert.equal((await fetch(BASE + '/api.php?a=paper&id=' + 'b'.repeat(32))).status, 404);
  const vis = await tab(1200, BASE + '/#race-r1');
  await wait(vis, 1500);
  const hrefs = await vis
    .locator('#main .papers a')
    .evaluateAll(list => list.map(x => [x.textContent, x.getAttribute('href')]));
  assert.equal(hrefs.length, 2);
  assert.equal(await vis.locator('#main .awaited').count(), 0);
  assert(hrefs[0][0].startsWith('Sailing instructions') && hrefs[0][1].endsWith(sid1));
  assert.deepEqual(hrefs[1], ['Risk assessment', 'https://example.org/risk.pdf']);
  await shot(vis, 'papers-race');
  await vis.setViewportSize({ width: 390, height: 850 });
  await shot(vis, 'papers-race-phone');
  await vis.close();
  assert(!JSON.stringify((await adm('sync&since=0')).j).includes('JVBERi0'));
  await office.locator('#main td button', { hasText: '01O1' }).click();
  await office.setInputFiles('.paper input[data-kind=ra]', '/tmp/ra.pdf');
  await wait(office, 2500);
  const rid1 = await office.inputValue('#d-raFile');
  assert(/^[0-9a-f]{32}$/.test(rid1));
  await office.click('[data-act=paperdrop][data-kind=si]');
  await office.click('#dlg-save');
  await wait(office, 3000);
  assert.equal((await fetch(BASE + '/api.php?a=paper&id=' + sid1)).status, 404);
  assert.equal((await fetch(BASE + '/api.php?a=paper&id=' + rid1)).status, 200);
  // races copied to another season leave the documents behind
  const copied = await office.evaluate(async () => {
    const target = list('seasons').find(season => season.id !== '2027').id,
      realMany = Store.many;
    let made = [];
    Store.many = async rows => (made = rows);
    await DLG.copyraces({ sid: target }).save({ from: '2027' });
    Store.many = realMany;
    return made.map(([, , race]) => race);
  });
  assert(copied.length && !JSON.stringify(copied).includes(rid1));
  assert(copied.every(race => !race.raFile && !race.raName && !race.raUrl && !race.siFile && !race.siUrl));
  ok('sailing instructions and the risk assessment are uploaded or linked, and open from the race page');
  // distress beacons: the boat's EPIRB, each person's PLB and AIS MOB device, and the race office's list
  await poke(owner);
  await goTo(owner, 'enter');
  await owner.click('text=Edit boat');
  await owner.fill('#d-epirb', 'not a beacon');
  await owner.click('#dlg-save');
  await wait(owner, 500);
  assert(/EPIRB: give the hex ID/.test(await owner.innerText('#dlg-err')));
  await owner.fill('#d-epirb', '2dcc 7a9f 4eff bff');
  await owner.click('#dlg-save');
  await wait(owner, 1500);
  await poke(office);
  await goTo(office, 'admin-inbox');
  await wait(office, 1200);
  await office.locator('#main [data-act=accept]').first().click();
  await wait(office, 1800);
  await poke(crewPage);
  await goTo(crewPage, 'enter');
  await crewPage.locator('article', { hasText: 'Your details' }).getByRole('button', { name: 'Edit' }).click();
  await crewPage.fill('#d-plb', '2DCC7A9F4EFFBAA');
  await crewPage.fill('#d-aisMob', '123456789');
  await crewPage.click('#dlg-save');
  await wait(crewPage, 500);
  assert(/starts 972/.test(await crewPage.innerText('#dlg-err')));
  await crewPage.fill('#d-aisMob', '972 123 456');
  await crewPage.click('#dlg-save');
  await wait(crewPage, 1500);
  {
    const inv = (await sam('crew')).j.invites[0];
    if (inv) assert.equal((await sam('crew', { do: 'join', id: inv.id })).s, 200);
  }
  const mates = (await ownerApi('crew')).j.boats.b1;
  assert.equal(mates[0].plb, '2DCC7A9F4EFFBAA');
  assert.equal(mates[0].mob, '972123456');
  assert.equal((await ownerApi('crew', { do: 'list', eid: 'r1__b1', people: ['me', mates[0].id] })).s, 200);
  assert.equal((await ownerApi('safety&race=r1')).s, 404);
  assert.equal((await anon('safety&race=r1')).s, 404);
  const safetyList = (await adm('safety&race=r1')).j,
    seabhac = safetyList.boats.find(boat => boat.boat === 'Séabhac');
  assert.equal(seabhac.epirb, '2DCC7A9F4EFFBFF');
  assert.equal(seabhac.people.length, 2);
  assert.deepEqual(
    [seabhac.people[1].name, seabhac.people[1].plb, seabhac.people[1].mob],
    ['Sam Crew', '2DCC7A9F4EFFBAA', '972123456'],
  );
  await goTo(office, 'admin-safety-r1');
  await wait(office, 1800);
  assert(/2DCC7A9F4EFFBFF/.test(await main(office)) && /972123456/.test(await main(office)));
  await shot(office, 'safety-office');
  // the printed list, caught before it reaches a window
  const printed = await office.evaluate(() => {
    let page = '';
    const realOpen = window.open;
    window.open = () => ({ document: { write: text => (page += text), close() {} }, focus() {}, print() {} });
    ACT.safetyprint();
    window.open = realOpen;
    return page;
  });
  assert(printed.startsWith('<!DOCTYPE html>') && printed.endsWith('</body></html>'));
  assert(
    /<h1>ISORA safety list: [^<]+<\/h1><p>As at /.test(printed) &&
      printed.includes('Séabhac') &&
      printed.includes('@page'),
  );
  assert(!JSON.stringify((await anon('sync&since=0')).j).includes('2DCC7A9F'));
  ok('beacons are recorded, shown to the skipper and listed for the race office only');
  // crew asks, a withdrawn entry, the race office removes, an account goes
  view = (await zed('finder')).j;
  assert.equal(view.places[0].boat, 'Séabhac');
  assert.equal((await zed('finder', { do: 'ask', ref: view.places[0].ref, msg: 'Hello' })).s, 200);
  view = (await ownerApi('finder')).j.asks.find(x => x.state === 'asked');
  assert(!view.contact && !view.mine && view.skipper);
  await ownerApi('finder', { do: 'yes', id: view.id });
  assert.equal((await zed('finder')).j.asks[0].contact.email, 'alex@example.com');
  assert.equal((await sam('finder', { do: 'remove', ref: 'x' })).s, 403);
  await goTo(office, 'finder');
  await shot(office, 'office-1250');
  const removeButton = office.locator('.entry', { hasText: 'Sam Crew' }).locator('[data-act=fremove]');
  await removeButton.click();
  await removeButton.click();
  await wait(office);
  assert.equal((await sam('finder')).j.seek, null);
  await ownerApi('write', {
    path: 'portal/' + skid,
    data: { entries: { r1__b1: { ...ent('r1'), withdrawn: true }, r2__b1: ent('r2') } },
  });
  assert.equal(
    (await ownerApi('sync&since=0')).j &&
      JSON.stringify((await ownerApi('sync&since=0')).j).includes('"withdrawn":true'),
    false,
  );
  ok('crew can ask, the race office can remove a listing, and a skipper cannot withdraw an entry');
  {
    const names = async () => {
      const x = await workbook(await cookies(office), 'r1');
      fs.writeFileSync(OUT + '/fleet2.xlsx', x.buf);
      return execSync(
        `python3 -c "import openpyxl,sys; print([r[2].value for r in openpyxl.load_workbook(sys.argv[1])['Fleet Info'].iter_rows(min_row=7,max_row=12)])" ${OUT}/fleet2.xlsx`,
      ).toString();
    };
    assert(/Séabhac/.test(await names()));
    const no = await ownerApi('day', { eid: 'r1__b1', do: 'start', v: 'no' });
    assert.equal(no.s, 200, JSON.stringify(no.j));
    assert(!/Séabhac/.test(await names()));
    assert.equal((await adm('safety&race=r1')).j.boats.find(boat => boat.boat === 'Séabhac').starting, 'no');
    await goTo(office, 'admin-safety-r1');
    await wait(office, 800);
    await office.locator('[data-act=safetyagain]').click();
    await wait(office, 1800);
    assert(/NOT STARTING/.test(await main(office)));
    await ownerApi('day', { eid: 'r1__b1', do: 'start', v: 'yes' });
    assert(/Séabhac/.test(await names()));
    assert.equal((await adm('safety&race=r1')).j.boats.find(boat => boat.boat === 'Séabhac').starting, '');
    ok(
      'a boat that is not starting comes off the YB fleet sheet, is marked on the safety list, and returns if it changes its mind',
    );
  }
  assert.equal((await adm('manage', { id: zedid, do: 'delete' })).s, 200);
  assert(!(await ownerApi('finder')).j.asks.some(x => x.name === 'Zed Other'));
  assert.equal(
    sql(`SELECT COUNT(*) FROM racedesk_docs WHERE col='asks' AND gone=0 AND body LIKE '%${zedid}%'`).trim(),
    '0',
  );
  ok('a deleted account leaves nothing in the finder');
  for (const [page, name] of [
    [crewPage, 'crew'],
    [owner, 'skipper'],
  ])
    for (const width of [320, 360, 820, 1300]) {
      await page.setViewportSize({ width: width, height: 850 });
      for (const hash of ['finder', 'register', 'enter', 'schedule', 'guide-skipper', 'guide-crew']) {
        await goTo(page, hash);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert(over <= 0, `${name} ${hash} ${width}: ${over}`);
      }
    }
  ok('nothing scrolls sideways');
  console.log('page errors', errs);
  assert(!errs.length);
  await browser.close();
})()
  .catch(error => {
    console.log(error);
    process.exitCode = 1;
  })
  .finally(() => {
    process.kill(-srv.pid);
    process.exit();
  });
