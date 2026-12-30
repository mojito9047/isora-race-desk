/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
// Public facts only: clubs and the 2026 programme from ISORA's entry form, 2027 fees and declaration from the draft 2027 form.
const fs = require('fs'),
  Rules = require('../app/lib.js');
const cut = text => text.trim();
const clubs = [
  ['Arklow Sailing Club', '', 'Ireland'],
  ['Conwy Yacht Club', '', 'Wales'],
  ['Douglas Bay Yacht Club', '', 'Isle of Man'],
  ['Dun Laoghaire Motor Yacht Club', 'DMYC', 'Ireland'],
  ['Greystones Sailing Club', '', 'Ireland'],
  ['Holyhead Sailing Club', 'Holyhead SC', 'Wales'],
  ['Howth Yacht Club', 'HYC', 'Ireland'],
  ['Isle of Man Yacht Club', '', 'Isle of Man'],
  ['Liverpool Sailing Club', '', 'England'],
  ['Liverpool Yacht Club', '', 'England'],
  ['National Yacht Club', 'NYC', 'Ireland'],
  ['Poolbeg Yacht and Boat Club', '', 'Ireland'],
  ['Pwllheli Sailing Club', 'CHPSC', 'Wales'],
  ['Royal Alfred Yacht Club', 'RAYC', 'Ireland'],
  ['Royal Dee Yacht Club', 'RDYC', 'England'],
  ['Royal Irish Yacht Club', 'RIYC', 'Ireland'],
  ['Royal St George Yacht Club', 'RStGYC', 'Ireland'],
  ['South Caernarvonshire Yacht Club', 'SCYC', 'Wales'],
  ['Sailing in Dublin Club', 'SID', 'Ireland'],
  ['Skerries Sailing Club', '', 'Ireland'],
  ['Tranmere Sailing Club', '', 'England'],
  ['Wicklow Sailing Club', '', 'Ireland'],
];
const raceRows = [
  ['01CW1', 'Welsh Coastal 1', '2026-04-04'],
  ['02CI1', 'Irish Coastal 1', '2026-04-11'],
  ['03CW2', 'Welsh Coastal 2', '2026-04-18'],
  ['04CI2', 'Irish Coastal 2', '2026-04-25'],
  ['05CW3', 'Welsh Coastal 3', '2026-05-02'],
  ['06O1', 'Dun Laoghaire to Holyhead', '2026-05-09', '08:00', 'Dun Laoghaire', 'Holyhead', 55],
  ['07O2', 'Holyhead to Dun Laoghaire', '2026-05-23', '08:00', 'Holyhead', 'Dun Laoghaire', 55],
  ['08O3', 'Midnight Race', '2026-06-05', '', 'Liverpool', 'Douglas'],
  ['09O4', 'Douglas to Dun Laoghaire', '2026-06-07', '', 'Douglas', 'Dun Laoghaire'],
  ['10O5', 'Round Ireland', '2026-06-20'],
  ['11CI3', 'Irish Coastal 3', '2026-06-27'],
  ['12CW4', 'Welsh Coastal 4', '2026-06-27'],
  ['13O6', 'K2Q', '2026-07-03', '', 'Dun Laoghaire', 'Cork'],
  ['14O7', 'Offshore from Pwllheli', '2026-07-25', '', 'Pwllheli', ''],
  ['15CI4', 'Irish Coastal 4', '2026-08-08'],
  ['16CW5', 'Welsh Coastal 5, long race', '2026-08-08'],
  ['17CI5N', 'Irish Coastal 5, night race', '2026-08-21'],
  ['18O8', 'Dun Laoghaire to Pwllheli', '2026-08-29', '', 'Dun Laoghaire', 'Pwllheli', 75],
  ['19O9', 'James Eadie Race', '2026-09-12', '07:30', 'Pwllheli', 'Dun Laoghaire', 75],
];
// The declaration's text comes from ISORA's entry form, saved from its website. Without that file an invented one does.
const FORM = process.argv[2] || '/tmp/real/form.html',
  INVENTED = 'I wish to enter the ISORA Race(s) 2026 and agree to the rules in connection with the event.';
const html = (fs.existsSync(FORM) ? fs.readFileSync(FORM, 'utf8') : INVENTED).replace(
  /<(script|style)[\s\S]*?<\/\1>/g,
  '',
);
const x = html
  .replace(/<a [^>]*>|<\/a>|<\/?(strong|b|em|span|i|u)\b[^>]*>/g, '')
  .replace(/<[^>]+>/g, '\n')
  .replace(/&nbsp;|&#160;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&#39;|&rsquo;/g, "'")
  .replace(/[ \t]+/g, ' ')
  .replace(/\s*\n\s*/g, '\n');
const from = x.indexOf('I wish to enter the ISORA Race'),
  until = x.indexOf('in connection with the event.', from);
if (from < 0 || until < 0) throw 'declaration not found';
const declaration = cut(x.slice(from, until + 29)).replace('ISORA Race(s) 2026', 'ISORA Race(s) 2027');
const hours = { entry: 168, rating: 168, decl: null },
  s26 = {
    name: 'ISORA 2026',
    year: 2026,
    status: 'closed',
    currency: 'EUR',
    fees: { coastal: 0, offshore: 0, block: 0, sponsor: 0 },
    hours,
    declaration: '',
    declVer: 1,
    norUrl: 'https://isora.org/notice-board/notice-of-race-2026',
  };
const s27 = {
  name: 'ISORA 2027',
  year: 2027,
  status: 'draft',
  currency: 'EUR',
  fees: { coastal: 75, offshore: 150, block: 650, sponsor: 1500 },
  hours,
  declaration,
  declVer: 1,
  norUrl: 'https://isora.org/index.php/notice-board/notice-of-race-2027',
};
const docs = { 'seasons/2026': s26, 'seasons/2027': s27 };
for (const [name, short, place] of clubs) docs['clubs/' + Rules.slug(name)] = { name, short, place, url: '' };
for (const [code, name, date, time = '', from = '', to = '', miles = null] of raceRows) {
  const start = date + 'T' + (time || '09:00');
  docs['races/2026-' + Rules.slug(Rules.raceKey(code))] = {
    seasonId: '2026',
    code,
    name,
    series: /CI/.test(code) ? 'CI' : /CW/.test(code) ? 'CW' : 'O',
    date,
    time,
    from,
    to,
    miles,
    weight: null,
    fee: null,
    status: 'scheduled',
    published: true,
    siUrl: '',
    notes: '',
    entryBy: Rules.shiftHours(start, -168),
    ratingBy: Rules.shiftHours(start, -168),
    declBy: '',
  };
}
module.exports = docs;
if (require.main === module) {
  console.log(Object.keys(docs).length, declaration.length);
  console.log(declaration.slice(0, 300), '...', declaration.slice(-200));
}
