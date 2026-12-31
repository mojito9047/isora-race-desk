/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// The pages that competitors and visitors see: the schedule, a race, entry lists, results, and an owner's own "My
// entries" with its dialogs.
//
// These pages read only two kinds of data, because a competitor's browser is given nothing else:
// - the published records, through site(), pubRaces() and get('public', ...) in app/core.js;
// - the signed-in person's own two records: State.mine (what they sent: profile, boats, entries, cats) and
//   State.feedback (what the race office or the server decided about it).
//
// An owner never changes the race office's records. Everything the dialogs here save goes into State.mine through
// Store.setMine; the race office accepts it (app/admin-inbox.js) or the server does (host/inc/accept.php), and the
// answer comes back in State.feedback.
//
// Two things often used below: an owner's entry has the id "<race id>__<boat id>" (eid), where the boat id (bid) is
// the owner's own number for the boat and not the race office's. And PLUG.something?.() is a hook a file in host/
// may fill (docs/HOOKS.md).

// ---------- The schedule and its season board ----------
// How a race stands, as [colour, words] for a chip.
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
// The season board: the picture at the top of the schedule with one column for each race and one row for each
// series. How it is laid out depends on the width it gets, so board() only leaves an empty box and remembers the
// races, and the function added to Fit below fills the box once it is on the screen.
let boardRaces = [];
const board = races => {
  boardRaces = races;
  return html`<div id="board"></div>`;
};
// The month a race is in, "Apr", for grouping the board.
const monthOf = race => Rules.fDay(race.date).split(' ')[2];
// Draws the season board into its box, in the widest layout that fits: one line with all the races; two lines,
// broken between two months; or, on a phone, a list of dates under each month.
Fit.push(element => {
  const at = $('#board', element),
    count = boardRaces.length;
  if (!at || !count) return;
  // How many races fit on a line: 112 pixels go to the series names and each race needs 40.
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
  // Not even two lines fit: collect the races by month, as [month, races].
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
// Whether the signed-in owner has a boat in this race.
const entered = race =>
  !!State.me && Object.values(State.mine?.entries || {}).some(entry => entry.raceId === race.id && !entry.withdrawn);
// How a race looks on the board: cancelled, the next one, past, or ordinary.
const boardClass = (race, next) =>
  race.status === 'cancelled' ? 'off' : race.id === next ? 'next' : Rules.start(race) < now() ? 'past' : '';
// One line of the board. size is the number of columns, the same for both lines when there are two, so that they
// line up. next is the id of the next race. firsts are the places where a new month begins, used for the month
// names above the columns. Row 1 is the months; the series follow from row 2.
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
// A race's deadlines in the order they fall, with the one coming next marked. PLUG.steps adds the crew list
// deadline. Deadlines that are not set go last. cur is the place of the first one still ahead, -1 when all have
// passed.
const steps = race => {
  const time = now(),
    deadlines = [
      ['Entries close', race.entryBy],
      ['Rating and certificate deadline', race.ratingBy],
      ['Start', race.date + 'T' + (race.time || '00:00')],
      ['Start declarations close', race.declBy],
      ...(PLUG.steps?.(race) || []),
    ].sort((a, b) => (Rules.toMs(a[1]) || Infinity) - (Rules.toMs(b[1]) || Infinity));
  const cur = deadlines.findIndex(step => Rules.toMs(step[1]) > time);
  return html`
    <ol class="steps" style="--n:${deadlines.length}">
      ${deadlines.map(
        ([label, when], i) => html`
          <li class="${i === cur ? 'now' : cur < 0 || i < cur ? 'done' : ''}">
            <b>${label}</b>
            <span>
              ${
                label === 'Start' && !race.time
                  ? Rules.fDay(race.date)
                  : label === 'Start declarations close' && (race.declClosed || !when)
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

// The columns of the list of races (see table() in app/core.js).
const scheduleCols = [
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
    race => get('public', 'e_' + race.id)?.items.filter(Rules.active).length || (Rules.start(race) < now() ? '' : 0),
    race => get('public', 'e_' + race.id)?.items.filter(Rules.active).length || 0,
  ],
  ['st', 'Status', race => chip(...raceState(race))],
];
// What the season costs, under the schedule. Kinds of entry without a fee are left out.
const feesBand = season => html`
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
// Page #schedule, where visitors arrive: the season board, the list of races and the entry fees.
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
  const rows = all.filter(race => !State.filters.series || race.series === State.filters.series);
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
        scheduleCols,
        rows,
        all.length ? 'No races in this series.' : 'Races appear here once the race office publishes them.',
      )}
    </section>
    ${feesBand(season)}
  `;
};

// The columns of a public entry list (see table() in app/core.js). Each row is one boat as
// host/inc/publish.php wrote it: band is the IRC class ('IRC Class 1'), '' for YTC and null while it is not known; two is true for a boat
// sailing double-handed; status is 'waiting' for an entry the race office has not accepted yet, whose rating, owner and
// declaration are left empty; old is true for an entry worked out from a finished season's results, for which no
// declaration is asked.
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
      Rules.waiting(entry)
        ? ''
        : entry.rating != null
          ? html`<span class="num">${Rules.tcc(entry.rating)}</span>${entry.cert === 'secondary' ? ' secondary' : ''}`
          : Rules.byList
            ? 'To be confirmed'
            : 'Not on file',
    entry => entry.rating ?? 0,
  ],
  [
    'decl',
    'Start declaration',
    entry => (entry.decl ? chip('ok', 'Signed') : entry.old || Rules.waiting(entry) ? '' : chip('', 'Due')),
  ],
  [
    'st',
    'Entry',
    entry =>
      Rules.waiting(entry)
        ? chip('', 'Not yet accepted')
        : chip(
            entry.status === 'accepted' ? 'ok' : entry.status === 'pending' ? 'warn' : '',
            Rules.entryStatus[entry.status],
          ),
  ],
];

