/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// A stand-in for the published IRC and YTC lists, on port 8096. set() changes what it serves; down(true) makes it fail.
const { spawn } = require('child_process'),
  fs = require('fs'),
  DIST = '/tmp/fakelists',
  BASE = 'http://localhost:8096';
const fill = (count, lineOf) => Array.from({ length: count }, (_, i) => lineOf(i)).join('\n');
exports.CONFIG = `'ratings'=>['irc'=>'${BASE}/irc.csv','ytc'=>'${BASE}/ytc.csv']`;
exports.PARAMS = { ratings_irc: BASE + '/irc.csv', ratings_ytc: BASE + '/ytc.csv' };
exports.set = ({ irc = [], ytc = [] }) => {
  // irc: [name, sail, tcc, non-spinnaker, certificate, issued dd/mm/yyyy, 'SEC' or '']   ytc: [name, sail, number]
  fs.writeFileSync(
    DIST + '/irc.csv',
    'Boat Name,Sail No,Cert No,Issue Date,TCC,Secondary,Non Spi TCC\n' +
      irc
        .map(([name, sail, rating, whiteSail, certNo, issued = '01/02/2026', nonSpin = '']) =>
          [name, sail, certNo, issued, rating, nonSpin, whiteSail].join(','),
        )
        .join('\n') +
      '\n' +
      fill(120, i => `FILLER ${i},XXX${1000 + i},F${i},01/02/2026,1.0${(i % 90) + 10},,0.9`),
  );
  fs.writeFileSync(
    DIST + '/ytc.csv',
    'Boat Name,Sail Number,YTC,YTC White Sail,Issue Date,EntryID\n' +
      ytc.map(([name, sail, y]) => `${name},${sail},${y},${y + 20},2026-03-03,77`).join('\n') +
      '\n' +
      fill(120, i => `FILLER ${i},XXX${1000 + i},9${(i % 90) + 10},950,2026-03-03,${i}`),
  );
};
exports.down = on => (on ? fs.writeFileSync(DIST + '/down', '') : fs.rmSync(DIST + '/down', { force: true }));
exports.reads = () =>
  fs.existsSync(DIST + '/log')
    ? fs
        .readFileSync(DIST + '/log', 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean).length
    : 0;
exports.start = lists => {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST);
  exports.set(lists || {});
  fs.writeFileSync(
    DIST + '/r.php',
    `<?php file_put_contents('${DIST}/log', $_SERVER['REQUEST_URI']."\\n", FILE_APPEND); if (is_file('${DIST}/down')) { http_response_code(503); exit; } header('Last-Modified: Fri, 25 Dec 2026 11:50:02 GMT'); header('Content-Type: text/csv'); readfile('${DIST}/'.basename($_SERVER['REQUEST_URI']));`,
  );
  const server = spawn('php', ['-S', 'localhost:8096', DIST + '/r.php'], { detached: true, stdio: 'ignore' });
  process.on('exit', () => {
    try {
      process.kill(-server.pid);
    } catch {}
  });
  return server;
};
exports.SEABHAC = [
  ['SEABHAC', 'IRL9999', 1.012, 0.99, 'C-100'],
  ['SEABHAC - SEC', 'IRL9999', 0.998, 0.98, 'C-200', '01/02/2026', 'SEC'],
];
