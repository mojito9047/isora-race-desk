/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Crew, the race office's side: the page "Crew lists", changing a list for an owner, and what other race office pages
// say about crew lists. See host/crew.js for how the crew files fit together.
//
// The race office reads the lists as saved, from State.all.crewlists, where people are named by account id (uid).
{
  State.all.crewlists = new Map();
  const earlierStart = Host.start;
  // The race office gets every crew list.
  Host.start = async sign => {
    await earlierStart(sign);
    if (Host.me().role === 'admin')
      claude.use('db').then(db =>
        db.collection('crewlists').onSnapshot(snapshot => {
          State.all.crewlists = new Map(snapshot.docs.map(doc => [doc.id, { ...doc.data(), id: doc.id }]));
          changed();
        }),
      );
  };

  // A person's own details, from the record only they can change.
  const detailsOf = uid => get('portal', uid)?.profile;
  // An entry's crew list with each person's details added. Nothing for an entry the race office made itself,
  // because no owner's account belongs to it.
  Crew.listOf = entry => {
    const crewList = entry.portal && State.all.crewlists.get(entry.portal.uid + '~' + entry.portal.eid);
    return (
      crewList && {
        ...crewList,
        people: crewList.people.map(person => ({
          ...person,
          details: detailsOf(person.uid),
          ready: Rules.crewReady(detailsOf(person.uid)),
        })),
      }
    );
  };
  // Whether a boat sails double-handed in this race.
  PLUG.officeTwo = entry => !!Crew.listOf(entry)?.two;
  // The Person In Charge's name. The owner, unless the list names someone else.
  PLUG.officePic = entry => {
    const crewList = Crew.listOf(entry);
    if (!entry.portal) return '';
    const uid = crewList?.pic || entry.portal.uid;
    return detailsOf(uid)?.name || crewList?.people.find(person => person.uid === uid)?.name || '';
  };
  // Whether the last change to a list came after it was due.
  const wasLate = (crewList, race) => {
    const ms = Rules.toMs(Crew.due(race));
    return crewList && crewList.at > ms;
  };
  // The crew list's state in the race office's list of entries. null when the season does not collect them.
  PLUG.officeNeed = (entry, race) =>
    Crew.isOff(race) ? null : entry.portal ? Crew.state(Crew.listOf(entry), race, now()) : ['', 'Not collected here'];
  // To do: races whose crew lists are overdue, until a day after the start.
  PLUG.todo = season =>
    seasonRaces(season.id)
      .filter(
        race =>
          race.status !== 'cancelled' && Rules.toMs(Crew.due(race)) <= now() && now() < Rules.start(race) + Rules.DAY,
      )
      .map(race => {
        const count = Admin.entries(entry => entry.raceId === race.id).filter(
          entry => Rules.active(entry) && ['bad', 'warn'].includes(PLUG.officeNeed(entry, race)?.[0]),
        ).length;
        return (
          count && [
            `${race.code}: ${count} ${count === 1 ? 'boat has' : 'boats have'} no complete crew list`,
            'admin-crew',
          ]
        );
      });
  // A race's own crew list deadline, if it differs from the season's.
  PLUG.raceForm = (race, season) =>
    !season.crew?.off &&
    field('crewBy', 'Crew lists due', race.crewBy, {
      type: 'datetime-local',
      hint: race.crewBy || !race.date ? '' : `Season default: ${Rules.fDT(Rules.crewBy(season, race))}`,
    });
  // A column for the list of entries, before the last two (fee and state).
  entryCols.splice(-2, 0, [
    'crew',
    'Crew list',
    entry => {
      const crew = Admin.need(entry).crew;
      return crew && chip(...crew);
    },
  ]);

  // In the race office's menu, after Entries.
  DESK.splice(5, 0, ['crew', 'Crew lists']);
  // The columns of the crew list table (see table() in app/core.js). An entry's crewList is what listOf gives.
  const crewCols = race => [
    [
      'b',
      'Boat',
      entry =>
        btn(
          'open',
          html`<b>${boatName(entry.boatId)}</b> ${get('boats', entry.boatId)?.sail}`,
          { dialog: 'crewoffice', id: entry.id },
          'text',
        ),
    ],
    ['s', 'Owner', entry => skipperOf(entry).name],
    [
      'st',
      'Crew list',
      entry =>
        html`${chip(...PLUG.officeNeed(entry, race))}${entry.crewList?.two && html` ${chip('', 'Double-handed')}`}`,
    ],
    [
      'w',
      'Aboard',
      entry =>
        entry.crewList
          ? Crew.names(entry.crewList.people)
          : entry.portal
            ? ''
            : 'Entered by the race office. Collect the crew details from the owner.',
    ],
    [
      'at',
      'Last change',
      entry =>
        entry.crewList
          ? html`${Rules.fDT(entry.crewList.at)} ${wasLate(entry.crewList, race) && chip('warn', 'After the deadline')}`
          : '',
      entry => entry.crewList?.at || 0,
    ],
  ];
  // Page #admin-crew: the crew lists of one race. It starts on the next race, and stays on a race until two days
  // after its start.
  VIEW['admin-crew'] = () => {
    const season = currentSeason();
    if (!season) return desk('Crew lists', noSeason());
    if (season.crew?.off)
      return desk(
        'Crew lists',
        html`<p class="none">Crew lists are not collected here for ${season.name}. To change that, edit the season.</p>`,
      );
    const races = seasonRaces(season.id),
      race =
        races.find(x => x.id === State.filters.crace) ||
        races.find(x => x.status !== 'cancelled' && Rules.start(x) + 2 * Rules.DAY > now()) ||
        races.at(-1);
    if (!race) return desk('Crew lists', html`<p class="none">${season.name} has no races yet.</p>`);
    State.filters.crace = race.id;
    const entries = Admin.entries(entry => entry.raceId === race.id)
        .filter(Rules.active)
        .map(entry => ({ ...entry, crewList: Crew.listOf(entry) })),
      rows = entries.filter(entry =>
        hit(
          State.filters.cq,
          boatName(entry.boatId),
          get('boats', entry.boatId)?.sail,
          skipperOf(entry).name,
          ...(entry.crewList?.people || []).map(person => person.name),
        ),
      );
    return desk(
      'Crew lists',
      html`
        <p>
          Lists for ${raceName(race)} are due by ${Rules.fDT(Crew.due(race))}
          . Owners can still change them until the start, and changes after the deadline are marked.
        </p>
        <div class="bar">
          ${filter(
            'crace',
            'Race',
            races.map(race => [race.id, `${race.code} ${Rules.fDay(race.date)}`]),
          )}
          ${search('cq', 'Search boat, owner or crew')}
        </div>
        ${table(
          'crew',
          crewCols(race),
          rows,
          entries.length ? 'No boat matches.' : 'No boats have entered this race yet.',
        )}
      `,
      entries.some(entry => entry.crewList) && link('admin-crewsheet-' + race.id, 'Emergency sheets', 'cta'),
    );
  };
  // The people on a crew list, with the Person In Charge, who still has details to give, and their mobile numbers.
  const aboardList = (entry, crewList) => html`
    <ul class="log">
      ${crewList.people.map(
        person => html`
          <li>
            <b>${person.details?.name || person.name}</b>
            ${person.uid === (crewList.pic || entry.portal.uid) && html` ${chip('', 'Person In Charge')}`} ${
              person.ready ? '' : chip('warn', 'Details missing')
            } ${person.details?.mobile}
          </li>
        `,
      )}
    </ul>
  `;
  // Asks the server who is in this boat's crew, and fills in the form when it has answered. entry.portal.eid is the
  // owner's own id for the entry, <race>__<bid>, so what follows the race's id is the owner's id for the boat.
  const loadForm = async (entry, crewList) => {
    try {
      const crew = await Host.api(
          'crewof&' +
            new URLSearchParams({ owner: entry.portal.uid, bid: entry.portal.eid.slice(entry.raceId.length + 2) }),
        ),
        on = (crewList?.people || []).map(person => person.uid),
        box = $('#d-who');
      if (box)
        box.innerHTML = esc(
          Crew.form(
            crew.map(person => ({
              id: person.id,
              name: person.name,
              ready: Rules.crewReady(detailsOf(person.uid)),
            })),
            crew.filter(person => on.includes(person.uid)).map(person => person.id),
            [],
            crew.find(person => person.uid === (crewList?.pic || entry.portal.uid))?.id,
            !!crewList?.two,
          ),
        );
    } catch (error) {
      Crew.say(error);
    }
  };
  // One boat's crew list for the race office, who can change it for the owner. The people to choose from come from
  // the server after the dialog has opened.
  DLG.crewoffice = args => {
    const entry = Admin.full(get('entries', args.id)),
      race = get('races', entry.raceId),
      crewList = Crew.listOf(entry);
    if (!entry.portal)
      return {
        title: `${boatName(entry.boatId)}, ${raceName(race)}`,
        body: html`
          <p>
            The race office entered this boat, so no owner account is linked to it and it has no crew list here. Collect the crew details from the owner.
          </p>
        `,
      };
    return {
      title: `${boatName(entry.boatId)}, ${raceName(race)}`,
      extra: crewList && btn('crewsheet', 'Emergency sheet', { id: entry.id }),
      cta: 'Save crew list',
      body: html`
        <p>
          ${chip(...PLUG.officeNeed(entry, race))} ${
            crewList ? 'Last change ' + Rules.fDT(crewList.at) : 'The owner has not confirmed a list.'
          } ${PLUG.officeManager?.(entry) && html`Crew manager: <b>${PLUG.officeManager(entry)}</b>.`}
        </p>
        ${crewList && aboardList(entry, crewList)}
        <h3>Change the list for the owner</h3>
        <p>Only people in this boat's crew can be chosen.</p>
        ${Crew.seenFields({ seenList: crewList?.at })}
        <div id="d-who"><p class="sub">Loading the crew.</p></div>
        ${
          crewList &&
          html`
            <details>
              <summary>History</summary>
              <ul class="log">
                ${[...crewList.log]
                  .reverse()
                  .map(line => html`<li>${Rules.fDT(line.at)}, ${line.who}: ${line.msg}</li>`)}
              </ul>
            </details>
          `
        }
      `,
      after: () => loadForm(entry, crewList),
      save: async (values, formData) => {
        try {
          await Crew.act(
            {
              do: 'list',
              owner: entry.portal.uid,
              eid: entry.portal.eid,
              people: formData.getAll('who'),
              pic: formData.get('pic') || '',
              two: !!formData.get('two'),
              ...Crew.seenIn(formData),
            },
            'Crew list saved',
          );
        } catch (error) {
          return error.text || why(error);
        }
      },
    };
  };
}