// The columns of an entry list with each boat's picture before its name. A boat without one gets an empty space, so that
// the names stay in line. With no pictures at all, the columns as they are.
const withPictures = (cols, rows) =>
  PLUG.listPhoto && rows.some(row => row.photo)
    ? cols.map(([key, label, draw, ...more]) =>
        key === 'boat'
          ? [key, label, row => html`<span class="pic">${PLUG.listPhoto(row)}</span>${draw(row)}`, ...more]
          : [key, label, draw, ...more],
      )
    : cols;

// A race's published entry list in the order a reader expects, where an accented letter stands with its plain one. Once
// the race has started, entries that were never accepted are no longer listed.
const entryList = race =>
  (get('public', 'e_' + race.id)?.items || [])
    .filter(entry => !Rules.waiting(entry) || Rules.start(race) > now())
    .sort((one, other) => one.boat.localeCompare(other.boat));

// What the race's page says at the top to a signed-in owner: which of their boats are in it already, and otherwise a
// button to enter while entries are open. mine holds their entries in this race as [id, entry]; more says whether they
// have another boat that is not in it.
const enterRace = race => {
  const mine = State.me
      ? Object.entries(State.mine?.entries || {}).filter(([, entry]) => entry.raceId === race.id && !entry.withdrawn)
      : [],
    open = currentSeason()?.status === 'open' && Rules.toMs(race.entryBy) > now(),
    more = myBoats().some(boat => !mine.some(([, entry]) => entry.bid === boat.id));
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
      html`<p>${link('enter', mine.length ? 'Enter another boat' : 'Enter this race', mine.length ? '' : 'cta')}</p>`
    }
  `;
};
// A link to the race on the tracking website, once the race office has added one.
const trackerLink = race =>
  web(race?.trackUrl) &&
  html`<p><a class="cta ghost" href="${web(race.trackUrl)}" target="_blank" rel="noopener">Race tracker</a></p>`;
// Page #race-<id>: one race with its deadlines, documents, results and entry list.
VIEW.race = () => {
  const race = site().races.find(x => x.id === State.arg);
  if (!race)
    return html`
      <section class="wrap sec">
        <h1>That race is not published</h1>
        <p>${link('schedule', 'Back to the schedule')}</p>
      </section>
    `;
  const entries = entryList(race),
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
        ${enterRace(race)}
      </div>
    </section>
    <section class="wrap sec">
      ${race.status !== 'scheduled' && html`<p>${chip(...raceState(race))}</p>`}
      ${race.notes && html`<p class="notes">${race.notes}</p>`}
      ${trackerLink(race)}
      ${
        PLUG.racePapers
          ? PLUG.racePapers(race)
          : web(race.siUrl) && html`<p><a href="${web(race.siUrl)}">Sailing Instructions</a></p>`
      }
      ${res && html`<h2>${res.provisional ? 'Provisional results' : 'Results'}</h2>${resultTables(res.tables, 'race')}`}
      <h2>Entry list</h2>
      ${table('rentries', withPictures(pubCols, entries), entries, 'No entries are listed for this race.')}
    </section>
  `;
};

// Every boat entered in at least one of the races, once each: its row from the latest of them, with `races`, those it is
// in, and `types`, what it entered as (IRC, YTC). A published list does not hold the race office's number for a boat, so
// a boat is known by its name and sail number. wanted(entry) leaves entries out. A withdrawn entry does not count. One
// that is not accepted yet does; `waiting` says that this is so for all the entries of a boat.
const seasonBoats = (races, wanted) => {
  const boats = new Map();
  for (const race of races)
    for (const entry of entryList(race)) {
      const waiting = Rules.waiting(entry);
      if ((!Rules.active(entry) && !waiting) || !wanted(entry)) continue;
      const key = `${entry.boat}|${entry.sail}`.toLowerCase().replace(/\s/g, ''),
        known = boats.get(key) || { races: [], types: [], waiting: true };
      boats.set(key, {
        // an entry that waits has no owner or photo, so one that is accepted goes before it
        ...(waiting && !known.waiting ? known : entry),
        waiting: waiting && known.waiting,
        races: [...known.races, race],
        types: [...new Set([...known.types, entry.cls])],
      });
    }
  return [...boats.values()].sort((one, other) => one.boat.localeCompare(other.boat));
};
// The columns of that list, with how many races of each series a boat is in. What belongs to one race (the rating, the
// IRC class, double-handed, the declaration) is left out: it can differ from race to race.
const seasonCols = [
  [
    'boat',
    'Boat',
    boat => html`
      <b>${boat.boat}</b> <span class="sub">${boat.sail}</span>
      ${boat.waiting && html` ${chip('', 'Not yet accepted')}`}
    `,
  ],
  ...pubCols.filter(([key]) => key === 'design'),
  ['types', 'Entered as', boat => boat.types.join(', ')],
  ...pubCols.filter(([key]) => ['club', 'skipper'].includes(key)),
  ...['O', 'CW', 'CI'].map(series => {
    const count = boat => boat.races.filter(race => race.series === series).length;
    return [series, SERIES[series], count, count];
  }),
  ['races', 'All races', boat => html`<b>${boat.races.length}</b>`, boat => boat.races.length],
];

