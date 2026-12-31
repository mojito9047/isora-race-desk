/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race office page "Season and races": the seasons with their fees, deadlines and IRC class limits, and the races
// in each. The records are described in docs/RECORDS.md.
//
// A race's deadlines are always saved with the race as clock times. The season only holds the defaults, as hours
// before the start, and a race gets its deadlines from them when it is made.

// Counted from Sunday as 0, as in the season's crew list rule.
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// The states of a season, in the order it goes through them.
const SSTAT = [
  ['draft', 'Draft, hidden from competitors'],
  ['published', 'Published, entries not open yet'],
  ['open', 'Open for entry'],
  ['closed', 'Closed, results only'],
];
// The columns of the race table (see table() in app/core.js).
const raceCols = [
  [
    'code',
    'Race',
    race => btn('open', html`<b>${race.code}</b> ${race.name}`, { dialog: 'race', id: race.id }, 'text'),
    race => Rules.raceNo(race.code),
  ],
  ['date', 'Start', race => `${Rules.fDay(race.date)} ${race.time || ''}`, race => race.date + race.time],
  ['course', 'Course', race => `${route(race) || SERIES[race.series]}${race.miles ? `, ${race.miles} mi` : ''}`, , 1],
  ['w', 'Weight', race => race.weight ?? '', race => race.weight || 0, 1],
  ['e', 'Entries close', race => Rules.fDT(race.entryBy), race => race.entryBy],
  ['ra', 'Rating deadline', race => Rules.fDT(race.ratingBy), race => race.ratingBy],
  ['d', 'Start declaration', race => Rules.declText(race), race => race.declBy, 1],
  [
    'n',
    'Entries',
    race => link('admin-day-' + race.id, list('entries').filter(entry => entry.raceId === race.id).length),
    race => list('entries').filter(entry => entry.raceId === race.id).length,
  ],
  [
    'p',
    'Status',
    race =>
      race.status !== 'scheduled'
        ? chip(race.status === 'cancelled' ? 'bad' : 'warn', race.status[0].toUpperCase() + race.status.slice(1))
        : race.published
          ? chip('ok', 'Published')
          : chip('', 'Hidden'),
  ],
];
// The season in short: its state, fees and usual deadlines, and the buttons to change it. hours.decl is null when
// declarations stay open, and below zero when they close after the start.
const seasonFacts = season => html`
  <div class="facts">
    <div>
      <b>${season.name}</b> ${chip(
        season.status === 'open' ? 'ok' : season.status === 'draft' ? 'warn' : '',
        SSTAT.find(x => x[0] === season.status)[1],
      )}
      <p>
        Coastal ${Rules.money(season.fees.coastal, season.currency)}, offshore ${Rules.money(
          season.fees.offshore,
          season.currency,
        )}
        , block ${Rules.money(season.fees.block, season.currency)}, sponsor ${Rules.money(
          season.fees.sponsor,
          season.currency,
        )}
        . Default deadlines before the start: entry ${span(season.hours.entry)}, rating and certificate ${span(
          season.hours.rating,
        )}
        , start declarations ${
          season.hours.decl == null
            ? 'stay open after the start until you close them'
            : season.hours.decl < 0
              ? `close ${span(-season.hours.decl)} after it`
              : `close ${span(season.hours.decl)} before it`
        }
        ${PLUG.crewDue && `, crew lists ${crewDueText(season.crew)}`}.
      </p>
    </div>
    <div>
      ${btn('open', 'Edit season', { dialog: 'season', id: season.id })}
      ${btn('open', 'New season', { dialog: 'season' })}
    </div>
  </div>
`;
// Page #admin-season.
VIEW['admin-season'] = () => {
  const season = currentSeason();
  if (!season) return desk('Season and races', noSeason());
  const races = seasonRaces(season.id),
    rows = races.filter(
      race =>
        hit(State.filters.arq, race.code, race.name, race.from, race.to, SERIES[race.series]) &&
        (!State.filters.aseries || race.series === State.filters.aseries),
    );
  return desk(
    'Season and races',
    html`
      ${seasonFacts(season)}
      <div class="bar">
        ${search('arq', 'Search races')}
        ${filter('aseries', 'Series', [['', 'All series'], ...Object.entries(SERIES)])}
        <div class="tools">
          ${btn('open', 'Add race', { dialog: 'race', sid: season.id }, 'primary')}
          ${
            list('seasons').some(x => x.id !== season.id && seasonRaces(x.id).length) &&
            btn('open', 'Copy races from another season', { dialog: 'copyraces', sid: season.id })
          }
          ${races.some(race => !race.published) && btn('pubraces', 'Publish all races', { sid: season.id })}
        </div>
      </div>
      ${table(
        'ar',
        raceCols,
        rows,
        races.length
          ? 'No race matches that search.'
          : 'No races yet. Add them one at a time, or copy last season and adjust the dates.',
      )}
    `,
  );
};
// Publishes every race of the season that is still hidden.
ACT.pubraces = async (data, element) => {
  element.disabled = true;
  await Store.many(
    seasonRaces(data.sid)
      .filter(race => !race.published)
      .map(race => ['races', race.id, { ...race, published: true }, race]),
  );
  toast('Races published');
};
// ---------- Deadlines in a form ----------
// A number of hours in words: "7 days", "36 hours".
const span = hours =>
  hours && hours % 24 === 0
    ? `${hours / 24} ${hours === 24 ? 'day' : 'days'}`
    : `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
// Two fields for a length of time: an amount, and days or hours. The form sends them as key and keyUnit, and the
// unit's value is the number of hours in it. hours is null for no time yet. unitName says in words, for a screen
// reader, what the unit belongs to.
const lead = (key, label, hours, { req, unitName = label } = {}) => {
  const inDays = hours == null || (hours > 0 && hours % 24 === 0),
    amount = hours == null ? '' : inDays ? hours / 24 : hours;
  return html`
    <div class="lead">
      ${field(key, label, amount, { type: 'number', min: 0, step: 'any', req })}
      <select id="d-${key}Unit" name="${key}Unit" aria-label="Unit for ${unitName}">
        ${opts(
          [
            ['24', 'days'],
            ['1', 'hours'],
          ],
          inDays ? '24' : '1',
        )}
      </select>
    </div>
  `;
};
// The hours that the two fields of lead() stand for.
const leadHours = (values, key) => +values[key] * +values[key + 'Unit'];
// When declarations close: when the race office says so (hours is null), or so long before the start (hours above
// 0) or after it (below 0).
const declLead = hours => html`
  <h3>Start declarations</h3>
  <div class="grid due-fields">
    ${field('declMode', 'Close', hours == null ? 'open' : hours < 0 ? 'after' : 'before', {
      options: [
        ['open', 'When the race office closes them'],
        ['before', 'At a set time before the start'],
        ['after', 'At a set time after the start'],
      ],
    })}
    ${lead('decl', 'Set time', hours == null ? null : Math.abs(hours), { unitName: 'start declarations' })}
  </div>
