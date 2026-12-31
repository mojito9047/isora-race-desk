/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race office page "Sailwave results". Scoring is done in Sailwave; this brings its results in, in steps:
// 1. a file is chosen, dropped or pasted, and Admin.take reads it into State.importing. Nothing is saved yet;
// 2. review() shows what was found, with everything that looks wrong (Admin.warnings), and lets the race office say
//    which race and which boat each part belongs to;
// 3. ACT.impsave has the server save it as a draft: a results record for each race, one standings record for the file,
//    named by its title, and boats that were not on file;
// 4. publishing copies a draft to the public records, r_<race id> and s_<standings id>. Until then competitors see
//    nothing, and a changed draft shows as "Changed since publishing".
// Saving and publishing are done by the server, each in one go: host/inc/results.php.

// ---------- Reading and checking ----------
// A result as competitors get it: without its id, the name of the file and when it was brought in.
Admin.pubDoc = draft => {
  const { id, source, at, ...doc } = draft;
  return doc;
};
// Whether the public copy is the same as this draft. pid is the public record's id.
Admin.isPublished = (pid, draft) => {
  const { id, ...current } = get('public', pid) || {};
  return Rules.canon(current) === Rules.canon(Admin.pubDoc(draft));
};
// The boat on file with a sail number. Sailwave files sometimes leave out the country letters, so if nothing
// matches exactly, "1234" also finds "IRL 1234", but only when that fits one boat and no more.
Admin.findBoat = sail => {
  const sailKey = Rules.normSail(sail),
    all = list('boats'),
    exact = all.find(boat => Rules.normSail(boat.sail) === sailKey);
  if (exact) return exact;
  const tail = x => Rules.normSail(x).replace(/^(GBR|IRL|FRA|NED|GER|BEL|USA)/, ''),
    near = all.filter(boat => tail(boat.sail) === tail(sailKey));
  return near.length === 1 ? near[0] : null;
};
// A club's full name from the full or the short one, as Sailwave may show "CHPSC". Text that matches no club is
// kept as it is.
const clubName = clubText =>
  list('clubs').find(
    club => Rules.sameName(club.name, clubText) || (club.short && Rules.sameName(club.short, clubText)),
  )?.name ||
  clubText ||
  '';
