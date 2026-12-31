/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// The Joomla extension on a throwaway Joomla site: accounts, menus, entries, crew, payments, the feed and the race office. See test/joomla-site.sh.
const { chromium, devices } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  assert = require('assert'),
  Rules = require('../app/lib.js');
const BASE = 'http://localhost:8097',
  SITE = '/tmp/jsite',
  PASSWORD = 'a good password 1A!',
  ok = message => console.log('ok', message),
  day = days => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

// Looks into the database directly, for what no page shows.
const sql = query => execSync('mariadb -N -S /tmp/my/s.sock -uroot jt', { input: query }).toString().trim();
fs.writeFileSync(
  '/tmp/jrouter.php',
  `<?php $p=(string)parse_url($_SERVER['REQUEST_URI'],PHP_URL_PATH);$r=$_SERVER['DOCUMENT_ROOT'];if($p!=='/'&&is_file($r.$p))return false;$i=(strncmp($p,'/administrator',14)===0?'/administrator':'').'/index.php';$_SERVER['SCRIPT_NAME']=$_SERVER['PHP_SELF']=$i;$_SERVER['SCRIPT_FILENAME']=$r.$i;chdir(dirname($r.$i));require $r.$i;`,
);
// menu items, PayPal's stand-in and a small published IRC list
const cid = sql("SELECT extension_id FROM tst_extensions WHERE element='com_racedesk'");
sql("DELETE FROM tst_menu WHERE alias LIKE 'rd-%'");
for (const [alias, page] of [
  ['rd-races', 'schedule'],
  ['rd-enter', 'enter'],
  ['rd-office', 'admin'],
])
  sql(
    `SET @r=(SELECT rgt FROM tst_menu WHERE id=1); INSERT INTO tst_menu (menutype,title,alias,note,path,link,type,published,parent_id,level,component_id,access,img,params,lft,rgt,home,language,client_id) VALUES ('mainmenu','${alias}','${alias}','','${alias}','index.php?option=com_racedesk&view=desk','component',1,1,1,${cid},1,' ','{"page":"${page}"}',@r,@r+1,0,'*',0); UPDATE tst_menu SET rgt=rgt+2 WHERE id=1;`,
  );
const params = page =>
  sql(
    `UPDATE tst_extensions SET params='${JSON.stringify({ ...page, ...require('./lists.js').PARAMS })}' WHERE extension_id=${cid}`,
  );
params({
  paypal_mode: 'sandbox',
  paypal_client_id: 'id',
  paypal_secret: 'secret',
  paypal_api: 'http://localhost:8098',
});
const Lists = require('./lists.js');
Lists.start({ irc: Lists.SEABHAC });
fs.rmSync('/tmp/fakepp.json', { force: true });
const log = fs.openSync('/tmp/j.log', 'w'),
  srvs = [
    spawn(
      'php',
      [
        '-d',
        'sendmail_path=/bin/sh -c "cat >> /tmp/jmail.txt"',
        '-S',
        'localhost:8097',
        '-t',
        SITE,
        '/tmp/jrouter.php',
      ],
      { env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 }, detached: true, stdio: ['ignore', log, log] },
    ),
    spawn('php', ['-S', 'localhost:8098', __dirname + '/fakepaypal.php'], { detached: true, stdio: 'ignore' }),
  ];
