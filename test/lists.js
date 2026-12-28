/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// A stand-in for the published IRC and YTC lists, on port 8096. set() changes what it serves; down(true) makes it fail.
const { spawn } = require('child_process'),
  fs = require('fs'),
  D = '/tmp/fakelists',
  B = 'http://localhost:8096';
const fill = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n');
exports.CONFIG = `'ratings'=>['irc'=>'${B}/irc.csv','ytc'=>'${B}/ytc.csv']`;
exports.PARAMS = { ratings_irc: B + '/irc.csv', ratings_ytc: B + '/ytc.csv' };
exports.set = ({ irc = [], ytc = [] }) => {
  // irc: [name, sail, tcc, non-spinnaker, certificate, issued dd/mm/yyyy, 'SEC' or '']   ytc: [name, sail, number]
  fs.writeFileSync(
    D + '/irc.csv',
    'Boat Name,Sail No,Cert No,Issue Date,TCC,Secondary,Non Spi TCC\n' +
      irc.map(([n, s, t, w, c, d = '01/02/2026', x = '']) => [n, s, c, d, t, x, w].join(',')).join('\n') +
      '\n' +
      fill(120, i => `FILLER ${i},XXX${1000 + i},F${i},01/02/2026,1.0${(i % 90) + 10},,0.9`),
  );
  fs.writeFileSync(
    D + '/ytc.csv',
    'Boat Name,Sail Number,YTC,YTC White Sail,Issue Date,EntryID\n' +
      ytc.map(([n, s, y]) => `${n},${s},${y},${y + 20},2026-03-03,77`).join('\n') +
      '\n' +
      fill(120, i => `FILLER ${i},XXX${1000 + i},9${(i % 90) + 10},950,2026-03-03,${i}`),
  );
};
exports.down = on => (on ? fs.writeFileSync(D + '/down', '') : fs.rmSync(D + '/down', { force: true }));
exports.reads = () =>
  fs.existsSync(D + '/log')
    ? fs
        .readFileSync(D + '/log', 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean).length
    : 0;
exports.start = lists => {
  fs.rmSync(D, { recursive: true, force: true });
  fs.mkdirSync(D);
  exports.set(lists || {});
  fs.writeFileSync(
    D + '/r.php',
    `<?php file_put_contents('${D}/log', $_SERVER['REQUEST_URI']."\\n", FILE_APPEND); if (is_file('${D}/down')) { http_response_code(503); exit; } header('Last-Modified: Fri, 25 Dec 2026 11:50:02 GMT'); header('Content-Type: text/csv'); readfile('${D}/'.basename($_SERVER['REQUEST_URI']));`,
  );
  const p = spawn('php', ['-S', 'localhost:8096', D + '/r.php'], { detached: true, stdio: 'ignore' });
  process.on('exit', () => {
    try {
      process.kill(-p.pid);
    } catch {}
  });
  return p;
};
exports.SEABHAC = [
  ['SEABHAC', 'IRL9999', 1.012, 0.99, 'C-100'],
  ['SEABHAC - SEC', 'IRL9999', 0.998, 0.98, 'C-200', '01/02/2026', 'SEC'],
];