// Reads a file and works out what belongs where. Gives what Rules.parseSailwave gives, with these added:
// - source, the file's name; provisional, unless the file says "final";
// - each race's raceId: the race in the season with the same code or, failing that and only in a CSV file, the
//   same number; '' when there is none;
// - boats: each boat in the file, with to, the id of the boat on file, 'new' or 'skip'.
// Null when the file holds nothing usable.
Admin.read = (text, name) => {
  const imported = Rules.parseSailwave(text, name),
    season = currentSeason(),
    races = seasonRaces(season.id);
  if (!imported.kind || (imported.kind === 'page' && !imported.races.length && !imported.standings.length)) return null;
  imported.source = name;
  imported.provisional = !/final/i.test(imported.note);
  for (const race of imported.races) {
    const match =
      races.find(x => race.key && Rules.raceKey(x.code) === race.key) ||
      (race.no && races.find(x => Rules.raceNo(x.code) === race.no));
    race.raceId = match?.id || '';
  }
  imported.boats = Rules.boatsIn(imported).map(boat => {
    const match = Admin.findBoat(boat.sail);
    return { ...boat, to: match ? match.id : 'new' };
  });
  return imported;
};
// What the race office should look at before saving, each as [what, a sentence about it]: races that match nothing
// or the same race twice, other dates, a boat twice in one table, boats with a result but no entry and the other
// way round, and boats scored on another rating than the one the race uses.
Admin.warnings = imported => {
  const warnings = [],
    used = {};
  for (const parsed of imported.races) {
    const race = get('races', parsed.raceId);
    if (!race) {
      if (parsed.raceId !== 'skip')
        warnings.push([parsed.label, 'does not match a race in this season. Choose one below or it will be left out.']);
      continue;
    }
    if (used[race.id]) warnings.push([parsed.label, `goes to the same race as ${used[race.id]}.`]);
    used[race.id] = parsed.label;
    if (parsed.date && parsed.date !== race.date)
      warnings.push([
        race.code,
        `is dated ${Rules.fFull(parsed.date)} in Sailwave and ${Rules.fFull(race.date)} in the schedule.`,
      ]);
    // seen holds the boats of the whole race and here the sail numbers in one table, because a boat may be in
    // several tables but only once in each.
    const entries = Admin.entries(entry => entry.raceId === race.id).filter(Rules.active),
      seen = new Set();
    for (const table of parsed.tables) {
      const columns = Rules.columns(table.cols),
        here = new Set();
      for (const { c: cells } of table.rows) {
        const sailKey = Rules.normSail(cells[columns.sail]),
          boat = imported.boats.find(x => x.key === sailKey),
          bid = boat?.to;
        if (here.has(sailKey)) warnings.push([race.code, `${cells[columns.sail]} appears twice in ${table.title}.`]);
        here.add(sailKey);
        if (!entries.length) continue;
        // After a sale two owners have a boat with this sail number, and the file does not say whose it is. The one
        // who entered this race is meant.
        const entry =
            entries.find(x => x.boatId === bid) ||
            (get('boats', bid) && entries.find(x => Rules.normSail(get('boats', x.boatId)?.sail) === sailKey)),
          amount = columns.rating != null ? Rules.num(cells[columns.rating]) : null;
        if (entry) seen.add(entry.boatId);
        if (!entry) {
          // A boat that did not come to the start (DNC) needs no entry.
          if (!/DNC/.test(cells.join(' ')))
            warnings.push([race.code, `${cells[columns.boat] || cells[columns.sail]} has a result but no entry.`]);
        } else {
          const rating = Admin.need(entry).rate;
          if (amount != null && rating.tcc != null && Math.abs(amount - rating.tcc) > 0.0005)
            warnings.push([
              race.code,
              `${boatName(entry.boatId)} was scored on ${Rules.tcc(amount)}, but ${Rules.tcc(rating.tcc)} (${rating.cert}) ${rating.locked ? 'was captured' : 'is on file'}.`,
            ]);
        }
      }
    }
    for (const entry of entries)
      if (!seen.has(entry.boatId))
        warnings.push([race.code, `${boatName(entry.boatId)} entered but is not in the results.`]);
  }
  return warnings;
};
// ---------- Pages ----------
// The columns of the list of result sets (see table() in app/core.js). For a row, see VIEW['admin-results'].
const setCols = [
  ['n', 'Set', x => html`<b>${x.name}</b>`],
  ['d', 'Race date', row => row.date && Rules.fDay(row.date), row => row.date],
  [
    'b',
    'Boats',
    x => x.doc.tables.reduce((sum, table) => sum + table.rows.length, 0),
    x => x.doc.tables.reduce((sum, table) => sum + table.rows.length, 0),
  ],
  ['i', 'Imported', x => html`${Rules.fDT(x.doc.at)} <span class="sub">${x.doc.source}</span>`, x => x.doc.at],
  [
    'k',
    'Standing',
    row =>
      btn(
        'provis',
        row.doc.provisional ? 'Provisional' : 'Final',
        { collection: row.collection, id: row.doc.id },
        'text',
      ),
  ],
  [
    'p',
    'Status',
    row =>
      Admin.isPublished(row.pid, row.doc)
        ? chip('ok', 'Published')
        : get('public', row.pid)
          ? chip('warn', 'Changed since publishing')
          : chip('warn', 'Draft'),
  ],
  [
    'a',
    '',
    row =>
      html`
        ${
          !Admin.isPublished(row.pid, row.doc) &&
          btn('pubset', 'Publish', { collection: row.collection, id: row.doc.id }, 'primary')
        }
        ${
          get('public', row.pid)
            ? btn('unpub', 'Take down', { collection: row.collection, id: row.doc.id })
            : btn('delset', 'Delete', { collection: row.collection, id: row.doc.id })
        }
      `,
  ],
];
// Page #admin-results: the drafts and published results of the season or, while a file is being checked, review().
// Each row of the list has doc, the record; collection, where it is saved; and pid, the id of its public copy.
VIEW['admin-results'] = () => {
  const season = currentSeason();
  if (!season) return desk('Sailwave results', noSeason());
  const imported = State.importing;
  if (imported) return review(imported);
  const races = seasonRaces(season.id),
    standings = list('standings').filter(x => x.seasonId === season.id),
    sets = [
      ...standings.map(draft => ({
        doc: draft,
        pid: 's_' + draft.id,
        collection: 'standings',
        name: draft.title,
        date: '',
      })),
      ...races
        .filter(race => get('results', race.id))
        .map(race => ({
          doc: get('results', race.id),
          pid: 'r_' + race.id,
          collection: 'results',
          name: raceName(race),
          date: race.date,
        })),
    ];
  return desk(
    'Sailwave results',
    html`
      <div class="drop" id="drop">
        <div>
          <h2>Import from Sailwave</h2>
          <p>
            Use the results page Sailwave publishes (.htm), or a CSV export of a race, a series or a competitor list. You check everything before it is saved, and nothing reaches competitors until you publish it.
          </p>
        </div>
        <div>
          <label class="filebtn">
            <input type="file" id="swfile" accept=".htm,.html,.csv,.txt" data-act-change="swfile">
            <span>Choose a file</span>
          </label>
          ${btn('open', 'Paste instead', { dialog: 'paste' })}
        </div>
      </div>
      <h2>Result sets for ${season.name}</h2>
      ${table('sets', setCols, sets, 'No results have been imported for this season.')}
    `,
    sets.some(row => !Admin.isPublished(row.pid, row.doc)) && btn('puball', 'Publish all drafts', {}, 'primary'),
  );
};
// The races in a file, each with the race it goes to here.
const importRaceCols = (imported, races) => [
  [
    'l',
    'In Sailwave',
    race => html`<b>${race.label}</b>${race.date && html` <span class="sub">${Rules.fDay(race.date)}</span>`}`,
  ],
  ['t', 'Classes', race => race.tables.map(table => `${table.title} (${table.rows.length})`).join(', ')],
  [
    'to',
    'Goes to',
    race =>
      html`
        <select id="imp-r-${imported.races.indexOf(race)}" aria-label="Race for ${race.label}" data-act-change="imprace" data-index="${imported.races.indexOf(
          race,
        )}">
          ${opts([['', 'Choose a race'], ['skip', 'Leave out'], ...races.map(x => [x.id, raceName(x)])], race.raceId)}
        </select>
      `,
  ],
];
// The boats in a file, each with the boat on file it was matched to by sail number.
const importBoatCols = [
  ['b', 'Boat', boat => html`<b>${boat.name || boat.sail}</b> <span class="sub">${boat.sail}</span>`],
  ['d', 'Design', boat => boat.design],
  ['s', 'Owner', boat => boat.skipper],
  ['r', 'Rating', boat => Rules.tcc(boat.rating), boat => boat.rating || 0],
  [
    'to',
    'On file as',
    found =>
      html`
        <select id="imp-b-${found.key}" aria-label="Match for ${found.name || found.sail}" data-act-change="impboat" data-key="${found.key}">
          ${opts(
            [
              ['new', 'Add as a new boat'],
              ['skip', 'Do not add'],
              ...list('boats')
                .sort((x, y) => x.name.localeCompare(y.name))
                .map(boat => [boat.id, `${boat.name} ${boat.sail}`]),
            ],
            found.to,
          )}
        </select>
      `,
  ],
];
// What Admin.warnings found in a file, at most forty lines of it.
const importWarnings = warn =>
  html`${
    warn.length
      ? html`
        <div class="note">
          <b>${warn.length} ${warn.length === 1 ? 'thing' : 'things'} to check</b>
          <ul>${warn.slice(0, 40).map(([title, detail]) => html`<li><b>${title}</b> ${detail}</li>`)}</ul>
          ${warn.length > 40 && html`<p>And ${warn.length - 40} more.</p>`}
        </div>
      `
      : html`<p>${chip('ok', 'No problems found')}</p>`
  }`;