// Page #entries: every boat entered this season or, once a race is chosen, that race's entry list.
VIEW.entries = () => {
  const season = currentSeason(),
    races = season ? pubRaces(season.id) : [],
    race = races.find(one => one.id === State.filters.race);
  const wanted = entry =>
    (!State.filters.pcls || entry.cls === State.filters.pcls) &&
    hit(State.filters.pq, entry.boat, entry.sail, entry.club, entry.skipper, entry.design);
  const rows = race ? entryList(race).filter(wanted) : seasonBoats(races, wanted),
    unaccepted = rows.filter(row => (race ? Rules.waiting(row) : row.waiting)).length;
  return html`
    <section class="wrap sec">
      <div class="top"><h1>Entry lists</h1>${seasonPick(pubSeasons())}</div>
      <div class="bar">
        ${filter('race', 'Race', [
          ['', 'All races'],
          ...races.map(one => [one.id, `${raceName(one)}, ${Rules.fDay(one.date)}`]),
        ])}
        ${filter('pcls', 'Class', [['', 'All classes'], ...CLASSES])}
        ${search('pq', 'Search boat, sail number, owner or club')}
      </div>
      <p class="count">
        ${rows.length} ${rows.length === 1 ? 'boat' : 'boats'}
        ${unaccepted > 0 && `, ${unaccepted} not yet accepted by the race office`}
        ${!race && rows.length > 0 && '. Choose a race to see ratings and start declarations.'}
      </p>
      ${
        race
          ? table('plist', withPictures(pubCols, rows), rows, 'No entries are listed for this race.')
          : table('season', withPictures(seasonCols, rows), rows, 'No entries are listed for this season.')
      }
    </section>
  `;
};

