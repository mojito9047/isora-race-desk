/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* What competitors see, and what a competitor fills in. Reads only published data and the visitor's own records. */

const raceState = race => {
  const time = now(),
    res = get('public', 'r_' + race.id);
  if (race.status === 'cancelled') return ['bad', 'Cancelled'];
  if (race.status === 'postponed') return ['warn', 'Postponed'];
  if (res) return ['ok', res.provisional ? 'Provisional results' : 'Results'];
  if (Rules.start(race) < time) return ['', 'Sailed'];
  if (currentSeason()?.status !== 'open') return ['', 'Entries not open'];
  return Rules.toMs(race.entryBy) > time ? ['ok', 'Entries open'] : ['warn', 'Entries closed'];
};
/* The season as a board: one column a race, one row a series. */
let boardRaces = [];
const board = races => {
  boardRaces = races;
  return html`<div id="board"></div>`;
};
/* With no room for a column a race, it goes on for two lines, broken between months where it can, or on a phone becomes a run of dates under each month. */
const monthOf = race => Rules.fDay(race.date).split(' ')[2];
Fit.push(element => {
  const at = $('#board', element),
    count = boardRaces.length;
  if (!at || !count) return;
  const room = Math.max(1, Math.floor((at.clientWidth - 112) / 40)),
    next = nextRace(boardRaces)?.id;
  let parts = [boardRaces];
  if (count > room) {
    // the month boundary nearest the middle, if both halves then fit
    const cuts = boardRaces
      .map((race, i) => i)
      .filter(i => i && monthOf(boardRaces[i]) !== monthOf(boardRaces[i - 1]) && i <= room && count - i <= room)
      .sort((a, b) => Math.abs(a - count / 2) - Math.abs(b - count / 2));
    const cut = cuts[0] ?? Math.ceil(count / 2);
    parts = count <= room * 2 ? [boardRaces.slice(0, cut), boardRaces.slice(cut)] : null;
  }
  if (parts) {
    const size = Math.max(...parts.map(part => part.length));
    at.innerHTML = esc(parts.map(part => boardLine(part, size, next)));
    return;
  }
  const months = [];
  for (const race of boardRaces) {
    if (months.at(-1)?.[0] !== monthOf(race)) months.push([monthOf(race), []]);
    months.at(-1)[1].push(race);
  }
  at.innerHTML = esc(
    html`
      <div class="months">
        ${months.map(
          ([month, races]) => html`
            <div>
              <b>${month}</b>
              <div class="dates">
                ${races.map(
                  race => html`
                    <a href="#race-${race.id}" class="${boardClass(race, next)}" aria-label="${raceName(race)}, ${Rules.fDay(
                      race.date,
                    )}">
                      <em>${Rules.fDay(race.date).split(' ')[1]}</em>
                      ${race.code.replace(/^\d+/, '')}
                    </a>
                  `,
                )}
              </div>
            </div>
          `,
        )}
      </div>
    `,
  );
});
const entered = race =>
  !!State.me && Object.values(State.mine?.entries || {}).some(entry => entry.raceId === race.id && !entry.withdrawn);
const boardClass = (race, next) =>
  race.status === 'cancelled' ? 'off' : race.id === next ? 'next' : Rules.start(race) < now() ? 'past' : '';
function boardLine(races, size, next) {
  const firsts = races.map((race, i) => i).filter(i => !i || monthOf(races[i]) !== monthOf(races[i - 1]));
  return html`
    <div class="board" style="--n:${size}">
      <span class="head"></span>
      ${Object.entries(SERIES).map(
        ([series, label], row) => html`
          <span class="lane" style="grid-row:${row + 2}"></span>
          <b style="grid-row:${row + 2}">${label}</b>
        `,
      )}
      ${firsts.map(
        (i, index) => html`
          <span class="mon" style="grid-column:${i + 2}/${(firsts[index + 1] ?? races.length) + 2}">
            <i>${monthOf(races[i])}</i>
          </span>
        `,
      )}
      ${races.map(
        (race, i) => html`
          <a href="#race-${race.id}" class="${boardClass(race, next)}${entered(race) ? ' in' : ''}" style="grid-column:${i + 2};grid-row:${
            Object.keys(SERIES).indexOf(race.series) + 2
          }" aria-label="${raceName(race)}, ${Rules.fDay(race.date)}${entered(race) ? ', entered' : ''}">
            <em>${Rules.fDay(race.date).split(' ')[1]}</em>
            ${race.code.replace(/^\d+/, '')}
          </a>
        `,
      )}
    </div>
  `;
}
const steps = race => {
  const time = now(),
    steps = [
      ['Entries close', race.entryBy],
      ['Rating and certificate deadline', race.ratingBy],
      ['Start', race.date + 'T' + (race.time || '00:00')],
      ['Declarations close', race.declBy],
      ...(PLUG.steps?.(race) || []),
    ].sort((a, b) => (Rules.toMs(a[1]) || Infinity) - (Rules.toMs(b[1]) || Infinity));
  const cur = steps.findIndex(step => Rules.toMs(step[1]) > time);
  return html`
    <ol class="steps" style="--n:${steps.length}">
      ${steps.map(
        ([label, when], i) => html`
          <li class="${i === cur ? 'now' : cur < 0 || i < cur ? 'done' : ''}">
            <b>${label}</b>
            <span>
              ${
                label === 'Start' && !race.time
                  ? Rules.fDay(race.date)
                  : label === 'Declarations close' && (race.declClosed || !when)
                    ? race.declClosed
                      ? 'Closed'
                      : 'Open after the start'
                    : Rules.fDT(when)
              }
            </span>
            ${!isNaN(Rules.toMs(when)) && html`<small>${Rules.until(Rules.toMs(when), time)}</small>`}
          </li>
        `,
      )}
    </ol>
  `;
};

