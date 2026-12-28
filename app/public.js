/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* What competitors see, and what a competitor fills in. Reads only published data and the visitor's own records. */

const raceState = r => {
  const t = now(),
    res = get('public', 'r_' + r.id);
  if (r.status === 'cancelled') return ['bad', 'Cancelled'];
  if (r.status === 'postponed') return ['warn', 'Postponed'];
  if (res) return ['ok', res.provisional ? 'Provisional results' : 'Results'];
  if (L.start(r) < t) return ['', 'Sailed'];
  if (season()?.status !== 'open') return ['', 'Entries not open'];
  return L.toMs(r.entryBy) > t ? ['ok', 'Entries open'] : ['warn', 'Entries closed'];
};
/* The season as a board: one column a race, one row a series. */
let boardRaces = [];
const board = races => {
  boardRaces = races;
  return html`<div id="board"></div>`;
};
/* With no room for a column a race, it goes on for two lines, broken between months where it can, or on a phone becomes a run of dates under each month. */
const monthOf = r => L.fDay(r.date).split(' ')[2];
Fit.push(el => {
  const at = $('#board', el),
    n = boardRaces.length;
  if (!at || !n) return;
  const room = Math.max(1, Math.floor((at.clientWidth - 112) / 40)),
    next = nextRace(boardRaces)?.id;
  let parts = [boardRaces];
  if (n > room) {
    // the month boundary nearest the middle, if both halves then fit
    const cuts = boardRaces
      .map((r, i) => i)
      .filter(i => i && monthOf(boardRaces[i]) !== monthOf(boardRaces[i - 1]) && i <= room && n - i <= room)
      .sort((a, b) => Math.abs(a - n / 2) - Math.abs(b - n / 2));
    const cut = cuts[0] ?? Math.ceil(n / 2);
    parts = n <= room * 2 ? [boardRaces.slice(0, cut), boardRaces.slice(cut)] : null;
  }
  if (parts) {
    const size = Math.max(...parts.map(p => p.length));
    at.innerHTML = esc(parts.map(p => boardLine(p, size, next)));
    return;
  }
  const months = [];
  for (const r of boardRaces) {
    if (months.at(-1)?.[0] !== monthOf(r)) months.push([monthOf(r), []]);
    months.at(-1)[1].push(r);
  }
  at.innerHTML = esc(
    html`<div class="months">
        ${months.map(
          ([m, rs]) => html`<div><b>${m}</b><div class="dates">
            ${rs.map(r => html`<a href="#race-${r.id}" class="${boardClass(r, next)}" aria-label="${raceName(r)}, ${L.fDay(r.date)}"><em>${L.fDay(r.date).split(' ')[1]}</em>${r.code.replace(/^\d+/, '')}</a>`)}
          </div>
        </div>`,
        )}
      </div>`,
  );
});
const entered = r => !!S.me && Object.values(S.mine?.entries || {}).some(e => e.raceId === r.id && !e.withdrawn);
const boardClass = (r, next) =>
  r.status === 'cancelled' ? 'off' : r.id === next ? 'next' : L.start(r) < now() ? 'past' : '';
function boardLine(races, size, next) {
  const firsts = races.map((r, i) => i).filter(i => !i || monthOf(races[i]) !== monthOf(races[i - 1]));
  return html`<div class="board" style="--n:${size}"><span class="head"></span>${Object.entries(SERIES).map(([k, l], row) => html`<span class="lane" style="grid-row:${row + 2}"></span><b style="grid-row:${row + 2}">${l}</b>`)}
  ${firsts.map((i, k) => html`<span class="mon" style="grid-column:${i + 2}/${(firsts[k + 1] ?? races.length) + 2}"><i>${monthOf(races[i])}</i></span>`)}
  ${races.map((r, i) => html`<a href="#race-${r.id}" class="${boardClass(r, next)}${entered(r) ? ' in' : ''}" style="grid-column:${i + 2};grid-row:${Object.keys(SERIES).indexOf(r.series) + 2}" aria-label="${raceName(r)}, ${L.fDay(r.date)}${entered(r) ? ', entered' : ''}"><em>${L.fDay(r.date).split(' ')[1]}</em>${r.code.replace(/^\d+/, '')}</a>`)}
    </div>`;
}
const steps = r => {
  const t = now(),
    st = [
      ['Entries close', r.entryBy],
      ['Rating and certificate deadline', r.ratingBy],
      ['Start', r.date + 'T' + (r.time || '00:00')],
      ['Declarations close', r.declBy],
      ...(PLUG.steps?.(r) || []),
    ].sort((a, b) => (L.toMs(a[1]) || Infinity) - (L.toMs(b[1]) || Infinity));
  const cur = st.findIndex(s => L.toMs(s[1]) > t);
  return html`<ol class="steps" style="--n:${st.length}">
      ${st.map(([l, d], i) => html`<li class="${i === cur ? 'now' : cur < 0 || i < cur ? 'done' : ''}"><b>${l}</b><span>${l === 'Start' && !r.time ? L.fDay(r.date) : l === 'Declarations close' && (r.declClosed || !d) ? (r.declClosed ? 'Closed' : 'Open after the start') : L.fDT(d)}</span>${!isNaN(L.toMs(d)) && html`<small>${L.until(L.toMs(d), t)}</small>`}</li>`)}
    </ol>`;
};

