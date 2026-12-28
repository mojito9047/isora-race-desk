/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// The Joomla extension on a throwaway Joomla site: accounts, menus, entries, crew, payments, the feed and the race office. See test/joomla-site.sh.
const { chromium, devices } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  assert = require('assert'),
  L = require('../app/lib.js');
const B = 'http://localhost:8097',
  SITE = '/tmp/jsite',
  PW = 'a good password 1A!',
  ok = m => console.log('ok', m),
  day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const sql = q => execSync('mariadb -N -S /tmp/my/s.sock -uroot jt', { input: q }).toString().trim();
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
const params = p =>
  sql(
    `UPDATE tst_extensions SET params='${JSON.stringify({ ...p, ...require('./lists.js').PARAMS })}' WHERE extension_id=${cid}`,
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
const wait = (p, ms = 1300) => p.waitForTimeout(ms);
(async () => {
  await new Promise(r => setTimeout(r, 900));
  const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [];
  const open = async (opt, path) => {
    const c = await br.newContext(opt),
      p = await c.newPage();
    p.on('pageerror', e => errs.push(e.stack));
    p.on(
      'console',
      m => m.type() === 'error' && !/status of 4|Permissions policy/.test(m.text()) && errs.push(m.text()),
    );
    await p.goto(B + path);
    await wait(p);
    return p;
  };
  const phone = { ...devices['Galaxy S9+'], viewport: { width: 360, height: 740 }, deviceScaleFactor: 1 },
    desk = { viewport: { width: 1300, height: 900 } };
  const signIn = async (p, u) => {
    await p.click('#acct a');
    await p.fill('#username', u);
    await p.fill('#password', PW);
    await p.click('.com-users-login__form button[type=submit], .com-users-login button.btn-primary');
    await wait(p, 2200);
  };
  const api = (p, a, body) =>
    p.evaluate(
      async ([a, body]) => {
        const r = await fetch(
          '/index.php?option=com_racedesk&format=json&task=api.call&a=' + a,
          body
            ? {
                method: 'POST',
                headers: { 'X-Race-Desk': '1', 'content-type': 'application/json' },
                body: JSON.stringify(body),
              }
            : {},
        );
        return { s: r.status, j: await r.json() };
      },
      [a, body],
    );
  const main = p => p.locator('#racedesk #main').innerText(),
    poke = async p => {
      await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await wait(p, 1000);
    },
    go = async (p, h) => {
      await p.evaluate(h => (location.hash = h), h);
      await wait(p, 600);
    };

  const o = await open(desk, '/rd-races');
  await o.screenshot({ path: '/tmp/j1.png' });
  assert((await o.locator('#racedesk #nav a').count()) >= 4);
  await o.click('#racedesk #nav >> text=Results');
  await wait(o, 300);
  assert.equal(new URL(o.url()).pathname + new URL(o.url()).hash, '/rd-races#results');
  assert(
    await o.evaluate(
      () => typeof window.L === 'undefined' && typeof PLUG === 'undefined' && !!window.bootstrap !== undefined,
    ),
  );
  ok('page in the site template, links stay on it, nothing leaks out');
  assert.equal((await api(o, 'users')).s, 404);
  assert.equal((await api(o, 'write', { path: 'races/x', data: {} })).s, 401);
  assert.equal(
    await o.evaluate(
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

  const a = await open(desk, '/rd-office');
  await a.goto(B + '/rd-enter');
  await wait(a);
  assert(/You use the same account/.test(await main(a)));
  await signIn(a, 'office');
  assert(/rd-enter#enter$/.test(a.url()), a.url());
  assert(/Your details/.test(await main(a)));
  await a.goto(B + '/rd-office');
  await wait(a, 2500);
  assert(/To do/.test(await main(a)));
  await a.screenshot({ path: '/tmp/j2.png' });
  ok('Super User signs in with Joomla and gets the race office, starting data loaded');
  const docs = async () => (await api(a, 'sync&since=0')).j.docs,
    S27 = (await docs()).find(d => d[0] === 'seasons' && d[1] === '2027')[2];
  await api(a, 'write', { path: 'seasons/2027', data: { ...S27, status: 'open' } });
  for (const [id, code, n] of [
    ['r1', '01CI1', 12],
    ['r0', '00CI9', -1],
  ])
    assert.equal(
      (
        await api(a, 'write', {
          path: 'races/' + id,
          data: {
            seasonId: '2027',
            code,
            name: 'Test race',
            series: 'CI',
            date: day(n),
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
  await poke(a);

  const s = await open(phone, '/rd-enter');
  await signIn(s, 'alex');
  assert.equal((await api(s, 'me')).j.role, 'competitor');
  assert.equal((await api(s, 'write', { path: 'races/x', data: {} })).s, 403);
  await s.tap('text=Add your details');
  for (const [k, v] of Object.entries({
    name: 'Alex Test',
    email: 'alex@example.com',
    mobile: '+353 555 0101',
    shoreName: 'Pat',
    shorePhone: '+353 555 0102',
  }))
    await s.fill('#d-' + k, v);
  await s.selectOption('#d-age', 'over');
  await s.screenshot({ path: '/tmp/j3.png' });
  await s.tap('#dlg-save');
  await wait(s);
  await s.tap('text=Add your boat');
  for (const [k, v] of Object.entries({
    name: 'Séabhac',
    sail: 'IRL 9999',
    design: 'J/109',
    tcc: '1.012',
    tcc2: '0.998',
  }))
    await s.fill('#d-' + k, v);
  await s.tap('#dlg-save');
  await wait(s);
  await s.tap('text=Choose races');
  await s.check('#d-races-r1');
  await s.tap('#dlg-save');
  await wait(s, 2000);
  assert(/75 is due now/.test(await s.innerText('#dlg')));
  await s.tap('#dlg [data-act=pay]');
  await wait(s, 5000);
  assert(/confirmed your payment/.test(await s.innerText('#dlg')), await s.innerText('#dlg'));
  assert(!/paid=|token=/.test(s.url()));
  await s.tap('#dlg [data-act=close]');
  await s.screenshot({ path: '/tmp/j4.png', fullPage: true });
  ok('details, boat, entry and PayPal on a phone, back on the same page');
  await s.locator('[data-dialog=mycert]').first().tap();
  await s.check('#d-v-secondary');
  await s.tap('#dlg-save');
  await wait(s);
  await s.locator('[data-dialog=daystart]').first().tap();
  await s.check('#d-v-yes');
  await s.tap('#dlg-save');
  await wait(s);
  await s.locator('[data-dialog=crew]').first().tap();
  await s.fill('#d-cname', 'Sam');
  await s.fill('#d-cemail', 'sam@example.com');
  await s.tap('[data-act=crewinvite]');
  await wait(s);
  assert(/Send this link to Sam/.test(await s.innerText('#dlg')));
  const inv = await s.inputValue('#d-invlink');
  assert(inv.startsWith(B + '/rd-enter?invite='), inv);
  await s.tap('#dlg [data-act=close]');
  const m = await open(phone, inv.slice(B.length));
  assert(/Alex Test has invited you/.test(await main(m)));
  await signIn(m, 'sam');
  await m.tap('[data-act=crewjoin]');
  await wait(m);
  assert(await m.locator('#dlg[open]').count());
  ok('site mail is off, so the invitation is a link; it survives signing in to Joomla');
  await s.locator('[data-dialog=crew]').first().tap();
  await s.fill('#d-cname', 'Lee');
  await s.tap('[data-act=crewinvite]');
  await wait(s);
  const inv2 = await s.inputValue('#d-invlink');
  await s.tap('#dlg [data-act=close]');
  const users = o =>
      sql(
        `UPDATE tst_extensions SET params=JSON_SET(params${Object.entries(o)
          .map(([k, v]) => `,'$.${k}','${v}'`)
          .join('')}) WHERE element='com_users' AND type='component'`,
      ),
    online = v => execSync(`php cli/joomla.php config:set mailonline=${v}`, { cwd: SITE });
  const register = async (path, u) => {
    const n = await open(phone, path);
    if (/invite=/.test(path)) await n.tap('#racedesk .cta >> text=Create an account');
    else {
      await n.tap('#racedesk #main >> text=Register');
      await wait(n, 400);
      await n.tap('#racedesk >> text=Register as crew');
    }
    await wait(n);
    for (const [k, v] of Object.entries({
      name: u + ' New',
      username: u,
      password1: PW,
      password2: PW,
      email1: u + '@example.com',
    }))
      await n.fill('#jform_' + k, v);
    await n.locator('.com-users-registration__register').tap();
    await wait(n, 2200);
    return n;
  };
  const login = async (n, u, page = 'enter') => {
    await n.fill('#username', u);
    await n.fill('#password', PW);
    await n.locator('.com-users-login__form button[type=submit]').tap();
    await wait(n, 2200);
    assert(n.url().endsWith('rd-enter#' + page), n.url());
    assert.equal((await api(n, 'me')).j.role, 'competitor');
    assert.equal((await api(n, 'write', { path: 'races/x', data: {} })).s, 403);
    assert.equal((await api(n, 'users')).s, 404);
    assert.equal((await api(n, 'guide')).s, 404);
  };
  users({ allowUserRegistration: 1, useractivation: 0, sendpassword: 0 });
  const n = await register(inv2.slice(B.length), 'lee');
  await n.screenshot({ path: '/tmp/j12.png', fullPage: true });
  await login(n, 'lee');
  await n.tap('[data-act=crewjoin]');
  await wait(n);
  assert(await n.locator('#dlg[open]').count());
  assert.equal(
    sql(
      "SELECT GROUP_CONCAT(group_id) FROM tst_user_usergroup_map m JOIN tst_users u ON u.id=m.user_id WHERE u.username='lee'",
    ),
    '2',
  );
  ok('invitation, new Joomla account, sign in, back to the invitation, no race office access');
  users({ useractivation: 1 });
  online('true');
  fs.rmSync('/tmp/jmail.txt', { force: true });
  const k = await register('/rd-enter', 'kim');
  assert.equal(sql("SELECT block FROM tst_users WHERE username='kim'"), '1');
  const mail = fs
      .readFileSync('/tmp/jmail.txt', 'utf8')
      .replace(/=\r?\n/g, '')
      .replace(/=3D/g, '='),
    act = mail.match(/http\S+token=\w+/)[0];
  assert(!mail.includes(PW));
  await k.goto(act);
  await wait(k);
  await login(k, 'kim', 'finder');
  assert(/Looking for a boat\?/.test(await main(k)));
  online('false');
  users({ allowUserRegistration: 0 });
  await k.context().clearCookies();
  await k.goto(B + '/rd-enter');
  await wait(k);
  assert(!(await k.locator('#racedesk >> text=Register').and(k.locator('.cta')).count()));
  await go(k, '#register');
  assert(/set up by the race office/.test(await main(k)));
  ok('with email on, the account waits for the emailed link, then comes back to the race page');
  await poke(a);
  await go(a, '#admin-inbox');
  await a.locator('main >> text=Accept all').or(a.locator('#racedesk [data-act=accept]')).first().click();
  await wait(a, 2500);
  for (let i = 0; i < 3 && (await a.locator('#racedesk [data-act=accept]').count()); i++) {
    await a.locator('#racedesk [data-act=accept]').first().click();
    await wait(a, 1800);
  }
  await go(a, '#admin-fees');
  assert(/CAPORDER1 \(test\)/.test(await main(a)));
  params({});
  await a.reload();
  await wait(a, 2500);
  assert(
    /PayPal is not set up[\s\S]*ISORA Race Desk, Options, PayPal/.test(await main(a)) &&
      !/config\.php/.test(await main(a)),
  );
  await go(a, '#admin-day');
  await a.selectOption('#drace', 'r1');
  await wait(a, 300);
  assert(/Starting/.test(await main(a)));
  await a.screenshot({ path: '/tmp/j5.png' });
  params({
    paypal_mode: 'sandbox',
    paypal_client_id: 'id',
    paypal_secret: 'secret',
    paypal_api: 'http://localhost:8098',
  });
  ok('race office sees the entry, the payment and the start');

  {
    // a boat's photo through Joomla: only signed-in people add one, anyone with the address can fetch it
    const jpg = require('fs').readFileSync('/tmp/boat.jpg').toString('base64'),
      r = await api(a, 'photo', { data: jpg });
    assert(/^[0-9a-f]{32}$/.test(r.j.photo), JSON.stringify(r.j));
    const g = await fetch(B + '/index.php?option=com_racedesk&format=json&task=api.call&a=photo&id=' + r.j.photo);
    assert.equal(g.status, 200);
    assert.equal(g.headers.get('content-type'), 'image/jpeg');
    assert.equal(
      (await fetch(B + '/index.php?option=com_racedesk&format=json&task=api.call&a=photo&id=' + 'a'.repeat(32))).status,
      404,
    );
    ok('a boat photo is kept and served through Joomla');
  }
  {
    // a race's papers through Joomla: only the race office adds one, anyone with the address can open it
    const r = await api(a, 'paper', {
      n: 0,
      parts: 1,
      name: 'Sailing instructions.pdf',
      data: require('fs').readFileSync('/tmp/ra.pdf').toString('base64'),
    });
    assert(/^[0-9a-f]{32}$/.test(r.j.file) && r.j.done, JSON.stringify(r.j));
    const g = await fetch(B + '/index.php?option=com_racedesk&format=json&task=api.call&a=paper&id=' + r.j.file);
    assert.equal(g.status, 200);
    assert.equal(g.headers.get('content-type'), 'application/pdf');
    assert(Buffer.from(await g.arrayBuffer()).equals(require('fs').readFileSync('/tmp/ra.pdf')));
    assert.equal(
      (await fetch(B + '/index.php?option=com_racedesk&format=json&task=api.call&a=paper&id=' + 'a'.repeat(32))).status,
      404,
    );
    ok('race documents are kept and served through Joomla');
  }
  await go(a, '#admin-share');
  assert(/menu item of type ISORA Race Desk/.test(await main(a)));
  assert((await api(a, 'guide')).j.text.includes('Deal with submissions'));
  {
    const x = p =>
      p.evaluate(async () => {
        const r = await fetch('/index.php?option=com_racedesk&format=json&task=api.call&a=fleetsheet&race=r1'),
          b = new Uint8Array(await r.arrayBuffer());
        return [
          r.status,
          r.headers.get('content-type'),
          r.headers.get('content-disposition'),
          b.length,
          String.fromCharCode(b[0], b[1]),
        ];
      });
    const [st, ty, nm, len, pk] = await x(a);
    assert.equal(st, 200);
    assert(
      /spreadsheetml/.test(ty) && /_ISORA_01CI1_Test_race_Fleetsheet\.xlsx/.test(nm) && len > 20000 && pk === 'PK',
      [ty, nm, len, pk].join(),
    );
    assert.equal((await x(o))[0], 404);
    assert.equal((await x(s))[0], 404);
  }
  assert.equal((await api(o, 'guide')).s, 404);
  assert(!fs.readFileSync(SITE + '/media/com_racedesk/app.js', 'utf8').includes('Deal with submissions'));
  assert.equal(
    await a.evaluate(async () =>
      (await (await fetch('/administrator/components/com_racedesk/lib/organizer.php')).text()).includes('Deal with'),
    ),
    false,
  );
  await a.click('[data-act=feedkey]');
  await wait(a);
  const key = await a.inputValue('#d-copytext');
  await a.click('#dlg [data-act=close]');
  const feed = async (q, h) => {
      const r = await fetch(B + '/index.php?option=com_racedesk&format=json&task=api.' + q, { headers: h });
      return { s: r.status, j: await r.json() };
    },
    H = { 'X-Api-Key': key };
  assert.equal((await feed('races', {})).s, 401);
  assert.equal((await feed('races', { Authorization: 'Bearer ' + key })).s, 200);
  assert.equal((await feed('entries&race=nope', H)).s, 404);
  const e = (await feed('entries&race=r1', H)).j.entries[0];
  assert.deepEqual(
    [e.certificate, e.certificate_source, e.certificate_number, e.rating, e.starting],
    ['secondary', 'declared', 'C-200', 0.998, 'yes'],
  );
  ok('entries feed, with the number of the certificate declared');
  assert.equal(e.rating_source, 'list');
  await api(a, 'write', {
    path: 'races/r1',
    data: {
      ...(await api(a, 'sync&since=0')).j.docs.find(d => d[0] === 'races' && d[1] === 'r1')[2],
      ratingBy: L.toLocal(Date.now() - 36e5),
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
  assert.equal((await feed('entries&race=r1', H)).j.entries[0].rating_final, true);
  ok("Joomla's scheduled task looks the rating up after the deadline, with no page open");

  // site administration
  const d = await open(desk, '/administrator/');
  await d.fill('#mod-login-username', 'office');
  await d.fill('#mod-login-password', PW);
  await d.click('#btn-login-submit');
  await d.waitForSelector('#sidebar-wrapper', { state: 'attached' });
  await wait(d, 1500);
  await d.goto(B + '/administrator/index.php?option=com_racedesk');
  await wait(d);
  await d.screenshot({ path: '/tmp/j6.png' });
  const t = await d.innerText('main');
  assert(/PayPal, in test mode/.test(t) && !/COM_RACEDESK/.test(await d.innerText('body')));
  assert.equal(await d.locator('main a.btn-primary').getAttribute('href'), B + '/rd-office#admin');
  await d.goto(B + '/administrator/index.php?option=com_config&view=component&component=com_racedesk');
  await wait(d);
  assert(!/COM_RACEDESK/.test(await d.innerText('body')));
  await d.screenshot({ path: '/tmp/j7.png' });
  await d.goto(
    B +
      '/administrator/index.php?option=com_menus&task=item.edit&id=' +
      sql("SELECT id FROM tst_menu WHERE alias='rd-enter'"),
  );
  await wait(d, 2000);
  assert(!/COM_RACEDESK/.test(await d.innerText('body')));
  await d.screenshot({ path: '/tmp/j8.png' });
  ok('administrator pages');
  const sid = sql("SELECT id FROM tst_users WHERE username='alex'");
  execSync(`php ${SITE}/cli/joomla.php user:delete --username=alex -n`);
  const left = sql(`SELECT col, gone FROM tst_racedesk_docs WHERE id LIKE 'j${sid}%' ORDER BY col`);
  assert(/portal\t1/.test(left) && !/portal\t0/.test(left), left);
  assert.equal(sql(`SELECT COUNT(*) FROM tst_racedesk_crew WHERE owner='j${sid}'`), '0');
  assert.equal(
    sql(
      "SELECT COUNT(*) FROM tst_racedesk_docs WHERE col IN ('payments','entries') AND gone=0 AND id LIKE '%ORDER1' OR col='entries' AND id LIKE 'r1%'",
    ),
    '2',
  );
  ok('deleting the Joomla user removes their details, and keeps the entry and payment');
  for (const p of [s, m]) {
    await p.evaluate(() => {
      document.getElementById('racedesk').style.width = '280px';
    });
    assert(
      await p.evaluate(() => {
        const n = document.getElementById('racedesk').shadowRoot.getElementById('nav');
        return n.scrollWidth <= n.clientWidth;
      }),
      'the tabs fit a narrow template',
    );
    await p.screenshot({ path: '/tmp/j9.png' });
  }
  for (const p of [s, m]) assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await a.click('#acct a');
  await wait(a, 1800);
  assert.equal((await api(a, 'me')).j.id, null);
  ok('sign out');
  console.log(
    'page errors',
    errs,
    fs
      .readFileSync('/tmp/j.log', 'utf8')
      .split('\n')
      .filter(l => /race desk:|PHP (Warn|Fatal|Notice|Depr)/.test(l))
      .slice(0, 8),
  );
  await br.close();
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const x of srvs)
      try {
        process.kill(-x.pid);
      } catch {}
    setTimeout(() => process.exit(), 300);
  });