// Page #schedule.
VIEW.schedule = () => {
  const season = currentSeason();
  if (!season)
    return html`
      <section class="band hero">
        <div class="wrap">
          <h1>ISORA racing</h1>
          <p>No season has been published yet.</p>
          ${State.admin && html`<p>${link('admin-season', 'Set up a season in the race office', 'cta')}</p>`}
        </div>
      </section>
    `;
  const all = pubRaces(season.id),
    next = nextRace(all),
    done = all.filter(race => Rules.start(race) < now()).length;
  const rows = all.filter(
    race =>
      (!State.filters.series || race.series === State.filters.series) &&
      hit(State.filters.sq, race.code, race.name, route(race), SERIES[race.series], Rules.fDay(race.date)),
  );
  return html`
    <section class="band hero">
      <div class="wrap">
        <div class="top">
          <div>
            <h1>${season.name}</h1>
            <p>
              ${
                next
                  ? html`
                    Next: ${link('race-' + next.id, raceName(next))}, ${Rules.fDay(next.date)}, ${Rules.until(
                      Rules.start(next),
                      now(),
                    )}
                    .
                  `
                  : all.length
                    ? html`${done} of ${all.length} races are past. ${link('results', 'See the results')}.`
                    : 'The race schedule has not been published yet.'
              }
            </p>
            ${PLUG.hero?.()}
          </div>
          ${seasonPick(pubSeasons())}
        </div>
        ${all.length > 0 && board(all)}
      </div>
    </section>
    <section class="wrap sec">
      <div class="bar">${filter('series', 'Series', [['', 'All series'], ...Object.entries(SERIES)])}</div>
      ${table(
        'sched',
        [
          [
            'code',
            'Race',
            race =>
              html`
                ${link('race-' + race.id, race.code, 'strong')} <span class="sub">${race.name}</span>
                ${entered(race) && html` ${chip('ok', 'Entered')}`}
              `,
            race => Rules.raceNo(race.code),
          ],
          [
            'date',
            'Date',
            race => html`${Rules.fDay(race.date)}${race.time && ' ' + race.time}`,
            race => race.date + race.time,
          ],
          [
            'route',
            'Course',
            race => html`${route(race) || SERIES[race.series]}${race.miles ? `, ${race.miles} miles` : ''}`,
            ,
            1,
          ],
          ['entry', 'Entries close', race => Rules.fDT(race.entryBy), race => race.entryBy],
          [
            'n',
            'Entered',
            race =>
              get('public', 'e_' + race.id)?.items.filter(Rules.active).length || (Rules.start(race) < now() ? '' : 0),
            race => get('public', 'e_' + race.id)?.items.length || 0,
          ],
          ['st', 'Status', race => chip(...raceState(race))],
        ],
        rows,
        all.length ? 'No race matches that search.' : 'Races appear here once the race office publishes them.',
      )}
    </section>
    <section class="field-band">
      <div class="wrap fees">
        <h2>Entry fees</h2>
        ${
          season.fees
            ? html`
              <dl>
                ${[
                  ['Coastal race', season.fees.coastal],
                  ['Offshore race', season.fees.offshore],
                  ['Block entry, every race', season.fees.block],
                  ['Sponsor entry, every race', season.fees.sponsor],
                ]
                  .filter(x => x[1])
                  .map(
                    ([label, amount]) =>
                      html`<div><dt>${label}</dt><dd>${Rules.money(amount, season.currency)}</dd></div>`,
                  )}
              </dl>
            `
            : ''
        }
        ${
          !season.fees || !Object.values(season.fees).some(Boolean)
            ? html`<p>Fees for this season are not listed here.</p>`
            : ''
        }
        ${web(season.norUrl) && html`<p><a href="${web(season.norUrl)}">Notice of Race</a></p>`}
      </div>
    </section>
  `;
};

const pubCols = [
  ['boat', 'Boat', entry => html`<b>${entry.boat}</b> <span class="sub">${entry.sail}</span>`],
  ['design', 'Design', entry => entry.design, , 1],
  [
    'cls',
    'Class',
    entry =>
      html`
        ${entry.band || entry.cls}
        ${entry.band && entry.cls !== 'IRC' && html` <span class="sub">${entry.cls.replace(/^IRC /, '')}</span>`}
        ${entry.band === null && html` <span class="sub">class not known yet</span>`}
        ${entry.two && html` <span class="sub">double-handed</span>`}
      `,
  ],
  ['club', 'Club', entry => entry.club],
  ['skipper', 'Owner', entry => entry.skipper],
  [
    'rating',
    'Rating',
    entry =>
      entry.rating != null
        ? html`<span class="num">${Rules.tcc(entry.rating)}</span>${entry.cert === 'secondary' ? ' secondary' : ''}`
        : Rules.byList
          ? 'To be confirmed'
          : 'Not on file',
    entry => entry.rating ?? 0,
  ],
  ['decl', 'Declaration', entry => (entry.decl ? chip('ok', 'Signed') : entry.old ? '' : chip('', 'Due'))],
  [
    'st',
    'Entry',
    entry =>
      chip(
        entry.status === 'accepted' ? 'ok' : entry.status === 'pending' ? 'warn' : '',
        Rules.entryStatus[entry.status],
      ),
  ],
];