const wait = (page, ms = 1300) => page.waitForTimeout(ms);

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 900));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const open = async (opt, path) => {
    const context = await browser.newContext(opt),
      page = await context.newPage();
    page.on('pageerror', error => errs.push(error.stack));
    page.on(
      'console',
      message =>
        message.type() === 'error' &&
        !/status of 4|Permissions policy/.test(message.text()) &&
        errs.push(message.text()),
    );
    await page.goto(BASE + path);
    await wait(page);
    return page;
  };
  const phone = { ...devices['Galaxy S9+'], viewport: { width: 360, height: 740 }, deviceScaleFactor: 1 },
    desk = { viewport: { width: 1300, height: 900 } };
  const signIn = async (page, username) => {
    await page.click('#acct a');
    await page.fill('#username', username);
    await page.fill('#password', PASSWORD);
    await page.click('.com-users-login__form button[type=submit], .com-users-login button.btn-primary');
    await wait(page, 2200);
  };
  const api = (page, action, body) =>
    page.evaluate(
      async ([action, body]) => {
        const response = await fetch(
          '/index.php?option=com_racedesk&format=json&task=api.call&a=' + action,
          body
            ? {
                method: 'POST',
                headers: { 'X-Race-Desk': '1', 'content-type': 'application/json' },
                body: JSON.stringify(body),
              }
            : {},
        );
        return { s: response.status, j: await response.json() };
      },
      [action, body],
    );
  const main = page => page.locator('#racedesk #main').innerText(),
    poke = async page => {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await wait(page, 1000);
    },
    goTo = async (page, hash) => {
      await page.evaluate(hash => (location.hash = hash), hash);
      await wait(page, 600);
    };

  const visitor = await open(desk, '/rd-races');
  await visitor.screenshot({ path: '/tmp/j1.png' });
  assert((await visitor.locator('#racedesk #nav a').count()) >= 4);
  await visitor.click('#racedesk #nav >> text=Results');
  await wait(visitor, 300);
  assert.equal(new URL(visitor.url()).pathname + new URL(visitor.url()).hash, '/rd-races#results');
  assert(
    await visitor.evaluate(
      () => typeof window.Rules === 'undefined' && typeof PLUG === 'undefined' && !!window.bootstrap !== undefined,
    ),
  );
  const version = /<version>(.*?)</.exec(
    fs.readFileSync(__dirname + '/../joomla/pkg_racedesk/pkg_racedesk.xml', 'utf8'),
  )[1];
  assert.equal(await visitor.locator('#racedesk .version').innerText(), 'Version ' + version);
  ok('page in the site template, links stay on it, nothing leaks out, and the version is at the bottom');
  assert.equal((await api(visitor, 'users')).s, 404);
  assert.equal((await api(visitor, 'write', { path: 'races/x', data: {} })).s, 401);
  assert.equal(
    await visitor.evaluate(
      async () =>
        (
          await fetch('/index.php?option=com_racedesk&format=json&task=api.call&a=write', {
            method: 'POST',
            body: '{}',
          })
        ).status,
    ),
    403,
  );

  const office = await open(desk, '/rd-office');
  await office.goto(BASE + '/rd-enter');
  await wait(office);
  assert(/You use the same account/.test(await main(office)));
  await signIn(office, 'office');
  assert(/rd-enter#enter$/.test(office.url()), office.url());
  assert(/Your details/.test(await main(office)));
  await office.goto(BASE + '/rd-office');
  await wait(office, 2500);
  assert(/To do/.test(await main(office)));
  await office.screenshot({ path: '/tmp/j2.png' });
  ok('Super User signs in with Joomla and gets the race office, starting data loaded');
  const docs = async () => (await api(office, 'sync&since=0')).j.docs,
    S27 = (await docs()).find(doc => doc[0] === 'seasons' && doc[1] === '2027')[2];
  await api(office, 'write', { path: 'seasons/2027', data: { ...S27, status: 'open' } });
  for (const [id, code, name] of [
    ['r1', '01CI1', 12],
    ['r0', '00CI9', -1],
  ])
    assert.equal(
      (
        await api(office, 'write', {
          path: 'races/' + id,
          data: {
            seasonId: '2027',
            code,
            name: 'Test race',
            series: 'CI',
            date: day(name),
            time: '08:00',
            entryBy: day(5) + 'T08:00',
            ratingBy: day(5) + 'T08:00',
            declBy: '',
            status: 'scheduled',
            published: true,
          },
        })
      ).s,
      200,
    );
  await poke(office);

  const owner = await open(phone, '/rd-enter');
  await signIn(owner, 'alex');
  assert.equal((await api(owner, 'me')).j.role, 'competitor');
  assert.equal((await api(owner, 'write', { path: 'races/x', data: {} })).s, 403);
  await owner.tap('text=Add your details');
  for (const [key, value] of Object.entries({
    name: 'Alex Test',
    email: 'alex@example.com',
    mobile: '+353 555 0101',
    shoreName: 'Pat',
    shorePhone: '+353 555 0102',
  }))
    await owner.fill('#d-' + key, value);
  await owner.selectOption('#d-age', 'over');
  await owner.screenshot({ path: '/tmp/j3.png' });
  await owner.tap('#dlg-save');
  await wait(owner);
  await owner.tap('text=Add your boat');
  for (const [key, value] of Object.entries({
    name: 'Séabhac',
    sail: 'IRL 9999',
    design: 'J/109',
    tcc: '1.012',
    tcc2: '0.998',
  }))
    await owner.fill('#d-' + key, value);
  await owner.tap('#dlg-save');
  await wait(owner);
  await owner.tap('text=Choose races');
  await owner.check('#d-races-r1');
  await owner.tap('#dlg-save');
  await wait(owner, 2000);
  assert(/75 is due now/.test(await owner.innerText('#dlg')));
  await owner.tap('#dlg [data-act=pay]');
  await wait(owner, 5000);
  assert(/confirmed your payment/.test(await owner.innerText('#dlg')), await owner.innerText('#dlg'));
  assert(!/paid=|token=/.test(owner.url()));
  await owner.tap('#dlg [data-act=close]');
  await owner.screenshot({ path: '/tmp/j4.png', fullPage: true });
  ok('details, boat, entry and PayPal on a phone, back on the same page');
  await owner.locator('[data-dialog=mycert]').first().tap();
  await owner.check('#d-v-secondary');
  await owner.tap('#dlg-save');
  await wait(owner);
  await owner.locator('[data-dialog=daystart]').first().tap();
  await owner.check('#d-v-yes');
  await owner.tap('#dlg-save');
  await wait(owner);
  await owner.locator('[data-dialog=crew]').first().tap();
  await owner.fill('#d-cname', 'Sam');
  await owner.fill('#d-cemail', 'sam@example.com');
  await owner.tap('[data-act=crewinvite]');
  await wait(owner);
  assert(/Send this link to Sam/.test(await owner.innerText('#dlg')));
  const inv = await owner.inputValue('#d-invlink');
  assert(inv.startsWith(BASE + '/rd-enter?invite='), inv);
  await owner.tap('#dlg [data-act=close]');
  const phonePage = await open(phone, inv.slice(BASE.length));
  assert(/Alex Test has invited you/.test(await main(phonePage)));
  await signIn(phonePage, 'sam');
  await phonePage.tap('[data-act=crewjoin]');
  await wait(phonePage);
  assert(await phonePage.locator('#dlg[open]').count());
  ok('site mail is off, so the invitation is a link; it survives signing in to Joomla');
  await owner.locator('[data-dialog=crew]').first().tap();
  await owner.fill('#d-cname', 'Lee');
  await owner.tap('[data-act=crewinvite]');
  await wait(owner);
  const inv2 = await owner.inputValue('#d-invlink');
  await owner.tap('#dlg [data-act=close]');
  const users = options =>
      sql(
        `UPDATE tst_extensions SET params=JSON_SET(params${Object.entries(options)
          .map(([key, value]) => `,'$.${key}','${value}'`)
          .join('')}) WHERE element='com_users' AND type='component'`,
      ),
    online = value => execSync(`php cli/joomla.php config:set mailonline=${value}`, { cwd: SITE });
  // Registers on the race desk's form, which asks for no username. Gives back the page it ends on.
  const register = async (path, username, email = username + '@example.com') => {
    const phonePage = await open(phone, path);
    if (/invite=/.test(path)) await phonePage.tap('#racedesk >> text=Join with a new account');
    else {
      await phonePage.tap('#racedesk #main >> text=Register');
      await wait(phonePage, 400);
      await phonePage.tap('#racedesk >> text=Register as crew');
    }
    await wait(phonePage);
    assert.equal(await phonePage.locator('#jform_username').count(), 0, 'nobody is asked for a username');
    // the email address stands just before the password, marked as the name to sign in with, so that Chrome saves it
    assert.equal(
      await phonePage.evaluate(() =>
        [...document.querySelectorAll('.com-users-registration input:not([type=hidden])')]
          .map(input => input.id + ' ' + input.autocomplete)
          .slice(1, 3)
          .join(),
      ),
      'jform_email1 username,jform_password1 new-password',
    );
    for (const [key, value] of Object.entries({
      name: username + ' New',
      email1: email,
      password1: PASSWORD,
      password2: PASSWORD,
    }))
      await phonePage.fill('#jform_' + key, value);
    await phonePage.locator('.com-users-registration__register').tap();
    await wait(phonePage, 2200);
    return phonePage;
  };
  const login = async (name, username, page = 'enter', typed = username + '@example.com') => {
    await name.fill('#username', typed);
    await name.fill('#password', PASSWORD);
    await name.locator('.com-users-login__form button[type=submit]').tap();
    await wait(name, 2200);
    assert(name.url().endsWith('rd-enter#' + page), name.url());
    assert.equal((await api(name, 'me')).j.role, 'competitor');
    assert.equal((await api(name, 'write', { path: 'races/x', data: {} })).s, 403);
    assert.equal((await api(name, 'users')).s, 404);
    assert.equal((await api(name, 'guide')).s, 404);
  };
  users({ allowUserRegistration: 1, useractivation: 0, sendpassword: 0 });
  // Many websites cache their pages for visitors, and some templates do not show Joomla's messages. From here on this
  // one does both.
  sql("UPDATE tst_extensions SET enabled=1 WHERE folder='system' AND element='cache'");
  const templateFile = SITE + '/templates/cassiopeia/index.php';
  fs.writeFileSync(
    templateFile,
    fs.readFileSync(templateFile, 'utf8').replace(/<jdoc:include type="message"[^>]*>/, ''),
  );
  // alex has an account already, so the form comes back
  const taken = await register('/rd-enter', 'alex');
  const refusal = await taken.innerText('.rd-message');
  assert(/email address.*in use/i.test(refusal) && !/username/i.test(refusal), refusal);
  assert.equal(await taken.inputValue('#jform_name'), 'alex New');
  await taken.screenshot({ path: '/tmp/j11.png' });
  // looking at the form again shows it filled in, and that is what the cache would keep
  await taken.goto(taken.url());
  assert.equal(await taken.inputValue('#jform_name'), 'alex New');
  await fetch(BASE + '/');
  assert(fs.readdirSync(SITE + '/administrator/cache/page').length > 0, 'the page cache is on');
  // the next visitor to the same address must not see what alex typed
  for (let i = 0; i < 2; i++) {
    const next = await (await fetch(taken.url())).text();
    assert(/jform\[email1\]/.test(next) && !/alex New|alex@example/.test(next));
  }
  // Sign-in with an email address, from another of the race desk's menu items. sendSignIn: types and sends the form.
  const sendSignIn = async (typed, password) => {
    await taken.fill('#username', typed);
    await taken.fill('#password', password);
    await taken.locator('.com-users-login__form button[type=submit]').tap();
    await wait(taken, 2200);
  };
  await taken.goto(BASE + '/rd-races');
  await wait(taken);
  await taken.locator('#racedesk #acct a').tap();
  await wait(taken);
  assert.equal(await taken.locator('.com-users-login__remind').count(), 0);
  // the answer is the same for a wrong password as for an address without an account
  const answers = [];
  for (const typed of ['alex@example.com', 'nobody@example.com', 'alex', 'nobody']) {
    await sendSignIn(typed, 'not the password 1A!');
    answers.push(await taken.innerText('[role=alert]'));
    assert.equal(await taken.inputValue('#username'), '');
  }
  assert(/^Email address and password do not match/.test(answers[0]), answers[0]);
  assert.equal(new Set(answers).size, 1);
  await taken.screenshot({ path: '/tmp/j10.png' });
  // an email address in capitals, then the username from before
  for (const typed of [' Alex@Example.com ', 'alex']) {
    await sendSignIn(typed, PASSWORD);
    assert(taken.url().includes('/rd-races#'), taken.url());
    assert.equal((await api(taken, 'me')).j.role, 'competitor');
    await taken.context().clearCookies();
    await taken.goto(BASE + '/rd-races');
    await wait(taken);
    await taken.locator('#racedesk #acct a').tap();
    await wait(taken);
  }
  // the administrator area still takes usernames only
  const administrator = await (await browser.newContext()).newPage();
  for (const [typed, enters] of [
    ['office@example.org', false],
    ['office', true],
  ]) {
    await administrator.goto(BASE + '/administrator/');
    await administrator.fill('#mod-login-username', typed);
    await administrator.fill('#mod-login-password', PASSWORD);
    await administrator.click('#btn-login-submit');
    await wait(administrator, 2200);
    assert.equal(await administrator.locator('#mod-login-username').count(), enters ? 0 : 1, typed);
  }
  await administrator.context().close();
  await taken.context().clearCookies();
  ok('sign in with an email address or a username, the same answer for an unknown one, administrators as before');
  ok('a refused registration says why, and the page cache does not show it to the next visitor');
  const lee = await register(inv2.slice(BASE.length), 'lee');
  assert(/you may now log in/i.test(await lee.innerText('.rd-message.good')), 'the account is made, and says so');
  assert(/Itemid=|rd-enter/.test(lee.url()), 'under the race desk’s menu item: ' + lee.url());
  await lee.screenshot({ path: '/tmp/j12.png', fullPage: true });
  await login(lee, 'lee');
  await wait(lee, 1500);
  assert.equal(await lee.locator('[data-act=crewjoin]').count(), 0, 'joined without another press');
  assert(await lee.locator('#dlg[open]').count());
  assert.equal(
    sql(
      "SELECT GROUP_CONCAT(group_id) FROM tst_user_usergroup_map m JOIN tst_users u ON u.id=m.user_id WHERE u.email='lee@example.com'",
    ),
    '2',
  );
  ok('invitation, new Joomla account, sign in, back to the invitation, no race office access');
  // an address with a character that Joomla does not allow in usernames
  const shane = await register('/rd-enter', 'shane', "shane.o'neill@example.com");
  assert.equal(sql("SELECT username FROM tst_users WHERE name='shane New'"), 'shane.o-neill@example.com');
  await login(shane, 'shane', 'finder', "shane.o'neill@example.com");
  await shane.context().close();
  ok('an email address with an apostrophe can register and sign in');
  users({ useractivation: 1 });
  online('true');
  fs.rmSync('/tmp/jmail.txt', { force: true });
  const kim = await register('/rd-enter', 'kim');
  assert.equal(sql("SELECT block FROM tst_users WHERE email='kim@example.com'"), '1');
  const mail = fs
      .readFileSync('/tmp/jmail.txt', 'utf8')
      .replace(/=\r?\n/g, '')
      .replace(/=3D/g, '='),
    act = mail.match(/http\S+token=\w+/)[0];
  assert(!mail.includes(PASSWORD));
  await kim.goto(act);
  await wait(kim);
  await login(kim, 'kim', 'finder');
  // a forgotten password, with the email address on every step
  await kim.context().clearCookies();
  await kim.goto(BASE + '/rd-enter');
  await wait(kim);
  await kim.locator('#racedesk #acct a').tap();
  await wait(kim);
  await kim.locator('.com-users-login__reset').tap();
  await wait(kim);
  fs.rmSync('/tmp/jmail.txt', { force: true });
  await kim.fill('#jform_email', 'kim@example.com');
  await kim.locator('.com-users-reset button[type=submit]').tap();
  await wait(kim, 2200);
  const resetMail = fs
    .readFileSync('/tmp/jmail.txt', 'utf8')
    .replace(/=\r?\n/g, '')
    .replace(/=3D/g, '=');
  await kim.goto(resetMail.match(/http\S+token=\w+/)[0]);
  await wait(kim);
  assert(/Email address/.test(await kim.innerText('.com-users-reset-confirm')));
  await kim.fill('#jform_username', 'kim@example.com');
  await kim.locator('.com-users-reset-confirm button[type=submit]').tap();
  await wait(kim, 2200);
  await kim.fill('#jform_password1', PASSWORD + '2');
  await kim.fill('#jform_password2', PASSWORD + '2');
  await kim.locator('.com-users-reset-complete button[type=submit]').tap();
  await wait(kim, 2200);
  await kim.screenshot({ path: '/tmp/j13.png' });
  await kim.fill('#username', 'kim@example.com');
  await kim.fill('#password', PASSWORD + '2');
  await kim.locator('.com-users-login__form button[type=submit]').tap();
  await wait(kim, 2200);
  assert.equal((await api(kim, 'me')).j.role, 'competitor');
  await goTo(kim, '#finder');
  ok('a new password with the email address on every step');
  assert(/Looking for a boat\?/.test(await main(kim)));
  online('false');
  users({ allowUserRegistration: 0 });
  await kim.context().clearCookies();
  await kim.goto(BASE + '/rd-enter');
  await wait(kim);
  assert(!(await kim.locator('#racedesk >> text=Register').and(kim.locator('.cta')).count()));
  await goTo(kim, '#register');
  assert(/set up by the race office/.test(await main(kim)));
  ok('with email on, the account waits for the emailed link, then comes back to the race page');
  await poke(office);
  await goTo(office, '#admin-inbox');
  await office.locator('main >> text=Accept all').or(office.locator('#racedesk [data-act=accept]')).first().click();
  await wait(office, 2500);
  for (let i = 0; i < 3 && (await office.locator('#racedesk [data-act=accept]').count()); i++) {
    await office.locator('#racedesk [data-act=accept]').first().click();
    await wait(office, 1800);
  }
  await goTo(office, '#admin-fees');
  assert(/CAPORDER1 \(test\)/.test(await main(office)));
  params({});
  await office.reload();
  await wait(office, 2500);
  assert(
    /PayPal is not set up[\s\S]*ISORA Race Desk, Options, PayPal/.test(await main(office)) &&
      !/config\.php/.test(await main(office)),
  );
  await goTo(office, '#admin-day');
  await office.selectOption('#drace', 'r1');
  await wait(office, 300);
  assert(/Starting/.test(await main(office)));
  await office.screenshot({ path: '/tmp/j5.png' });
  params({
    paypal_mode: 'sandbox',
    paypal_client_id: 'id',
    paypal_secret: 'secret',
    paypal_api: 'http://localhost:8098',
  });
  ok('race office sees the entry, the payment and the start');
  {
    // PayPal's notices: they come without the page's own header, and are asked for at Joomla's address
    const address = BASE + '/index.php?option=com_racedesk&format=json&task=api.call&a=paypal',
      about = { resource: { id: 'ORDER1' } },
      heard = await fetch(address, { method: 'POST', body: JSON.stringify(about) });
    assert.deepEqual([heard.status, await heard.json()], [200, { ok: true }]);
    assert.equal((await api(office, 'paytell', { secure: true })).s, 200);
    const { hooks } = await (await fetch('http://localhost:8098/dump')).json();
    assert.deepEqual(
      hooks.map(hook => hook.url),
      [address.replace('http:', 'https:')],
    );
    ok('PayPal can tell the race desk about payments through Joomla');
  }

  {
    // a boat's photo through Joomla: only signed-in people add one, anyone with the address can fetch it
    const jpg = require('fs').readFileSync('/tmp/boat.jpg').toString('base64'),
      result = await api(office, 'photo', { data: jpg });
    assert(/^[0-9a-f]{32}$/.test(result.j.photo), JSON.stringify(result.j));
    const photo = await fetch(
      BASE + '/index.php?option=com_racedesk&format=json&task=api.call&a=photo&id=' + result.j.photo,
    );
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get('content-type'), 'image/jpeg');
    assert.equal(
      (await fetch(BASE + '/index.php?option=com_racedesk&format=json&task=api.call&a=photo&id=' + 'a'.repeat(32)))
        .status,
      404,
    );
    ok('a boat photo is kept and served through Joomla');
  }
  {
    // a race's papers through Joomla: only the race office adds one, anyone with the address can open it
    const result = await api(office, 'paper', {
      n: 0,
      parts: 1,
      name: 'Sailing instructions.pdf',
      data: require('fs').readFileSync('/tmp/ra.pdf').toString('base64'),
    });
    assert(/^[0-9a-f]{32}$/.test(result.j.file) && result.j.done, JSON.stringify(result.j));
    const paper = await fetch(
      BASE + '/index.php?option=com_racedesk&format=json&task=api.call&a=paper&id=' + result.j.file,
    );
    assert.equal(paper.status, 200);
    assert.equal(paper.headers.get('content-type'), 'application/pdf');
    assert(Buffer.from(await paper.arrayBuffer()).equals(require('fs').readFileSync('/tmp/ra.pdf')));
    assert.equal(
      (await fetch(BASE + '/index.php?option=com_racedesk&format=json&task=api.call&a=paper&id=' + 'a'.repeat(32)))
        .status,
      404,
    );
    ok('race documents are kept and served through Joomla');
  }
  {
    // The links in emails begin with the address given in the race desk's Options, whatever name a request came to.
    const cli = option => execSync(`php cli/joomla.php config:set ${option}`, { cwd: SITE }),
      ownUrl = address =>
        sql(
          `UPDATE tst_extensions SET params = JSON_SET(IF(params = '', '{}', params), '$.site_url', '${address}')
          WHERE element = 'com_racedesk' AND type = 'component'`,
        ),
      cookies = (await owner.context().cookies()).map(cookie => `${cookie.name}=${cookie.value}`).join('; '),
      ownerId = (await api(owner, 'me')).j.id,
      docs = (await api(owner, 'sync&since=0')).j.docs,
      [bid] = Object.keys(docs.find(doc => doc[0] === 'portal' && doc[1] === ownerId)[2].boats);
    // Invites somebody with a request that names another website, and gives the answer.
    const invite = email =>
      new Promise((resolve, reject) => {
        const body = JSON.stringify({ do: 'invite', bid, name: 'Joe', email });
        const request = require('http').request(
          BASE + '/index.php?option=com_racedesk&format=json&task=api.call&a=crew',
          {
            method: 'POST',
            headers: {
              cookie: cookies,
              host: 'other.example.net',
              'X-Race-Desk': '1',
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(body),
            },
          },
          response => {
            let text = '';
            response.on('data', part => (text += part)).on('end', () => resolve(JSON.parse(text)));
          },
        );
        request.on('error', reject).end(body);
      });
    online('true');
    cli("live_site=''");
    await wait(owner, 3000); // PHP may go on using the settings file it has read for two seconds
    fs.rmSync('/tmp/jmail.txt', { force: true });
    assert.equal((await invite('one@example.com')).mailed, false);
    assert(!fs.existsSync('/tmp/jmail.txt'));
    ok('without the address of the website nothing is emailed');
    ownUrl('https://race.example.org/');
    const reply = await invite('two@example.com');
    assert.equal(reply.mailed, true, JSON.stringify(reply));
    assert.match(reply.link, /^https:\/\/race\.example\.org\/rd-enter\?invite=\w+$/);
    const text = fs.readFileSync('/tmp/jmail.txt', 'utf8').replace(/=\r?\n/g, '');
    assert(text.includes('https://race.example.org/rd-enter') && !text.includes('other.example.net'), text);
    ok('the links in emails begin with the address in Options');
    ownUrl('');
    online('false');
    cli(`live_site=${BASE}`);
  }
  await goTo(office, '#admin-share');
  assert(/menu item of type ISORA Race Desk/.test(await main(office)));
  assert((await api(office, 'guide')).j.text.includes('Deal with submissions'));
  {
    const x = page =>
      page.evaluate(async () => {
        const response = await fetch('/index.php?option=com_racedesk&format=json&task=api.call&a=fleetsheet&race=r1'),
          bytes = new Uint8Array(await response.arrayBuffer());
        return [
          response.status,
          response.headers.get('content-type'),
          response.headers.get('content-disposition'),
          bytes.length,
          String.fromCharCode(bytes[0], bytes[1]),
        ];
      });
    const [status, type, fileName, len, start] = await x(office);
    assert.equal(status, 200);
    assert(
      /spreadsheetml/.test(type) &&
        /_ISORA_01CI1_Test_race_Fleetsheet\.xlsx/.test(fileName) &&
        len > 20000 &&
        start === 'PK',
      [type, fileName, len, start].join(),
    );
    assert.equal((await x(visitor))[0], 404);
    assert.equal((await x(owner))[0], 404);
  }
  assert.equal((await api(visitor, 'guide')).s, 404);
  assert(!fs.readFileSync(SITE + '/media/com_racedesk/app.js', 'utf8').includes('Deal with submissions'));
  assert.equal(
    await office.evaluate(async () =>
      (await (await fetch('/administrator/components/com_racedesk/lib/organizer.php')).text()).includes('Deal with'),
    ),
    false,
  );
  await office.click('[data-act=feedkey]');
  await wait(office);
  const key = await office.inputValue('#d-copytext');
  await office.click('#dlg [data-act=close]');
  const feed = async (query, headers) => {
      const response = await fetch(BASE + '/index.php?option=com_racedesk&format=json&task=api.' + query, {
        headers: headers,
      });
      return { s: response.status, j: await response.json() };
    },
    feedHeaders = { 'X-Api-Key': key };
  assert.equal((await feed('races', {})).s, 401);
  assert.equal((await feed('races', { Authorization: 'Bearer ' + key })).s, 200);
  assert.equal((await feed('entries&race=nope', feedHeaders)).s, 404);
  const entry = (await feed('entries&race=r1', feedHeaders)).j.entries[0];
  assert.deepEqual(
    [entry.certificate, entry.certificate_source, entry.certificate_number, entry.rating, entry.starting],
    ['secondary', 'declared', 'C-200', 0.998, 'yes'],
  );
  ok('entries feed, with the number of the certificate declared');
  assert.equal(entry.rating_source, 'list');
  await api(office, 'write', {
    path: 'races/r1',
    data: {
      ...(await api(office, 'sync&since=0')).j.docs.find(doc => doc[0] === 'races' && doc[1] === 'r1')[2],
      ratingBy: Rules.toLocal(Date.now() - 36e5),
    },
  });
  sql('UPDATE tst_racedesk_lists SET at=at-7200000, src=src-7200000');
  sql(
    "UPDATE tst_scheduler_tasks SET next_execution=DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MINUTE), locked=NULL WHERE type='racedesk.ratings'",
  );
  const reads = Lists.reads();
  console.log(execSync('php cli/joomla.php scheduler:run --all', { cwd: SITE }).toString().trim().split('\n').pop());
  assert.equal(Lists.reads(), reads + 1);
  assert.deepEqual(
    JSON.parse(
      sql(
        "SELECT JSON_EXTRACT(body,'$.lock.tcc','$.lock.by') FROM tst_racedesk_docs WHERE col='entries' AND id LIKE 'r1%' AND gone=0",
      ),
    ),
    [1.012, 'list'],
  ); // the secondary was chosen after this new deadline
  assert.equal((await feed('entries&race=r1', feedHeaders)).j.entries[0].rating_final, true);
  ok("Joomla's scheduled task looks the rating up after the deadline, with no page open");

  // site administration
  const dashboard = await open(desk, '/administrator/');
  await dashboard.fill('#mod-login-username', 'office');
  await dashboard.fill('#mod-login-password', PASSWORD);
  await dashboard.click('#btn-login-submit');
  await dashboard.waitForSelector('#sidebar-wrapper', { state: 'attached' });
  await wait(dashboard, 1500);
  await dashboard.goto(BASE + '/administrator/index.php?option=com_racedesk');
  await wait(dashboard);
  await dashboard.screenshot({ path: '/tmp/j6.png' });
  const text = await dashboard.innerText('main');
  assert(/PayPal, in test mode/.test(text) && !/COM_RACEDESK/.test(await dashboard.innerText('body')));
  assert.equal(await dashboard.locator('main a.btn-primary').getAttribute('href'), BASE + '/rd-office#admin');
  await dashboard.goto(BASE + '/administrator/index.php?option=com_config&view=component&component=com_racedesk');
  await wait(dashboard);
  assert(!/COM_RACEDESK/.test(await dashboard.innerText('body')));
  await dashboard.screenshot({ path: '/tmp/j7.png' });
  await dashboard.goto(
    BASE +
      '/administrator/index.php?option=com_menus&task=item.edit&id=' +
      sql("SELECT id FROM tst_menu WHERE alias='rd-enter'"),
  );
  await wait(dashboard, 2000);
  assert(!/COM_RACEDESK/.test(await dashboard.innerText('body')));
  await dashboard.screenshot({ path: '/tmp/j8.png' });
  ok('administrator pages');
  const sid = sql("SELECT id FROM tst_users WHERE username='alex'"),
    officeCopy = () => sql(`SELECT body FROM tst_racedesk_docs WHERE col='skippers' AND body LIKE '%"Alex Test"%'`);
  assert(officeCopy().includes(`"uid":"j${sid}"`), officeCopy());
  execSync(`php ${SITE}/cli/joomla.php user:delete --username=alex -n`);
  const left = sql(`SELECT col, gone FROM tst_racedesk_docs WHERE id LIKE 'j${sid}%' ORDER BY col`);
  assert(/portal\t1/.test(left) && !/portal\t0/.test(left), left);
  assert.deepEqual(JSON.parse(officeCopy()), { name: 'Alex Test' });
  assert.equal(sql(`SELECT COUNT(*) FROM tst_racedesk_crew WHERE owner='j${sid}'`), '0');
  assert.equal(
    sql(
      "SELECT COUNT(*) FROM tst_racedesk_docs WHERE col IN ('payments','entries') AND gone=0 AND id LIKE '%ORDER1' OR col='entries' AND id LIKE 'r1%'",
    ),
    '2',
  );
  ok('deleting the Joomla user removes their details, and keeps the entry and payment');
  for (const path of [owner, phonePage]) {
    await path.evaluate(() => {
      document.getElementById('racedesk').style.width = '280px';
    });
    assert(
      await path.evaluate(() => {
        const nav = document.getElementById('racedesk').shadowRoot.getElementById('nav');
        return nav.scrollWidth <= nav.clientWidth;
      }),
      'the tabs fit a narrow template',
    );
    await path.screenshot({ path: '/tmp/j9.png' });
  }
  for (const path of [owner, phonePage])
    assert.equal(await path.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await office.click('#acct a');
  await wait(office, 1800);
  assert.equal((await api(office, 'me')).j.id, null);
  ok('sign out');
  console.log(
    'page errors',
    errs,
    fs
      .readFileSync('/tmp/j.log', 'utf8')
      .split('\n')
      .filter(line => /race desk:|PHP (Warn|Fatal|Notice|Depr)/.test(line))
      .slice(0, 8),
  );
  await browser.close();
})()
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const x of srvs)
      try {
        process.kill(-x.pid);
      } catch {}
    setTimeout(() => process.exit(), 300);
  });