`;
// When crew lists are due: so long before the start, or at a time on a weekday before it. There is no time after the
// start to choose, because owners cannot change a list from the start on. app/app.css hides the fields that do not
// belong to the choice made.
const crewLead = (crew = Rules.CREW_DUE) => html`
  <h3>Crew lists</h3>
  <p class="sub">Owners also say by this time whether they will start.</p>
  <div class="grid due-fields">
    ${field('crewMode', 'Due', crew.off ? 'off' : crew.hours != null ? 'before' : 'weekday', {
      options: [
        ['before', 'At a set time before the start'],
        ['weekday', 'On a weekday before the race'],
        ['off', 'Not collected here'],
      ],
    })}
    ${lead('crew', 'Set time', crew.hours, { unitName: 'crew lists' })}
    ${field('crewDay', 'Weekday', crew.day ?? Rules.CREW_DUE.day, {
      options: [1, 2, 3, 4, 5, 6, 0].map(day => [day, WEEKDAYS[day]]),
    })}
    ${field('crewTime', 'Time', crew.time || Rules.CREW_DUE.time, { type: 'time' })}
  </div>
`;
// What those fields save as the season's crew: { hours }, { day, time } or { off: true }.
const crewDue = values => {
  if (values.crewMode === 'off') return { off: true };
  if (values.crewMode === 'before') return { hours: leadHours(values, 'crew') };
  return { day: +values.crewDay, time: values.crewTime || Rules.CREW_DUE.time };
};
// The same in words, for the season in short.
const crewDueText = (crew = Rules.CREW_DUE) => {
  if (crew.off) return 'not collected here';
  if (crew.hours != null) return `due ${span(crew.hours)} before it`;
  return `due at ${crew.time} on the ${WEEKDAYS[crew.day]} before`;
};
// ---------- Dialogs ----------
// What a season's record says about its declaration, once text is saved as the wording: the text, its version number,
// and the wordings it replaced. New wording gets a new number and the old one is kept with its own, so that each
// signature can be matched to the text that was signed. A saved season without a number counts as version 1, as it
// does when somebody signs.
const declarationFields = (season, saved, text) => {
  const ver = season.declVer || 1,
    earlier = season.wordings || [];
  if (!saved || text === season.declaration) return { declaration: text, declVer: ver, wordings: earlier };
  return {
    declaration: text,
    declVer: ver + 1,
    wordings: season.declaration ? [...earlier, { ver, text: season.declaration, until: now() }] : earlier,
  };
};
// Whether anybody has paid for a season, by hand or through PayPal. Its currency is then fixed, also on the server
// (refuseNewCurrency in host/inc/guard.php).
const seasonPaid = sid =>
  list('accounts').some(account => account.id.startsWith(sid + '__') && account.payments?.length > 0) ||
  !!PLUG.paidOnline?.(sid);
// The entry fees in the season dialog.
const feeFields = fees => html`
  <h3>Entry fees</h3>
  <div class="grid">
    ${[
      ['coastal', 'Coastal race'],
      ['offshore', 'Offshore race'],
      ['block', 'Block entry'],
      ['sponsor', 'Sponsor entry'],
    ].map(([key, label]) => field(key, label, fees[key] ?? '', { type: 'number', min: 0, step: '0.01' }))}
  </div>
