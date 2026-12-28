/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Crew accounts and the crew list for each race. Only on ISORA's own hosting, where every person can have an account. */
{
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    KEY = 'rd-invite';
  const NONE = { ready: true, boats: {}, lists: {}, aboard: [], invites: [] };
  let mine = NONE,
    asked = null;
  State.all.crewlists = new Map();
  const people = (persons, sep = ', ') => persons.map(person => person.name).join(sep);
  Host.part('crew', update => {
    mine = { ...NONE, ...update };
    changed();
  });
  const act = async (body, said) => {
    const reply = await Host.api('crew', body);
    if (said) toast(said);
    return reply;
  };
  const told = async work => {
    try {
      return await work();
    } catch (error) {
      toast(error.text || why(error), true);
    }
  }; // the server's own words
  const token = () => localStorage.getItem(KEY) || '';

  Host.start = async sign => {
    // runs once, before the first drawing
    if (token()) {
      try {
        asked = await Host.api('invited', { token: token() });
      } catch (error) {
        if (error.code === 'link') {
          localStorage.removeItem(KEY);
          if (Host.me().id) setTimeout(() => toast(error.text, true), 900);
          else sign('login', error.text);
        }
      }
      if (asked && !Host.me().id)
        sign(
          'register',
          `${asked.skipper} has invited you to join the crew of ${asked.boat}. Create an account, or sign in if you have one, then accept.`,
        );
    }
    if (State.me || Host.me().role === 'admin')
      claude.use('db').then(
        db =>
          Host.me().role === 'admin' &&
          db.collection('crewlists').onSnapshot(snapshot => {
            State.all.crewlists = new Map(snapshot.docs.map(doc => [doc.id, { ...doc.data(), id: doc.id }]));
            changed();
          }),
      );
  };

  /* ---------- the person's own side ---------- */
  const seasonOf = race => pubSeasons().find(season => season.id === race.seasonId) || get('seasons', race.seasonId);
  const due = race => Rules.crewBy(seasonOf(race), race);
  const off = race => !!seasonOf(race)?.crew?.off;
  // Hook "steps": the pages call it if it is there.
  PLUG.steps = race => (due(race) ? [['Crew lists due', due(race)]] : []);
  // Hook "privacy": the pages call it if it is there.
  PLUG.privacy = ' If you sail as crew, the owner sees your name and whether your details are complete, nothing else.';
  // Hook "person": the pages call it if it is there.
  PLUG.person = person =>
    html`
      ${field('age', 'Age', person.age, {
        req: 1,
        options: [
          ['', 'Choose'],
          ['over', '25 or over'],
          ['under', 'Under 25'],
        ],
      })}
      ${field('dob', 'Date of birth, if under 25', person.dob, {
        type: 'date',
        hint: 'ISORA asks for this only from people under 25',
      })}
    `;
  const profile = DLG.profile;
  // Dialog "profile": returns its title, body and what Save does.
  DLG.profile = args => {
    const dialog = profile(args),
      save = dialog.save;
    return {
      ...dialog,
      save: async values => {
        if (values.age === 'under' && !values.dob) return 'Give your date of birth.';
        if (values.age === 'over') values.dob = '';
        await save(values);
      },
    };
  };
  // Hook "crewOnly": the pages call it if it is there.
  PLUG.crewOnly = () => mine.aboard.length || mine.invites.length || !!asked;

  const listState = (crewList, race, time) => {
    // l: { confirmed, people: [{ ready }] } or nothing
    const shut = time >= Rules.crewShut(race);
    if (crewList?.confirmed)
      return crewList.people.every(person => person.ready) ? ['ok', 'Confirmed'] : ['warn', 'Some details missing'];
    if (shut) return ['bad', 'Not confirmed'];
    return crewList
      ? ['bad', 'Changed, confirm again']
      : Rules.toMs(due(race)) <= time
        ? ['bad', 'Overdue']
        : ['warn', 'Not confirmed'];
  };
  // Hook "need": the pages call it if it is there.
  PLUG.need = (entry, race) =>
    off(race)
      ? []
      : [
          [
            'Crew list',
            (state => (mine.lists[entry.id]?.two ? [state[0], state[1] + ', double-handed'] : state))(
              listState(mine.lists[entry.id], race, now()),
            ),
            due(race),
          ],
        ];
  // Hook "act": the pages call it if it is there.
  PLUG.act = entry => !off(entry.race) && btn('open', 'Crew list', { dialog: 'crewlist', eid: entry.id });
  // Hook "boat": the pages call it if it is there.
  PLUG.boat = boat => btn('open', 'Crew', { dialog: 'crew', bid: boat.id });
  // Hook "picName": the pages call it if it is there.
  PLUG.picName = eid => {
    const crewList = mine.lists[eid];
    return crewList?.people.find(person => person.id === crewList.pic)?.name;
  };
  // Hook "picOther": the pages call it if it is there.
  PLUG.picOther = eid => {
    const crewList = mine.lists[eid];
    return crewList?.pic && crewList.pic !== 'me'
      ? crewList.people.find(person => person.id === crewList.pic)?.name
      : '';
  };
  // Hook "mine": the pages call it if it is there.
  PLUG.mine = () => {
    const inv = [
        ...(asked && !mine.invites.some(invitation => invitation.id === asked.id) ? [{ ...asked, token: 1 }] : []),
        ...mine.invites,
      ],
      races = site().races;
    if (!inv.length && !mine.aboard.length) return '';
    return html`
      <h2>Sailing as crew</h2>
      ${
        !mine.ready &&
        html`
          <p class="note">
            Your own details are not complete, so owners see them as missing. ${btn(
              'open',
              State.mine.profile ? 'Complete your details' : 'Add your details',
              { dialog: 'profile' },
              'text',
            )}
          </p>
        `
      }
      ${inv.map(
        invitation => html`
          <article class="entry">
            <header>
              <div><h3>${invitation.boat}</h3><p>${invitation.skipper} has invited you to join the crew.</p></div>
              ${chip('warn', 'Invitation')}
            </header>
            <footer>
              ${btn('crewjoin', 'Join the crew', invitation.token ? {} : { id: invitation.id }, 'primary')}
              ${invitation.token && btn('crewnot', 'Not me')}
            </footer>
          </article>
        `,
      )}
      ${mine.aboard.map(boat => {
        const ahead = boat.races
            .map(x => ({ ...x, race: races.find(race => race.id === x.raceId) }))
            .filter(x => x.race)
            .sort((x, y) => byDate(x.race, y.race)),
          up = ahead.filter(x => Rules.crewShut(x.race) > now());
        return html`
          <article class="entry">
            <header>
              <div><h3>${boat.boat} <span class="sub">${boat.sail}</span></h3><p>Owner ${boat.skipper}</p></div>
              ${btn('crewleave', 'Leave this crew', { id: boat.id }, 'text')}
            </header>
            ${
              up.length
                ? html`
                  <ul class="log">
                    ${up.map(
                      trip => html`
                        <li>
                          <b>${link('race-' + trip.race.id, raceName(trip.race))}</b> ${Rules.fDay(trip.race.date)}. You are on the crew list
                          ${trip.pic ? html`, as <b>Person In Charge</b>` : ''}. ${btn(
                            'crewoff',
                            'I am not sailing',
                            { id: boat.id, eid: trip.eid },
                            'text',
                          )}
                        </li>
                      `,
                    )}
                  </ul>
                `
                : html`<p>You are not on a crew list for a race ahead. The owner chooses who sails in each race.</p>`
            }
          </article>
        `;
      })}
    `;
  };
  // Button action "crewjoin" (data-act="crewjoin").
  ACT.crewjoin = data =>
    told(async () => {
      await act({ do: 'join', ...(data.id ? { id: data.id } : { token: token() }) }, 'You have joined the crew');
      if (!data.id) {
        localStorage.removeItem(KEY);
        asked = null;
      }
      render();
      if (!mine.ready) openDlg('profile');
    });
  // Button action "crewnot" (data-act="crewnot").
  ACT.crewnot = () => {
    localStorage.removeItem(KEY);
    asked = null;
    render();
  };
  // Button action "crewleave" (data-act="crewleave").
  ACT.crewleave = (data, element) =>
    twice(element, 'Press again to leave') && told(() => act({ do: 'leave', id: data.id }, 'You have left the crew'));
  // Button action "crewoff" (data-act="crewoff").
  ACT.crewoff = (data, element) =>
    twice(element, 'Press again to come off the list') &&
    told(() => act({ do: 'off', id: data.id, eid: data.eid }, 'You are off the list. Tell the owner too.'));

  /* ---------- the owner ---------- */
  DLG.crew = args => {
    const boat = State.mine.boats[args.bid],
      crew = mine.boats[args.bid] || [];
    return {
      title: `Crew of ${boat.name}`,
      body: html`
        <p>
          Everyone who may sail with you this season. Each person has their own account and looks after their own contact details. You see their name, whether the details are complete, and any PLB or AIS MOB device they have listed.
        </p>
        ${
          args.link &&
          html`
            <div class="notes">
              <p>
                <b>
                  ${args.mailed ? `An invitation has been emailed to ${args.who}.` : `Send this link to ${args.who}.`}
                </b> It works once, for 60 days.
              </p>
              <div class="lead">
                <input id="d-invlink" aria-label="Invitation link" readonly value="${args.link}">
                ${btn('crewcopy', 'Copy')}
              </div>
            </div>
          `
        }
        ${
          crew.length
            ? html`
              <ul class="crew">
                ${crew.map(
                  person => html`
                    <li>
                      <span>
                        <b>${person.name}</b> ${
                          person.joined
                            ? person.ready
                              ? chip('ok', 'Details complete')
                              : chip('warn', 'Details missing')
                            : chip('', person.expired ? 'Invitation ran out' : 'Invited, not joined yet')
                        }
                        ${PLUG.crewDevices?.(person)}
                      </span>
                      <span>
                        ${
                          !person.joined &&
                          btn('crewlink', 'New link', { id: person.id, bid: args.bid, who: person.name }, 'text')
                        } ${btn('crewdrop', 'Remove', { id: person.id, bid: args.bid }, 'text bad')}
                      </span>
                    </li>
                  `,
                )}
              </ul>
            `
            : html`<p class="none">No crew yet.</p>`
        }
        <h3>Invite someone</h3>
        <div class="grid">
          ${field('cname', 'Name', '')}
          ${field('cemail', 'Email', '', { type: 'email', hint: 'Leave empty to send the link yourself' })}
        </div>
        ${btn('crewinvite', 'Invite', { bid: args.bid }, 'primary')}
      `,
    };
  };
  const say = work => {
    $('#dlg-err').textContent = work.text || why(work);
  };
  // Button action "crewinvite" (data-act="crewinvite").
  ACT.crewinvite = async (data, element) => {
    const who = $('#d-cname').value.trim(),
      email = $('#d-cemail').value.trim();
    element.disabled = true;
    $('#dlg-err').textContent = '';
    try {
      const reply = await act({ do: 'invite', bid: data.bid, name: who, email });
      openDlg('crew', { bid: data.bid, link: reply.link, mailed: reply.mailed, who });
    } catch (error) {
      say(error);
      element.disabled = false;
    }
  };
  // Button action "crewlink" (data-act="crewlink").
  ACT.crewlink = async data => {
    try {
      const reply = await act({ do: 'link', id: data.id });
      openDlg('crew', { bid: data.bid, link: reply.link, who: data.who });
      $('#d-invlink').scrollIntoView({ block: 'nearest' });
    } catch (error) {
      say(error);
    }
  };
  // Button action "crewcopy" (data-act="crewcopy").
  ACT.crewcopy = async () => {
    const input = $('#d-invlink');
    input.select();
    try {
      await navigator.clipboard.writeText(input.value);
      toast('Link copied');
    } catch {
      document.execCommand('copy') ? toast('Link copied') : toast('Copy the selected link');
    }
  };
  // Button action "crewdrop" (data-act="crewdrop").
  ACT.crewdrop = async (data, element) => {
    if (!twice(element, 'Press again to remove')) return;
    try {
      await act({ do: 'leave', id: data.id });
      openDlg('crew', { bid: data.bid });
    } catch (error) {
      say(error);
    }
  };

  const pick = (all, on, waiting = [], pic = '', two = false) =>
    html`
      ${check('two', html`<b>Sailing double-handed</b> in this race: two people aboard`, two)}
      <fieldset>
        <legend>Who is sailing</legend>
        ${all.map(person =>
          check(
            'who',
            html`
              <b>${person.name}</b>
              ${person.id === 'me' && person.me ? ' (you)' : ''} ${
                person.ready === false && chip('warn', 'Details missing')
              }
            `,
            on.includes(person.id),
            person.id,
          ),
        )}
      </fieldset>
      ${field(
        'pic',
        'Person In Charge',
        all.some(person => person.id === pic) ? pic : all.some(person => person.id === 'me') ? 'me' : all[0]?.id,
        {
          options: all.map(person => [person.id, person.name + (person.id === 'me' && person.me ? ' (you)' : '')]),
          wide: 1,
          hint: 'The one person responsible for the boat and crew in this race. Usually the owner. They must be on the list above, and can sign the declaration, say whether the boat will start, and declare the finish from their own account.',
        },
      )}
      ${
        waiting.length > 0 &&
        html`<p class="sub">Invited but not joined, so they cannot be chosen yet: ${people(waiting)}.</p>`
      }
    `;
  // Dialog "crewlist": returns its title, body and what Save does.
  DLG.crewlist = args => {
    const entry = State.mine.entries[args.eid],
      race = site().races.find(x => x.id === entry.raceId),
      boat = State.mine.boats[entry.bid],
      crewList = mine.lists[args.eid],
      crew = mine.boats[entry.bid] || [],
      dueAt = due(race),
      time = now();
    const all = [
        { id: 'me', me: 1, name: State.mine.profile?.name || 'You', ready: mine.ready },
        ...crew.filter(person => person.joined),
      ],
      on = crewList ? crewList.people.map(person => person.id) : ['me'];
    if (time >= Rules.crewShut(race))
      return {
        title: 'Crew list',
        body: html`
          <p>
            ${raceName(race)} has started, so only the race office can change this list. Contact them now if it is wrong.
          </p>
          ${
            crewList
              ? html`
                <ul class="log">
                  ${crewList.people.map(
                    person => html`<li>${person.name}${person.id === crewList.pic && ' (Person In Charge)'}</li>`,
                  )}
                </ul>
              `
              : html`<p>No list was confirmed.</p>`
          }
        `,
      };
    return {
      title: 'Crew list',
      cta: 'Confirm crew list',
      extra: btn('open', 'Invite crew', { dialog: 'crew', bid: entry.bid }),
      body: html`
        <p><b>${boat.name}</b>, ${raceName(race)}, ${Rules.fFull(race.date)}.</p>
        <p>
          ${dueAt ? `Due by ${Rules.fDT(dueAt)}. ` : ''}You can change it until the start, and the race office sees each change.
        </p>
        ${
          dueAt &&
          Rules.toMs(dueAt) <= time &&
          html`
            <p class="note">
              The deadline has passed. You can still confirm or change the list, and it will be marked as late.
            </p>
          `
        }
        ${pick(
          all,
          on,
          crew.filter(person => !person.joined),
          crewList?.pic,
          crewList?.two,
        )}
        ${check('agree', 'These are all the people who will be aboard.')}
      `,
      save: async (values, formData) => {
        if (!values.agree) return 'Tick to say that these are all the people who will be aboard.';
        try {
          if (values.two && formData.getAll('who').length > 2)
            return 'A boat sailing double-handed has two people aboard. Untick it, or choose the two who are sailing.';
          if (!formData.getAll('who').includes(values.pic))
            return 'The Person In Charge has to be one of the people sailing.';
          await act(
            { do: 'list', eid: args.eid, people: formData.getAll('who'), pic: values.pic, two: !!values.two },
            'Crew list confirmed',
          );
        } catch (error) {
          return error.text || why(error);
        }
      },
    };
  };

  /* ---------- the race office ---------- */
  const detailsOf = uid => get('portal', uid)?.profile;
  const listOf = entry => {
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
  // Hook "officeTwo": the pages call it if it is there.
  PLUG.officeTwo = entry => !!listOf(entry)?.two;
  // Hook "officePic": the pages call it if it is there.
  PLUG.officePic = entry => {
    const crewList = listOf(entry);
    if (!entry.portal) return '';
    const uid = crewList?.pic || entry.portal.uid;
    return detailsOf(uid)?.name || crewList?.people.find(person => person.uid === uid)?.name || '';
  };
  const wasLate = (crewList, race) => {
    const ms = Rules.toMs(due(race));
    return crewList && crewList.at > ms;
  };
  // Hook "officeNeed": the pages call it if it is there.
  PLUG.officeNeed = (entry, race) =>
    off(race) ? null : entry.portal ? listState(listOf(entry), race, now()) : ['', 'Not collected here'];
  // Hook "todo": the pages call it if it is there.
  PLUG.todo = season =>
    aRaces(season.id)
      .filter(
        race => race.status !== 'cancelled' && Rules.toMs(due(race)) <= now() && now() < Rules.start(race) + 864e5,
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
  // Hook "seasonForm": the pages call it if it is there.
  PLUG.seasonForm = season => {
    const crew = season.crew || Rules.CREW_DUE;
    return html`
      <h3>Crew lists</h3>
      <p class="sub">Owners also say by this time whether they will start.</p>
      <div class="grid">
        ${field('crewDay', 'Due', crew.off ? 'off' : crew.day, {
          options: [
            ...[1, 2, 3, 4, 5, 6, 0].map(weekday => [weekday, DAYS[weekday] + ' before the race']),
            ['off', 'Not collected here'],
          ],
        })}
        ${field('crewTime', 'Time', crew.time || Rules.CREW_DUE.time, { type: 'time' })}
      </div>
    `;
  };
  // Hook "seasonSave": the pages call it if it is there.
  PLUG.seasonSave = values => ({
    crew:
      values.crewDay === 'off' ? { off: true } : { day: +values.crewDay, time: values.crewTime || Rules.CREW_DUE.time },
  });
  // Hook "raceForm": the pages call it if it is there.
  PLUG.raceForm = (race, season) =>
    !season.crew?.off &&
    field('crewBy', 'Crew lists due', race.crewBy, {
      type: 'datetime-local',
      hint: race.crewBy || !race.date ? '' : `Season default: ${Rules.fDT(Rules.crewBy(season, race))}`,
    });
  entryCols.splice(-2, 0, [
    'crew',
    'Crew list',
    entry => {
      const crew = Admin.need(entry).crew;
      return crew && chip(...crew);
    },
  ]);

  DESK.splice(4, 0, ['crew', 'Crew lists']);
  // Page #admin-crew.
  VIEW['admin-crew'] = () => {
    const season = currentSeason();
    if (!season) return desk('Crew lists', noSeason());
    if (season.crew?.off)
      return desk(
        'Crew lists',
        html`<p class="none">Crew lists are not collected here for ${season.name}. To change that, edit the season.</p>`,
      );
    const races = aRaces(season.id),
      race =
        races.find(x => x.id === State.filters.crace) ||
        races.find(x => x.status !== 'cancelled' && Rules.start(x) + 1728e5 > now()) ||
        races.at(-1);
    if (!race) return desk('Crew lists', html`<p class="none">${season.name} has no races yet.</p>`);
    State.filters.crace = race.id;
    const entries = Admin.entries(entry => entry.raceId === race.id)
        .filter(Rules.active)
        .map(entry => ({ ...entry, crewList: listOf(entry) })),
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
          Lists for ${raceName(race)} are due by ${Rules.fDT(due(race))}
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
          [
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
                html`
                  ${chip(...PLUG.officeNeed(entry, race))}
                  ${entry.crewList?.two && html` ${chip('', 'Double-handed')}`}
                `,
            ],
            [
              'w',
              'Aboard',
              entry =>
                entry.crewList
                  ? people(entry.crewList.people)
                  : entry.portal
                    ? ''
                    : 'Entered by the race office. Collect the crew details from the owner.',
            ],
            [
              'at',
              'Last change',
              entry =>
                entry.crewList
                  ? html`
                    ${Rules.fDT(entry.crewList.at)} ${
                      wasLate(entry.crewList, race) && chip('warn', 'After the deadline')
                    }
                  `
                  : '',
              entry => entry.crewList?.at || 0,
            ],
          ],
          rows,
          entries.length ? 'No boat matches.' : 'No boats have entered this race yet.',
        )}
      `,
      entries.some(entry => entry.crewList) && link('admin-crewsheet-' + race.id, 'Emergency sheets', 'cta'),
    );
  };
  // Dialog "crewoffice": returns its title, body and what Save does.
  DLG.crewoffice = args => {
    const entry = Admin.full(get('entries', args.id)),
      race = get('races', entry.raceId),
      crewList = listOf(entry);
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
          }
        </p>
        ${
          crewList &&
          html`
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
          `
        }
        <h3>Change the list for the owner</h3>
        <p>Only people in this boat's crew can be chosen.</p>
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
      after: async () => {
        try {
          const crew = await Host.api(
              'crewof&' +
                new URLSearchParams({ owner: entry.portal.uid, bid: entry.portal.eid.slice(entry.raceId.length + 2) }),
            ),
            on = (crewList?.people || []).map(person => person.uid),
            box = $('#d-who');
          if (box)
            box.innerHTML = esc(
              pick(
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
          say(error);
        }
      },
      save: async (values, formData) => {
        try {
          await act(
            {
              do: 'list',
              owner: entry.portal.uid,
              eid: entry.portal.eid,
              people: formData.getAll('who'),
              pic: formData.get('pic') || '',
              two: !!formData.get('two'),
            },
            'Crew list saved',
          );
        } catch (error) {
          return error.text || why(error);
        }
      },
    };
  };

  // Page #admin-crewsheet.
  VIEW['admin-crewsheet'] = () => {
    if (!State.admin) return VIEW['admin-crew']();
    const one = get('entries', State.arg),
      race = get('races', one ? one.raceId : State.arg);
    if (!race) return desk('Emergency sheets', html`<p class="none">That race is not on file.</p>`);
    const entries = Admin.entries(entry => entry.raceId === race.id && (!one || entry.id === one.id))
      .filter(Rules.active)
      .sort((x, y) => boatName(x.boatId).localeCompare(boatName(y.boatId)));
    const missing = html`<i>missing</i>`,
      born = value =>
        new Date(value).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        });
    return html`
      <section class="wrap sec sheets">
        <div class="top noprint">
          <h1>Emergency sheets</h1>
          <div class="tools">${link('admin-crew', 'Back to crew lists')}${btn('print', 'Print', {}, 'primary')}</div>
        </div>
        <p class="noprint">Personal contact details. Print only what you need and destroy it after the race.</p>
        ${entries.map(entry => {
          const boat = get('boats', entry.boatId) || {},
            crewList = listOf(entry),
            owner = skipperOf(entry),
            state = PLUG.officeNeed(entry, race) || ['', 'Not collected here'];
          return html`
            <article class="sheet">
              <h2>${boat.name} <span>${boat.sail}</span></h2>
              <p>
                ${raceName(race)}, ${Rules.fFull(race.date)}. Owner ${owner.name}
                ${owner.mobile ? `, ${owner.mobile}` : ''}.
              </p>
              <p>
                ${[
                  boat.design,
                  boat.colour && 'hull ' + boat.colour,
                  boat.callsign && 'call sign ' + boat.callsign,
                  boat.mmsi && 'MMSI ' + boat.mmsi,
                ]
                  .filter(Boolean)
                  .join(', ')}
              </p>
              <p>
                <b>Crew list: ${state[1]}</b>
                ${crewList?.two ? ', sailing double-handed' : ''}
                ${crewList ? `, last changed ${Rules.fDT(crewList.at)}` : ''}
              </p>
              ${
                crewList &&
                html`
                  <div class="scroll" id="sh-${entry.id}">
                    <table class="stack">
                      <thead>
                        <tr>
                          ${[
                            'Name',
                            'Mobile',
                            'Date of birth, if under 25',
                            'Shore contact',
                            'Shore contact phone',
                          ].map(heading => html`<th scope="col">${heading}</th>`)}
                        </tr>
                      </thead>
                      <tbody>
                        ${crewList.people.map(
                          ({ name, details: person, uid }) => html`
                            <tr>
                              <td data-label="Name">
                                <b>${person?.name || name}</b>
                                ${uid === (crewList.pic || entry.portal?.uid) && html`<br>Person In Charge`}
                              </td>
                              <td data-label="Mobile">${person?.mobile || missing}</td>
                              <td data-label="Date of birth, if under 25">
                                ${
                                  person?.age === 'under'
                                    ? person.dob
                                      ? born(person.dob)
                                      : missing
                                    : person?.age
                                      ? ''
                                      : missing
                                }
                              </td>
                              <td data-label="Shore contact">
                                ${person?.shoreName || missing}
                                ${person?.shoreRel ? `, ${person.shoreRel.toLowerCase()}` : ''}
                              </td>
                              <td data-label="Shore contact phone">
                                ${person?.shorePhone || missing}
                                ${person?.shoreEmail ? html`<br>${person.shoreEmail}` : ''}
                              </td>
                            </tr>
                          `,
                        )}
                      </tbody>
                    </table>
                  </div>
                `
              }
            </article>
          `;
        })}
        ${!entries.length && html`<p class="none">No boats have entered this race yet.</p>`}
        <p class="sub">Printed from the ISORA Race Desk, ${Rules.fDT(now())}.</p>
      </section>
    `;
  };
  // Button action "print" (data-act="print").
  ACT.print = () => print();
  // Button action "crewsheet" (data-act="crewsheet").
  ACT.crewsheet = data => {
    $('#dlg').close();
    location.hash = '#admin-crewsheet-' + data.id;
  };
}
