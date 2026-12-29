/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// The Joomla extension behind anti-flood protection like Apache's mod_evasive with its default limits: two requests a
// second for one address, then ten seconds of refusals that every new request starts again. Run after t7.js.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  assert = require('assert');
const BASE = 'http://localhost:8097',
  SITE = '/tmp/jsite',
  PASSWORD = 'a good password 1A!',
  ok = message => console.log('ok', message),
  FLOOD = '/tmp/flood.json',
  LOG = '/tmp/flood.log';
fs.writeFileSync(FLOOD, '{}');
fs.writeFileSync(LOG, '');
fs.writeFileSync(
  '/tmp/frouter.php',
  `<?php $p=(string)parse_url($_SERVER['REQUEST_URI'],PHP_URL_PATH);$r=$_SERVER['DOCUMENT_ROOT'];if($p!=='/'&&is_file($r.$p)&&!str_ends_with($p,'.php'))return false;
$f=fopen('${FLOOD}','c+');flock($f,LOCK_EX);$d=json_decode(stream_get_contents($f)?:'{}',true)?:[];$t=time();$no=($d['block']??0)>$t;$n=$d[$p]??[0,0];
if(!$no&&$t-$n[0]<1&&$n[1]>=2)$no=true;elseif($t-$n[0]>=1)$n[1]=0;$d[$p]=[$t,$n[1]+1];if($no)$d['block']=$t+10;ftruncate($f,0);rewind($f);fwrite($f,json_encode($d));fclose($f);
file_put_contents('${LOG}',($no?'403 ':'200 ').$_SERVER['REQUEST_METHOD'].' '.$_SERVER['REQUEST_URI']."\\n",FILE_APPEND|LOCK_EX);if($no){http_response_code(403);echo '<html><h1>Forbidden</h1></html>';return;}
$_SERVER['HTTP_HOST']='localhost:8097';$_SERVER['SCRIPT_NAME']=$_SERVER['PHP_SELF']='/index.php';$_SERVER['SCRIPT_FILENAME']=$r.'/index.php';chdir($r);require $r.'/index.php';`,
);
const Lists = require('./lists.js');
Lists.start({ irc: Lists.SEABHAC }); // t7.js left the extension set to read these

// PHP's own small web server, serving the build in dist/racedesk.
const srv = spawn('php', ['-S', 'localhost:8097', '-t', SITE, '/tmp/frouter.php'], {
  env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
  detached: true,
  stdio: 'ignore',
});

// Looks into the database directly, for what no page shows.
const sql = query => execSync('mariadb -S /tmp/my/s.sock -uroot jt', { input: query });
const lines = () => fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean),
  refused = () => lines().filter(line => line.startsWith('403')).length,
  api = () => lines().filter(line => line.includes('task=api')).length;