// Page #race.
VIEW.race = () => {
  const race = site().races.find(x => x.id === State.arg);
  if (!race)
    return html`
      <section class="wrap sec">
        <h1>That race is not published</h1>
        <p>${link('schedule', 'Back to the schedule')}</p>
      </section>
    `;
  const entries = get('public', 'e_' + race.id)?.items || [],
    res = get('public', 'r_' + race.id);
  return html`
    <section class="band hero">
      <div class="wrap">
        <p>${link('schedule', 'Schedule')}</p>
        <h1>${raceName(race)}</h1>
        <p>
          ${Rules.fFull(race.date)}
          ${race.time && `, first warning ${race.time}`}. ${
            route(race) && html`${route(race)}${race.miles ? `, ${race.miles} miles` : ''}. `
          }
          ${SERIES[race.series]} series${race.weight ? `, points weighting ${race.weight}` : ''}.
        </p>
        ${steps(race)}
        ${(() => {
          const mine = State.me
              ? Object.entries(State.mine?.entries || {}).filter(
                  ([, entry]) => entry.raceId === race.id && !entry.withdrawn,
                )
              : [],
            open = currentSeason()?.status === 'open' && Rules.toMs(race.entryBy) > now(),
            more = Object.keys(State.mine?.boats || {}).some(boatId => !mine.some(([, entry]) => entry.bid === boatId));
          const state = id => {
            const status = State.feedback.entries?.[id]?.status;
            return status === 'accepted'
              ? 'entry accepted'
              : status === 'rejected'
                ? 'entry declined'
                : 'entry awaiting acceptance';
          };
          return html`
            ${
              mine.length > 0 &&
              html`
                <p class="entered">
                  <span>
                    <b>Already entered:</b> ${mine.map(
                      ([id, entry], i) => html`
                        ${i > 0 && '; '}
                        ${State.mine.boats?.[entry.bid]?.name || 'your boat'}, ${state(id)}
                      `,
                    )}
                    .
                  </span> ${link('enter', 'Go to my entry', 'cta')}
                </p>
              `
            }
            ${
              open &&
              (!mine.length || more) &&
              html`
                <p>
                  ${link('enter', mine.length ? 'Enter another boat' : 'Enter this race', mine.length ? '' : 'cta')}
                </p>
              `
            }
          `;
        })()}
      </div>
    </section>
    <section class="wrap sec">
      ${race.status !== 'scheduled' && race.status !== 'sailed' && html`<p>${chip(...raceState(race))}</p>`}
      ${race.notes && html`<p class="notes">${race.notes}</p>`}
      ${
        PLUG.racePapers
          ? PLUG.racePapers(race)
          : web(race.siUrl) && html`<p><a href="${web(race.siUrl)}">Sailing Instructions</a></p>`
      }
      ${res && html`<h2>${res.provisional ? 'Provisional results' : 'Results'}</h2>${resultTables(res.tables, 'race')}`}
      <h2>Entry list</h2>
      ${table('rentries', pubCols, entries, 'No entries are listed for this race.')}
    </section>
  `;
};

// Page #entries.
VIEW.entries = () => {
  const season = currentSeason(),
    races = season ? pubRaces(season.id) : [],
    cur =
      races.find(race => race.id === State.filters.race) ||
      nextRace(races) ||
      races.findLast(race => get('public', 'e_' + race.id)) ||
      races.at(-1);
  const entries = ((cur && get('public', 'e_' + cur.id)?.items) || []).filter(
    entry =>
      (!State.filters.pcls || entry.cls === State.filters.pcls) &&
      hit(State.filters.pq, entry.boat, entry.sail, entry.club, entry.skipper, entry.design),
  );
  if (cur) State.filters.race = cur.id;
  return html`
    <section class="wrap sec">
      <div class="top"><h1>Entry lists</h1>${seasonPick(pubSeasons())}</div>
      <div class="bar">
        ${filter(
          'race',
          'Race',
          races.map(race => [race.id, `${raceName(race)}, ${Rules.fDay(race.date)}`]),
        )}
        ${filter('pcls', 'Class', [['', 'All classes'], ...CLASSES])}
        ${search('pq', 'Search boat, sail number, owner or club')}
      </div>
      <p class="count">${entries.length} ${entries.length === 1 ? 'boat' : 'boats'}</p>
      ${table('plist', pubCols, entries, 'No entries are listed for this race.')}
    </section>
  `;
};