// Page #schedule.
VIEW.schedule = () => {
  const s = season();
  if (!s)
    return html`<section class="band hero">
        <div class="wrap">
          <h1>ISORA racing</h1>
          <p>No season has been published yet.</p>${S.admin && html`<p>${link('admin-season', 'Set up a season in the race office', 'cta')}</p>`}
        </div>
      </section>`;
  const all = pubRaces(s.id),
    next = nextRace(all),
    done = all.filter(r => L.start(r) < now()).length;
  const rows = all.filter(
    r =>
      (!S.f.series || r.series === S.f.series) &&
      hit(S.f.sq, r.code, r.name, route(r), SERIES[r.series], L.fDay(r.date)),
  );
  return html`<section class="band hero">
      <div class="wrap">
        <div class="top">
          <div>
            <h1>${s.name}</h1>
    <p>${next ? html`Next: ${link('race-' + next.id, raceName(next))}, ${L.fDay(next.date)}, ${L.until(L.start(next), now())}.` : all.length ? html`${done} of ${all.length} races are past. ${link('results', 'See the results')}.` : 'The race schedule has not been published yet.'}</p>${PLUG.hero?.()}
          </div>
          ${seasonPick(pubSeasons())}
        </div>
        ${all.length > 0 && board(all)}
      </div>
    </section>
  <section class="wrap sec">
      <div class="bar">
        ${filter('series', 'Series', [['', 'All series'], ...Object.entries(SERIES)])}
      </div>
  ${table(
    'sched',
    [
      [
        'code',
        'Race',
        r =>
          html`${link('race-' + r.id, r.code, 'strong')} <span class="sub">${r.name}</span>${entered(r) && html` ${chip('ok', 'Entered')}`}`,
        r => L.raceNo(r.code),
      ],
      ['date', 'Date', r => html`${L.fDay(r.date)}${r.time && ' ' + r.time}`, r => r.date + r.time],
      ['route', 'Course', r => html`${route(r) || SERIES[r.series]}${r.miles ? `, ${r.miles} miles` : ''}`, , 1],
      ['entry', 'Entries close', r => L.fDT(r.entryBy), r => r.entryBy],
      [
        'n',
        'Entered',
        r => get('public', 'e_' + r.id)?.items.filter(L.active).length || (L.start(r) < now() ? '' : 0),
        r => get('public', 'e_' + r.id)?.items.length || 0,
      ],
      ['st', 'Status', r => chip(...raceState(r))],
    ],
    rows,
    all.length ? 'No race matches that search.' : 'Races appear here once the race office publishes them.',
  )}
    </section>
  <section class="field-band">
      <div class="wrap fees">
        <h2>Entry fees</h2>${
          s.fees
            ? html`<dl>
            ${[
              ['Coastal race', s.fees.coastal],
              ['Offshore race', s.fees.offshore],
              ['Block entry, every race', s.fees.block],
              ['Sponsor entry, every race', s.fees.sponsor],
            ]
              .filter(x => x[1])
              .map(([l, n]) => html`<div><dt>${l}</dt><dd>${L.money(n, s.currency)}</dd></div>`)}
          </dl>`
            : ''
        }${!s.fees || !Object.values(s.fees).some(Boolean) ? html`<p>Fees for this season are not listed here.</p>` : ''}${web(s.norUrl) && html`<p><a href="${web(s.norUrl)}">Notice of Race</a></p>`}
      </div>
    </section>`;
};

const pubCols = [
  ['boat', 'Boat', e => html`<b>${e.boat}</b> <span class="sub">${e.sail}</span>`],
  ['design', 'Design', e => e.design, , 1],
  [
    'cls',
    'Class',
    e =>
      html`${e.band || e.cls}${e.band && e.cls !== 'IRC' && html` <span class="sub">${e.cls.replace(/^IRC /, '')}</span>`}${e.band === null && html` <span class="sub">class not known yet</span>`}${e.two && html` <span class="sub">double-handed</span>`}`,
  ],
  ['club', 'Club', e => e.club],
  ['skipper', 'Owner', e => e.skipper],
  [
    'rating',
    'Rating',
    e =>
      e.rating != null
        ? html`<span class="num">${L.tcc(e.rating)}</span>${e.cert === 'secondary' ? ' secondary' : ''}`
        : L.byList
          ? 'To be confirmed'
          : 'Not on file',
    e => e.rating ?? 0,
  ],
  ['decl', 'Declaration', e => (e.decl ? chip('ok', 'Signed') : e.old ? '' : chip('', 'Due'))],
  [
    'st',
    'Entry',
    e => chip(e.status === 'accepted' ? 'ok' : e.status === 'pending' ? 'warn' : '', L.entryStatus[e.status]),
  ],
];

