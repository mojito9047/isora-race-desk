/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Crew: joining a boat's crew, and the crew list for each race. It needs the server, because every crew member has
// an account and keeps their own contact details.
//
// How it fits together:
// - The owner may name one person of a boat's crew as its crew manager, who then does for the owner what this file
//   lets an owner do. The dialogs are the same, with args.owner saying whose boat it is. See host/manager.js.
// - An owner invites somebody to a boat's crew (dialog "crew"). That makes a link, and an email if there is an
//   address. Whoever opens the link signs in or registers and accepts.
// - For each race the owner ticks who is sailing and names the Person In Charge (dialog "crewlist"). That is saved
//   as crewlists/<owner's account>~<entry id>.
// - The race office sees all lists, can change one, and prints emergency sheets (pages admin-crew and
//   admin-crewsheet).
// The server (host/inc/crew.php) decides who may do what; everything here goes to it through act().
//
// What the server sends a signed-in person is kept in `crewData`:
// - ready: whether their own details are complete;
// - boats: the crew of each of their boats, by the owner's boat id. A person is { id, name, joined, ready, expired,
//   plb, mob, manager };
// - lists: the crew list of each of their entries, by entry id: { people, confirmed, off, pic, two, at }. off has the
//   names of those who came off since it was last confirmed. In these lists the owner's own id is 'me';
// - drafts: the drafts of crew lists, by entry id: { people, pic, two, off, told, at }. told is how many of the people
//   were emailed about it (host/inc/crewdraft.php);
// - aboard: the boats they sail on as crew, with the races they are listed for. A race with draft is one for which they
//   were emailed that they are down to sail, on a list that is not confirmed;
// - invites: invitations waiting for their answer.
// The race office reads the lists as saved, from State.all.crewlists, where people are named by account id (uid).
//
// `openedInvite` is the invitation whose link was just opened. The link's secret is kept in the browser (KEY) until it is
// accepted, because registering leads through other pages in between. `joinedBoat` is the boat whose crew they have just
// joined, so that My entries says so until the page is opened afresh.
{
  const KEY = 'rd-invite';
  const NONE = { ready: true, boats: {}, lists: {}, drafts: {}, aboard: [], invites: [] };
  let crewData = NONE,
    openedInvite = null,
    joinedBoat = '';
  State.all.crewlists = new Map();
  // Names in one line.
  const people = (persons, sep = ', ') => persons.map(person => person.name).join(sep);
  // The server's part for this file has arrived (see Host.part in host/sync.js).
  Host.part('crew', update => {
    crewData = { ...NONE, ...update };
    changed();
  });
  // Asks the server to do something with crews: body.do says what (see crewDo in host/inc/crew.php). said is shown
  // when it is done.
  const act = async (body, said) => {
    const reply = await Host.api('crew', body);
    if (said) toast(said);
    return reply;
  };
  // Runs an action and shows the server's own words if it refuses.
  const told = async work => {
    try {
      return await work();
    } catch (error) {
      toast(error.text || why(error), true);
    }
  };
  const token = () => localStorage.getItem(KEY) || '';
  // Forgets the invitation whose link was opened.
  const forgetInvite = () => {
    localStorage.removeItem(KEY);
    openedInvite = null;
  };

  // Runs once, before the first drawing. If the person came with an invitation, find out whose it is, and ask a
  // visitor to register or sign in first. sign(mode, note) shows the sign-in page with a note. The race office also
  // starts listening to all crew lists.
  Host.start = async sign => {
    if (token()) {
      try {
        openedInvite = await Host.api('invited', { token: token() });
      } catch (error) {
        if (error.code === 'link') {
          localStorage.removeItem(KEY);
          if (Host.me().id) setTimeout(() => toast(error.text, true), 900);
          else sign('login', error.text);
        }
      }
      if (openedInvite && !Host.me().id)
        sign(
          'register',
          `${openedInvite.skipper} has invited you to join the crew of ${openedInvite.boat}. Create an account, or sign in if you have one, then accept.`,
        );
    }
    // The race office also gets every crew list.
    if (Host.me().role === 'admin')
      claude.use('db').then(db =>
        db.collection('crewlists').onSnapshot(snapshot => {
          State.all.crewlists = new Map(snapshot.docs.map(doc => [doc.id, { ...doc.data(), id: doc.id }]));
          changed();
        }),
      );
  };

  // ---------- The person's own side ----------
  const seasonOf = race => pubSeasons().find(season => season.id === race.seasonId) || get('seasons', race.seasonId);
  // When a race's crew list is due, and whether its season collects crew lists at all.
  const due = race => Rules.crewBy(seasonOf(race), race);
  const off = race => !!seasonOf(race)?.crew?.off;
  // The race office's pages ask when a race's crew lists are due, and whether this file is there at all.
  PLUG.crewDue = due;
  // Adds "Crew lists due" to a race's deadlines.
  PLUG.steps = race => (due(race) ? [['Crew lists due', due(race)]] : []);
  // Added to the privacy line under "Your details".
  PLUG.privacy =
    ' If you sail as crew, the owner, and the crew manager if the owner has named one, see your name, whether your details are complete, and any PLB or AIS MOB number you give. Nothing else.';
  // The age fields in "Your details".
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
  // "Your details" with the age checked: a date of birth is needed under 25, and is not kept for anyone else. args.joined
  // is the boat whose crew they have just joined, when that is why the dialog opened.
  DLG.profile = args => {
    const dialog = profile(args),
      save = dialog.save;
    return {
      ...dialog,
      body: html`
        ${
          args.joined &&
          html`
            <p class="note ok">
              <b>You are in the crew of ${args.joined}.</b> Now add your own details, which every crew member needs.
            </p>
          `
        }
        ${dialog.body}
      `,
      save: async values => {
        if (values.age === 'under' && !values.dob) return 'Give your date of birth.';
        if (values.age === 'over') values.dob = '';
        await save(values);
      },
    };
  };
  // Whether this person is here as crew, so that My entries does not ask them for a boat.
  PLUG.crewOnly = () => crewData.aboard.length || crewData.invites.length || !!openedInvite;

  // The words for people who dropped out of a list or draft, or nothing.
  const offWords = off => (off?.length ? `: ${off.join(', ')} off the list` : '');
  // How things stand while a draft waits to be confirmed. A list that was confirmed before counts until then.
  const draftState = (crewList, draft, late) =>
    crewList?.confirmed
      ? ['warn', `Confirmed, changes in draft${offWords(draft.off)}`]
      : [late ? 'bad' : 'warn', `${late ? 'Overdue, draft' : 'Draft'} not confirmed${offWords(draft.off)}`];
  // How a crew list stands, as [colour, words]. crewList is null when there is none; each of its people has ready.
  // A confirmed list is still amber while somebody's details are missing. The server takes the confirmation away
  // when somebody comes off the list, and then it has to be confirmed again. crewList.off names those who did. draft is
  // the draft that waits to be confirmed, for the owner and the crew manager: the race office does not get it.
  const listState = (crewList, race, time, draft) => {
    const shut = time >= Rules.crewShut(race);
    if (draft && !shut) return draftState(crewList, draft, Rules.toMs(due(race)) <= time);
    if (crewList?.confirmed)
      return crewList.people.every(person => person.ready) ? ['ok', 'Confirmed'] : ['warn', 'Some details missing'];
    if (shut) return ['bad', 'Not confirmed'];
    return crewList
      ? ['bad', `Changed, confirm again${offWords(crewList.off)}`]
      : Rules.toMs(due(race)) <= time
        ? ['bad', 'Overdue']
        : ['warn', 'Not confirmed'];
  };
  // The crew list line in what an entry still needs.
  PLUG.need = (entry, race) => PLUG.crewNeed(crewData.lists[entry.id], race, crewData.drafts[entry.id]);
  // The same for any crew list. Nothing when the season does not collect them.
  PLUG.crewNeed = (crewList, race, draft) => {
    if (off(race)) return [];
    const [colour, words] = listState(crewList, race, now(), draft);
    return [['Crew list', [colour, (draft || crewList)?.two ? words + ', double-handed' : words], due(race)]];
  };
  // The "Crew list" button on an entry.
  PLUG.act = entry => !off(entry.race) && btn('open', 'Crew list', { dialog: 'crewlist', eid: entry.id });
  // The "Crew" button on one of my boats, and who its crew manager is.
  PLUG.boat = boat => {
    const manager = crewData.boats[boat.id]?.find(person => person.manager);
    return html`
      ${btn('open', 'Crew', { dialog: 'crew', bid: boat.id })}
      ${manager && html`<span class="sub">Crew manager: ${manager.name}</span>`}
    `;
  };
  // The Person In Charge's name on one of my entries. pic is a person's id on that list, or 'me'.
  PLUG.picName = eid => {
    const crewList = crewData.lists[eid];
    return crewList?.people.find(person => person.id === crewList.pic)?.name;
  };
  // The same, but only when it is somebody other than the owner.
  PLUG.picOther = eid => {
    const crewList = crewData.lists[eid];
    return crewList?.pic && crewList.pic !== 'me'
      ? crewList.people.find(person => person.id === crewList.pic)?.name
      : '';
  };
  // "Sailing as crew" on My entries: invitations to answer, and the boats this person sails on with their races
  // ahead. An invitation from a link that was just opened is accepted with the link's token, one found by the
  // person's email address by its id.
  PLUG.mine = () => {
    const inv = [
        ...(openedInvite && !crewData.invites.some(invitation => invitation.id === openedInvite.id)
          ? [{ ...openedInvite, token: 1 }]
          : []),
        ...crewData.invites,
      ],
      races = site().races;
    if (!inv.length && !crewData.aboard.length) return '';
    return html`
      <h2>Sailing as crew</h2>
      ${
        joinedBoat &&
        html`
          <p class="note ok" role="status">
            <b>You are in the crew of ${joinedBoat}.</b> There is nothing more to accept.
          </p>
        `
      }
      ${
        !crewData.ready &&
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
              ${btn(
                'crewjoin',
                'Join the crew',
                { boat: invitation.boat, ...(invitation.token ? {} : { id: invitation.id }) },
                'primary',
              )}
              ${invitation.token && btn('crewnot', 'This is not for me')}
            </footer>
          </article>
        `,
      )}
      ${crewData.aboard.map(boat => {
        const ahead = boat.races
            .map(x => ({ ...x, race: races.find(race => race.id === x.raceId) }))
            .filter(x => x.race)
            .sort((x, y) => byDate(x.race, y.race)),
          up = ahead.filter(x => Rules.crewShut(x.race) > now());
        return html`
          <article class="entry">
            <header>
              <div>
                <h3>${boat.boat} <span class="sub">${boat.sail}</span></h3>
                <p>Owner ${boat.skipper}${boat.manager && `, crew manager ${boat.manager}`}</p>
              </div>
              ${btn('crewleave', 'Leave this crew', { id: boat.id }, 'text')}
            </header>
            ${
              up.length
                ? html`
                  <ul class="log">
                    ${up.map(
                      trip => html`
                        <li>
                          <b>${link('race-' + trip.race.id, raceName(trip.race))}</b> ${Rules.fDay(trip.race.date)}. ${
                            trip.draft ? 'You are down to sail' : 'You are on the crew list'
                          }
                          ${trip.pic ? html`, as <b>Person In Charge</b>` : ''}
                          ${trip.draft && ', but the crew list is not confirmed yet'}. ${btn(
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
                : html`
                  <p>
                    You are not on a crew list for a race ahead. The owner or crew manager chooses who sails in each race.
                  </p>
                `
            }
          </article>
        `;
      })}
    `;
  };
  // Accepts an invitation, then asks for the person's own details if they are not complete. When the link of an invitation
  // to their own email address was opened, the page has it twice: as the opened one and among crewData.invites. So
  // accepting it by its id has to forget the opened one too.
  ACT.crewjoin = data =>
    told(async () => {
      await act({ do: 'join', ...(data.id ? { id: data.id } : { token: token() }) });
      if (!data.id || data.id === openedInvite?.id) forgetInvite();
      joinedBoat = data.boat;
      render();
      if (!crewData.ready) openDlg('profile', { joined: joinedBoat });
    });
  // The link was meant for somebody else: forget it here. The link itself still works.
  ACT.crewnot = () => {
    forgetInvite();
    render();
    toast('Invitation put away. The link still works for the person it was meant for.');
  };
  // Leaves a boat's crew, or comes off a list. said is followed by whether the owner knows: the server emails them if the
  // site can send email.
  const dropOut = (body, said) =>
    told(async () => {
      const reply = await act(body);
      toast(`${said} ${reply.told ? 'The owner has been emailed.' : 'Tell the owner too.'}`);
    });
  // Leaves a boat's crew.
  ACT.crewleave = (data, element) => {
    if (!twice(element, 'Press again to leave')) return;
    joinedBoat = '';
    dropOut({ do: 'leave', id: data.id }, 'You have left the crew.');
  };
  // Comes off the list for one race. The list then has to be confirmed again.
  ACT.crewoff = (data, element) =>
    twice(element, 'Press again to come off the list') &&
    dropOut({ do: 'off', id: data.id, eid: data.eid }, 'You are off the list.');

  // ---------- The owner's side ----------
  // Whose boat the server should look at: the owner's account when a crew manager asks, nothing when the owner does.
  const whose = args => (args.owner ? { owner: args.owner } : {});
  // The boat's name and crew for the dialogs below. For a crew manager they come from host/manager.js.
  const crewOf = args => {
    if (!args.owner) return { boat: State.mine.boats[args.bid].name, crew: crewData.boats[args.bid] || [] };
    return PLUG.managedBoat(args.owner, args.bid);
  };
  // The buttons beside one person of the crew. Only the owner names the crew manager. A crew manager is not offered
  // to remove themselves here: "Stop managing" and "Leave this crew" are on My entries.
  const personButtons = (person, args) => {
    const to = { id: person.id, bid: args.bid, ...whose(args) };
    if (args.owner && person.manager) return '';
    return html`
      ${!person.joined && btn('crewlink', 'New link', { ...to, who: person.name })}
      ${
        !args.owner &&
        person.joined &&
        (person.manager
          ? btn('nomanager', 'End crew manager', to)
          : btn('open', 'Make crew manager', { ...to, dialog: 'crewmanager' }))
      }
      ${btn('crewdrop', 'Remove', to, 'bad')}
    `;
  };
  // A boat's crew: who is in it, and inviting more. After an invitation the dialog opens again with args.link, the
  // link to send, and args.mailed when an email has gone too.
  DLG.crew = args => {
    const { boat, crew } = crewOf(args);
    return {
      title: `Crew of ${boat}`,
      body: html`
        <p>
          Everyone who may sail on this boat this season. Each person has their own account and looks after their own contact details. You see their name, whether the details are complete, and any PLB or AIS MOB device they have listed.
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
                        ${person.manager && chip('', 'Crew manager')}
                        ${PLUG.crewDevices?.(person)}
                      </span>
                      <span class="buttons">${personButtons(person, args)}</span>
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
        ${btn('crewinvite', 'Invite', { bid: args.bid, ...whose(args) }, 'primary')}
      `,
    };
  };
  // Shows an error in the dialog that is open.
  const say = error => {
    $('#dlg-err').textContent = error.text || why(error);
  };
  // Invites somebody by the name and email in the dialog.
  ACT.crewinvite = async (data, element) => {
    const who = $('#d-cname').value.trim(),
      email = $('#d-cemail').value.trim();
    element.disabled = true;
    $('#dlg-err').textContent = '';
    try {
      const reply = await act({ do: 'invite', ...whose(data), bid: data.bid, name: who, email });
      openDlg('crew', { ...whose(data), bid: data.bid, link: reply.link, mailed: reply.mailed, who });
    } catch (error) {
      say(error);
      element.disabled = false;
    }
  };
  // Makes a new link for somebody who has not joined yet. The old link stops working.
  ACT.crewlink = async data => {
    try {
      const reply = await act({ do: 'link', id: data.id });
      openDlg('crew', { ...whose(data), bid: data.bid, link: reply.link, who: data.who });
      $('#d-invlink').scrollIntoView({ block: 'nearest' });
    } catch (error) {
      say(error);
    }
  };
  // Copies the invitation link. The second way is for browsers that do not let a page use the clipboard.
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
  // Takes somebody out of the boat's crew.
  ACT.crewdrop = async (data, element) => {
    if (!twice(element, 'Press again to remove')) return;
    try {
      await act({ do: 'leave', id: data.id });
      openDlg('crew', { ...whose(data), bid: data.bid });
    } catch (error) {
      say(error);
    }
  };
  // Says what a crew manager may do, before the owner makes somebody one. They take the place of the one before, if there
  // is one.
  DLG.crewmanager = args => {
    const { boat, crew } = crewOf(args),
      chosen = crew.find(person => person.id === args.id),
      before = crew.find(person => person.manager);
    return {
      title: `Make ${chosen.name} crew manager?`,
      cta: 'Make crew manager',
      back: ['crew', { bid: args.bid }],
      body: html`
        <p>From their own account, ${chosen.name} can then do this for ${boat}:</p>
        <ul>
          <li>invite and remove crew;</li>
          <li>confirm crew lists and name the Person In Charge;</li>
          <li>choose the certificate, and say whether the boat will start;</li>
          <li><b>enter it in more races, for which you pay.</b></li>
        </ul>
        <p>
          They cannot change the boat's details or sign for you, and they do not see your contact details or payments. You can end it at any time.
        </p>
        ${before && html`<p>${before.name} is crew manager now, and will not be any more.</p>`}
      `,
      save: async () => {
        try {
          await act({ do: 'manager', id: args.id }, 'Crew manager named');
        } catch (error) {
          return error.text || why(error);
        }
      },
    };
  };
  // The owner takes it away. The person stays in the crew.
  ACT.nomanager = async (data, element) => {
    if (!twice(element, 'Press again to end it')) return;
    try {
      await act({ do: 'nomanager', bid: data.bid }, 'This boat has no crew manager now');
      openDlg('crew', { bid: data.bid });
    } catch (error) {
      say(error);
    }
  };

  // The form for a crew list, used by the owner and by the race office: who is sailing, who is in charge, and
  // double-handed.
  // - all: the people who can be chosen, on: the ids that are ticked;
  // - waiting: people invited who have not joined yet, named as a reminder;
  // - pic: the id of the Person In Charge, two: whether the boat sails double-handed.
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
          hint: 'The one person responsible for the boat and crew in this race. Usually the owner. They must be on the list above, and can sign the start declaration, say whether the boat will start, and declare the finish from their own account.',
        },
      )}
      ${
        waiting.length > 0 &&
        html`<p class="sub">Invited but not joined, so they cannot be chosen yet: ${people(waiting)}.</p>`
      }
    `;
  // What the crew list dialog needs, for the owner or their crew manager: the race and boat, the crew, the list so far,
  // the draft if there is one, and the owner as the first person to choose from.
  const listAsked = args => {
    if (args.owner) {
      const { raceId, crewList, draft, boat } = PLUG.managedEntry(args.owner, args.eid);
      return {
        raceId,
        crewList,
        draft,
        bid: boat.bid,
        boat: boat.boat,
        crew: boat.crew,
        owner: { id: 'me', name: `${boat.ownerName} (owner)`, ready: boat.ownerReady },
      };
    }
    const entry = State.mine.entries[args.eid];
    return {
      raceId: entry.raceId,
      crewList: crewData.lists[args.eid],
      draft: crewData.drafts[args.eid],
      bid: entry.bid,
      ...crewOf({ bid: entry.bid }),
      owner: { id: 'me', me: 1, name: State.mine.profile?.name || 'You', ready: crewData.ready },
    };
  };
  // The crew list for one race. The owner is on it to begin with. From the start of the race it can only be read,
  // because a change then has to go through the race office (Rules.crewShut). It opens with the draft if there is one, or
  // with args.picked, the choices to go back to from the dialog "crewdraft".
  DLG.crewlist = args => {
    const { raceId, bid, boat, crew, crewList, draft, owner } = listAsked(args),
      race = site().races.find(x => x.id === raceId),
      dueAt = due(race),
      time = now();
    const all = [owner, ...crew.filter(person => person.joined)],
      chosen = args.picked || draft || crewList,
      on = chosen ? chosen.people.map(person => person.id) : ['me'];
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
      extra: html`
        ${btn('open', 'Invite crew', { dialog: 'crew', bid, ...whose(args) })}
        ${btn('crewdraft', 'Save draft', { eid: args.eid, ...whose(args) })}
      `,
      body: html`
        <p><b>${boat}</b>, ${raceName(race)}, ${Rules.fFull(race.date)}.</p>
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
        ${
          draft &&
          html`
            <p class="note">
              This is the draft of ${Rules.fDT(draft.at)}. The race office does not see it until you confirm it.
              ${crewList && ' The list you confirmed before counts until then.'}
            </p>
          `
        }
        ${pick(
          all,
          on,
          crew.filter(person => !person.joined),
          chosen?.pic,
          chosen?.two,
        )}
        ${check('mail', 'Email the crew I have added or taken off.', true)}
        ${check('agree', 'These are all the people who will be aboard.')}
      `,
      save: async (values, formData) => {
        if (!values.agree) return 'Tick to say that these are all the people who will be aboard.';
        try {
          // The server checks these two again; here they only save a round trip.
          if (values.two && formData.getAll('who').length > 2)
            return 'A boat sailing double-handed has two people aboard. Untick it, or choose the two who are sailing.';
          if (!formData.getAll('who').includes(values.pic))
            return 'The Person In Charge has to be one of the people sailing.';
          const reply = await act({
            do: 'list',
            ...whose(args),
            eid: args.eid,
            people: formData.getAll('who'),
            pic: values.pic,
            two: !!values.two,
            mail: !!values.mail,
          });
          toast('Crew list confirmed.' + mailWords(reply), reply.missed);
        } catch (error) {
          return error.text || why(error);
        }
      },
    };
  };
  // What to add to a message about whom the server has emailed.
  const mailWords = ({ mailed, missed }) =>
    (mailed ? ` ${mailed} ${mailed === 1 ? 'person' : 'people'} emailed.` : '') +
    (missed ? ` ${missed} could not be emailed, so tell them yourself.` : '');
  // "Save draft" in the crew list dialog: takes the choices as they are to the dialog "crewdraft".
  ACT.crewdraft = data => {
    const formData = new FormData($('#dlg-form')),
      people = formData.getAll('who').map(id => ({ id }));
    if (!people.length) return ($('#dlg-err').textContent = 'Choose who is sailing.');
    const picked = { people, pic: formData.get('pic'), two: !!formData.get('two') };
    openDlg('crewdraft', { eid: data.eid, ...whose(data), picked });
  };
  // Saves a draft, and asks whether the crew should hear about it. args.picked has the choices: { people, pic, two }.
  DLG.crewdraft = args => {
    const { boat, raceId, crew, owner } = listAsked(args),
      ids = args.picked.people.map(person => person.id),
      names = people([owner, ...crew].filter(person => ids.includes(person.id)));
    return {
      title: 'Save as a draft?',
      cta: 'Save draft',
      back: ['crewlist', args],
      closes: true,
      body: html`
        <p><b>${boat}</b>, ${raceName(site().races.find(race => race.id === raceId))}: ${names}.</p>
        <p>A draft is not a confirmed crew list. The race office does not see it, so confirm it when you are sure.</p>
        ${check('mail', 'Email the crew now, to say that they are provisionally down to sail.', false)}
        <p class="sub">
          Only people who have not had this email yet get it, and anyone you have taken off since. They can then answer that they are not sailing. Without the email, your crew do not see the draft.
        </p>
      `,
      save: async values => {
        try {
          const reply = await act({
            do: 'draft',
            ...whose(args),
            eid: args.eid,
            people: ids,
            pic: args.picked.pic,
            two: args.picked.two,
            mail: !!values.mail,
          });
          toast('Draft saved.' + mailWords(reply), reply.missed);
        } catch (error) {
          return error.text || why(error);
        }
      },
    };
  };

  // ---------- The race office's side ----------
  // A person's own details, from the record only they can change.
  const detailsOf = uid => get('portal', uid)?.profile;
  // An entry's crew list with each person's details added. Nothing for an entry the race office made itself,
  // because no owner's account belongs to it.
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
  // Whether a boat sails double-handed in this race.
  PLUG.officeTwo = entry => !!listOf(entry)?.two;
  // The Person In Charge's name. The owner, unless the list names someone else.
  PLUG.officePic = entry => {
    const crewList = listOf(entry);
    if (!entry.portal) return '';
    const uid = crewList?.pic || entry.portal.uid;
    return detailsOf(uid)?.name || crewList?.people.find(person => person.uid === uid)?.name || '';
  };
  // Whether the last change to a list came after it was due.
  const wasLate = (crewList, race) => {
    const ms = Rules.toMs(due(race));
    return crewList && crewList.at > ms;
  };
  // The crew list's state in the race office's list of entries. null when the season does not collect them.
  PLUG.officeNeed = (entry, race) =>
    off(race) ? null : entry.portal ? listState(listOf(entry), race, now()) : ['', 'Not collected here'];
  // To do: races whose crew lists are overdue, until a day after the start.
  PLUG.todo = season =>
    seasonRaces(season.id)
      .filter(
        race => race.status !== 'cancelled' && Rules.toMs(due(race)) <= now() && now() < Rules.start(race) + Rules.DAY,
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
          crewCols(race),
          rows,
          entries.length ? 'No boat matches.' : 'No boats have entered this race yet.',
        )}
      `,
      entries.some(entry => entry.crewList) && link('admin-crewsheet-' + race.id, 'Emergency sheets', 'cta'),
    );
  };
  // One boat's crew list for the race office, who can change it for the owner. The people to choose from come from
  // the server after the dialog has opened.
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
          } ${PLUG.officeManager?.(entry) && html`Crew manager: <b>${PLUG.officeManager(entry)}</b>.`}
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
      // Asks the server who is in this boat's crew, and fills in the form when it has answered. entry.portal.eid
      // is the owner's own id for the entry, <race>__<bid>, so what follows the race's id is the owner's id for
      // the boat.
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

  // ---------- Emergency sheets ----------
  // One person's row on an emergency sheet. pic is the Person In Charge's account. What is missing is written out,
  // so that nobody takes a gap for "none".
  const emergencyRow = ({ name, details, uid }, pic) => {
    const missing = html`<i>missing</i>`;
    const bornOn = value =>
      new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    // the date of birth is asked for only from people under 25
    const born = !details?.age ? missing : details.age !== 'under' ? '' : details.dob ? bornOn(details.dob) : missing;
    return html`
      <tr>
        <td data-label="Name"><b>${details?.name || name}</b>${uid === pic && html`<br>Person In Charge`}</td>
        <td data-label="Mobile">${details?.mobile || missing}</td>
        <td data-label="Date of birth, if under 25">${born}</td>
        <td data-label="Shore contact">
          ${details?.shoreName || missing}
          ${details?.shoreRel ? `, ${details.shoreRel.toLowerCase()}` : ''}
        </td>
        <td data-label="Shore contact phone">
          ${details?.shorePhone || missing}
          ${details?.shoreEmail ? html`<br>${details.shoreEmail}` : ''}
        </td>
      </tr>
    `;
  };
  // One boat's emergency sheet: the boat, its owner and the crew's contacts.
  const emergencySheet = (entry, race) => {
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
                    ${['Name', 'Mobile', 'Date of birth, if under 25', 'Shore contact', 'Shore contact phone'].map(
                      heading => html`<th scope="col">${heading}</th>`,
                    )}
                  </tr>
                </thead>
                <tbody>${crewList.people.map(person => emergencyRow(person, crewList.pic || entry.portal?.uid))}</tbody>
              </table>
            </div>
          `
        }
      </article>
    `;
  };
  // Page #admin-crewsheet-<race id> or -<entry id>: the emergency sheets to print, for a whole race or for one
  // boat.
  VIEW['admin-crewsheet'] = () => {
    if (!State.admin) return VIEW['admin-crew']();
    const one = get('entries', State.arg),
      race = get('races', one ? one.raceId : State.arg);
    if (!race) return desk('Emergency sheets', html`<p class="none">That race is not on file.</p>`);
    const entries = Admin.entries(entry => entry.raceId === race.id && (!one || entry.id === one.id))
      .filter(Rules.active)
      .sort((x, y) => boatName(x.boatId).localeCompare(boatName(y.boatId)));
    return html`
      <section class="wrap sec sheets">
        <div class="top noprint">
          <h1>Emergency sheets</h1>
          <div class="tools">${link('admin-crew', 'Back to crew lists')}${btn('print', 'Print', {}, 'primary')}</div>
        </div>
        <p class="noprint">Personal contact details. Print only what you need and destroy it after the race.</p>
        ${entries.map(entry => emergencySheet(entry, race))}
        ${!entries.length && html`<p class="none">No boats have entered this race yet.</p>`}
        <p class="sub">Printed from the ISORA Race Desk, ${Rules.fDT(now())}.</p>
      </section>
    `;
  };
  // Prints the page.
  ACT.print = () => print();
  // Opens one boat's emergency sheet from its dialog.
  ACT.crewsheet = data => {
    $('#dlg').close();
    location.hash = '#admin-crewsheet-' + data.id;
  };
}