const MINOR = /^(fleet|type|club|start|bce|bcr|ave.?speed|division)$/i;
function resultTables(tables, id) {
  const query = State.filters.rq;
  return html`${tables.map((table, index) => {
    const columns = Rules.columns(table.cols),
      order = [...(columns.rank != null ? [columns.rank] : []), ...(columns.boat != null ? [columns.boat] : [])];
    table.cols.forEach((col, i) => {
      if (!order.includes(i) && (State.filters.allcols || !MINOR.test(col))) order.push(i);
    });
    const rowKey = cells => `${id}-${index}-${table.rows.indexOf(cells)}`,
      rows = table.rows.filter(row => hit(query, ...row.c.slice(0, 8)));
    if (!rows.length) return '';
    // what gives way first when there is little room: the boat's details, then race scores from the oldest, then times
    const at = columnOf => table.cols.findIndex(col => columnOf.test(col)),
      last = [at(/^nett$/i), at(/^points$/i), table.cols.length - 1].find(i => i >= 0);
    const cut = i =>
      i === columns.rank || i === columns.boat || i === last
        ? ''
        : /^race /i.test(table.cols[i])
          ? 200 + i
          : /^(rating|elapsed|corrected|total)/i.test(table.cols[i])
            ? 500 + (/^corrected/i.test(table.cols[i]) ? 100 : 0) + i
            : 100 - i;
    return html`
      <h3>${table.title}</h3>
      ${table.caption && html`<p class="cap">${table.caption}</p>`}
      <div class="scroll" id="r-${id}-${index}">
        <p class="sub cuts">Some columns are left out to fit. Press a boat to see its whole row.</p>
        <table class="res ${State.filters.allcols && 'all'}">
          <thead>
            <tr>
              ${order.map(
                i => html`
                  <th scope="col" data-cut="${cut(i)}" class="${i === columns.boat ? 'name' : ''}" title="${
                    table.cols[i]
                  }">
                    ${/^Race (\S+)/.exec(table.cols[i])?.[1] || table.cols[i]}
                  </th>
                `,
              )}
            </tr>
          </thead>
          <tbody>
            ${rows.map(
              row => html`
                <tr class="p${parseInt(row.c[columns.rank]) || ''}">
                  ${order.map(
                    i => html`
                      <td class="${i === columns.boat ? 'name' : ''} ${/^\(/.test(row.c[i]) ? 'disc' : ''}">
                        ${i === columns.boat ? btn('resrow', row.c[i], { key: rowKey(row) }, 'text') : row.c[i]}
                      </td>
                    `,
                  )}
                </tr>
                ${
                  State.filters.resrow === rowKey(row) &&
                  html`
                    <tr class="more">
                      <td colspan="99">
                        <dl class="need">
                          ${table.cols.map(
                            (col, i) =>
                              row.c[i] &&
                              html`<div><dt>${/^(Race \S+)/.exec(col)?.[1] || col}</dt><dd>${row.c[i]}</dd></div>`,
                          )}
                        </dl>
                      </td>
                    </tr>
                  `
                }
              `,
            )}
          </tbody>
        </table>
      </div>
    `;
  })}`;
}
// Page #results.
VIEW.results = () => {
  const season = currentSeason(),
    races = season ? pubRaces(season.id).filter(race => get('public', 'r_' + race.id)) : [],
    x = list('public').filter(standing => standing.id.startsWith('s_') && standing.seasonId === season?.id);
  const pick = [
      ...x.map(standing => [standing.id, standing.title]),
      ...races.map(race => ['r_' + race.id, `${raceName(race)}, ${Rules.fDay(race.date)}`]),
    ],
    cur = get('public', pick.find(choice => choice[0] === State.filters.rrace)?.[0] || pick[0]?.[0]);
  if (cur) State.filters.rrace = cur.id;
  return html`
    <section class="wrap sec">
      <div class="top"><h1>Results</h1>${seasonPick(pubSeasons())}</div>
      ${
        !cur
          ? html`<p class="none">No results have been published for this season.</p>`
          : html`
            <div class="bar">
              ${filter('rrace', 'Standings or race', pick)}
              ${search('rq', 'Search boat, sail number or owner')}
              <label class="check">
                <input type="checkbox" id="allcols" data-act="allcols" ${State.filters.allcols && raw('checked')}>
                <span>Every column</span>
              </label>
            </div>
            <p>
              ${chip(cur.provisional ? 'warn' : 'ok', cur.provisional ? 'Provisional' : 'Final')} ${
                cur.note ? cur.note + '.' : ''
              } ${cur.id.startsWith('s_') ? 'Scores in brackets are discarded.' : ''}
            </p>
            ${resultTables(cur.tables, cur.id)}
          `
      }
    </section>
  `;
};
// Button action "resrow" (data-act="resrow").
ACT.resrow = data => {
  State.filters.resrow = State.filters.resrow === data.key ? '' : data.key;
  render();
};
// Button action "allcols" (data-act="allcols").
ACT.allcols = (data, element) => {
  State.filters.allcols = element.checked;
  render();
};

/* ---------- my entries ---------- */
const REL = ['', 'Spouse or partner', 'Family', 'Friend', 'Club officer', 'Other'];
const myBoats = () => Object.entries(State.mine.boats || {}).map(([id, boat]) => ({ ...boat, id }));
const boatFields = (boat, clubs) => html`
  <div class="grid">
    ${field('name', 'Boat name', boat.name, { req: 1 })}
    ${field('sail', 'Sail number', boat.sail, { req: 1, hint: 'As on the rating certificate' })}
    ${field('design', 'Manufacturer and model', boat.design, { req: 1 })}
    ${field('cls', 'Class', boat.cls || 'IRC', { options: classOptions(boat.cls), hint: TWO_NOTE })}
    ${clubField(boat.club, clubs)}
    ${field('colour', 'Hull colour', boat.colour)}
    ${field('age', 'Age of boat', boat.age)}
    ${field('sssn', 'SSS base number', boat.sssn, { type: 'number', min: 0, hint: 'ISORA asks for at least 20' })}
  </div>
  <h3>Rating</h3>
  ${
    Rules.byList &&
    html`
      <p>
        For information only. Each race uses the rating on the published IRC or YTC list, so the boat name and sail number have to be written as on the certificate.
      </p>
    `
  }
  <div class="grid">
    ${field('tcc', 'Primary certificate rating', boat.tcc != null ? Rules.tcc(boat.tcc) : '', {
      type: 'number',
      step: '0.001',
      min: 0.3,
      max: 3,
    })}
    ${field('certDate', 'Primary certificate issued', boat.certDate, { type: 'date' })}
    ${field('tcc2', 'Secondary certificate rating', boat.tcc2 != null ? Rules.tcc(boat.tcc2) : '', {
      type: 'number',
      step: '0.001',
      min: 0.3,
      max: 3,
      hint: 'Leave empty if the boat has no secondary certificate',
    })}
    ${field('certDate2', 'Secondary certificate issued', boat.certDate2, { type: 'date' })}
  </div>
  <h3>Communications</h3>
  <div class="grid">
    ${field('callsign', 'Call sign', boat.callsign)}
    ${field('mmsi', 'MMSI', boat.mmsi)}
    ${PLUG.boatSafety?.(boat)}
    ${field('tracker', 'Tracker', boat.tracker || 'ISORA YB tracker', {
      options: ['ISORA YB tracker', 'Own YB tracker'],
    })}
    ${field('trackerNo', 'Own tracker serial number', boat.trackerNo)}
  </div>
  ${PLUG.boatForm?.(boat)}
`;
const readBoat = values => ({ ...values, tcc: Rules.num(values.tcc), tcc2: Rules.num(values.tcc2) });

