/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race office page "Season and races": the seasons with their fees, deadlines and IRC class limits, and the races
// in each. The records are described in docs/RECORDS.md.
//
// A race's deadlines are always saved with the race as clock times. The season only holds the defaults, as hours
// before the start, and a race gets its deadlines from them when it is made.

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
  ['d', 'Declaration', race => Rules.declText(race), race => race.declBy, 1],
  [
    'n',
    'Entries',
    race => list('entries').filter(entry => entry.raceId === race.id).length,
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
        , declarations ${
          season.hours.decl == null
            ? 'stay open after the start until you close them'
            : season.hours.decl < 0
              ? `close ${span(-season.hours.decl)} after it`
              : `close ${span(season.hours.decl)} before it`
        }
        .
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
  const races = aRaces(season.id),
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
            list('seasons').some(x => x.id !== season.id && aRaces(x.id).length) &&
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
    aRaces(data.sid)
      .filter(race => !race.published)
      .map(race => ['races', race.id, { ...race, published: true }]),
  );
  toast('Races published');
};
// ---------- Deadlines in a form ----------
// A number of hours in words: "7 days", "36 hours".
const span = hours =>
  hours && hours % 24 === 0
    ? `${hours / 24} ${hours === 24 ? 'day' : 'days'}`
    : `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
// Two fields for a time before the start: an amount, and days or hours. The form sends them as key and keyUnit, and
// the unit's value is the number of hours in it.
const lead = (key, label, hours) => {
  const inDays = hours && hours % 24 === 0;
  return html`
    <div class="lead">
      ${field(key, label, inDays ? hours / 24 : hours, { type: 'number', min: 0, step: 'any', req: 1 })}
      <select id="d-${key}Unit" name="${key}Unit" aria-label="Unit for ${label}">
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
// When declarations close: when the race office says so (hours is null), or so long before the start (hours above
// 0) or after it (below 0).
const declLead = hours => {
  const amount = Math.abs(hours || 0),
    inDays = amount && amount % 24 === 0;
  return html`
    <h3>Declarations</h3>
    <div class="grid">
      ${field('declMode', 'Close', hours == null ? 'open' : hours < 0 ? 'after' : 'before', {
        options: [
          ['open', 'When the race office closes them'],
          ['before', 'At a set time before the start'],
          ['after', 'At a set time after the start'],
        ],
      })}
      <div class="lead">
        ${field('decl', 'Set time', hours == null ? '' : inDays ? amount / 24 : amount, {
          type: 'number',
          min: 0,
          step: 'any',
        })}
        <select id="d-declUnit" name="declUnit" aria-label="Unit for declarations">
          ${opts(
            [
              ['24', 'days'],
              ['1', 'hours'],
            ],
            inDays ? '24' : '1',
          )}
        </select>
      </div>
    </div>
  `;
};
// The IRC class an entry is in for its race now, from the season's limits and the rating the race uses. null for
// an IRC boat that has no rating yet, '' for a YTC boat or when the race was deleted.
const bandOf = entry => {
  try {
    return Rules.ircClass(get('seasons', entry.seasonId), entry.cls, Rules.num(Admin.need(entry).rate.tcc));
  } catch {
    return '';
  }
};
// ---------- Dialogs ----------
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
  return {
    title: args.id ? 'Edit season' : 'New season',
    // Everything here is saved with the season. PLUG.seasonForm adds what the files in host/ need: crew lists and
    // accepting entries.
    body: html`
      <div class="grid">
        ${field('name', 'Name', season.name, { req: 1 })}
        ${field('year', 'Year', season.year, { type: 'number', req: 1, min: 2000, max: 2100 })}
        ${field('status', 'Status', season.status, { options: SSTAT })}
        ${field('currency', 'Currency', season.currency, { options: ['EUR', 'GBP'] })}
      </div>
      <h3>Entry fees</h3>
      <div class="grid">
        ${[
          ['coastal', 'Coastal race'],
          ['offshore', 'Offshore race'],
          ['block', 'Block entry'],
          ['sponsor', 'Sponsor entry'],
        ].map(([key, label]) => field(key, label, season.fees[key] ?? '', { type: 'number', min: 0, step: '0.01' }))}
      </div>
      <h3>Default deadlines, before the start of each race</h3>
      <div class="grid">
        ${lead('entry', 'Entry closes', season.hours.entry)}
        ${lead('rating', 'Rating and certificate', season.hours.rating)}
      </div>
      ${declLead(season.hours.decl)}
      ${
        args.id &&
        html`
          <p class="sub">
            Changing these deadlines moves every upcoming race that still uses the old default. Races with their own deadline, or with ratings already captured, stay as they are.
          </p>
        `
      }
      <h3>IRC classes</h3>
      <p class="sub">
        Each boat's class for a race comes from the rating used for that race. Class 2 is every rating below Class 1. A change here applies to every race of the season straight away.
      </p>
      <div class="grid">
        ${field('band0', 'Class 0: rating at or above', Rules.bands(season)[0].toFixed(3), {
          type: 'number',
          step: '0.001',
          min: 0.5,
          max: 2,
          req: 1,
        })}
        ${field('band1', 'Class 1: rating at or above', Rules.bands(season)[1].toFixed(3), {
          type: 'number',
          step: '0.001',
          min: 0.5,
          max: 2,
          req: 1,
        })}
      </div>
      ${PLUG.seasonForm?.(season)}
      <div class="grid">
        ${field('norUrl', 'Notice of Race link', season.norUrl, { type: 'url', wide: 1 })}
        ${field('declaration', 'Declaration', season.declaration, {
          area: 8,
          wide: 1,
          hint: 'Changing the wording marks a new version. Declarations already signed keep the version they were signed against.',
        })}
      </div>
    `,
    // Checks the form and saves the season, then moves the deadlines of races that follow it.
    save: async values => {
      if (values.declMode !== 'open' && values.decl === '') return 'Give the time for closing declarations.';
      const bands = [Rules.num(values.band0), Rules.num(values.band1)];
      if (!(bands[0] > bands[1] && bands[1] > 0)) return 'Class 0 has to start at a higher rating than Class 1.';
      const hours = Object.fromEntries(['entry', 'rating'].map(key => [key, +values[key] * +values[key + 'Unit']]));
      hours.decl =
        values.declMode === 'open' ? null : +values.decl * +values.declUnit * (values.declMode === 'after' ? -1 : 1);
      // A season's id is its year, with a few letters after it when there is one for that year already.
      const id =
        args.id || String(values.year) + (get('seasons', String(values.year)) ? '-' + Rules.uid().slice(0, 3) : '');
      await Store.set('seasons', id, {
        ...season,
        ...PLUG.seasonSave?.(values),
        name: values.name,
        year: +values.year,
        status: values.status,
        currency: values.currency,
        norUrl: values.norUrl,
        bands,
        fees: {
          coastal: Rules.num(values.coastal) || 0,
          offshore: Rules.num(values.offshore) || 0,
          block: Rules.num(values.block) || 0,
          sponsor: Rules.num(values.sponsor) || 0,
        },
        hours,
        declaration: values.declaration,
        // A new number when the wording changed, so that each signature shows which wording it was for.
        declVer: (season.declVer || 0) + (values.declaration !== season.declaration || !season.declVer ? 1 : 0),
      });
      State.season = id;
      // The default deadlines may have changed. Move every race ahead that still had exactly the old default. A
      // race with its own deadline stays, and so does a rating deadline at which ratings have already been fixed.
      const moved = [];
      if (args.id)
        for (const race of aRaces(id)) {
          if (Rules.start(race) <= now()) continue;
          const old = deadlines(race, season.hours),
            fresh = deadlines(race, hours),
            locked = list('entries').some(entry => entry.raceId === race.id && entry.lock),
            changes = {};
          for (const key in old)
            if (race[key] === old[key] && fresh[key] !== old[key] && !(locked && key === 'ratingBy'))
              changes[key] = fresh[key];
          if (Object.keys(changes).length) moved.push(['races', race.id, { ...race, ...changes }]);
        }
      await Store.many(moved);
      const count = moved.length;
      toast(count ? `Season saved, deadlines moved for ${count} ${count === 1 ? 'race' : 'races'}` : 'Season saved');
    },
  };
};
// A race's three deadlines from the season's hours. A race with no start time yet is counted from 09:00.
const deadlines = (race, hours) => {
  const start = race.date + 'T' + (race.time || '09:00');
  return {
    entryBy: Rules.shiftHours(start, -hours.entry),
    ratingBy: Rules.shiftHours(start, -hours.rating),
    declBy: hours.decl == null ? '' : Rules.shiftHours(start, -hours.decl),
  };
};
// The deadlines a race can have of its own, as the race office reads them.
const DEADLINE_NAME = {
  entryBy: 'entries close',
  ratingBy: 'rating and certificate',
  declBy: 'declarations close',
  crewBy: 'crew lists due',
};
// The field for one deadline of a race. When it differs from the season's default it was set by hand, and the hint
// says so, with the default beside it.
const raceDeadline = (key, label, race, season) => {
  const normal = race.date && deadlines(race, season.hours)[key];
  return field(key, label, race[key], {
    type: 'datetime-local',
    hint:
      race[key] && normal !== undefined && race[key] !== normal
        ? `Set by hand. ${normal ? `Season default: ${Rules.fDT(normal)}` : 'The season has no default.'}`
        : '',
  });
};
// Adds or changes a race. A race with entries cannot be deleted.
DLG.race = args => {
  const race = get('races', args.id) || { seasonId: args.sid, series: 'O', status: 'scheduled' },
    season = get('seasons', race.seasonId),
    count = args.id && list('entries').filter(entry => entry.raceId === args.id),
    locked = count && count.some(entry => entry.lock);
  return {
    title: args.id ? raceName(race) : 'Add race',
    extra: args.id && !count.length && btn('delrace', 'Delete', { id: args.id }, 'text bad'),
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
        ${!PLUG.raceDocs && field('siUrl', 'Sailing Instructions link', race.siUrl, { type: 'url' })}
      </div>
      ${PLUG.raceDocs?.(race)}
      <h3>Deadlines, Irish and UK time</h3>
      <p>
        Leave empty to use the season defaults.
        ${season.hours.decl == null ? ' Declarations then stay open until you close them.' : ''}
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
        ${raceDeadline('entryBy', 'Entries close', race, season)}
        ${raceDeadline('ratingBy', 'Rating and certificate', race, season)}
        ${raceDeadline('declBy', 'Declarations close', race, season)}
        ${PLUG.raceForm?.(race, season)}
      </div>
      ${field('notes', 'Notes for competitors', race.notes, { area: 3, wide: 1 })}
      ${check('declClosed', 'Declarations closed: competitors can no longer sign for this race', race.declClosed)}
      ${check('published', 'Show this race to competitors', race.published)}
    `,
    save: async values => {
      // A race's id is the season's id and its code, "2027-6o1".
      const key = Rules.raceKey(values.code) || values.code,
        id = args.id || race.seasonId + '-' + Rules.slug(key);
      if (!args.id && get('races', id)) return 'That race code is already in this season.';
      // When the start moves, a deadline that still was the season's default moves with it. One that was set by hand
      // stays, and the race office is told to check it. A deadline left empty gets the default.
      const moved = args.id && (values.date !== race.date || values.time !== (race.time || '')),
        before = deadlines(race, season.hours),
        byDefault = deadlines(values, season.hours),
        deadline = key =>
          moved && values[key] === race[key] && race[key] === before[key]
            ? byDefault[key]
            : values[key] || byDefault[key],
        kept = moved
          ? Object.entries(DEADLINE_NAME)
              .filter(([key]) => race[key] && values[key] === race[key] && race[key] !== before[key])
              .map(([key, name]) => name)
          : [];
      await Store.set('races', id, {
        ...race,
        ...values,
        fee: Rules.num(values.fee),
        miles: Rules.num(values.miles),
        weight: Rules.num(values.weight),
        entryBy: deadline('entryBy'),
        ratingBy: deadline('ratingBy'),
        declBy: deadline('declBy'),
        declClosed: !!values.declClosed,
        published: !!values.published,
      });
      PLUG.raceSaved?.(race, values);
      toast(
        kept.length
          ? `Race saved. Check these deadlines, which were set by hand and have not moved: ${kept.join(', ')}.`
          : moved
            ? 'Race saved, deadlines moved with it'
            : 'Race saved',
        kept.length > 0,
      );
    },
  };
};
// Deletes a race that has no entries, after a second press.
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
      .filter(x => x.id !== args.sid && aRaces(x.id).length)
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
        days = Math.round((Date.UTC(to.year, 0, 1) - Date.UTC(from.year, 0, 1)) / 864e5 / 7) * 7;
      const made = [];
      for (const race of aRaces(values.from)) {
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