// Page #race.
VIEW.race = () => {
  const r = site().races.find(x => x.id === S.arg);
  if (!r)
    return html`<section class="wrap sec">
        <h1>That race is not published</h1>
        <p>${link('schedule', 'Back to the schedule')}</p>
      </section>`;
  const es = get('public', 'e_' + r.id)?.items || [],
    res = get('public', 'r_' + r.id);
  return html`<section class="band hero">
      <div class="wrap">
        <p>${link('schedule', 'Schedule')}</p>
        <h1>${raceName(r)}</h1>
        <p>${L.fFull(r.date)}${r.time && `, first warning ${r.time}`}. ${route(r) && html`${route(r)}${r.miles ? `, ${r.miles} miles` : ''}. `}${SERIES[r.series]} series${r.weight ? `, points weighting ${r.weight}` : ''}.</p>${steps(r)}
    ${(() => {
      const mine = S.me
          ? Object.entries(S.mine?.entries || {}).filter(([, e]) => e.raceId === r.id && !e.withdrawn)
          : [],
        open = season()?.status === 'open' && L.toMs(r.entryBy) > now(),
        more = Object.keys(S.mine?.boats || {}).some(b => !mine.some(([, e]) => e.bid === b));
      const state = id => {
        const st = S.feedback.entries?.[id]?.status;
        return st === 'accepted'
          ? 'entry accepted'
          : st === 'rejected'
            ? 'entry declined'
            : 'entry awaiting acceptance';
      };
      return html`${mine.length > 0 && html`<p class="entered"><span><b>Already entered:</b> ${mine.map(([id, e], i) => html`${i > 0 && '; '}${S.mine.boats?.[e.bid]?.name || 'your boat'}, ${state(id)}`)}.</span> ${link('enter', 'Go to my entry', 'cta')}</p>`}${open && (!mine.length || more) && html`<p>${link('enter', mine.length ? 'Enter another boat' : 'Enter this race', mine.length ? '' : 'cta')}</p>`}`;
    })()}
      </div>
    </section>
  <section class="wrap sec">
      ${r.status !== 'scheduled' && r.status !== 'sailed' && html`<p>${chip(...raceState(r))}</p>`}${r.notes && html`<p class="notes">${r.notes}</p>`}${PLUG.racePapers ? PLUG.racePapers(r) : web(r.siUrl) && html`<p><a href="${web(r.siUrl)}">Sailing Instructions</a></p>`}
  ${res && html`<h2>${res.provisional ? 'Provisional results' : 'Results'}</h2>${resultTables(res.tables, 'race')}`}
  <h2>Entry list</h2>${table('rentries', pubCols, es, 'No entries are listed for this race.')}
    </section>`;
};

// Page #entries.
VIEW.entries = () => {
  const s = season(),
    races = s ? pubRaces(s.id) : [],
    cur =
      races.find(r => r.id === S.f.race) ||
      nextRace(races) ||
      races.findLast(r => get('public', 'e_' + r.id)) ||
      races.at(-1);
  const es = ((cur && get('public', 'e_' + cur.id)?.items) || []).filter(
    e => (!S.f.pcls || e.cls === S.f.pcls) && hit(S.f.pq, e.boat, e.sail, e.club, e.skipper, e.design),
  );
  if (cur) S.f.race = cur.id;
  return html`<section class="wrap sec">
      <div class="top">
        <h1>Entry lists</h1>${seasonPick(pubSeasons())}
      </div>
  <div class="bar">
        ${filter(
          'race',
          'Race',
          races.map(r => [r.id, `${raceName(r)}, ${L.fDay(r.date)}`]),
        )}${filter('pcls', 'Class', [['', 'All classes'], ...CLASSES])}${search('pq', 'Search boat, sail number, owner or club')}
      </div>
  <p class="count">${es.length} ${es.length === 1 ? 'boat' : 'boats'}</p>${table('plist', pubCols, es, 'No entries are listed for this race.')}
    </section>`;
};