/* Where ratings come from the published lists: what the list says about my boat. */
const onList = (boat, cert = 'primary') => Rules.listed({ list: State.feedback.boats?.[boat?.id] }, boat?.cls, cert);
const has2 = boat =>
  Rules.byList && State.feedback.boats?.[boat?.id]?.st === 'ok'
    ? !!State.feedback.boats[boat.id].s
    : boat?.tcc2 != null;
const LIST_NAME = boat => (Rules.isYtc(boat?.cls) ? 'YTC' : 'IRC');
const listRating = (entry, race, boat, feedback) => {
  const listed = State.feedback.boats?.[boat?.id],
    listName = LIST_NAME(boat),
    passed = now() >= Rules.toMs(race.ratingBy),
    rating = onList(boat, Rules.latest(entry.certs, now())?.v);
  if (feedback?.lock)
    return [
      'ok',
      `${Rules.tcc(feedback.lock.tcc)} ${feedback.lock.by === 'office' ? 'set by the race office' : 'final'}`,
    ];
  if (passed) return feedback?.look ? ['bad', 'Not found, contact the race office'] : ['', 'Being looked up'];
  return rating != null
    ? ['ok', `${Rules.tcc(rating)} on the ${listName} list`]
    : listed
      ? ['bad', `No match on the ${listName} list`]
      : ['', 'To be looked up'];
};
const mustDo = (entry, race, boat) => {
  // the outstanding items for one entry, in deadline order
  const pub = get('public', 'e_' + race.id)?.items.find(x => x.ref === State.me + '/' + entry.id),
    time = now(),
    feedback = State.feedback.entries?.[entry.id],
    acc = State.feedback.accounts?.[race.seasonId + '_' + entry.bid];
  const cert = Rules.latest(entry.certs, time),
    ratingDeadline = Rules.toMs(race.ratingBy),
    said = pub?.status === 'accepted' ? 'accepted' : feedback?.status;
  const items = [
    [
      'Entry',
      said === 'accepted'
        ? ['ok', 'Accepted']
        : said === 'rejected'
          ? ['bad', 'Declined']
          : ['', PLUG.waiting?.(race) || 'With the race office'],
      race.entryBy,
    ],
    [
      'Rating',
      Rules.byList
        ? listRating(entry, race, boat, feedback)
        : feedback?.lock
          ? ['ok', `${Rules.tcc(feedback.lock.tcc) || 'None'} captured`]
          : boat?.tcc != null
            ? [
                time > ratingDeadline ? 'warn' : 'ok',
                Rules.tcc(cert?.v === 'secondary' ? boat.tcc2 : boat.tcc) +
                  (time > ratingDeadline ? ', being captured' : ' on file'),
              ]
            : ['bad', 'Add your rating'],
      race.ratingBy,
    ],
    [
      'Certificate in use',
      feedback?.lock
        ? ['ok', feedback.lock.cert === 'secondary' ? 'Secondary' : 'Primary']
        : cert
          ? ['ok', cert.v === 'secondary' ? 'Secondary' : 'Primary']
          : has2(boat)
            ? [time > ratingDeadline ? 'warn' : 'bad', time > ratingDeadline ? 'Primary applies' : 'Say which one']
            : ['ok', 'Primary, the only one'],
      race.ratingBy,
    ],
    ...(PLUG.need?.(entry, race) || []),
    [
      'Declaration',
      entry.decl
        ? ['ok', 'Signed ' + Rules.fDT(entry.decl.at)]
        : Rules.declOpen(race, time)
          ? ['warn', 'Not signed']
          : ['bad', 'Closed, contact the race office'],
      race.declBy,
    ],
    [
      'Entry fee',
      PLUG.fee
        ? PLUG.fee(entry, race)
        : !acc
          ? ['', 'Shown once accepted']
          : acc.paid >= acc.due
            ? ['ok', 'Paid']
            : ['warn', Rules.money(acc.due - acc.paid, currentSeason()?.currency) + ' due'],
      '',
    ],
  ];
  return {
    items,
    said,
    open: items.filter(i => i[1][0] === 'bad' || i[1][0] === 'warn').length,
    locked: time >= ratingDeadline || !!feedback?.lock,
    note: feedback?.note,
  };
};
const boatRating = boat => {
  if (!Rules.byList)
    return html`
      ${boat.tcc != null ? Rules.tcc(boat.tcc) : 'no rating yet'}
      ${boat.tcc2 != null ? `, secondary ${Rules.tcc(boat.tcc2)}` : ''}
    `;
  const listed = State.feedback.boats?.[boat.id],
    primary = onList(boat),
    secondary = onList(boat, 'secondary'),
    listName = LIST_NAME(boat);
  if (!listed) return `rating looked up on the ${listName} list once the boat is accepted`;
  if (primary == null && secondary == null)
    return html`no match on the ${listName} list. Check that the name and sail number are as on the certificate`;
  return html`
    ${Rules.tcc(primary) || 'no primary certificate'}
    ${secondary != null ? `, secondary ${Rules.tcc(secondary)}` : ''} on the ${listName} list
    ${boat.tcc != null && Rules.tcc(boat.tcc) !== Rules.tcc(primary) ? ` (you gave ${Rules.tcc(boat.tcc)})` : ''}
  `;
};
// One entry in full: what is outstanding and every button for it. Used under Your races and for the race at the top of the page.
const entryCard = entry => {
  const boat = State.mine.boats?.[entry.bid] && { ...State.mine.boats[entry.bid], id: entry.bid },
    todo = mustDo(entry, entry.race, boat),
    past = Rules.start(entry.race) < now();
  return html`
    <article class="entry">
      <header>
        <div>
          <h3>${link('race-' + entry.race.id, raceName(entry.race))}</h3>
          <p>${Rules.fFull(entry.race.date)}. ${boat?.name || ''}, ${entry.skipper}</p>
        </div>
        ${
          PLUG.head?.(entry, past) ||
          (past
            ? entry.decl
              ? chip('', 'Sailed')
              : chip('warn', 'Sailed, declaration missing')
            : todo.said === 'rejected'
              ? chip('bad', 'Declined')
              : todo.open
                ? chip('warn', todo.open + ' outstanding')
                : todo.said === 'accepted'
                  ? chip('ok', 'Ready to race')
                  : chip('', 'Awaiting acceptance'))
        }
      </header>
      <dl class="need">
        ${todo.items.map(
          ([label, status, by]) => html`
            <div>
              <dt>${label}</dt>
              <dd>${chip(...status)}</dd>
              ${by && ['bad', 'warn'].includes(status[0]) && html`<small>by ${Rules.fDT(by)}</small>`}
            </div>
          `,
        )}
      </dl>
      ${todo.note && html`<p class="notes">Race office: ${todo.note}</p>`}
      ${
        (!past || PLUG.after || (!entry.decl && Rules.declOpen(entry.race, now()))) &&
        html`
          <footer>
            ${past ? PLUG.after?.(entry) : PLUG.act?.(entry)}
            ${!todo.locked && has2(boat) && btn('open', 'Certificate in use', { dialog: 'mycert', eid: entry.id })}
            ${
              !entry.decl &&
              Rules.declOpen(entry.race, now()) &&
              btn('open', 'Sign declaration', { dialog: 'sign', eid: entry.id }, 'primary')
            }
          </footer>
        `
      }
    </article>
  `;
};
// Page #enter.
VIEW.enter = () => {
  const season = pubSeasons().find(x => x.status === 'open'),
    head = html`
      <section class="band hero slim">
        <div class="wrap">
          <h1>My entries</h1>
          <p>Your details, your boat, your races, and what is still outstanding for each one.</p>
        </div>
      </section>
    `;
  if (!State.me || State.canWrite === false)
    return html`
      ${head}
      <section class="wrap sec">
        <h2>Online entry is not switched on for your account</h2>
        <p>
          You can still see the schedule, entry lists and results. To enter a race, contact the ISORA race office, who can record your entry, certificate choice and declaration.
        </p>
      </section>
    `;
  const person = State.mine.profile,
    boats = myBoats(),
    races = site().races,
    entries = Object.entries(State.mine.entries || {})
      .map(([id, entry]) => ({ ...entry, id, race: races.find(race => race.id === entry.raceId) }))
      .filter(entry => entry.race && !entry.withdrawn)
      .sort((x, b) => {
        const time = now(),
          startedA = Rules.start(x.race) <= time,
          startedB = Rules.start(b.race) <= time;
        return startedA - startedB || (startedA ? byDate(b.race, x.race) : byDate(x.race, b.race));
      }); // races ahead first, then the latest sailed
  const up = entries.filter(entry => Rules.start(entry.race) > now()),
    stage = !person ? 0 : !boats.length ? (PLUG.crewOnly?.() ? -1 : 1) : 2;
  return html`
    ${head}
    <section class="wrap sec">
      <div class="cards">
        <article class="${stage === 0 ? 'todo' : ''}">
          <h2>Your details</h2>
          ${
            person
              ? html`
                <p><b>${person.name}</b><br>${person.email}<br>${person.mobile}</p>
                <p>Shore contact: ${person.shoreName}, ${person.shorePhone}</p>
              `
              : html`<p>How to reach you, and who to call ashore.</p>`
          }
          ${btn('open', person ? 'Edit' : 'Add your details', { dialog: 'profile' }, person ? '' : 'primary')}
        </article>
        <article class="${stage === 1 ? 'todo' : ''}">
          <h2>Your ${boats.length > 1 ? 'boats' : 'boat'}</h2>
          ${boats.map(
            boat => html`
              <p>${PLUG.boatPhoto?.(boat)}<b>${boat.name}</b> ${boat.sail}<br>${boat.cls}, ${boatRating(boat)}</p>
              <div class="act">${btn('open', 'Edit boat', { dialog: 'myboat', bid: boat.id })}${PLUG.boat?.(boat)}</div>
            `,
          )}
          ${!boats.length && html`<p>Boat, rating certificates and tracker. Saved for the next race too.</p>`}
          ${
            person &&
            btn(
              'open',
              boats.length ? 'Add another boat' : 'Add your boat',
              { dialog: 'myboat' },
              boats.length ? '' : 'primary',
            )
          }
        </article>
        <article class="${stage === 2 && !up.length ? 'todo' : ''}">
          <h2>Races</h2>
          <p>
            ${
              season
                ? `${season.name} is open for entry. You have ${up.length} ${up.length === 1 ? 'race' : 'races'} ahead.`
                : 'No season is open for entry just now.'
            }
          </p>
          ${season && stage === 2 && btn('open', 'Choose races', { dialog: 'choose', sid: season.id }, 'primary')}
        </article>
      </div>
      ${PLUG.mine?.()}
      ${(() => {
        const top = PLUG.nowIds?.() || [],
          rest = entries.filter(entry => !top.includes(entry.id));
        return (
          rest.length > 0 && html`<h2>${top.length ? 'Your other races' : 'Your races'}</h2>${rest.map(entryCard)}`
        );
      })()}
    </section>
  `;
};
// Dialog "profile": returns its title, body and what Save does.
DLG.profile = () => {
  const person = State.mine.profile || {};
  return {
    title: 'Your details',
    body: html`
      <div class="grid">
        ${field('name', 'Full name', person.name, { req: 1, ac: 'name' })}
        ${field('email', 'Email', person.email, { req: 1, type: 'email', ac: 'email' })}
        ${field('mobile', 'Mobile, with country code', person.mobile, { req: 1, type: 'tel', ac: 'tel' })}
        ${PLUG.person?.(person)}
        ${field('country', 'Country', person.country, { ac: 'country-name' })}
        ${field('address', 'Postal address', person.address, { area: 2, wide: 1, ac: 'street-address' })}
      </div>
      <h3>Shore contact</h3>
      <p>Someone who is not sailing and can be reached during the race.</p>
      <div class="grid">
        ${field('shoreName', 'Name', person.shoreName, { req: 1 })}
        ${field('shoreRel', 'Relationship', person.shoreRel, { options: REL })}
        ${field('shorePhone', 'Phone', person.shorePhone, { req: 1, type: 'tel' })}
        ${field('shoreEmail', 'Email', person.shoreEmail, { type: 'email' })}
      </div>
      <p class="sub">Contact details go to the race office only. They are never on the public pages.${PLUG.privacy}</p>
    `,
    save: values =>
      Store.setMine({ profile: { ...values, at: now() } }).then(() => {
        toast('Details saved');
      }),
  };
};
// Dialog "myboat": returns its title, body and what Save does.
DLG.myboat = args => {
  const boat = State.mine.boats?.[args.bid] || {};
  return {
    title: args.bid ? 'Edit ' + boat.name : 'Add your boat',
    body: boatFields(boat, site().clubs || []),
    save: values =>
      Store.setMine({
        boats: { ...State.mine.boats, [args.bid || Rules.uid()]: { ...readBoat(values), at: now() } },
      }).then(() => {
        toast('Boat sent to the race office');
      }),
  };
};
// Dialog "choose": returns its title, body and what Save does.
DLG.choose = args => {
  const season = pubSeasons().find(x => x.id === args.sid),
    boats = myBoats(),
    time = now(),
    open = pubRaces(args.sid).filter(race => race.status !== 'cancelled' && Rules.toMs(race.entryBy) > time);
  const had = (bid, race) => {
    const entry = State.mine.entries?.[race.id + '__' + bid];
    return entry && !entry.withdrawn;
  };
  const total = () => {
    const form = $('#dlg-form'),
      bid = form.bid.value,
      ids = [...form.querySelectorAll('[name=races]:checked')].map(x => x.value);
    $('#d-total').textContent = Rules.money(
      Rules.feeDue(
        season,
        form.cat.value,
        pubRaces(args.sid).filter(
          race => ids.includes(race.id) || (Rules.toMs(race.entryBy) <= time && had(bid, race)),
        ),
      ),
      season.currency,
    );
  };
  const sync = () => {
    const bid = $('#dlg-form').bid.value;
    for (const tick of ROOT.querySelectorAll('#dlg-form [name=races]')) {
      const on = had(bid, { id: tick.value });
      tick.checked = on || (tick.checked && !tick.disabled);
      tick.disabled = !!on;
    }
    $('#dlg-form').cat.value = State.mine.cats?.[args.sid + '_' + bid] || 'single';
    total();
  };
  return {
    title: 'Choose races',
    cta: 'Send entry',
    body: html`
      <div class="grid">
        ${field('bid', 'Boat', boats[0].id, { options: boats.map(boat => [boat.id, `${boat.name} ${boat.sail}`]) })}
        ${field('skipper', 'Owner', State.mine.profile?.name, { req: 1 })}
        ${field('cat', 'Entry type', 'single', {
          options: [
            ['single', 'Pay per race'],
            ['block', `Block entry, ${Rules.money(season.fees.block, season.currency)}`],
            ['sponsor', `Sponsor entry, ${Rules.money(season.fees.sponsor, season.currency)}`],
          ],
        })}
      </div>
      <fieldset>
        <legend>Races open for entry</legend>
        ${open.map(race =>
          check(
            'races',
            html`<b>${raceName(race)}</b> ${Rules.fDay(race.date)}, closes ${Rules.fDT(race.entryBy)}`,
            false,
            race.id,
          ),
        )}
        ${!open.length && html`<p>No race is open for entry just now.</p>`}
      </fieldset>
      <p>
        Entry fees for this boat: <b id="d-total"></b>. ${
          PLUG.payText?.(args.sid) ?? 'Payment is arranged with ISORA and shows here once recorded.'
        }
      </p>
      <p class="sub">
        The fee is due once you send the entry. It is not refunded if the boat does not start or the race is cancelled.
        ${
          season.fees.block > 0
            ? ` Paying per race never costs more than the block entry, ${Rules.money(season.fees.block, season.currency)} for the season.`
            : ''
        }
      </p>
    `,
    after: () => {
      sync();
      const form = $('#dlg-form');
      form.onchange = event => (event.target.name === 'bid' ? sync() : total());
    },
    save: (values, formData) => {
      $('#dlg-form').onchange = null;
      const pick = formData.getAll('races'),
        entries = { ...State.mine.entries };
      if (!pick.length && values.cat === (State.mine.cats?.[args.sid + '_' + values.bid] || 'single'))
        return 'Choose at least one race.';
      for (const id of pick) {
        const entryId = id + '__' + values.bid;
        entries[entryId] = {
          ...entries[entryId],
          raceId: id,
          bid: values.bid,
          skipper: values.skipper,
          certs: entries[entryId]?.certs || [],
          withdrawn: false,
          at: now(),
        };
      }
      return Store.setMine({
        entries: entries,
        cats: { ...State.mine.cats, [args.sid + '_' + values.bid]: values.cat },
      }).then(() => {
        toast(pick.length ? 'Entry sent to the race office' : 'Entry type sent to the race office');
        return PLUG.sentEntry?.(args.sid, values.bid);
      });
    },
  };
};
const mineEntry = (eid, changes) =>
  Store.setMine({ entries: { ...State.mine.entries, [eid]: { ...State.mine.entries[eid], ...changes } } });