// ---------- Results ----------
// Columns of a Sailwave results table that few people read. They are left out until "Every column" is ticked.
const MINOR = /^(fleet|type|club|start|bce|bcr|ave.?speed|division)$/i;
// The codes that Sailwave shows beside a boat's points for a race without a place: not started, disqualified and such.
const NO_PLACE = /\b(DNC|DNF|DNS|OCS|BFD|UFD|RET|DSQ|DGM|DNE|DTP)\b/i;
// The points in a cell such as "42.0" or "(12.5)", or null for a cell without them or with a code.
const placePoints = cell => {
  const points = parseFloat(String(cell || '').replace(/[()]/g, ''));
  return isNaN(points) || NO_PLACE.test(cell) ? null : points;
};
// The first three places, overall and in each race of a series table, as cell(row, column) => 1, 2, 3 or nothing. The
// tables hold no places for the races, only points, so they are ranked within the table. ISORA's series give the winner
// the most points and others the fewest: that shows in the totals, because the first boat in the table leads the series.
const racePlaces = (table, totalAt) => {
  const total = row => placePoints(row?.c[totalAt]) ?? 0,
    isHighBest = total(table.rows[0]) > total(table.rows.at(-1)),
    pointsAt = table.cols.map((col, i) =>
      /^race /i.test(col) ? table.rows.map(row => placePoints(row.c[i])).filter(points => points != null) : [],
    ),
    rankAt = Rules.columns(table.cols).rank;
  return (row, i) => {
    if (i === rankAt) return parseInt(row.c[i]) <= 3 ? parseInt(row.c[i]) : '';
    const points = pointsAt[i].length ? placePoints(row.c[i]) : null;
    if (points == null) return '';
    const place = 1 + pointsAt[i].filter(other => (isHighBest ? other > points : other < points)).length;
    return place <= 3 ? place : '';
  };
};
// Draws results tables as Sailwave made them: one for each class. tables are { title, caption, cols, rows } (see
// Rules.parseSailwaveHTML), and id keeps the names of the tables on a page apart. The place and the boat come
// first. fit() in app/core.js hides columns that do not fit, in the order cut() gives, and a press on a boat shows
// its whole row below it. The first three places are in colour, overall and in each race of a series.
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
    // Which column gives way first when there is little room, lowest number first: the boat's details, then the
    // race scores from the oldest, then the times. The place, the boat and the last total never go, so they get no
    // number.
    const at = columnOf => table.cols.findIndex(col => columnOf.test(col)),
      last = [at(/^nett$/i), at(/^points$/i), table.cols.length - 1].find(i => i >= 0);
    const placeIn = racePlaces(table, last);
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
                <tr>
                  ${order.map(
                    i => html`
                      <td class="${i === columns.boat ? 'name' : ''} ${/^\(/.test(row.c[i]) ? 'disc' : ''} ${
                        placeIn(row, i) && 'place' + placeIn(row, i)
                      }">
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
// Page #results: one set of results, chosen in a list of the season's standings (public records s_...) and races
// (r_...).
VIEW.results = () => {
  const season = currentSeason(),
    races = season ? pubRaces(season.id).filter(race => get('public', 'r_' + race.id)) : [],
    standings = list('public').filter(standing => standing.id.startsWith('s_') && standing.seasonId === season?.id);
  const pick = [
      ...standings.map(standing => [standing.id, standing.title]),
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
              } ${
                cur.id.startsWith('s_')
                  ? 'Scores in brackets are discarded. Gold, blue and bronze are first, second and third.'
                  : ''
              }
            </p>
            ${trackerLink(races.find(race => 'r_' + race.id === cur.id))}
            ${resultTables(cur.tables, cur.id)}
          `
      }
    </section>
  `;
};
// Shows or hides a boat's whole row under it in a results table.
ACT.resrow = data => {
  State.filters.resrow = State.filters.resrow === data.key ? '' : data.key;
  render();
};
// The "Every column" tick on the results page.
ACT.allcols = (data, element) => {
  State.filters.allcols = element.checked;
  render();
};

// ---------- My entries: details and boats ----------
// Who the contact ashore is to the sailor.
const REL = ['', 'Spouse or partner', 'Family', 'Friend', 'Club officer', 'Other'];
// The owner's boats as a list, each with its id, without those the owner has hidden (host/boats.js).
const myBoats = () =>
  Object.entries(State.mine?.boats || {})
    .filter(([id]) => !State.mine.hidden?.[id])
    .map(([id, boat]) => ({ ...boat, id }));
// The form for a boat, used by the owner (DLG.myboat) and by the race office (DLG.boat). PLUG.boatSafety adds the
// EPIRB and PLUG.boatForm the photo.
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
// A sent boat form with its two ratings as numbers.
const readBoat = values => ({ ...values, tcc: Rules.num(values.tcc), tcc2: Rules.num(values.tcc2) });

// ---------- What the rating lists say about my boat ----------
// With Rules.byList the server looks each accepted boat up in the published lists and puts what it found in
// State.feedback.boats, by the owner's boat id (see Rules.listed for its shape).

// The functions below also serve a crew manager (host/manager.js), whose boat belongs to somebody else and who gives
// what the lists say about it as `listed`.

// The rating on today's list for one of a boat's certificates, or null.
const onList = (boat, cert = 'primary', listed = State.feedback.boats?.[boat?.id]) =>
  Rules.listed({ list: listed }, boat?.cls, cert);
// Whether the boat has a secondary certificate, so that there is a choice to make.
const has2 = (boat, listed = State.feedback.boats?.[boat?.id]) =>
  Rules.byList && listed?.st === 'ok' ? !!listed.s : boat?.tcc2 != null;
// Which published list a boat's rating is on, by its name.
const listName = boat => (Rules.isYtc(boat?.cls) ? 'YTC' : 'IRC');
// The rating line of one entry, as [colour, words]. In this order: the fixed rating; after the deadline and not
// fixed, whether the look-up failed or is still to come; before it, what today's list says.
const listRating = (entry, race, boat, feedback, listed) => {
  const ratingList = listName(boat),
    passed = now() >= Rules.toMs(race.ratingBy),
    rating = onList(boat, Rules.latest(entry.certs, now())?.v, listed);
  if (feedback?.lock)
    return [
      'ok',
      `${Rules.tcc(feedback.lock.tcc)} ${feedback.lock.by === 'office' ? 'set by the race office' : 'final'}`,
    ];
  if (passed) return feedback?.look ? ['bad', 'Not found, contact the race office'] : ['', 'Being looked up'];
  return rating != null
    ? ['ok', `${Rules.tcc(rating)} on the ${ratingList} list`]
    : listed
      ? ['bad', `No match on the ${ratingList} list`]
      : ['', 'To be looked up'];
};
// The two lines about an entry's rating and certificate, in the form mustDo gives its items. feedback is the race
// office's answer, with the fixed rating as lock.
const ratingNeeds = (entry, race, boat, feedback, listed = State.feedback.boats?.[boat?.id]) => {
  const time = now(),
    cert = Rules.latest(entry.certs, time),
    ratingDeadline = Rules.toMs(race.ratingBy);
  return [
    // the rating: from the published lists, or what the owner typed, which is fixed after the deadline
    [
      'Rating',
      Rules.byList
        ? listRating(entry, race, boat, feedback, listed)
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
    // which certificate the boat uses. Only a boat with a second one has to say
    [
      'Certificate in use',
      feedback?.lock
        ? ['ok', feedback.lock.cert === 'secondary' ? 'Secondary' : 'Primary']
        : cert
          ? ['ok', cert.v === 'secondary' ? 'Secondary' : 'Primary']
          : has2(boat, listed)
            ? time > ratingDeadline
              ? ['ok', 'Primary, by default'] // nothing left to choose, and the race office sees the same words
              : ['bad', 'Say which one']
            : ['ok', 'Primary, the only one'],
      race.ratingBy,
    ],
  ];
};
// ---------- One entry and what is outstanding for it ----------
// What the race office decided about one of my entries: 'accepted', 'rejected', 'withdrawn' (taken out by the race
// office) or nothing yet. The published entry list is the first to know that an entry was accepted.
const decisionOn = (entryId, race) => {
  const pub = get('public', 'e_' + race.id)?.items.find(item => item.ref === State.me + '/' + entryId);
  return pub?.status === 'accepted' ? 'accepted' : State.feedback.entries?.[entryId]?.status;
};
// Whether nothing is left to be done about the race itself: it is cancelled, or the race office declined the entry or
// took it out. The fee is another matter.
const entryOver = (entryId, race) =>
  race.status === 'cancelled' || ['rejected', 'withdrawn'].includes(decisionOn(entryId, race));
// Works out everything an entry needs before it is ready to race.
// Gives { items, said, over, out, open, locked, note }:
// - items: one line for each thing, as [label, [colour, words], deadline], in the order shown;
// - said: the race office's answer (decisionOn);
// - over: nothing is left to do but the fee (entryOver);
// - out: the boat is not starting, so it needs no rating or declaration either;
// - open: how many are red or amber, so still to do;
// - locked: true once the rating and certificate can no longer change;
// - note: the race office's note to the owner.
// Here feedback is the race office's answer, and acc what is due and paid for the boat this season.
const mustDo = (entry, race, boat) => {
  const time = now(),
    feedback = State.feedback.entries?.[entry.id],
    acc = State.feedback.accounts?.[race.seasonId + '_' + entry.bid];
  const ratingDeadline = Rules.toMs(race.ratingBy),
    said = decisionOn(entry.id, race),
    over = entryOver(entry.id, race),
    out = over || !!PLUG.notStarting?.(entry);
  const items = [
    // the race office's answer
    [
      'Entry',
      said === 'accepted'
        ? ['ok', 'Accepted']
        : said === 'rejected'
          ? ['bad', 'Declined']
          : said === 'withdrawn'
            ? ['', 'Taken out by the race office']
            : ['', PLUG.waiting?.(race) || 'With the race office'],
      race.entryBy,
    ],
    // the rating and which certificate it comes from
    ...(out ? [] : ratingNeeds(entry, race, boat, feedback)),
    // the crew list and race day
    ...((!over && PLUG.need?.(entry, race)) || []),
    !out && [
      'Start declaration',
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
  ].filter(Boolean);
  return {
    items,
    said,
    over,
    out,
    open: items.filter(i => i[1][0] === 'bad' || i[1][0] === 'warn').length,
    locked: time >= ratingDeadline || !!feedback?.lock,
    note: feedback?.note,
  };
};
// The rating shown under the owner's boat: what they typed or, with Rules.byList, what the list says, and what they
// typed if it differs.
const boatRating = boat => {
  if (!Rules.byList)
    return html`
      ${boat.tcc != null ? Rules.tcc(boat.tcc) : 'no rating yet'}
      ${boat.tcc2 != null ? `, secondary ${Rules.tcc(boat.tcc2)}` : ''}
    `;
  const listed = State.feedback.boats?.[boat.id],
    primary = onList(boat),
    secondary = onList(boat, 'secondary'),
    ratingList = listName(boat);
  if (!listed) return `rating looked up on the ${ratingList} list once the boat is accepted`;
  if (primary == null && secondary == null)
    return html`no match on the ${ratingList} list. Check that the name and sail number are as on the certificate`;
  return html`
    ${Rules.tcc(primary) || 'no primary certificate'}
    ${secondary != null ? `, secondary ${Rules.tcc(secondary)}` : ''} on the ${ratingList} list
    ${boat.tcc != null && Rules.tcc(boat.tcc) !== Rules.tcc(primary) ? ` (you gave ${Rules.tcc(boat.tcc)})` : ''}
  `;
};
// A line under the owner's boat when the race office has it differently: either a change by the owner still waits, or the
// race office corrected the name or the sail number. The entry lists show what the race office has. Null when both agree.
const fileNote = boat => {
  const onFile = State.feedback.onFile?.[boat.id];
  if (!onFile) return null;
  if (boat.at > onFile.at) return html`<small>Your last change is waiting for the race office to accept it.</small>`;
  const isSame = onFile.name === boat.name && Rules.normSail(onFile.sail) === Rules.normSail(boat.sail);
  if (isSame) return null;
  return html`
    <small>
      The race office has this boat as <b>${onFile.name} ${onFile.sail}</b>
      , and the entry lists show that. If it is right, press Edit boat and change yours to match. If not, tell the race office.
    </small>
  `;
};
// What an entry still needs, from items as mustDo gives them. The deadline shows only where something is to be done.
const needList = items => html`
  <dl class="need">
    ${items.map(
      ([label, status, by]) => html`
        <div>
          <dt>${label}</dt>
          <dd>${chip(...status)}</dd>
          ${by && ['bad', 'warn'].includes(status[0]) && html`<small>by ${Rules.fDT(by)}</small>`}
        </div>
      `,
    )}
  </dl>
`;
// The state at the top of an entry. todo is what mustDo gives. past: the race has started. While the entry is still in
// the race, PLUG.head (host/raceday.js) can say something about race day instead.
const entryHead = (entry, todo, past) => {
  if (todo.said === 'rejected') return chip('bad', 'Declined');
  if (todo.said === 'withdrawn') return chip('', 'Taken out');
  if (todo.over) return chip('bad', 'Race cancelled');
  const said = PLUG.head?.(entry, past);
  if (said) return said;
  if (past) return entry.decl ? chip('', 'Sailed') : chip('warn', 'Sailed, start declaration missing');
  if (todo.open) return chip('warn', todo.open + ' outstanding');
  return todo.said === 'accepted' ? chip('ok', 'Ready to race') : chip('', 'Awaiting acceptance');
};
// One entry in full: what is outstanding and every button for it. Used for the list of races on My entries and for
// the "Your next race" panel (host/raceday.js), so that both always show the same. PLUG.head, PLUG.act and
// PLUG.after add the race day state and buttons.
const entryCard = entry => {
  const boat = State.mine.boats?.[entry.bid] && { ...State.mine.boats[entry.bid], id: entry.bid },
    todo = mustDo(entry, entry.race, boat),
    past = Rules.start(entry.race) < now();
  return html`
    <article class="entry" data-entry="${entry.id}">
      <header>
        <div>
          <h3>${link('race-' + entry.race.id, raceName(entry.race))}</h3>
          <p>
            ${Rules.fFull(entry.race.date)}. ${boat?.name || ''}, ${entry.skipper}
            ${entry.by && html`<br>Entered by <b>${entry.by}</b>, your crew manager`}
          </p>
        </div>
        ${entryHead(entry, todo, past)}
      </header>
      ${needList(todo.items)}
      ${todo.note && html`<p class="notes">Race office: ${todo.note}</p>`}
      ${
        !todo.over &&
        (!past || PLUG.after || (!entry.decl && Rules.declOpen(entry.race, now()))) &&
        html`
          <footer>
            ${past ? PLUG.after?.(entry) : PLUG.act?.(entry)}
            ${
              !todo.out &&
              !todo.locked &&
              has2(boat) &&
              btn('open', 'Certificate in use', { dialog: 'mycert', eid: entry.id })
            }
            ${
              !todo.out &&
              !entry.decl &&
              Rules.declOpen(entry.race, now()) &&
              btn('open', 'Sign start declaration', { dialog: 'sign', eid: entry.id }, 'primary')
            }
          </footer>
        `
      }
    </article>
  `;
};
// ---------- Every race that was entered, in short ----------
// How many races ahead the short list shows before the rest are folded away.
const SHORT_LIST = 8;
// One race in the short list: its date, its name, the boat when the owner has several, and the state of the entry. A
// press on the name goes to the whole entry further down.
const enteredLine = (entry, showBoat) => {
  const boat = State.mine.boats?.[entry.bid] && { ...State.mine.boats[entry.bid], id: entry.bid };
  return html`
    <li>
      <span class="when">${Rules.fDay(entry.race.date)}</span>
      <span>
        ${btn('showentry', raceName(entry.race), { eid: entry.id }, 'text')}
        ${showBoat && html` <span class="sub">${boat?.name}</span>`}
      </span>
      ${entryHead(entry, mustDo(entry, entry.race, boat), Rules.start(entry.race) < now())}
    </li>
  `;
};
// All the races the owner has entered, one line each, so that they need not scroll through the whole entries to see
// them. entries has the races ahead first. Those already sailed, and a long tail of races ahead, are folded away.
const enteredList = entries => {
  if (!entries.length) return '';
  const showBoat = new Set(entries.map(entry => entry.bid)).size > 1,
    ahead = entries.filter(entry => Rules.start(entry.race) > now()),
    sailed = entries.filter(entry => Rules.start(entry.race) <= now());
  const lines = some => html`<ul class="entered-list">${some.map(entry => enteredLine(entry, showBoat))}</ul>`,
    folded = (id, label, some) =>
      some.length > 0 && html`<details id="${id}"><summary>${label}</summary>${lines(some)}</details>`;
  return html`
    <h2>Races you have entered</h2>
    ${ahead.length > 0 && lines(ahead.slice(0, SHORT_LIST))}
    ${folded('entered-more', `${ahead.length - SHORT_LIST} more ahead`, ahead.slice(SHORT_LIST))}
    ${folded('entered-past', `${sailed.length} already started`, sailed)}
  `;
};
// Goes from the short list to the whole entry.
ACT.showentry = data => $(`[data-entry="${CSS.escape(data.eid)}"]`)?.scrollIntoView({ block: 'center' });
// Page #enter, "My entries": the owner's details, boats and races. stage is the step to point out to someone new: 0
// add your details, 1 add your boat, 2 choose races, and -1 for someone who only sails as crew and needs no boat.
// Races ahead come first, then the latest sailed.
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
          You can still see the schedule, entry lists and results. To enter a race, contact the ISORA race office, who can record your entry, certificate choice and start declaration.
        </p>
      </section>
    `;
  const person = State.mine.profile,
    boats = myBoats(),
    races = site().races,
    entries = Object.entries(State.mine.entries || {})
      .map(([id, entry]) => ({ ...entry, id, race: races.find(race => race.id === entry.raceId) }))
      .filter(entry => entry.race && !entry.withdrawn && !State.mine.hidden?.[entry.bid])
      .sort((a, b) => {
        const time = now(),
          startedA = Rules.start(a.race) <= time,
          startedB = Rules.start(b.race) <= time;
        return startedA - startedB || (startedA ? byDate(b.race, a.race) : byDate(a.race, b.race));
      }); // races ahead first, then the latest sailed
  // The races still to sail: not those that are cancelled, or whose entry was declined or taken out.
  const up = entries.filter(entry => Rules.start(entry.race) > now() && !entryOver(entry.id, entry.race)),
    stage = !person ? 0 : !boats.length ? (PLUG.crewOnly?.() ? -1 : 1) : 2;
  return html`
    ${head}
    <section class="wrap sec">
      ${PLUG.mineFirst?.()}
      ${enteredList(entries)}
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
              ${fileNote(boat)}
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
          ${PLUG.hiddenBoats?.()}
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
        // Entries already shown in the panel at the top are not repeated here.
        const top = PLUG.nowIds?.() || [],
          rest = entries.filter(entry => !top.includes(entry.id));
        return (
          rest.length > 0 && html`<h2>${top.length ? 'Your other races' : 'Your races'}</h2>${rest.map(entryCard)}`
        );
      })()}
    </section>
  `;
};
// The owner's own contact details and shore contact. Somebody new finds the name and email of their account filled in.
// host/crew-member.js adds the age and host/safety.js the personal beacons.
DLG.profile = () => {
  const person = State.mine.profile || PLUG.account?.() || {};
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
      <p class="sub">
        Contact details go to the race office only. They are never on the public pages.${PLUG.privacy} ${PLUG.notice?.()}
      </p>
    `,
    save: values =>
      Store.setMine({ profile: { ...values, ok: true } }).then(() => {
        toast('Details saved');
      }),
  };
};
// Adds or changes one of the owner's boats. Changes reach the race office's records once accepted there.
DLG.myboat = args => {
  const boat = State.mine.boats?.[args.bid] || {};
  return {
    title: args.bid ? 'Edit ' + boat.name : 'Add your boat',
    extra: args.bid && PLUG.boatAway?.(args.bid),
    body: boatFields(boat, site().clubs || []),
    save: values =>
      Store.setMine({
        boats: { ...State.mine.boats, [args.bid || Rules.uid()]: { ...readBoat(values), at: now() } },
      }).then(() => {
        toast('Boat sent to the race office');
      }),
  };
};
// Enters races: choose the boat, how to pay and the races, and see what the entry will cost. Races already entered
// are ticked and cannot be unticked, because an owner cannot withdraw (docs/RULES.md).
DLG.choose = args => {
  const season = pubSeasons().find(x => x.id === args.sid),
    boats = myBoats(),
    time = now(),
    open = pubRaces(args.sid).filter(race => race.status !== 'cancelled' && Rules.toMs(race.entryBy) > time);
  // Whether this boat is already in a race.
  const had = (bid, race) => {
    const entry = State.mine.entries?.[race.id + '__' + bid];
    return entry && !entry.withdrawn;
  };
  // Shows the season's fee for this boat with the ticks as they are now, counting races it entered earlier that
  // have closed since. The server works out the real amount by the same rule, except that it leaves out entries
  // the race office declined.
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
  // Another boat was chosen: tick and lock the races that boat is in already, and show how it pays.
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
      const pick = formData.getAll('races'),
        entries = { ...State.mine.entries };
      if (!pick.length && values.cat === (State.mine.cats?.[args.sid + '_' + values.bid] || 'single'))
        return 'Choose at least one race.';
      // A race the boat is in already is ticked but locked, and a locked tick is not sent, so pick holds only new
      // ones. What an old withdrawn entry had, such as its certificate choice, is kept.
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
        entries,
        cats: { ...State.mine.cats, [args.sid + '_' + values.bid]: values.cat },
      }).then(() => {
        toast(pick.length ? 'Entry sent to the race office' : 'Entry type sent to the race office');
        return PLUG.sentEntry?.(args.sid, values.bid);
      });
    },
  };
};
// Saves a change to one of the owner's entries.
const mineEntry = (eid, changes) =>
  Store.setMine({ entries: { ...State.mine.entries, [eid]: { ...State.mine.entries[eid], ...changes } } });
// The form to choose the certificate for one race.
const certForm = (entry, race, boat, listed = State.feedback.boats?.[boat?.id]) => {
  const current = Rules.latest(entry.certs, now())?.v;
  return html`
    <p>
      For ${raceName(race)}. You can change this until ${Rules.fDT(race.ratingBy)}
      . If you say nothing, the primary certificate is used.
    </p>
    <fieldset class="pick">
      ${[
        ['primary', Rules.byList ? onList(boat, 'primary', listed) : boat.tcc],
        ['secondary', Rules.byList ? onList(boat, 'secondary', listed) : boat.tcc2],
      ].map(
        ([cert, rating]) =>
          html`
            <label class="check">
              <input type="radio" id="d-v-${cert}" name="v" value="${cert}" required ${
                current === cert && raw('checked')
              }>
              <span><b>${cert === 'primary' ? 'Primary' : 'Secondary'} certificate</b> ${Rules.tcc(rating)}</span>
            </label>
          `,
      )}
    </fieldset>
  `;
};
// The owner says which certificate applies to one race. Each choice is added to the entry's list and none is
// replaced, because the last one before the rating deadline is the one that counts (Rules.latest). The list is read
// again when saving: the crew manager may have chosen while the form was open.
DLG.mycert = args => {
  const entry = State.mine.entries[args.eid],
    race = site().races.find(x => x.id === entry.raceId),
    boat = { ...State.mine.boats[entry.bid], id: entry.bid };
  return {
    title: 'Certificate in use',
    body: certForm(entry, race, boat),
    save: values =>
      now() >= Rules.toMs(race.ratingBy)
        ? 'The rating deadline has passed. Contact the race office.'
        : mineEntry(args.eid, {
            certs: [...(State.mine.entries[args.eid].certs || []), { v: values.v, at: now() }],
          }).then(() => {
            toast('Certificate choice recorded');
          }),
  };
};
// The second tick under a start declaration, for the owner here and for the Person In Charge in host/raceday.js. Once
// ISORA's privacy notice is published (host/privacy.js), people say that they have read it. The link opens in a tab of
// its own, so that nothing filled in is lost.
const privacyTick = () =>
  check(
    'privacy',
    PLUG.notice?.()
      ? html`I have read the <a href="#privacy" target="_blank" rel="noopener">privacy notice</a>.`
      : 'I consent to ISORA holding these details for race administration and safety, and publishing entry lists and results.',
  );
// Signs the start declaration, for this race and, if ticked, for the boat's other unsigned races this season, leaving
// out those it is not starting in (otherUnsigned). What is kept is the name typed, the moment, and the version of the
// wording that was on the screen.
DLG.sign = args => {
  const entry = State.mine.entries[args.eid],
    race = site().races.find(x => x.id === entry.raceId),
    season = pubSeasons().find(x => x.id === race.seasonId),
    boat = State.mine.boats[entry.bid];
  const otherUnsigned = Object.entries(State.mine.entries)
    .filter(
      ([key, otherEntry]) =>
        key !== args.eid &&
        otherEntry.bid === entry.bid &&
        !otherEntry.withdrawn &&
        !otherEntry.decl &&
        !PLUG.notStarting?.({ ...otherEntry, id: key }) &&
        site().races.some(
          other =>
            other.id === otherEntry.raceId &&
            other.seasonId === race.seasonId &&
            !entryOver(key, other) &&
            Rules.declOpen(other, now()),
        ),
    )
    .map(x => x[0]);
  return {
    title: 'Start declaration',
    cta: 'Sign',
    body: html`
      <p><b>${boat.name}</b>, ${raceName(race)}, ${Rules.fFull(race.date)}</p>
      <div class="terms" tabindex="0">${(season.declaration || '').split(/\n+/).map(x => html`<p>${x}</p>`)}</div>
      ${check('agree', 'I have read, understood and agree to be bound by this declaration.')}
      ${privacyTick()}
      ${
        otherUnsigned.length > 0 &&
        check(
          'all',
          `Also sign for my other ${otherUnsigned.length} unsigned ${otherUnsigned.length === 1 ? 'race' : 'races'} this season`,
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
        return 'Start declarations for this race have closed. Contact the race office.';
      if (!values.agree || !values.privacy) return 'Tick both statements to sign.';
      if (!season.declaration) return 'The race office has not published the start declaration yet.';
      const declaration = { name: values.signed, at: now(), ver: season.declVer || 1 },
        entries = { ...State.mine.entries };
      for (const entryId of [args.eid, ...(values.all ? otherUnsigned : [])])
        entries[entryId] = { ...entries[entryId], decl: declaration };
      return Store.setMine({ entries }).then(() => {
        toast('Start declaration signed');
      });
    },
  };
};
