/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race office page "Race status": every boat entered in one race, and what is done and still to do for each. The owner
// sees the same things for their own boat on My entries (mustDo in app/public.js).
//
// The boats are the accepted entries, and the entries that still wait under Submissions. The second kind has no record
// of the race office's own yet, so sentTo makes one from what the owner sent.
//
// A thing to do is { key, label, by, state }: by is its deadline as a clock time, or '' for none, and state(row) says
// how it stands for a boat, as [colour, words]. Amber and red mean that it is still to do. There is one column and
// one total for each. Crew lists and race day are there only when host/ provides them.
{
  // Whether a state still needs something done.
  const isOpen = ([colour]) => colour === 'warn' || colour === 'bad';
  const NOT_YET = ['', 'Once accepted'],
    NOT_NEEDED = ['', 'Not needed'];

  // The entries for a race that wait under Submissions, in the form of the race office's own entries. sent is the
  // submission, as Admin.inbox gives it. boatId is '' for a boat that is not on file yet.
  const sentTo = race =>
    Admin.inbox()
      .filter(item => item.kind === 'entry' && item.race.id === race.id)
      .map(item =>
        Admin.full({
          id: `sent~${item.uid}~${item.eid}`,
          raceId: race.id,
          seasonId: race.seasonId,
          boatId: Admin.boatFor(item.uid, item.entry.bid, item.boat.sail)?.id || '',
          cls: item.boat.cls,
          status: 'pending',
          portal: { uid: item.uid, eid: item.eid },
          sent: item,
        }),
      );

  // One boat in the race, with what the columns show: its entry, name, sail number, owner ({ name, mobile }), and need,
  // what Admin.need says about it. out is true when nothing but the fee is to be done any more, because the boat is not
  // starting or the race is cancelled.
  const boatRow = (entry, race) => {
    const boat = entry.sent?.boat || get('boats', entry.boatId) || {},
      need = Admin.need(entry);
    if (entry.sent) {
      // The ratings come with the boat's own record, and the fee is worked out from what the owner sent.
      if (!entry.boatId) need.cert = need.rating = NOT_YET;
      need.fee = PLUG.inboxFee?.(entry.sent) || NOT_YET;
    }
    return {
      entry,
      need,
      name: boat.name || 'Unknown boat',
      sail: boat.sail,
      owner: (entry.sent ? get('portal', entry.portal.uid)?.profile : skipperOf(entry)) || {},
      out: race.status === 'cancelled' || !!PLUG.officeOut?.(entry),
    };
  };

  // What there is to do for a race, in the order it is usually done.
  const thingsFor = race => {
    const crewDue = PLUG.steps?.(race)[0]?.[1],
      begun = Rules.start(race) <= now();
    // Something a boat that is not racing need not do.
    const racing = state => row => (row.out ? NOT_NEEDED : state(row));
    return [
      {
        key: 'entry',
        label: 'Race entry', // not 'Entry': on a phone that heading has the same place as 'Status', at the top right
        by: race.entryBy,
        state: row => (row.entry.sent ? ['warn', 'To accept'] : ['ok', 'Accepted']),
      },
      { key: 'cert', label: 'Certificate', by: race.ratingBy, state: racing(row => row.need.cert) },
      { key: 'rating', label: 'Rating', by: race.ratingBy, state: racing(row => row.need.rating) },
      crewDue && {
        key: 'crew',
        label: 'Crew list',
        by: crewDue,
        state: racing(row => row.need.crew || NOT_NEEDED),
      },
      // Before the start whether the boat will start, afterwards how the race ended for it.
      PLUG.officeDay && {
        key: 'day',
        label: begun ? 'Finish' : 'Going to start',
        by: begun ? '' : PLUG.officeDayBy(race),
        state: row => PLUG.officeDay(row.entry, race),
      },
      { key: 'decl', label: 'Declaration', by: race.declBy, state: racing(row => row.need.decl) },
      { key: 'fee', label: 'Fee', by: '', state: row => row.need.fee },
    ].filter(Boolean);
  };
  // How many things are still to do for a boat.
  const openCount = (row, things) => things.filter(thing => isOpen(thing.state(row))).length;

  // The columns of the table (see table() in app/core.js).
  const columns = things => [
    [
      'b',
      'Boat',
      row => {
        const name = html`<b>${row.name}</b> ${row.sail}`;
        return row.entry.sent ? name : btn('open', name, { dialog: 'entry', id: row.entry.id }, 'text');
      },
    ],
    [
      'n',
      'Status',
      row => {
        const count = openCount(row, things);
        return count ? chip('warn', `${count} to do`) : chip('ok', row.out ? 'Nothing to do' : 'Ready');
      },
      row => openCount(row, things),
    ],
    ['s', 'Owner', row => html`${row.owner.name} <span class="sub">${row.owner.mobile}</span>`],
    ...things.map(thing => [
      thing.key,
      thing.label,
      row => {
        const state = chip(...thing.state(row));
        return thing.key === 'entry' && row.entry.sent ? link('admin-inbox', state) : state;
      },
    ]),
  ];
  // For each thing, how many of the boats have done it, and by when it is due.
  const totals = (rows, things) => html`
    <div class="figs">
      ${things.map(
        thing => html`
          <div>
            <b>${rows.filter(row => !isOpen(thing.state(row))).length} of ${rows.length}</b>
            ${thing.label}
            ${thing.by && html`<small>by ${Rules.fDT(thing.by)}</small>`}
          </div>
        `,
      )}
    </div>
  `;
  // The race the page is about: the one in its address, or else the next one, or the last when all have been sailed. It
  // stays on a race until two days after its start.
  const raceShown = races =>
    races.find(race => race.id === State.arg) ||
    races.find(race => race.status !== 'cancelled' && Rules.start(race) + 1728e5 > now()) ||
    races.at(-1);

  // Page #admin-race-<race id>. State.filters.rneed is what to show: a thing's key for the boats that still have it to
  // do, 'any' for those with anything to do, 'none' for those that are ready. State.filters.rsq is the search.
  VIEW['admin-race'] = () => {
    const season = currentSeason();
    if (!season) return desk('Race status', noSeason());
    const races = aRaces(season.id),
      race = raceShown(races);
    if (!race) return desk('Race status', html`<p class="none">${season.name} has no races yet.</p>`);
    const things = thingsFor(race),
      entered = Admin.entries(entry => entry.raceId === race.id),
      boats = [...entered.filter(Rules.active), ...sentTo(race)]
        .map(entry => boatRow(entry, race))
        .sort((x, y) => x.name.localeCompare(y.name)),
      gone = entered.filter(entry => !Rules.active(entry));
    const wanted = State.filters.rneed,
      thing = things.find(x => x.key === wanted),
      matches = row => (thing ? isOpen(thing.state(row)) : !wanted || (wanted === 'none') === !openCount(row, things));
    const rows = boats.filter(row => matches(row) && hit(State.filters.rsq, row.name, row.sail, row.owner.name));
    return desk(
      'Race status',
      html`
        <h2>${raceName(race)}, ${Rules.fDay(race.date)} ${race.time}</h2>
        ${race.status === 'cancelled' && html`<p class="note">This race is cancelled. Fees are still due.</p>`}
        <div class="bar">
          <label class="f">
            <span>Race</span>
            <select id="racestatus" data-act-change="racestatus">
              ${opts(
                races.map(x => [x.id, `${x.code} ${Rules.fDay(x.date)}`]),
                race.id,
              )}
            </select>
          </label>
          ${filter('rneed', 'Show', [
            ['', 'All boats'],
            ['any', 'Anything to do'],
            ...things.map(x => [x.key, x.label + ' to do']),
            ['none', 'Nothing to do'],
          ])}
          ${search('rsq', 'Search boat or owner')}
        </div>
        ${boats.length > 0 && totals(boats, things)}
        ${table(
          'race',
          columns(things),
          rows,
          boats.length ? 'No boat matches.' : 'No boats have entered this race yet.',
        )}
        ${
          gone.length > 0 &&
          html`
            <p class="sub">
              Not in the race any more: ${gone
                .map(entry => `${boatName(entry.boatId)} (${Rules.entryStatus[entry.status].toLowerCase()})`)
                .join(', ')}
              .
            </p>
          `
        }
      `,
      PLUG.raceTools?.(race.id),
    );
  };
  // Another race was chosen. It goes into the address, so that the page can be bookmarked or sent to a colleague.
  ACT.racestatus = data => {
    location.hash = 'admin-race-' + data.value;
  };
}