// Everything below is one story, told in order: each step works on what the steps before it left. An assert stops the
// test when something is not as it should be, and each ok(...) says what the lines above it have shown.
(async () => {
  await new Promise(resolve => setTimeout(resolve, 800));
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [],
    page = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage(),
    wait = ms => page.waitForTimeout(ms);
  page.on(
    'request',
    request =>
      request.method() === 'POST' &&
      request.url().includes('a=write') &&
      process.env.SHOW &&
      console.log('   >', (request.postData() || '').slice(0, 260)),
  );
  page.on('pageerror', error => errs.push(error.stack));
  page.setDefaultTimeout(12000);
  await page.goto(BASE + '/rd-enter');
  await wait(1500);
  await page.click('#acct a');
  await wait(1200);
  await page.fill('#username', 'office');
  await page.fill('#password', PASSWORD);
  await page.click('.com-users-login__form button[type=submit]');
  await wait(2500);
  let requests = api();
  await page.goto(BASE + '/rd-office');
  await wait(2500);
  assert(/To do/.test(await page.locator('#racedesk #main').innerText()));
  assert.equal(api() - requests, 1);
  assert.equal(refused(), 0);
  ok('signing in and opening the race office: one data request, none refused');
  // seven saves asked for at once, through the race office's own pages
  await page.evaluate(() => {
    location.hash = '#admin-clubs';
  });
  await wait(700);
  requests = api();
  const started = Date.now();
  for (const collection of ['One', 'Two', 'Three']) {
    await page.locator('#racedesk #main >> text=Add club').click();
    await page.fill('#d-name', 'Club ' + collection);
    await page.click('#dlg-save');
    await page.waitForFunction(() => !document.querySelector('#racedesk').shadowRoot.querySelector('#dlg').open);
  }
  await wait(2500);
  assert.equal(refused(), 0, 'refused ' + refused());
  console.log('   three clubs saved in', Date.now() - started - 2500, 'ms,', api() - requests, 'requests');
  await page.reload();
  await wait(1500);
  const saved = await page.locator('#racedesk #main').innerText();
  assert(['One', 'Two', 'Three'].every(name => saved.includes('Club ' + name)));
  ok('saves one after another: none refused, all kept');
  // twenty-four submissions from eight skippers, accepted together
  const get = async () =>
      (
        await page.evaluate(async () => {
          for (;;) {
            const response = await fetch('/index.php?option=com_racedesk&format=json&task=api.call&a=sync&since=0');
            if (response.status !== 403) return response.json();
            await new Promise(resolve => setTimeout(resolve, 11500));
          }
        })
      ).docs,
    /* this test's own request can meet one of the page's */ races = ['big1', 'big2'];
  for (const race of races)
    sql(
      `DELETE FROM tst_racedesk_docs WHERE id='${race}'; UPDATE tst_racedesk_meta SET v=v+1 WHERE k='rev'; INSERT INTO tst_racedesk_docs (col,id,rev,gone,body) SELECT 'races','${race}',v,0,'${JSON.stringify({ seasonId: '2027', code: race, name: race, series: 'O', status: 'scheduled', published: true, date: '2027-06-0' + race.at(-1), time: '09:00', entryBy: '2027-05-20T09:00', ratingBy: '2027-05-20T09:00', declBy: '' })}' FROM tst_racedesk_meta WHERE k='rev';`,
    );
  const at = Date.now();
  let query = "DELETE FROM tst_racedesk_docs WHERE id LIKE 'j90%'; UPDATE tst_racedesk_meta SET v=v+1 WHERE k='rev';";
  for (let i = 1; i <= 8; i++)
    query += `INSERT INTO tst_racedesk_docs (col,id,rev,gone,body) SELECT 'portal','j900${i}',v,0,'${JSON.stringify({ profile: { name: 'Skipper ' + i, email: `s${i}@example.com`, at }, cats: { '2027_b': 'block' }, boats: { b: { name: 'Boat ' + i, sail: 'TST' + (100 + i), design: 'J/109', cls: 'IRC', club: '', tcc: 1 + i / 1000, at } }, entries: Object.fromEntries(races.map(race => [race + '__b', { raceId: race, bid: 'b', skipper: 'Skipper ' + i, certs: [], withdrawn: false, at }])) })}' FROM tst_racedesk_meta WHERE k='rev';`;
  sql(query);
  await page.evaluate(() => {
    location.hash = '#admin-inbox';
  });
  await page.reload();
  await wait(2500);
  const btn = page.locator('#racedesk [data-act=acceptall]'),
    many = +(await btn.innerText()).match(/\d+/)[0];
  assert(many >= 24, 'waiting ' + many);
  await page.evaluate(() => {
    window.draws = 0;
    new MutationObserver(() => window.draws++).observe(
      document.querySelector('#racedesk').shadowRoot.querySelector('#main'),
      { childList: true },
    );
  });
  requests = api();
  const thirdStart = Date.now();
  await btn.click();
  await page.waitForFunction(() =>
    /Nothing is waiting/.test(document.querySelector('#racedesk').shadowRoot.querySelector('#main').innerText),
  );
  const took = Date.now() - thirdStart;
  await wait(3000);
  const all = await get(),
    mine = all.filter(doc => doc[0] === 'entries' && doc[2] && /^j900/.test(doc[2].portal?.uid));
  console.log(
    `   ${many} submissions accepted in ${took} ms, ${api() - requests - 1} requests, ${await page.evaluate(() => window.draws)} page updates`,
  );
  assert.equal(mine.length, 16);
  assert(mine.every(doc => doc[2].status === 'accepted'));
  assert.equal(all.filter(doc => doc[0] === 'boats' && /^j900/.test(doc[2]?.portal?.uid)).length, 8);
  assert.equal(all.filter(doc => doc[0] === 'accounts' && doc[2]?.asked === 'block').length >= 8, true);
  assert(api() - requests - 1 <= 4);
  assert.equal(refused(), 0);
  /* the save, the look-up of ratings, the public pages, and what skippers are told if the look-up answers after those */ assert.equal(
    all.filter(doc => doc[0] === 'feedback' && /^j900/.test(doc[1])).length,
    8,
  );
  ok('accept all: one save, then one to publish, everything on file');
  await page.reload();
  await wait(1500);
  assert(/Nothing is waiting/.test(await page.locator('#racedesk #main').innerText()));
  // a save with one bad document keeps none of them
  await wait(1500);
  const calm = async () => {
    for (let tries = 0, before = lines().length; tries < 3; tries++) {
      await wait(1500);
      const x = lines().length;
      if (x !== before) {
        tries = -1;
        before = x;
      }
    }
    fs.writeFileSync(FLOOD, '{}');
  }; // this test's own requests must not meet the page's
  await calm();
  const half = await page.evaluate(async () => {
    const response = await fetch('/index.php?option=com_racedesk&format=json&task=api.call&a=write', {
      method: 'POST',
      headers: { 'X-Race-Desk': '1', 'content-type': 'application/json' },
      body: JSON.stringify({
        many: [
          { path: 'settings/half', data: { a: 1 } },
          { path: 'nothere/x', data: {} },
        ],
      }),
    });
    return [response.status, (await response.text()).slice(0, 200)];
  });
  console.log('   answer', half.join(' '));
  assert(half[0] >= 400 && half[1].startsWith('{'), 'the race desk itself has to refuse it');
  await calm();
  assert(!(await get()).some(doc => doc[1] === 'half'));
  ok('a group is saved whole or not at all');
  await page.evaluate(() => {
    location.hash = '#admin-clubs';
  });
  await calm();
  const before = refused();
  // someone else at the same address has set the protection off
  fs.writeFileSync(FLOOD, JSON.stringify({ block: Math.floor(Date.now() / 1000) + 10 }));
  const secondStart = Date.now();
  await page.locator('#racedesk #main >> text=Add club').click();
  await page.fill('#d-name', 'Club Four');
  await page.click('#dlg-save');
  await wait(800);
  assert(/busy/.test(await page.locator('#racedesk #toast').innerText()));
  await page.waitForFunction(() => !document.querySelector('#racedesk').shadowRoot.querySelector('#dlg').open, null, {
    timeout: 30000,
  });
  console.log(
    '   saved',
    Math.round((Date.now() - secondStart) / 1000),
    's after a block began,',
    refused() - before,
    'refused',
  );
  assert(refused() - before <= 2);
  // let the published copy be saved first, or the reload could be the third request in one second and be refused
  await calm();
  await page.reload();
  await wait(1500);
  assert(/Club Four/.test(await page.locator('#racedesk #main').innerText()));
  ok('a block is waited out once, and the save goes through');
  console.log('page errors', errs);
  assert(!errs.length);
  await browser.close();
})()
  .catch(error => {
    console.log(error);
    console.log(lines().slice(-15).join('\n'));
    process.exitCode = 1;
  })
  .finally(() => {
    process.kill(-srv.pid);
    process.exit();
  });