// Checking a file before it is saved. Every choice changes State.importing and the page is drawn again, so that the
// warnings follow.
const review = imported => {
  const season = currentSeason(),
    races = seasonRaces(season.id),
    warn = Admin.warnings(imported),
    fresh = imported.boats.filter(boat => boat.to === 'new');
  return desk(
    'Check the import',
    html`
      <p>
        <b>${imported.title || (imported.source === 'pasted' ? 'Pasted rows' : imported.source)}</b>
        ${imported.note && ', ' + imported.note.charAt(0).toLowerCase() + imported.note.slice(1)}. ${[
          imported.races.length && `${imported.races.length} ${imported.races.length === 1 ? 'race' : 'races'}`,
          imported.standings.length &&
            `${imported.standings.length} series ${imported.standings.length === 1 ? 'table' : 'tables'}`,
          `${imported.boats.length} boats`,
        ]
          .filter(Boolean)
          .join(', ')}
        , going into <b>${season.name}</b>.
      </p>
      ${importWarnings(warn)}
      ${
        imported.standings.length > 0 &&
        html`
          <h2>Series tables</h2>
          <label class="field">
            <span>Published as</span>
            <input id="imptitle" data-act-change="imptitle" value="${imported.stTitle}">
          </label>
          <p class="sub">${imported.standings.map(table => `${table.title} (${table.rows.length})`).join(', ')}</p>
        `
      }
      ${
        imported.races.length > 0 &&
        html`<h2>Races</h2>${table('impr', importRaceCols(imported, races), imported.races, '')}`
      }
      <h2>Boats</h2>
      <p>
        ${imported.boats.length - fresh.length} already on file. ${fresh.length} not found by sail number: they will be added unless you match or skip them.
        ${
          imported.kind === 'boats'
            ? ' Ratings in this list are recorded for every matched boat.'
            : ' Ratings already on file are not changed.'
        }
      </p>
      ${table(
        'impb',
        importBoatCols,
        imported.kind === 'boats'
          ? imported.boats
          : fresh.concat(imported.boats.filter(boat => boat.touched && boat.to !== 'new')),
        'Every boat is already on file.',
      )}
      <div class="act">
        ${btn(
          'impsave',
          imported.saving ? 'Saving' : imported.kind === 'boats' ? 'Save boats' : 'Save as draft',
          {},
          'primary',
        )}
        ${btn('impcancel', 'Discard import')}
      </div>
    `,
  );
};
// ---------- Actions ----------
// Reads a file and starts checking it. Gives false, with a message, when it holds no results.
Admin.take = (text, name) => {
  const imported = Admin.read(text, name);
  if (!imported) {
    toast(
      'That file has no Sailwave results or sail numbers in it. Use the published .htm page or a CSV export.',
      true,
    );
    return false;
  }
  imported.stTitle = (imported.title || currentSeason().name + ' series').replace(/\s+-\s+/, ' ');
  State.importing = imported;
  render();
  scrollTo(0, 0);
  return true;
};
// A file was chosen. A .blw file is Sailwave's own working file, which cannot be read here.
ACT.swfile = async (data, element) => {
  const file = element.files[0];
  if (!file) return;
  if (/\.blw$/i.test(file.name))
    return toast(
      'That is the Sailwave working file. Publish the results from Sailwave and import the .htm page.',
      true,
    );
  Admin.take(Rules.decode(await file.arrayBuffer()), file.name);
};
// The same for a file dropped on the page. The browser would open the file unless both events are stopped.
for (const type of ['dragover', 'drop'])
  ROOT.addEventListener(type, async event => {
    if (!$('#drop')) return;
    event.preventDefault();
    if (type === 'drop' && event.dataTransfer.files[0]) ACT.swfile({}, { files: event.dataTransfer.files });
  });