const MINOR = /^(fleet|type|club|start|bce|bcr|ave.?speed|division)$/i;
function resultTables(tables, id) {
  const q = S.f.rq;
  return html`${tables.map((t, n) => {
    const ix = L.columns(t.cols),
      order = [...(ix.rank != null ? [ix.rank] : []), ...(ix.boat != null ? [ix.boat] : [])];
    t.cols.forEach((c, i) => {
      if (!order.includes(i) && (S.f.allcols || !MINOR.test(c))) order.push(i);
    });
    const rowKey = r => `${id}-${n}-${t.rows.indexOf(r)}`,
      rows = t.rows.filter(r => hit(q, ...r.c.slice(0, 8)));
    if (!rows.length) return '';
    // what gives way first when there is little room: the boat's details, then race scores from the oldest, then times
    const at = re => t.cols.findIndex(c => re.test(c)),
      last = [at(/^nett$/i), at(/^points$/i), t.cols.length - 1].find(i => i >= 0);
    const cut = i =>
      i === ix.rank || i === ix.boat || i === last
        ? ''
        : /^race /i.test(t.cols[i])
          ? 200 + i
          : /^(rating|elapsed|corrected|total)/i.test(t.cols[i])
            ? 500 + (/^corrected/i.test(t.cols[i]) ? 100 : 0) + i
            : 100 - i;
    return html`<h3>${t.title}</h3>${t.caption && html`<p class="cap">${t.caption}</p>`}
        <div class="scroll" id="r-${id}-${n}">
          <p class="sub cuts">Some columns are left out to fit. Press a boat to see its whole row.</p>
          <table class="res ${S.f.allcols && 'all'}">
            <thead>
              <tr>
                ${order.map(i => html`<th scope="col" data-cut="${cut(i)}" class="${i === ix.boat ? 'name' : ''}" title="${t.cols[i]}">${/^Race (\S+)/.exec(t.cols[i])?.[1] || t.cols[i]}</th>`)}
              </tr>
            </thead>
            <tbody>
              ${rows.map(
                r => html`<tr class="p${parseInt(r.c[ix.rank]) || ''}">
            ${order.map(i => html`<td class="${i === ix.boat ? 'name' : ''} ${/^\(/.test(r.c[i]) ? 'disc' : ''}">${i === ix.boat ? btn('resrow', r.c[i], { k: rowKey(r) }, 'text') : r.c[i]}</td>`)}
          </tr>
          ${
            S.f.resrow === rowKey(r) &&
            html`<tr class="more">
              <td colspan="99">
                <dl class="need">
                  ${t.cols.map((c, i) => r.c[i] && html`<div><dt>${/^(Race \S+)/.exec(c)?.[1] || c}</dt><dd>${r.c[i]}</dd></div>`)}
                </dl>
              </td>
            </tr>`
          }`,
              )}
            </tbody>
          </table>
        </div>`;
  })}`;
}
// Page #results.
VIEW.results = () => {
  const s = season(),
    races = s ? pubRaces(s.id).filter(r => get('public', 'r_' + r.id)) : [],
    st = list('public').filter(d => d.id.startsWith('s_') && d.seasonId === s?.id);
  const pick = [...st.map(d => [d.id, d.title]), ...races.map(r => ['r_' + r.id, `${raceName(r)}, ${L.fDay(r.date)}`])],
    cur = get('public', pick.find(p => p[0] === S.f.rrace)?.[0] || pick[0]?.[0]);
  if (cur) S.f.rrace = cur.id;
  return html`<section class="wrap sec">
      <div class="top">
        <h1>Results</h1>${seasonPick(pubSeasons())}
      </div>
  ${
    !cur
      ? html`<p class="none">No results have been published for this season.</p>`
      : html`<div class="bar">
            ${filter('rrace', 'Standings or race', pick)}${search('rq', 'Search boat, sail number or owner')}
            <label class="check"><input type="checkbox" id="allcols" data-act="allcols" ${S.f.allcols && raw('checked')}><span>Every column</span>
            </label>
          </div>
  <p>${chip(cur.provisional ? 'warn' : 'ok', cur.provisional ? 'Provisional' : 'Final')} ${cur.note ? cur.note + '.' : ''} ${cur.id.startsWith('s_') ? 'Scores in brackets are discarded.' : ''}</p>${resultTables(cur.tables, cur.id)}`
  }
    </section>`;
};
// Button action "resrow" (data-act="resrow").
ACT.resrow = d => {
  S.f.resrow = S.f.resrow === d.k ? '' : d.k;
  render();
};
// Button action "allcols" (data-act="allcols").
ACT.allcols = (d, el) => {
  S.f.allcols = el.checked;
  render();
};

/* ---------- my entries ---------- */
const REL = ['', 'Spouse or partner', 'Family', 'Friend', 'Club officer', 'Other'];
const myBoats = () => Object.entries(S.mine.boats || {}).map(([id, b]) => ({ ...b, id }));
const boatFields = (b, clubs) => html`<div class="grid">
    ${field('name', 'Boat name', b.name, { req: 1 })}${field('sail', 'Sail number', b.sail, { req: 1, hint: 'As on the rating certificate' })}${field('design', 'Manufacturer and model', b.design, { req: 1 })}${field('cls', 'Class', b.cls || 'IRC', { options: classOptions(b.cls), hint: TWO_NOTE })}${clubField(b.club, clubs)}${field('colour', 'Hull colour', b.colour)}${field('age', 'Age of boat', b.age)}${field('sssn', 'SSS base number', b.sssn, { type: 'number', min: 0, hint: 'ISORA asks for at least 20' })}
  </div>
  <h3>Rating</h3>${L.byList && html`<p>For information only. Each race uses the rating on the published IRC or YTC list, so the boat name and sail number have to be written as on the certificate.</p>`}
  <div class="grid">
    ${field('tcc', 'Primary certificate rating', b.tcc != null ? L.tcc(b.tcc) : '', { type: 'number', step: '0.001', min: 0.3, max: 3 })}${field('certDate', 'Primary certificate issued', b.certDate, { type: 'date' })}${field('tcc2', 'Secondary certificate rating', b.tcc2 != null ? L.tcc(b.tcc2) : '', { type: 'number', step: '0.001', min: 0.3, max: 3, hint: 'Leave empty if the boat has no secondary certificate' })}${field('certDate2', 'Secondary certificate issued', b.certDate2, { type: 'date' })}
  </div>
  <h3>Communications</h3>
  <div class="grid">
    ${field('callsign', 'Call sign', b.callsign)}${field('mmsi', 'MMSI', b.mmsi)}${PLUG.boatSafety?.(b)}${field('tracker', 'Tracker', b.tracker || 'ISORA YB tracker', { options: ['ISORA YB tracker', 'Own YB tracker'] })}${field('trackerNo', 'Own tracker serial number', b.trackerNo)}
  </div>
  ${PLUG.boatForm?.(b)}`;