`;
// The deadlines each race of the season gets unless it has its own. saved says whether the season is on file already:
// followSeason then writes under them which deadlines would move. PLUG.crewDue is there when the
// crew files in host/ are, which collect the crew lists.
const deadlineFields = (season, saved) => html`
  <h3>Default deadlines, before the start of each race</h3>
  <div class="grid">
    ${lead('entry', 'Entry closes', season.hours.entry, { req: 1 })}
    ${lead('rating', 'Rating and certificate', season.hours.rating, { req: 1 })}
  </div>
  ${declLead(season.hours.decl)}
  ${PLUG.crewDue && crewLead(season.crew)}
  ${
    saved &&
    html`
      <p class="sub">
        Changing these deadlines moves every upcoming race that still uses the old default. Races with their own deadline, or with ratings already captured, stay as they are.
      </p>
      <div id="d-moves" aria-live="polite"></div>
    `
  }
`;
// The two ratings that divide the IRC classes (see Rules.ircClass).
const classFields = season => {
  const [class0, class1] = Rules.bands(season),
    shape = { type: 'number', step: '0.001', min: 0.5, max: 2, req: 1 };
  return html`
    <h3>IRC classes</h3>
    <p class="sub">
      Each boat's class for a race comes from the rating used for that race. Class 2 is every rating below Class 1. A change here applies to every race of the season straight away.
    </p>
    <div class="grid">
      ${field('band0', 'Class 0: rating at or above', class0.toFixed(3), shape)}
      ${field('band1', 'Class 1: rating at or above', class1.toFixed(3), shape)}
    </div>
  `;
};
// The two ratings typed for the classes, as [Class 0, Class 1].
const bandsOf = values => [Rules.num(values.band0), Rules.num(values.band1)];
// What is wrong with the season dialog as filled in, or nothing.
const seasonFault = values => {
  if (values.declMode !== 'open' && values.decl === '') return 'Give the time for closing start declarations.';
  if (values.crewMode === 'before' && values.crew === '') return 'Give the time crew lists are due.';
  const bands = bandsOf(values);
  if (!(bands[0] > bands[1] && bands[1] > 0)) return 'Class 0 has to start at a higher rating than Class 1.';
};
// The season's record from the dialog's values. season is what it was, saved whether it is on file already, and hours
// the deadlines from seasonHours.
const seasonRecord = (season, saved, values, hours) => ({
  ...season,
  ...PLUG.seasonSave?.(values),
  ...(values.crewMode && { crew: crewDue(values) }),
  name: values.name,
  year: +values.year,
  status: values.status,
  currency: values.currency,
  norUrl: values.norUrl,
  hideWaiting: !values.showWaiting,
  bands: bandsOf(values),
  fees: {
    coastal: Rules.num(values.coastal) || 0,
    offshore: Rules.num(values.offshore) || 0,
    block: Rules.num(values.block) || 0,
    sponsor: Rules.num(values.sponsor) || 0,
  },
  hours,
  ...declarationFields(season, saved, values.declaration),
});
// The races whose deadlines move with the season's, by race id. Each race that follows the old defaults gets the new
// ones. A deadline that has passed moves only if the race office said so.
const movedRaces = (moves, answers) => {
  const moved = new Map();
  for (const move of moves) {
    if (move.passed || (move.ask && answers.get(moveKey(move)) !== 'open')) continue;
    moved.set(move.race.id, { ...(moved.get(move.race.id) || move.race), [move.key]: move.moved });
  }
  return moved;
};
// Adds or changes a season. A new one starts with ISORA's usual 7 days (168 hours) for entries and ratings,
// declarations left open, and the newest season's declaration text.
DLG.season = args => {
  const season = get('seasons', args.id) || {
    year: new Date().getFullYear() + 1,
    status: 'draft',
    currency: 'EUR',
    fees: {},
    hours: { entry: 168, rating: 168, decl: null },
    declaration: [...list('seasons')].sort((x, y) => y.year - x.year)[0]?.declaration || '',
  };
  const paid = args.id && seasonPaid(args.id),
    answers = new Map(); // what to do with each deadline that would open again, see followSeason
  return {
    title: args.id ? 'Edit season' : 'New season',
    // Everything here is saved with the season. PLUG.seasonForm adds accepting entries.
    body: html`
      <div class="grid">
        ${field('name', 'Name', season.name, { req: 1 })}
        ${field('year', 'Year', season.year, { type: 'number', req: 1, min: 2000, max: 2100 })}
        ${field('status', 'Status', season.status, { options: SSTAT })}
        ${field('currency', 'Currency', season.currency, {
          options: paid ? [season.currency] : ['EUR', 'GBP'],
          hint: paid && 'Fixed, because payments have been recorded',
        })}
      </div>
      ${feeFields(season.fees)}
      ${deadlineFields(season, !!args.id)}
      ${classFields(season)}
      <h3>Entry lists</h3>
      ${check(
        'showWaiting',
        'Show boats on the public entry lists before their entry is accepted, marked "Not yet accepted"',
        !season.hideWaiting,
      )}
      ${PLUG.seasonForm?.(season)}
      <div class="grid">
        ${field('norUrl', 'Notice of Race link', season.norUrl, { type: 'url', wide: 1 })}
        ${field('declaration', 'Start declaration', season.declaration, {
          area: 8,
          wide: 1,
          hint: 'Changing the wording marks a new version. Start declarations already signed keep the version they were signed against, and the old wording is kept.',
        })}
      </div>
    `,
    after: () => args.id && followSeason(season, answers),
    // Checks the form and saves the season, together with the deadlines of the races that follow it.
    save: async values => {
      const wrong = seasonFault(values);
      if (wrong) return wrong;
      const hours = seasonHours(values),
        moves = args.id ? seasonMoves(season, hours) : [];
      if (moves.some(move => move.ask && !answers.has(moveKey(move))))
        return 'Some deadlines have passed already. Choose for each, under the default deadlines, whether to open it again.';
      // A season's id is its year, with a few letters after it when there is one for that year already.
      const id =
        args.id || String(values.year) + (get('seasons', String(values.year)) ? '-' + Rules.uid().slice(0, 3) : '');
      const moved = movedRaces(moves, answers);
      // All of it is one save, so that the season never has other defaults than its races.
      await Store.batch(async () => {
        await Store.set('seasons', id, seasonRecord(season, !!args.id, values, hours), args.id && season);
        await Store.many([...moved].map(([raceId, race]) => ['races', raceId, race, get('races', raceId)]));
      });
      State.season = id;
      const count = moved.size;
      toast(count ? `Season saved, deadlines moved for ${count} ${count === 1 ? 'race' : 'races'}` : 'Season saved');
    },
  };
};
// A race's three deadlines from the season's hours.
const deadlines = (race, hours) => {
  const start = Rules.raceStart(race);
  return {
    entryBy: Rules.shiftHours(start, -hours.entry),
    ratingBy: Rules.shiftHours(start, -hours.rating),
    declBy: hours.decl == null ? '' : Rules.shiftHours(start, -hours.decl),
  };
};
// ---------- A race moves, and its deadlines with it ----------
// The deadlines a race can have of its own. name is the label of its field. The other texts are for a deadline that has
// passed already: moving it would open again what is closed, so the race office is asked. Crew lists are not asked
// about, because their deadline closes nothing: it only marks later changes as late.
const DEADLINES = {
  entryBy: {
    name: 'Entries close',
    closed: 'Entries closed on',
    keep: 'Keep entries closed',
    again: 'Open entries again until',
  },
  ratingBy: {
    name: 'Rating and certificate',
    closed: 'Ratings and certificates were fixed on',
    keep: 'Keep them fixed',
    again: 'Open them again until',
  },
  declBy: {
    name: 'Start declarations close',
    closed: 'Start declarations closed on',
    keep: 'Keep start declarations closed',
    again: 'Open start declarations again until',
  },
  crewBy: { name: 'Crew lists due' },
};
// Whether moving a deadline touches what is closed already. passed: it has passed, and its new time has too, so it
// stays as it is. ask: it has passed, and its new time would open it again. An empty new time means no cut-off, which
// is open.
const closedMove = (key, was, moved) => {
  const closed = !!DEADLINES[key].closed && !!was && Rules.toMs(was) <= now(),
    opens = !moved || Rules.toMs(moved) > now();
  return { passed: closed && !opens, ask: closed && opens };
};
// What becomes of each deadline a race has when the race moves to another start. Every one keeps its gap to the start,
// also one set by hand. The gap is counted on the clock face, so 09:00 stays 09:00 when the clocks change in between.
// Gives a list of { key, was, moved, passed, ask }:
// - was and moved: the deadline as it is, and as it would be;
// - passed: it has passed, and would have passed at its new time too, so it can stay as it is;
// - ask: it has passed, and moving it would open again what is closed.
const deadlineMoves = (race, to) => {
  const hours = (Date.parse(Rules.raceStart(to) + ':00Z') - Date.parse(Rules.raceStart(race) + ':00Z')) / Rules.HOUR;
  // no change, or a date that is still being typed
  if (!hours) return [];
  return Object.keys(DEADLINES)
    .filter(key => race[key])
    .map(key => {
      const was = race[key],
        moved = Rules.shiftHours(was, hours);
      return { key, was, moved, ...closedMove(key, was, moved) };
    });
};
// ---------- New default deadlines for a season ----------
// The season's default deadlines as the form has them: hours before the start, as in the season's record.
const seasonHours = values => ({
  entry: leadHours(values, 'entry'),
  rating: leadHours(values, 'rating'),
  decl: values.declMode === 'open' ? null : leadHours(values, 'decl') * (values.declMode === 'after' ? -1 : 1),
});
// What becomes of the races' deadlines when a season gets other defaults (hours). Every race ahead that still has
// exactly the old default follows. A race with its own deadline stays, and so does a rating deadline at which ratings
// have already been fixed. Gives a list like deadlineMoves, with the race in each: { race, key, was, moved, passed, ask
// }.
const seasonMoves = (season, hours) =>
  seasonRaces(season.id)
    .filter(race => Rules.start(race) > now())
    .flatMap(race => {
      const old = deadlines(race, season.hours),
        fresh = deadlines(race, hours),
        locked = list('entries').some(entry => entry.raceId === race.id && entry.lock);
      return Object.keys(old)
        .filter(key => (race[key] || '') === old[key] && fresh[key] !== old[key] && !(locked && key === 'ratingBy'))
        .map(key => ({ race, key, was: old[key], moved: fresh[key], ...closedMove(key, old[key], fresh[key]) }));
    });
// Names one deadline of one race, for the race office's answer about it.
const moveKey = ({ race, key }) => race.id + ' ' + key;
// The question whether to open one race's deadline again. answer is 'keep', 'open' or not given yet.
const reopenLine = (move, answer) => {
  const text = DEADLINES[move.key],
    again = move.moved ? `${text.again} ${Rules.fDT(move.moved)}` : 'Open them until the race office closes them';
  return html`
    <li>
      <label class="field">
        <span><b>${raceName(move.race)}:</b> ${text.closed} ${Rules.fDT(move.was)} <i>required</i></span>
        <select data-reopen="${moveKey(move)}" required>
          ${opts(
            [
              ['', 'Choose what to do'],
              ['keep', text.keep],
              ['open', again],
            ],
            answer,
          )}
        </select>
      </label>
    </li>
  `;
};
// Keeps the box #d-moves in the season's dialog in step with the default deadlines while they are being changed. It
// asks about each deadline that has passed and would open again. The answers go into the map answers, by moveKey.
const followSeason = (season, answers) => {
  const names = ['entry', 'entryUnit', 'rating', 'ratingUnit', 'decl', 'declUnit', 'declMode'],
    input = name => ROOT.getElementById('d-' + name);
  const follow = () => {
    const values = Object.fromEntries(names.map(name => [name, input(name).value])),
      asked = seasonMoves(season, seasonHours(values)).filter(move => move.ask);
    $('#d-moves').innerHTML = esc(
      asked.length > 0 &&
        html`
          <div class="note">
            <b>Some deadlines have passed already.</b> With these defaults they would open again, so choose for each.
            <ul>${asked.map(move => reopenLine(move, answers.get(moveKey(move))))}</ul>
          </div>
        `,
    );
  };
  $('#d-moves').addEventListener('change', event => {
    const { reopen } = event.target.dataset;
    if (event.target.value) answers.set(reopen, event.target.value);
    else answers.delete(reopen);
  });
  // Another default means another question, so earlier answers no longer count.
  for (const name of names)
    input(name).addEventListener('change', () => {
      answers.clear();
      follow();
    });
};
// One line about a deadline, for the box under the race's date. value is what its field in the form holds now.
const moveLine = ({ key, was, moved, passed, ask }, value, locked) => {
  const text = DEADLINES[key];
  if (ask)
    return html`
      <li>
        <label class="field">
          <span>${text.closed} ${Rules.fDT(was)} <i>required</i></span>
          <select data-deadline="${key}" required>
            ${opts(
              [
                ['', 'Choose what to do'],
                [was, text.keep],
                [moved, `${text.again} ${Rules.fDT(moved)}`],
              ],
              '',
            )}
          </select>
          ${key === 'ratingBy' && html`<small>${ratingNote(locked)}</small>`}
        </label>
      </li>
    `;
  if (passed) return html`<li>${text.closed} ${Rules.fDT(was)}. That stays.</li>`;
  const late = text.closed && Rules.toMs(value) <= now();
  return html`
    <li>
      <b>${text.name}:</b> ${value ? Rules.fDT(value) : 'the season default'}, was ${Rules.fDT(was)}.
      ${late ? ' That has passed, so it closes as soon as you save.' : ''}
    </li>
  `;
};
// What opening the ratings again does. locked: the race has ratings already.
const ratingNote = locked =>
  'If you open them again, owners can change their certificate' +
  (!locked
    ? '.'
    : Rules.byList
      ? ', and ratings from the lists are looked up again after the new deadline. Ratings you set yourself stay.'
      : '. Ratings already captured stay.');
// The same for crew lists when the race has no deadline of its own for them: they follow the season's rule.
// Nothing when that comes out the same, or when the season collects no crew lists.
const crewMoveLine = (race, to, season) => {
  const was = !race.crewBy && Rules.crewBy(season, race),
    fresh = Rules.crewBy(season, to);
  return was && fresh && fresh !== was
    ? html`<li><b>${DEADLINES.crewBy.name}:</b> ${Rules.fDT(fresh)}, was ${Rules.fDT(was)}.</li>`
    : '';
};
// The box itself, or nothing when no deadline is affected.
const movesBox = (lines, declClosed) =>
  lines.length > 0 &&
  html`
    <div class="note">
      <b>The deadlines move with the race.</b> You can change them below before you save.
      <ul>
        ${lines}
        ${declClosed && html`<li>Start declarations stay closed until you take away the tick below.</li>`}
      </ul>
    </div>
  `;
// Keeps the deadlines in the race's dialog in step with its date and time while they are being changed, and says in the
// box #d-moves what happens to each. The race office sees the new times before saving and can type others.
const followRace = (race, season, locked) => {
  const input = key => ROOT.getElementById('d-' + key),
    keys = Object.keys(DEADLINES).filter(input),
    // what this function last put in each field: anything else was typed by the race office, and is left alone
    put = Object.fromEntries(keys.map(key => [key, race[key] || '']));
  const follow = () => {
    const to = { date: input('date').value, time: input('time').value },
      moves = deadlineMoves(race, to).filter(move => keys.includes(move.key)),
      typed = key => input(key).value !== put[key];
    // the fields first: each to its new time, and back to what it was when the date is put back
    for (const key of keys) {
      if (typed(key)) continue;
      const move = moves.find(x => x.key === key);
      input(key).value = put[key] = move && !move.ask && !move.passed ? move.moved : race[key] || '';
    }
    // then the box, where a deadline the race office typed is shown as typed, with nothing to ask
    const lines = moves.map(move =>
      moveLine(typed(move.key) ? { ...move, ask: false, passed: false } : move, input(move.key).value, locked),
    );
    if (!input('crewBy')?.value) lines.push(crewMoveLine(race, to, season));
    $('#d-moves').innerHTML = esc(movesBox(lines.filter(Boolean), race.declClosed));
  };
  // an answer about a deadline that has passed goes into its field
  $('#d-moves').addEventListener('change', event => {
    const key = event.target.dataset.deadline;
    input(key).value = put[key] = event.target.value || race[key];
  });
  for (const key of ['date', 'time', ...keys]) input(key).addEventListener('change', follow);
  follow();
};
// Whether anything belongs to a race: an entry, also one that still waits under Submissions, or results. The server
// refuses to delete such a race (refuseIfRaceUsed in host/inc/guard.php), because fees and crew lists hang on it.
const raceUsed = raceId =>
  list('entries').some(entry => entry.raceId === raceId) ||
  [...State.all.portal.values()].some(portal =>
    Object.values(portal.entries || {}).some(entry => entry.raceId === raceId && !entry.withdrawn),
  ) ||
  !!get('results', raceId);
// Adds or changes a race. A race that is used cannot be deleted.
DLG.race = args => {
  const race = get('races', args.id) || { seasonId: args.sid, series: 'O', status: 'scheduled' },
    season = get('seasons', race.seasonId),
    count = args.id && list('entries').filter(entry => entry.raceId === args.id),
    locked = count && count.some(entry => entry.lock);
  return {
    title: args.id ? raceName(race) : 'Add race',
    extra: args.id && !raceUsed(args.id) && btn('delrace', 'Delete', { id: args.id }, 'text bad'),
    body: html`
      <div class="grid">
        ${field('code', 'Race code', race.code, { req: 1, hint: 'Same as in Sailwave, such as 06O1' })}
        ${field('name', 'Name', race.name, { req: 1 })}
        ${field('series', 'Series', race.series, { options: Object.entries(SERIES) })}
        ${field('status', 'Status', race.status, {
          options: [
            ['scheduled', 'Scheduled'],
            ['postponed', 'Postponed'],
            ['cancelled', 'Cancelled'],
          ],
        })}
        ${field('date', 'Date', race.date, { type: 'date', req: 1 })}
        ${field('time', 'First warning', race.time, { type: 'time' })}
        ${field('from', 'From', race.from)}
        ${field('to', 'To', race.to)}
        ${field('miles', 'Distance, miles', race.miles, { type: 'number', min: 0, step: '0.1' })}
        ${field('weight', 'Points weighting', race.weight, { type: 'number', min: 0, step: '0.05' })}
        ${field('fee', 'Fee for this race', race.fee, {
          type: 'number',
          min: 0,
          step: '0.01',
          hint: 'Leave empty to use the season fee',
        })}
        ${field('trackUrl', 'Race tracker link', race.trackUrl, {
          type: 'url',
          wide: 1,
          hint: 'The race on the tracking website. Shown on the race page and with its results',
        })}
        ${!PLUG.raceDocs && field('siUrl', 'Sailing Instructions link', race.siUrl, { type: 'url' })}
      </div>
      <div id="d-moves" aria-live="polite"></div>
      ${PLUG.raceDocs?.(race)}
      <h3>Deadlines, Irish and UK time</h3>
      <p>
        Leave empty to use the season defaults.
        ${season.hours.decl == null ? ' Start declarations then stay open until you close them.' : ''}
      </p>
      ${
        locked &&
        html`
          <p class="note">
            ${
              Rules.byList
                ? 'Ratings have been captured for this race. If you move the rating deadline before the race has been sailed, ratings from the lists are looked up again. Ratings you set yourself stay.'
                : 'Ratings have been captured for this race. Moving the rating deadline does not change them.'
            }
          </p>
        `
      }
      <div class="grid three">
        ${field('entryBy', DEADLINES.entryBy.name, race.entryBy, { type: 'datetime-local' })}
        ${field('ratingBy', DEADLINES.ratingBy.name, race.ratingBy, { type: 'datetime-local' })}
        ${field('declBy', DEADLINES.declBy.name, race.declBy, { type: 'datetime-local' })}
        ${PLUG.raceForm?.(race, season)}
      </div>
      ${field('notes', 'Notes for competitors', race.notes, { area: 3, wide: 1 })}
      ${check('declClosed', 'Start declarations closed: competitors can no longer sign for this race', race.declClosed)}
      ${check('published', 'Show this race to competitors', race.published)}
      ${
        args.id &&
        raceUsed(args.id) &&
        html`
          <p class="sub">
            This race has entries or results, so it cannot be deleted. If it will not be sailed, set its status to Cancelled.
          </p>
        `
      }
    `,
    after: () => args.id && followRace(race, season, locked),
    save: async values => {
      // A race's id is the season's id and its code, "2027-6o1".
      const key = Rules.raceKey(values.code) || values.code,
        id = args.id || race.seasonId + '-' + Rules.slug(key);
      if (!args.id && get('races', id)) return 'That race code is already in this season.';
      // The deadlines are as the form shows them: followRace has moved them with the race. One left empty gets the
      // season's default.
      const byDefault = deadlines(values, season.hours);
      const changed = {
        ...race,
        ...values,
        fee: Rules.num(values.fee),
        miles: Rules.num(values.miles),
        weight: Rules.num(values.weight),
        entryBy: values.entryBy || byDefault.entryBy,
        ratingBy: values.ratingBy || byDefault.ratingBy,
        declBy: values.declBy || byDefault.declBy,
        declClosed: !!values.declClosed,
        published: !!values.published,
      };
      await Store.set('races', id, changed, args.id && race);
      PLUG.raceSaved?.(race, values);
      toast('Race saved');
    },
  };
};
// Deletes a race that nothing belongs to, after a second press.
ACT.delrace = async (data, element) => {
  if (!twice(element, 'Press again to delete')) return;
  await Store.del('races', data.id);
  $('#dlg').close();
  toast('Race deleted');
};
// Makes next season's races from an earlier one's. Each keeps its weekday: the dates move by a whole number of
// weeks, as near a year as that gets. They are hidden until checked. A race whose code is in the new season already
// is skipped.
DLG.copyraces = args => {
  const to = get('seasons', args.sid),
    from = list('seasons')
      .filter(x => x.id !== args.sid && seasonRaces(x.id).length)
      .sort((x, y) => y.year - x.year);
  return {
    title: 'Copy races',
    cta: 'Copy as hidden races',
    body: html`
      <p>
        Races keep their weekday, moved to the same week of ${to.year}. They stay hidden until you check and publish them.
      </p>
      <div class="grid">
        ${field('from', 'Copy from', from[0].id, { options: from.map(season => [season.id, season.name]) })}
      </div>
    `,
    save: async values => {
      const from = get('seasons', values.from),
        days = Math.round((Date.UTC(to.year, 0, 1) - Date.UTC(from.year, 0, 1)) / Rules.DAY / 7) * 7;
      const made = [];
      for (const race of seasonRaces(values.from)) {
        const id = args.sid + '-' + Rules.slug(Rules.raceKey(race.code) || race.code);
        if (get('races', id)) continue;
        const raceBody = {
          ...race,
          seasonId: args.sid,
          date: Rules.shiftDays(race.date, days),
          status: 'scheduled',
          published: false,
          declClosed: false,
          // last season's documents stay with last season's races: each stored file belongs to one race
          siUrl: '',
          siFile: '',
          siName: '',
          raUrl: '',
          raFile: '',
          raName: '',
          trackUrl: '',
          notes: '',
          crewBy: '',
        };
        made.push(['races', id, { ...raceBody, ...deadlines(raceBody, to.hours) }]);
      }
      await Store.many(made);
      toast(`${made.length} races copied`);
    },
  };
};