// Dialog "mycert": returns its title, body and what Save does.
DLG.mycert = args => {
  const entry = State.mine.entries[args.eid],
    race = site().races.find(x => x.id === entry.raceId),
    boat = { ...State.mine.boats[entry.bid], id: entry.bid },
    current = Rules.latest(entry.certs, now())?.v;
  return {
    title: 'Certificate in use',
    body: html`
      <p>
        For ${raceName(race)}. You can change this until ${Rules.fDT(race.ratingBy)}
        . If you say nothing, the primary certificate is used.
      </p>
      <fieldset class="pick">
        ${[
          ['primary', Rules.byList ? onList(boat) : boat.tcc],
          ['secondary', Rules.byList ? onList(boat, 'secondary') : boat.tcc2],
        ].map(
          ([cert, name]) =>
            html`
              <label class="check">
                <input type="radio" id="d-v-${cert}" name="v" value="${cert}" required ${
                  current === cert && raw('checked')
                }>
                <span><b>${cert === 'primary' ? 'Primary' : 'Secondary'} certificate</b> ${Rules.tcc(name)}</span>
              </label>
            `,
        )}
      </fieldset>
    `,
    save: values =>
      now() >= Rules.toMs(race.ratingBy)
        ? 'The rating deadline has passed. Contact the race office.'
        : mineEntry(args.eid, { certs: [...(entry.certs || []), { v: values.v, at: now() }] }).then(() => {
            toast('Certificate choice recorded');
          }),
  };
};
// Dialog "sign": returns its title, body and what Save does.
DLG.sign = args => {
  const entry = State.mine.entries[args.eid],
    race = site().races.find(x => x.id === entry.raceId),
    season = pubSeasons().find(x => x.id === race.seasonId),
    boat = State.mine.boats[entry.bid];
  const same = Object.entries(State.mine.entries)
    .filter(
      ([key, otherEntry]) =>
        key !== args.eid &&
        otherEntry.bid === entry.bid &&
        !otherEntry.withdrawn &&
        !otherEntry.decl &&
        otherEntry.raceId.startsWith(race.seasonId) &&
        site().races.some(y => y.id === otherEntry.raceId && Rules.declOpen(y, now())),
    )
    .map(x => x[0]);
  return {
    title: 'Declaration',
    cta: 'Sign',
    body: html`
      <p><b>${boat.name}</b>, ${raceName(race)}, ${Rules.fFull(race.date)}</p>
      <div class="terms" tabindex="0">${(season.declaration || '').split(/\n+/).map(x => html`<p>${x}</p>`)}</div>
      ${check('agree', 'I have read, understood and agree to be bound by this declaration.')}
      ${check(
        'privacy',
        'I consent to ISORA holding these details for race administration and safety, and publishing entry lists and results.',
      )}
      ${
        same.length > 0 &&
        check(
          'all',
          `Also sign for my other ${same.length} unsigned ${same.length === 1 ? 'race' : 'races'} this season`,
        )
      }
      ${field('signed', 'Type your full name to sign', '', { req: 1 })}
    `,
    save: values => {
      if (
        !Rules.declOpen(
          site().races.find(x => x.id === entry.raceId),
          now(),
        )
      )
        return 'Declarations for this race have closed. Contact the race office.';
      if (!values.agree || !values.privacy) return 'Tick both statements to sign.';
      if (!season.declaration) return 'The race office has not published the declaration yet.';
      const declaration = { name: values.signed, at: now(), ver: season.declVer || 1 },
        entries = { ...State.mine.entries };
      for (const entryId of [args.eid, ...(values.all ? same : [])])
        entries[entryId] = { ...entries[entryId], decl: declaration };
      return Store.setMine({ entries: entries }).then(() => {
        toast('Declaration signed');
      });
    },
  };
};
