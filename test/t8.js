/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// The Joomla extension behind anti-flood protection like Apache's mod_evasive with its default limits: two requests a
// second for one address, then ten seconds of refusals that every new request starts again. Run after t7.js.
const { chromium } = require('/opt/node-tools/node_modules/playwright-core'),
  { spawn, execSync } = require('child_process'),
  fs = require('fs'),
  assert = require('assert');
const B = 'http://localhost:8097',
  SITE = '/tmp/jsite',
  PW = 'a good password 1A!',
  ok = m => console.log('ok', m),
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
const srv = spawn('php', ['-S', 'localhost:8097', '-t', SITE, '/tmp/frouter.php'], {
  env: { ...process.env, PHP_CLI_SERVER_WORKERS: 6 },
  detached: true,
  stdio: 'ignore',
});
const sql = q => execSync('mariadb -S /tmp/my/s.sock -uroot jt', { input: q });
const lines = () => fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean),
  refused = () => lines().filter(l => l.startsWith('403')).length,
  api = () => lines().filter(l => l.includes('task=api')).length;
(async () => {
  await new Promise(r => setTimeout(r, 800));
  const br = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    errs = [],
    p = await (await br.newContext({ viewport: { width: 1200, height: 900 } })).newPage(),
    wait = ms => p.waitForTimeout(ms);
  p.on(
    'request',
    r =>
      r.method() === 'POST' &&
      r.url().includes('a=write') &&
      process.env.SHOW &&
      console.log('   >', (r.postData() || '').slice(0, 260)),
  );
  p.on('pageerror', e => errs.push(e.stack));
  p.setDefaultTimeout(12000);
  await p.goto(B + '/rd-enter');
  await wait(1500);
  await p.click('#acct a');
  await wait(1200);
  await p.fill('#username', 'office');
  await p.fill('#password', PW);
  await p.click('.com-users-login__form button[type=submit]');
  await wait(2500);
  let n = api();
  await p.goto(B + '/rd-office');
  await wait(2500);
  assert(/To do/.test(await p.locator('#racedesk #main').innerText()));
  assert.equal(api() - n, 1);
  assert.equal(refused(), 0);
  ok('signing in and opening the race office: one data request, none refused');
  // seven saves asked for at once, through the race office's own pages
  await p.evaluate(() => {
    location.hash = '#admin-clubs';
  });
  await wait(700);
  n = api();
  const t = Date.now();
  for (const c of ['One', 'Two', 'Three']) {
    await p.locator('#racedesk #main >> text=Add club').click();
    await p.fill('#d-name', 'Club ' + c);
    await p.click('#dlg-save');
    await p.waitForFunction(() => !document.querySelector('#racedesk').shadowRoot.querySelector('#dlg').open);
  }
  await wait(2500);
  assert.equal(refused(), 0, 'refused ' + refused());
  console.log('   three clubs saved in', Date.now() - t - 2500, 'ms,', api() - n, 'requests');
  await p.reload();
  await wait(1500);
  const saved = await p.locator('#racedesk #main').innerText();
  assert(['One', 'Two', 'Three'].every(c => saved.includes('Club ' + c)));
  ok('saves one after another: none refused, all kept');
  // twenty-four submissions from eight skippers, accepted together
  const get = async () =>
      (
        await p.evaluate(async () => {
          for (;;) {
            const r = await fetch('/index.php?option=com_racedesk&format=json&task=api.call&a=sync&since=0');
            if (r.status !== 403) return r.json();
            await new Promise(r => setTimeout(r, 11500));
          }
        })
      ).docs,
    /* this test's own request can meet one of the page's */ races = ['big1', 'big2'];
  for (const r of races)
    sql(
      `DELETE FROM tst_racedesk_docs WHERE id='${r}'; UPDATE tst_racedesk_meta SET v=v+1 WHERE k='rev'; INSERT INTO tst_racedesk_docs (col,id,rev,gone,body) SELECT 'races','${r}',v,0,'${JSON.stringify({ seasonId: '2027', code: r, name: r, series: 'O', status: 'scheduled', published: true, date: '2027-06-0' + r.at(-1), time: '09:00', entryBy: '2027-05-20T09:00', ratingBy: '2027-05-20T09:00', declBy: '' })}' FROM tst_racedesk_meta WHERE k='rev';`,
    );
  const at = Date.now();
  let q = "DELETE FROM tst_racedesk_docs WHERE id LIKE 'j90%'; UPDATE tst_racedesk_meta SET v=v+1 WHERE k='rev';";
  for (let i = 1; i <= 8; i++)
    q += `INSERT INTO tst_racedesk_docs (col,id,rev,gone,body) SELECT 'portal','j900${i}',v,0,'${JSON.stringify({ profile: { name: 'Skipper ' + i, email: `s${i}@example.com`, at }, cats: { '2027_b': 'block' }, boats: { b: { name: 'Boat ' + i, sail: 'TST' + (100 + i), design: 'J/109', cls: 'IRC', club: '', tcc: 1 + i / 1000, at } }, entries: Object.fromEntries(races.map(r => [r + '__b', { raceId: r, bid: 'b', skipper: 'Skipper ' + i, certs: [], withdrawn: false, at }])) })}' FROM tst_racedesk_meta WHERE k='rev';`;
  sql(q);
  await p.evaluate(() => {
    location.hash = '#admin-inbox';
  });
  await p.reload();
  await wait(2500);
  const btn = p.locator('#racedesk [data-act=acceptall]'),
    many = +(await btn.innerText()).match(/\d+/)[0];
  assert(many >= 24, 'waiting ' + many);
  await p.evaluate(() => {
    window.draws = 0;
    new MutationObserver(() => window.draws++).observe(
      document.querySelector('#racedesk').shadowRoot.querySelector('#main'),
      { childList: true },
    );
  });
  n = api();
  const t3 = Date.now();
  await btn.click();
  await p.waitForFunction(() =>
    /Nothing is waiting/.test(document.querySelector('#racedesk').shadowRoot.querySelector('#main').innerText),
  );
  const took = Date.now() - t3;
  await wait(3000);
  const all = await get(),
    mine = all.filter(d => d[0] === 'entries' && d[2] && /^j900/.test(d[2].portal?.uid));
  console.log(
    `   ${many} submissions accepted in ${took} ms, ${api() - n - 1} requests, ${await p.evaluate(() => window.draws)} page updates`,
  );
  assert.equal(mine.length, 16);
  assert(mine.every(d => d[2].status === 'accepted'));
  assert.equal(all.filter(d => d[0] === 'boats' && /^j900/.test(d[2]?.portal?.uid)).length, 8);
  assert.equal(all.filter(d => d[0] === 'accounts' && d[2]?.asked === 'block').length >= 8, true);
  assert(api() - n - 1 <= 4);
  assert.equal(refused(), 0);
  /* the save, the look-up of ratings, the public pages, and what skippers are told if the look-up answers after those */ assert.equal(
    all.filter(d => d[0] === 'feedback' && /^j900/.test(d[1])).length,
    8,
  );
  ok('accept all: one save, then one to publish, everything on file');
  await p.reload();
  await wait(1500);
  assert(/Nothing is waiting/.test(await p.locator('#racedesk #main').innerText()));
  // a save with one bad document keeps none of them
  await wait(1500);
  const calm = async () => {
    for (let k = 0, m = lines().length; k < 3; k++) {
      await wait(1500);
      const x = lines().length;
      if (x !== m) {
        k = -1;
        m = x;
      }
    }
    fs.writeFileSync(FLOOD, '{}');
  }; // this test's own requests must not meet the page's
  await calm();
  const half = await p.evaluate(async () => {
    const r = await fetch('/index.php?option=com_racedesk&format=json&task=api.call&a=write', {
      method: 'POST',
      headers: { 'X-Race-Desk': '1', 'content-type': 'application/json' },
      body: JSON.stringify({
        many: [
          { path: 'settings/half', data: { a: 1 } },
          { path: 'nothere/x', data: {} },
        ],
      }),
    });
    return [r.status, (await r.text()).slice(0, 200)];
  });
  console.log('   answer', half.join(' '));
  assert(half[0] >= 400 && half[1].startsWith('{'), 'the race desk itself has to refuse it');
  await calm();
  assert(!(await get()).some(d => d[1] === 'half'));
  ok('a group is saved whole or not at all');
  await p.evaluate(() => {
    location.hash = '#admin-clubs';
  });
  await calm();
  const before = refused();
  // someone else at the same address has set the protection off
  fs.writeFileSync(FLOOD, JSON.stringify({ block: Math.floor(Date.now() / 1000) + 10 }));
  const t2 = Date.now();
  await p.locator('#racedesk #main >> text=Add club').click();
  await p.fill('#d-name', 'Club Four');
  await p.click('#dlg-save');
  await wait(800);
  assert(/busy/.test(await p.locator('#racedesk #toast').innerText()));
  await p.waitForFunction(() => !document.querySelector('#racedesk').shadowRoot.querySelector('#dlg').open, null, {
    timeout: 30000,
  });
  console.log(
    '   saved',
    Math.round((Date.now() - t2) / 1000),
    's after a block began,',
    refused() - before,
    'refused',
  );
  assert(refused() - before <= 2);
  await wait(1200);
  await p.reload();
  await wait(1500);
  assert(/Club Four/.test(await p.locator('#racedesk #main').innerText()));
  ok('a block is waited out once, and the save goes through');
  console.log('page errors', errs);
  assert(!errs.length);
  await br.close();
})()
  .catch(e => {
    console.log(e);
    console.log(lines().slice(-15).join('\n'));
    process.exitCode = 1;
  })
  .finally(() => {
    process.kill(-srv.pid);
    process.exit();
  });
