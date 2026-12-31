/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race office page "Website links": addresses for the website's menus and articles, published information as plain
// HTML to paste into an article, and all published data as a file. Nothing here changes a record, except the
// address of the race desk itself (settings/site).

// A plain HTML table for an article, without the app's own styles.
const plain = (cols, rows) =>
  esc(
    html`
      <table class="table">
        <thead><tr>${cols.map(col => html`<th>${col}</th>`)}</tr></thead>
        <tbody>${rows.map(row => html`<tr>${row.map(cell => html`<td>${cell}</td>`)}</tr>`)}</tbody>
      </table>
    `,
  );
// Page #admin-share. PLUG.pages adds the pages that files in host/ made, and PLUG.share the entries feed.
VIEW['admin-share'] = () => {
  const season = currentSeason();
  if (!season) return desk('Website links', noSeason());
  const base = get('settings', 'site')?.url || State.host || '',
    races = pubRaces(season.id),
    pages = [
      ['Race schedule', 'schedule'],
      ['Entry lists', 'entries'],
      ['Results', 'results'],
      ['Enter a race', 'enter'],
      ...(PLUG.pages || []),
      ...races.map(race => [raceName(race), 'race-' + race.id]),
    ];
  return desk(
    'Website links',
    html`
      <div class="bar">
        <label class="f grow">
          <span>Address of this app</span>
          <input id="siteurl" type="url" value="${base}" data-act-change="siteurl" placeholder="https://">
        </label>
      </div>
      <h2>Joomla menu links</h2>
      <p>
        ${
          PLUG.menuHelp ||
          'In Joomla, add a menu item of type URL and paste the address. Each page of the app has its own.'
        }
      </p>
      ${table(
        'links',
        [
          ['p', 'Page', x => html`<b>${x[0]}</b>`],
          ['u', 'Address', x => html`<code>${base ? base + '#' + x[1] : '#' + x[1]}</code>`],
          ['c', '', x => btn('copylink', 'Copy', { to: x[1] })],
        ],
        pages,
        '',
      )}
      <h2>Copies for a Joomla article</h2>
      <p>
        Published information as an HTML table. Paste it in the editor's code view. Anyone can read it on isora.org
        ${State.host ? '' : ', without signing in here'}. It is a copy, so paste again after a change.
      </p>
      <div class="tools">
        ${btn('snip', 'Race schedule', { key: 'schedule' })}
        ${btn('snip', 'Entry list for the next race', { key: 'entries' })}
        ${btn('snip', 'Series standings', { key: 'standings' })}
      </div>
      <h2>Data feed</h2>
      <p>
        All published data as JSON, in the same shape this app uses: seasons, races, entries, results and standings. No contact details are in it.
      </p>
      <div class="tools">${btn('feed', 'Download JSON')}</div>
      ${PLUG.share?.()}
    `,
  );
};
// Saves the address used in the links, without the part after #.
ACT.siteurl = async data => {
  if (data.value && !web(data.value)) return toast('The address must start with https://', true);
  await Store.set('settings', 'site', { url: data.value.replace(/#.*$/, '') });
  toast('Address saved');
};
// Copies the full address of one page.
ACT.copylink = data => copy((get('settings', 'site')?.url || State.host || '') + '#' + data.to, 'Link');
// Copies the schedule, the next race's entry list or the standings as a table, going by the button's key.
ACT.snip = data => {
  const season = currentSeason(),
    races = pubRaces(season.id),
    next = nextRace(races) || races.at(-1);
  if (!next) return toast('No races are published in this season', true);
  if (data.key === 'schedule')
    return copy(
      plain(
        ['Race', 'Name', 'Date', 'Course', 'Entries close'],
        races.map(race => [
          race.code,
          race.name,
          Rules.fFull(race.date),
          route(race) || SERIES[race.series],
          Rules.fDT(race.entryBy),
        ]),
      ),
      'Schedule',
    );
  // The next race's entry list, from the published copy, so without contact details.
  if (data.key === 'entries')
    return copy(
      `<h3>${esc(raceName(next))}</h3>` +
        plain(
          ['Boat', 'Sail number', 'Class', 'IRC class', 'Club', 'Owner', 'Rating', 'Double-handed'],
          (get('public', 'e_' + next.id)?.items || [])
            .filter(Rules.active)
            .map(entry => [
              entry.boat,
              entry.sail,
              entry.cls,
              entry.band ?? (entry.band === null ? 'Not known yet' : ''),
              entry.club,
              entry.skipper,
              Rules.tcc(entry.rating),
              entry.two ? 'Yes' : '',
            ]),
        ),
      'Entry list',
    );
  // Whatever else was asked for is the standings: every series table that is published.
  const standings = list('public').filter(doc => doc.id.startsWith('s_') && doc.seasonId === season.id);
  if (!standings.length) return toast('No standings are published in this season', true);
  return copy(
    standings
      .map(
        standing =>
          `<h2>${esc(standing.title)}</h2>` +
          standing.tables
            .map(
              table =>
                `<h3>${esc(table.title)}</h3>` +
                plain(
                  table.cols,
                  table.rows.map(row => row.c),
                ),
            )
            .join(''),
      )
      .join(''),
    'Standings',
  );
};
// Gives all published data as one JSON file. ref, which points to an owner's account, is taken out, and so are entries
// that are not accepted yet.
ACT.feed = () => {
  const withPrefix = prefix =>
    list('public')
      .filter(doc => doc.id.startsWith(prefix))
      .map(({ id, ...doc }) =>
        prefix === 'e_'
          ? {
              ...doc,
              items: doc.items.filter(item => !Rules.waiting(item)).map(({ ref, ...publicItem }) => publicItem),
            }
          : doc,
      );
  return save(
    'isora-feed.json',
    JSON.stringify(
      {
        version: 1,
        generated: new Date().toISOString(),
        seasons: site().seasons,
        races: site().races,
        entries: withPrefix('e_'),
        results: withPrefix('r_'),
        standings: withPrefix('s_'),
      },
      null,
      1,
    ),
    'Data feed',
  );
};