const readBoat = v => ({ ...v, tcc: L.num(v.tcc), tcc2: L.num(v.tcc2) });

/* Where ratings come from the published lists: what the list says about my boat. */
const onList = (b, cert = 'primary') => L.listed({ list: S.feedback.boats?.[b?.id] }, b?.cls, cert);
const has2 = b => (L.byList && S.feedback.boats?.[b?.id]?.st === 'ok' ? !!S.feedback.boats[b.id].s : b?.tcc2 != null);
const LIST_NAME = b => (L.isYtc(b?.cls) ? 'YTC' : 'IRC');
const listRating = (e, r, b, fb) => {
  const l = S.feedback.boats?.[b?.id],
    n = LIST_NAME(b),
    passed = now() >= L.toMs(r.ratingBy),
    v = onList(b, L.latest(e.certs, now())?.v);
  if (fb?.lock) return ['ok', `${L.tcc(fb.lock.tcc)} ${fb.lock.by === 'office' ? 'set by the race office' : 'final'}`];
  if (passed) return fb?.look ? ['bad', 'Not found, contact the race office'] : ['', 'Being looked up'];
  return v != null
    ? ['ok', `${L.tcc(v)} on the ${n} list`]
    : l
      ? ['bad', `No match on the ${n} list`]
      : ['', 'To be looked up'];
};
const mustDo = (e, r, b) => {
  // the outstanding items for one entry, in deadline order
  const pub = get('public', 'e_' + r.id)?.items.find(x => x.ref === S.me + '/' + e.id),
    t = now(),
    fb = S.feedback.entries?.[e.id],
    acc = S.feedback.accounts?.[r.seasonId + '_' + e.bid];
  const cert = L.latest(e.certs, t),
    rb = L.toMs(r.ratingBy),
    said = pub?.status === 'accepted' ? 'accepted' : fb?.status;
  const items = [
    [
      'Entry',
      said === 'accepted'
        ? ['ok', 'Accepted']
        : said === 'rejected'
          ? ['bad', 'Declined']
          : ['', PLUG.waiting?.(r) || 'With the race office'],
      r.entryBy,
    ],
    [
      'Rating',
      L.byList
        ? listRating(e, r, b, fb)
        : fb?.lock
          ? ['ok', `${L.tcc(fb.lock.tcc) || 'None'} captured`]
          : b?.tcc != null
            ? [
                t > rb ? 'warn' : 'ok',
                L.tcc(cert?.v === 'secondary' ? b.tcc2 : b.tcc) + (t > rb ? ', being captured' : ' on file'),
              ]
            : ['bad', 'Add your rating'],
      r.ratingBy,
    ],
    [
      'Certificate in use',
      fb?.lock
        ? ['ok', fb.lock.cert === 'secondary' ? 'Secondary' : 'Primary']
        : cert
          ? ['ok', cert.v === 'secondary' ? 'Secondary' : 'Primary']
          : has2(b)
            ? [t > rb ? 'warn' : 'bad', t > rb ? 'Primary applies' : 'Say which one']
            : ['ok', 'Primary, the only one'],
      r.ratingBy,
    ],
    ...(PLUG.need?.(e, r) || []),
    [
      'Declaration',
      e.decl
        ? ['ok', 'Signed ' + L.fDT(e.decl.at)]
        : L.declOpen(r, t)
          ? ['warn', 'Not signed']
          : ['bad', 'Closed, contact the race office'],
      r.declBy,
    ],
    [
      'Entry fee',
      PLUG.fee
        ? PLUG.fee(e, r)
        : !acc
          ? ['', 'Shown once accepted']
          : acc.paid >= acc.due
            ? ['ok', 'Paid']
            : ['warn', L.money(acc.due - acc.paid, season()?.currency) + ' due'],
      '',
    ],
  ];
  return {
    items,
    said,
    open: items.filter(i => i[1][0] === 'bad' || i[1][0] === 'warn').length,
    locked: t >= rb || !!fb?.lock,
    note: fb?.note,
  };
};
const boatRating = b => {
  if (!L.byList)
    return html`${b.tcc != null ? L.tcc(b.tcc) : 'no rating yet'}${b.tcc2 != null ? `, secondary ${L.tcc(b.tcc2)}` : ''}`;
  const l = S.feedback.boats?.[b.id],
    p = onList(b),
    s = onList(b, 'secondary'),
    n = LIST_NAME(b);
  if (!l) return `rating looked up on the ${n} list once the boat is accepted`;
  if (p == null && s == null)
    return html`no match on the ${n} list. Check that the name and sail number are as on the certificate`;
  return html`${L.tcc(p) || 'no primary certificate'}${s != null ? `, secondary ${L.tcc(s)}` : ''} on the ${n} list${b.tcc != null && L.tcc(b.tcc) !== L.tcc(p) ? ` (you gave ${L.tcc(b.tcc)})` : ''}`;
};
// One entry in full: what is outstanding and every button for it. Used under Your races and for the race at the top of the page.
const entryCard = e => {
  const b = S.mine.boats?.[e.bid] && { ...S.mine.boats[e.bid], id: e.bid },
    m = mustDo(e, e.race, b),
    past = L.start(e.race) < now();
  return html`<article class="entry">
      <header>
        <div>
          <h3>${link('race-' + e.race.id, raceName(e.race))}</h3>
          <p>${L.fFull(e.race.date)}. ${b?.name || ''}, ${e.skipper}</p>
        </div>
        ${PLUG.head?.(e, past) || (past ? (e.decl ? chip('', 'Sailed') : chip('warn', 'Sailed, declaration missing')) : m.said === 'rejected' ? chip('bad', 'Declined') : m.open ? chip('warn', m.open + ' outstanding') : m.said === 'accepted' ? chip('ok', 'Ready to race') : chip('', 'Awaiting acceptance'))}
      </header>
    <dl class="need">
        ${m.items.map(
          ([l, st, by]) => html`<div>
          <dt>${l}</dt>
          <dd>${chip(...st)}</dd>${by && ['bad', 'warn'].includes(st[0]) && html`<small>by ${L.fDT(by)}</small>`}
        </div>`,
        )}
      </dl>
      ${m.note && html`<p class="notes">Race office: ${m.note}</p>`}
    ${
      (!past || PLUG.after || (!e.decl && L.declOpen(e.race, now()))) &&
      html`<footer>
          ${past ? PLUG.after?.(e) : PLUG.act?.(e)}${!m.locked && has2(b) && btn('open', 'Certificate in use', { d: 'mycert', eid: e.id })}${!e.decl && L.declOpen(e.race, now()) && btn('open', 'Sign declaration', { d: 'sign', eid: e.id }, 'primary')}
        </footer>`
    }
    </article>`;
};
// Page #enter.
VIEW.enter = () => {
  const s = pubSeasons().find(x => x.status === 'open'),
    head = html`<section class="band hero slim">
        <div class="wrap">
          <h1>My entries</h1>
          <p>Your details, your boat, your races, and what is still outstanding for each one.</p>
        </div>
      </section>`;
  if (!S.me || S.canWrite === false)
    return html`${head}
      <section class="wrap sec">
        <h2>Online entry is not switched on for your account</h2>
        <p>You can still see the schedule, entry lists and results. To enter a race, contact the ISORA race office, who can record your entry, certificate choice and declaration.</p>
      </section>`;
  const p = S.mine.profile,
    bs = myBoats(),
    rs = site().races,
    es = Object.entries(S.mine.entries || {})
      .map(([id, e]) => ({ ...e, id, race: rs.find(r => r.id === e.raceId) }))
      .filter(e => e.race && !e.withdrawn)
      .sort((a, b) => {
        const t = now(),
          x = L.start(a.race) <= t,
          y = L.start(b.race) <= t;
        return x - y || (x ? byDate(b.race, a.race) : byDate(a.race, b.race));
      }); // races ahead first, then the latest sailed
  const up = es.filter(e => L.start(e.race) > now()),
    stage = !p ? 0 : !bs.length ? (PLUG.crewOnly?.() ? -1 : 1) : 2;
  return html`${head}
    <section class="wrap sec">
  <div class="cards">
        <article class="${stage === 0 ? 'todo' : ''}">
          <h2>Your details</h2>${p ? html`<p><b>${p.name}</b><br>${p.email}<br>${p.mobile}</p><p>Shore contact: ${p.shoreName}, ${p.shorePhone}</p>` : html`<p>How to reach you, and who to call ashore.</p>`}${btn('open', p ? 'Edit' : 'Add your details', { d: 'profile' }, p ? '' : 'primary')}
        </article>
  <article class="${stage === 1 ? 'todo' : ''}">
          <h2>Your ${bs.length > 1 ? 'boats' : 'boat'}</h2>${bs.map(
            b => html`<p>${PLUG.boatPhoto?.(b)}<b>${b.name}</b> ${b.sail}<br>${b.cls}, ${boatRating(b)}</p>
      <div class="act">
        ${btn('open', 'Edit boat', { d: 'myboat', bid: b.id })}${PLUG.boat?.(b)}
      </div>`,
          )}${!bs.length && html`<p>Boat, rating certificates and tracker. Saved for the next race too.</p>`}${p && btn('open', bs.length ? 'Add another boat' : 'Add your boat', { d: 'myboat' }, bs.length ? '' : 'primary')}
        </article>
  <article class="${stage === 2 && !up.length ? 'todo' : ''}">
          <h2>Races</h2>
          <p>${s ? `${s.name} is open for entry. You have ${up.length} ${up.length === 1 ? 'race' : 'races'} ahead.` : 'No season is open for entry just now.'}</p>${s && stage === 2 && btn('open', 'Choose races', { d: 'choose', sid: s.id }, 'primary')}
        </article>
      </div>
      ${PLUG.mine?.()}
  ${(() => {
    const top = PLUG.nowIds?.() || [],
      rest = es.filter(e => !top.includes(e.id));
    return rest.length > 0 && html`<h2>${top.length ? 'Your other races' : 'Your races'}</h2>${rest.map(entryCard)}`;
  })()}
    </section>`;
};
// Dialog "profile": returns its title, body and what Save does.
DLG.profile = () => {
  const p = S.mine.profile || {};
  return {
    title: 'Your details',
    body: html`<div class="grid">
        ${field('name', 'Full name', p.name, { req: 1, ac: 'name' })}${field('email', 'Email', p.email, { req: 1, type: 'email', ac: 'email' })}${field('mobile', 'Mobile, with country code', p.mobile, { req: 1, type: 'tel', ac: 'tel' })}${PLUG.person?.(p)}${field('country', 'Country', p.country, { ac: 'country-name' })}${field('address', 'Postal address', p.address, { area: 2, wide: 1, ac: 'street-address' })}
      </div>
      <h3>Shore contact</h3>
      <p>Someone who is not sailing and can be reached during the race.</p>
      <div class="grid">
        ${field('shoreName', 'Name', p.shoreName, { req: 1 })}${field('shoreRel', 'Relationship', p.shoreRel, { options: REL })}${field('shorePhone', 'Phone', p.shorePhone, { req: 1, type: 'tel' })}${field('shoreEmail', 'Email', p.shoreEmail, { type: 'email' })}
      </div>
      <p class="sub">Contact details go to the race office only. They are never on the public pages.${PLUG.privacy}</p>`,
    save: v =>
      Store.setMine({ profile: { ...v, at: now() } }).then(() => {
        toast('Details saved');
      }),
  };
};
// Dialog "myboat": returns its title, body and what Save does.
DLG.myboat = a => {
  const b = S.mine.boats?.[a.bid] || {};
  return {
    title: a.bid ? 'Edit ' + b.name : 'Add your boat',
    body: boatFields(b, site().clubs || []),
    save: v =>
      Store.setMine({ boats: { ...S.mine.boats, [a.bid || L.uid()]: { ...readBoat(v), at: now() } } }).then(() => {
        toast('Boat sent to the race office');
      }),
  };
};
// Dialog "choose": returns its title, body and what Save does.
DLG.choose = a => {
  const s = pubSeasons().find(x => x.id === a.sid),
    bs = myBoats(),
    t = now(),
    open = pubRaces(a.sid).filter(r => r.status !== 'cancelled' && L.toMs(r.entryBy) > t);
  const had = (bid, r) => {
    const e = S.mine.entries?.[r.id + '__' + bid];
    return e && !e.withdrawn;
  };
  const total = () => {
    const f = $('#dlg-form'),
      bid = f.bid.value,
      ids = [...f.querySelectorAll('[name=races]:checked')].map(x => x.value);
    $('#d-total').textContent = L.money(
      L.feeDue(
        s,
        f.cat.value,
        pubRaces(a.sid).filter(r => ids.includes(r.id) || (L.toMs(r.entryBy) <= t && had(bid, r))),
      ),
      s.currency,
    );
  };
  const sync = () => {
    const bid = $('#dlg-form').bid.value;
    for (const x of ROOT.querySelectorAll('#dlg-form [name=races]')) {
      const on = had(bid, { id: x.value });
      x.checked = on || (x.checked && !x.disabled);
      x.disabled = !!on;
    }
    $('#dlg-form').cat.value = S.mine.cats?.[a.sid + '_' + bid] || 'single';
    total();
  };
  return {
    title: 'Choose races',
    cta: 'Send entry',
    body: html`<div class="grid">
        ${field('bid', 'Boat', bs[0].id, { options: bs.map(b => [b.id, `${b.name} ${b.sail}`]) })}${field('skipper', 'Owner', S.mine.profile?.name, { req: 1 })}${field(
          'cat',
          'Entry type',
          'single',
          {
            options: [
              ['single', 'Pay per race'],
              ['block', `Block entry, ${L.money(s.fees.block, s.currency)}`],
              ['sponsor', `Sponsor entry, ${L.money(s.fees.sponsor, s.currency)}`],
            ],
          },
        )}
      </div>
      <fieldset>
        <legend>Races open for entry</legend>${open.map(r => check('races', html`<b>${raceName(r)}</b> ${L.fDay(r.date)}, closes ${L.fDT(r.entryBy)}`, false, r.id))}${!open.length && html`<p>No race is open for entry just now.</p>`}
      </fieldset>
      <p>Entry fees for this boat: <b id="d-total"></b>. ${PLUG.payText?.(a.sid) ?? 'Payment is arranged with ISORA and shows here once recorded.'}</p>
      <p class="sub">The fee is due once you send the entry. It is not refunded if the boat does not start or the race is cancelled.${s.fees.block > 0 ? ` Paying per race never costs more than the block entry, ${L.money(s.fees.block, s.currency)} for the season.` : ''}</p>`,
    after: () => {
      sync();
      const f = $('#dlg-form');
      f.onchange = ev => (ev.target.name === 'bid' ? sync() : total());
    },
    save: (v, fd) => {
      $('#dlg-form').onchange = null;
      const pick = fd.getAll('races'),
        en = { ...S.mine.entries };
      if (!pick.length && v.cat === (S.mine.cats?.[a.sid + '_' + v.bid] || 'single'))
        return 'Choose at least one race.';
      for (const id of pick) {
        const k = id + '__' + v.bid;
        en[k] = {
          ...en[k],
          raceId: id,
          bid: v.bid,
          skipper: v.skipper,
          certs: en[k]?.certs || [],
          withdrawn: false,
          at: now(),
        };
      }
      return Store.setMine({ entries: en, cats: { ...S.mine.cats, [a.sid + '_' + v.bid]: v.cat } }).then(() => {
        toast(pick.length ? 'Entry sent to the race office' : 'Entry type sent to the race office');
        return PLUG.sentEntry?.(a.sid, v.bid);
      });
    },
  };
};
const mineEntry = (eid, p) =>
  Store.setMine({ entries: { ...S.mine.entries, [eid]: { ...S.mine.entries[eid], ...p } } });