// Results pasted as text.
DLG.paste = () => ({
  title: 'Paste from Sailwave',
  cta: 'Check it',
  body: html`${field('text', 'CSV rows with their heading line, or the source of a results page', '', {
    area: 12,
    wide: 1,
    req: 1,
  })}`,
  save: values => (Admin.take(values.text, 'pasted') ? '' : 'No sail number column was found.'),
});
// "Goes to" for a race was changed.
ACT.imprace = data => {
  State.importing.races[data.index].raceId = data.value;
  render();
};
// "On file as" for a boat was changed. touched keeps the boat in the list, so that the choice can be changed again.
ACT.impboat = data => {
  const boat = State.importing.boats.find(x => x.key === data.key);
  boat.to = data.value;
  boat.touched = true;
  render();
};
// The name for the series tables was changed.
ACT.imptitle = data => {
  State.importing.stTitle = data.value;
};
// Drops the file without saving anything.
ACT.impcancel = () => {
  State.importing = null;
  render();
};
// What the server records about the boats in a file (importBoat in host/inc/results.php). Boats on file are left alone,
// except that a list of boats (kind 'boats') brings new ratings for them. Boats that are not on file are added, with
// their owner; the Sailwave fleet tells their class. A two-handed fleet still gives the old class "IRC 2-Handed", because
// results say nothing about a crew list.
const boatsToSave = imported => {
  const isWanted = boat =>
      boat.to === 'new' || (boat.to !== 'skip' && imported.kind === 'boats' && boat.rating != null),
    classOf = fleet =>
      /ytc/i.test(fleet) ? 'YTC' : /2|two/i.test(fleet) && /hand/i.test(fleet) ? 'IRC 2-Handed' : 'IRC',
    sameNumber = boat => list('boats').filter(other => Rules.normSail(other.sail) === Rules.normSail(boat.sail));
  return imported.boats.filter(isWanted).map(boat => ({
    to: boat.to,
    id: boat.id,
    known: sameNumber(boat).map(other => other.id),
    name: boat.name || boat.sail,
    sail: boat.sail,
    design: boat.design,
    club: clubName(boat.club),
    cls: classOf(boat.fleet),
    skipper: boat.skipper,
    tcc: boat.rating,
    tcc2: boat.rating2,
  }));
};
// The checked file as the server gets it. Results are kept as the text Sailwave gave, so they are not tied to the boats
// on file.
const fileToSave = imported => {
  // only the parts of a table that are saved
  const strip = table => ({ title: table.title, caption: table.caption, cols: table.cols, rows: table.rows });
  return {
    seasonId: currentSeason().id,
    provisional: imported.provisional,
    note: imported.note,
    source: imported.source,
    boats: boatsToSave(imported),
    races: imported.races
      .filter(race => get('races', race.raceId))
      .map(race => ({ raceId: race.raceId, tables: race.tables.map(strip) })),
    ...(imported.standings.length && {
      standings: {
        slug: Rules.slug(imported.stTitle),
        title: imported.stTitle,
        tables: imported.standings.map(strip),
      },
    }),
  };
};
// The most that is sent at once, in bytes: a little under the server's limit for one request (MAX_DOC in
// host/inc/app.php). A whole season takes about a third of it.
const IMPORT_MAX = 250000;
// Saves the checked file as drafts, with the new boats, all in one go.
ACT.impsave = async (data, element) => {
  const imported = State.importing;
  if (imported.saving) return;
  // A new boat keeps its id when the save is tried again, so that it cannot be added twice.
  for (const boat of imported.boats) boat.id ||= Rules.uid();
  const file = fileToSave(imported),
    added = file.boats.filter(boat => boat.to === 'new').length;
  if (new Blob([JSON.stringify(file)]).size > IMPORT_MAX)
    return toast('This file is too large to bring in at once. Publish fewer races at a time from Sailwave.', true);
  imported.saving = true;
  element.disabled = true;
  try {
    await Store.importResults(file);
    State.importing = null;
    toast(imported.kind === 'boats' ? `${added} boats added` : 'Saved as draft. Publish when you are happy with it.');
    render();
  } catch (error) {
    imported.saving = false;
    // Somebody else may have added one of the boats meanwhile: match them again.
    for (const boat of imported.boats)
      if (boat.to === 'new' && !boat.touched) boat.to = Admin.findBoat(boat.sail)?.id || 'new';
    render();
    throw error;
  }
};
// A set of results as Store.results names it.
const resultSet = (collection, id) => ({ collection, id, at: get(collection, id)?.at });
// Publishes one set of results.
ACT.pubset = async data => {
  await Store.results('publish', [resultSet(data.collection, data.id)]);
  toast('Published');
};
// Takes a set of results off the public pages. The draft stays.
ACT.unpub = async (data, element) => {
  if (!twice(element, 'Press again to take down')) return;
  await Store.results('takedown', [resultSet(data.collection, data.id)]);
  toast('Taken down');
};
// Deletes a draft.
ACT.delset = async (data, element) => {
  if (!twice(element, 'Press again to delete')) return;
  await Store.results('remove', [resultSet(data.collection, data.id)]);
  toast('Deleted');
};
// Turns "Provisional" into "Final" and back. Publish again to show it.
ACT.provis = async data => {
  const provisional = !get(data.collection, data.id).provisional;
  await Store.results('standing', [resultSet(data.collection, data.id)], { provisional });
};
// Publishes everything in this season that is not public yet or has changed.
ACT.puball = async (data, element) => {
  element.disabled = true;
  const season = currentSeason(),
    drafts = (collection, prefix) =>
      list(collection)
        .filter(draft => draft.seasonId === season.id && !Admin.isPublished(prefix + draft.id, draft))
        .map(draft => resultSet(collection, draft.id));
  await Store.results('publish', [...drafts('standings', 's_'), ...drafts('results', 'r_')]);
  toast('Published');
};
