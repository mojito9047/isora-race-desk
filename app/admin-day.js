/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race office page "Race day": every boat entered in one race, from the first entry to the last finish. For each it
// shows what is done and still to do. The owner sees the same things for their own boat on My entries (mustDo in
// app/public.js). Starts, finishes and retirements come from host/raceday.js, through the officeDay... hooks.
//
// The boats are the accepted entries, and the entries that still wait under Submissions. The second kind has no record
// of the race office's own yet, so sentTo makes one from what the owner sent.
//
// A thing to do is { key, label, by, state }: by is its deadline as a clock time, or '' for none, and state(row) says
// how it stands for a boat, as [colour, words]. Amber and red mean that it is still to do. There is one column and
// one total for each. Crew lists, starts and finishes are there only when host/ provides them. Two more, both optional:
// record is true for the column with the button to record what the race office was told, and later is true for a thing
// that cannot be done yet, which has its column but no total.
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
      out: need.out,
    };
  };

  // What there is to do for a race, in the order it is done, which is also the order of the deadlines: the fee is due
  // with the entry, whether a boat will start is due with its crew list, and declarations close last. The columns, the
  // totals and the choices under Show all follow it.
  const thingsFor = race => {
    const crewDue = PLUG.crewDue?.(race),
      begun = Rules.start(race) <= now();
    // Something a boat that is not racing need not do.
    const racing = state => row => (row.out ? NOT_NEEDED : state(row));
    // A start or a finish: nobody has to say anything about it in a cancelled race.
    const sailed = state => row => (race.status === 'cancelled' ? NOT_NEEDED : state(row));
    return [
      {
        key: 'entry',
        label: 'Race entry', // not 'Entry': on a phone that heading has the same place as 'Status', at the top right
        by: race.entryBy,
        state: row => (row.entry.sent ? ['warn', 'To accept'] : ['ok', 'Accepted']),
      },
      { key: 'fee', label: 'Fee', by: '', state: row => row.need.fee },
      { key: 'cert', label: 'Certificate', by: race.ratingBy, state: racing(row => row.need.cert) },
      { key: 'rating', label: 'Rating', by: race.ratingBy, state: racing(row => row.need.rating) },
      crewDue && {
        key: 'crew',
        label: 'Crew list',
        by: crewDue,
        state: racing(row => row.need.crew || NOT_NEEDED),
      },
      // Whether the boat will start only matters until the start.
      PLUG.officeStart &&
        !begun && {
          key: 'start',
          label: 'Going to start',
          by: PLUG.officeDayBy(race),
          state: sailed(row => PLUG.officeStart(row.entry, race)),
          record: true,
        },
      { key: 'decl', label: 'Start declaration', by: race.declBy, state: racing(row => row.need.decl) },
      // How the race ended for the boat. The column is always there, also before the start.
      PLUG.officeFinish && {
        key: 'finish',
        label: 'Finish declaration',
        by: '',
        state: sailed(row => PLUG.officeFinish(row.entry, race)),
        record: begun,
        later: !begun,
      },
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
        // The span keeps the two lines together inside the button.
        const name = html`<span><b>${row.name}</b><br>${row.sail}</span>`;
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
    [
      's',
      'Owner',
      row => {
        const pic = !row.entry.sent && PLUG.officePic?.(row.entry);
        return html`
          ${row.owner.name}
          <br>
          <span class="sub">${row.owner.mobile}</span>
          ${pic && pic !== row.owner.name && html`<br><small>Person In Charge: ${pic}</small>`}
        `;
      },
    ],
    ...things.map(thing => [
      thing.key,
      thing.label,
      row => {
        const state = chip(...thing.state(row));
        if (row.entry.sent) return thing.key === 'entry' ? link('admin-inbox', state) : state;
        return thing.record ? PLUG.officeDayCell(row.entry, state) : state;
      },
    ]),
  ];
  // For each thing, how many of the boats have done it, and by when it is due.
  const totals = (rows, things) => html`
    <div class="figs row">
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
  // Whether a race is still ahead or being sailed. It counts as that until two days after its start.
  const isCurrent = race => race.status !== 'cancelled' && Rules.start(race) + 2 * Rules.DAY > now();
  // The race the page is about: the one in its address, or the one looked at last (State.filters.drace), or else the
  // next one, or the last when all have been sailed.
  const raceShown = races =>
    races.find(race => race.id === State.arg) ||
    races.find(race => race.id === State.filters.drace) ||
    races.find(isCurrent) ||
    races.at(-1);
  // The boats in a race, as boatRow gives them, by name. entered are the race office's entries for it.
  const boatsIn = (race, entered) =>
    [...entered.filter(Rules.active), ...sentTo(race)]
      .map(entry => boatRow(entry, race))
      .sort((x, y) => x.name.localeCompare(y.name));
  // The things that can be done by now, which are the ones with a total.
  const inTotals = things => things.filter(thing => !thing.later);

  // ---------- For the overview (VIEW.admin in app/admin.js) ----------
  // Whether a race is over for all its boats: each finished, retired or said beforehand that it would not start. A boat
  // that said nothing at all is not accounted for, so the race is not over.
  const isOver = race =>
    !!PLUG.officeFinish &&
    Rules.start(race) <= now() &&
    boatsIn(
      race,
      Admin.entries(entry => entry.raceId === race.id),
    ).every(row => !isOpen(PLUG.officeFinish(row.entry, race)));
  // The races it sums up: the next one, and any other that starts within three days of it, such as a Welsh and an
  // Irish coastal race on the same weekend. A race that is over is left out. races are in the order of their dates.
  Admin.racesNow = races => {
    const current = races.filter(race => isCurrent(race) && !isOver(race));
    return current.filter(race => Rules.start(race) <= Rules.start(current[0]) + 3 * Rules.DAY);
  };
  // One race in short, with the same numbers as its own page.
  Admin.raceSummary = race => {
    const things = thingsFor(race),
      entered = Admin.entries(entry => entry.raceId === race.id),
      boats = boatsIn(race, entered),
      busy = boats.filter(row => openCount(row, things)).length;
    return html`
      <section class="brief">
        <h2>${link('admin-day-' + race.id, `${raceName(race)}, ${Rules.fDay(race.date)} ${race.time || ''}`)}</h2>
        ${
          boats.length
            ? html`
              <p>
                ${boats.length} ${boats.length === 1 ? 'boat' : 'boats'}, ${boats.length - busy} with nothing left to do.
                ${
                  busy > 0 &&
                  html` ${btn('daybusy', `See the ${busy} with something to do`, { race: race.id }, 'text')}`
                }
              </p>
              ${PLUG.officeDayCounts?.(race, entered.filter(Rules.active))}
              ${totals(boats, inTotals(things))}
            `
            : html`<p class="none">No boats have entered this race yet.</p>`
        }
      </section>
    `;
  };
  // For the list of things to do: a line for each race that has started with boats that have not signed the start
  // declaration, as long as they still can. Boats that said they are not starting need not sign.
  Admin.unsignedTodo = races =>
    races
      .filter(race => race.status !== 'cancelled' && Rules.start(race) <= now() && Rules.declOpen(race, now()))
      .map(race => {
        const entered = Admin.entries(entry => entry.raceId === race.id),
          count = boatsIn(race, entered).filter(row => !row.out && isOpen(row.need.decl)).length;
        return (
          count > 0 && [
            `${race.code}: ${count} ${count === 1 ? 'boat has not signed its' : 'boats have not signed their'} start declaration`,
            { race: race.id, need: 'decl' },
          ]
        );
      });
  // Opens a race's page with only the boats that still have something to do: the thing whose key is need, or anything.
  ACT.daybusy = data => {
    State.filters.rneed = data.need || 'any';
    location.hash = 'admin-day-' + data.race;
  };

  // Says that boats still wait to be accepted, because the YB fleet sheet leaves them out until they are.
  const waitingNote = count =>
    count > 0 &&
    html`
      <p class="note">
        <b>${count} ${count === 1 ? 'boat still waits' : 'boats still wait'} to be accepted.</b> Decide on ${
          count === 1 ? 'it' : 'them'
        } under ${link('admin-inbox', 'Submissions')}. ${
          PLUG.raceTools &&
          'Until then the YB fleet sheet leaves them out, and the safety list marks them as not accepted.'
        }
      </p>
    `;

  // The names of the entries that were withdrawn or declined, below the table.
  const goneList = gone =>
    gone.length > 0 &&
    html`
      <p class="sub">
        Not in the race any more: ${gone
          .map(entry => `${boatName(entry.boatId)} (${Rules.entryStatus[entry.status].toLowerCase()})`)
          .join(', ')}
        .
      </p>
    `;

  // Page #admin-day-<race id>. State.filters.rneed is what to show: a thing's key for the boats that still have it to
  // do, 'any' for those with anything to do, 'none' for those that are ready. State.filters.rsq is the search.
  VIEW['admin-day'] = () => {
    const season = currentSeason();
    if (!season) return desk('Race day', noSeason());
    const races = seasonRaces(season.id),
      race = raceShown(races);
    if (!race) return desk('Race day', html`<p class="none">${season.name} has no races yet.</p>`);
    State.filters.drace = race.id;
    const things = thingsFor(race),
      thingsNow = inTotals(things),
      entered = Admin.entries(entry => entry.raceId === race.id),
      boats = boatsIn(race, entered),
      gone = entered.filter(entry => !Rules.active(entry));
    // A choice that this race does not have, left from looking at another one, counts as 'All boats'.
    const thing = thingsNow.find(x => x.key === State.filters.rneed),
      wanted = thing || ['any', 'none'].includes(State.filters.rneed) ? State.filters.rneed : '',
      matches = row => (thing ? isOpen(thing.state(row)) : !wanted || (wanted === 'none') === !openCount(row, things));
    State.filters.rneed = wanted;
    const rows = boats.filter(row => matches(row) && hit(State.filters.rsq, row.name, row.sail, row.owner.name));
    return desk(
      'Race day',
      html`
        <h2>${raceName(race)}, ${Rules.fDay(race.date)} ${race.time}</h2>
        ${race.status === 'cancelled' && html`<p class="note">This race is cancelled. Fees are still due.</p>`}
        ${PLUG.officeDayCounts?.(race, entered.filter(Rules.active))}
        ${waitingNote(boats.filter(row => row.entry.sent).length)}
        ${
          PLUG.officeFinish &&
          Rules.start(race) <= now() &&
          html`
            <p class="sub">
              A missing finish declaration is only marked here: you decide what it means for the result.
            </p>
          `
        }
        <div class="bar">
          <label class="f">
            <span>Race</span>
            <select id="drace" data-act-change="dayrace">
              ${opts(
                races.map(x => [x.id, `${x.code} ${Rules.fDay(x.date)}`]),
                race.id,
              )}
            </select>
          </label>
          ${filter('rneed', 'Show', [
            ['', 'All boats'],
            ['any', 'Anything to do'],
            ...thingsNow.map(x => [x.key, x.label + ' to do']),
            ['none', 'Nothing to do'],
          ])}
          ${search('rsq', 'Search boat or owner')}
        </div>
        ${boats.length > 0 && totals(boats, thingsNow)}
        ${table(
          'race',
          columns(things),
          rows,
          boats.length ? 'No boat matches.' : 'No boats have entered this race yet.',
        )}
        ${goneList(gone)}
      `,
      html`${PLUG.raceTools?.(race.id)}${PLUG.officeDayExport?.(race, entered.filter(Rules.active))}`,
    );
  };
  // Another race was chosen. It goes into the address, so that the page can be bookmarked or sent to a colleague.
  ACT.dayrace = data => {
    location.hash = 'admin-day-' + data.value;
  };
  // The page's address for a while in December 2026, when it was called Race status.
  VIEW['admin-race'] = () => {
    history.replaceState(null, '', '#admin-day' + (State.arg && '-' + State.arg));
    State.route = 'admin-day';
    return VIEW['admin-day']();
  };
}