// Dialog "mycert": returns its title, body and what Save does.
DLG.mycert = a => {
  const e = S.mine.entries[a.eid],
    r = site().races.find(x => x.id === e.raceId),
    b = { ...S.mine.boats[e.bid], id: e.bid },
    c = L.latest(e.certs, now())?.v;
  return {
    title: 'Certificate in use',
    body: html`<p>For ${raceName(r)}. You can change this until ${L.fDT(r.ratingBy)}. If you say nothing, the primary certificate is used.</p>
      <fieldset class="pick">
        ${[
          ['primary', L.byList ? onList(b) : b.tcc],
          ['secondary', L.byList ? onList(b, 'secondary') : b.tcc2],
        ].map(
          ([k, n]) =>
            html`<label class="check"><input type="radio" id="d-v-${k}" name="v" value="${k}" required ${c === k && raw('checked')}><span><b>${k === 'primary' ? 'Primary' : 'Secondary'} certificate</b> ${L.tcc(n)}</span></label>`,
        )}
      </fieldset>`,
    save: v =>
      now() >= L.toMs(r.ratingBy)
        ? 'The rating deadline has passed. Contact the race office.'
        : mineEntry(a.eid, { certs: [...(e.certs || []), { v: v.v, at: now() }] }).then(() => {
            toast('Certificate choice recorded');
          }),
  };
};
// Dialog "sign": returns its title, body and what Save does.
DLG.sign = a => {
  const e = S.mine.entries[a.eid],
    r = site().races.find(x => x.id === e.raceId),
    s = pubSeasons().find(x => x.id === r.seasonId),
    b = S.mine.boats[e.bid];
  const same = Object.entries(S.mine.entries)
    .filter(
      ([k, x]) =>
        k !== a.eid &&
        x.bid === e.bid &&
        !x.withdrawn &&
        !x.decl &&
        x.raceId.startsWith(r.seasonId) &&
        site().races.some(y => y.id === x.raceId && L.declOpen(y, now())),
    )
    .map(x => x[0]);
  return {
    title: 'Declaration',
    cta: 'Sign',
    body: html`<p><b>${b.name}</b>, ${raceName(r)}, ${L.fFull(r.date)}</p>
      <div class="terms" tabindex="0">
        ${(s.declaration || '').split(/\n+/).map(x => html`<p>${x}</p>`)}
      </div>
      ${check('agree', 'I have read, understood and agree to be bound by this declaration.')}${check('privacy', 'I consent to ISORA holding these details for race administration and safety, and publishing entry lists and results.')}${same.length > 0 && check('all', `Also sign for my other ${same.length} unsigned ${same.length === 1 ? 'race' : 'races'} this season`)}${field('signed', 'Type your full name to sign', '', { req: 1 })}`,
    save: v => {
      if (
        !L.declOpen(
          site().races.find(x => x.id === e.raceId),
          now(),
        )
      )
        return 'Declarations for this race have closed. Contact the race office.';
      if (!v.agree || !v.privacy) return 'Tick both statements to sign.';
      if (!s.declaration) return 'The race office has not published the declaration yet.';
      const d = { name: v.signed, at: now(), ver: s.declVer || 1 },
        en = { ...S.mine.entries };
      for (const k of [a.eid, ...(v.all ? same : [])]) en[k] = { ...en[k], decl: d };
      return Store.setMine({ entries: en }).then(() => {
        toast('Declaration signed');
      });
    },
  };
};
