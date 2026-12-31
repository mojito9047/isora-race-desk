/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Crew: joining a boat's crew, and the crew list for each race. It needs the server, because every crew member has
// an account and keeps their own contact details.
//
// How it fits together:
// - An owner invites somebody to a boat's crew. That makes a link, and an email if there is an address. Whoever opens
//   the link signs in or registers and accepts.
// - For each race the owner ticks who is sailing and names the Person In Charge. That is saved as
//   crewlists/<owner's account>~<entry id>.
// - The owner may name one person of a boat's crew as its crew manager, who then does for the owner what
//   host/crew-owner.js lets an owner do. The dialogs are the same, with args.owner saying whose boat it is. See
//   host/manager.js.
// - The race office sees all lists, can change one, and prints emergency sheets.
//
// The files, one for each part, in the order they load:
// - host/crew.js, this one: what the others share, kept in `Crew`, and the crew list's line and buttons on an entry;
// - host/crew-member.js: the crew member's side: accepting an invitation, "Sailing as crew", dropping out;
// - host/crew-owner.js: the owner's side: a boat's crew, its crew manager, and the crew list for a race;
// - host/crew-office.js: the race office's side: its page and dialog, its "To do" line, the deadline in the race
//   dialog and the column in the list of entries;
// - host/crew-sheets.js: the emergency sheets.
// The server (host/inc/crew.php) decides who may do what; everything here goes to it through Crew.act().
//
// What the server sends a signed-in person is kept in `Crew.mine`:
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
//
// The other files also use: names, act, attempt and say (working with the server and its answers); due, isOff and state
// (a race's crew list); form (choosing who sails); and listOf, from host/crew-office.js (a list with everybody's
// details).
const Crew = {
  mine: { ready: true, boats: {}, lists: {}, drafts: {}, aboard: [], invites: [] },
};
{
  const NONE = Crew.mine;
  // Names in one line.
  Crew.names = (persons, sep = ', ') => persons.map(person => person.name).join(sep);
  // The server's part for the crew files has arrived (see Host.part in host/sync.js).
  Host.part('crew', update => {
    Crew.mine = { ...NONE, ...update };
    changed();
  });
  // Asks the server to do something with crews: body.do says what (see crewDo in host/inc/crew.php). said is shown
  // when it is done.
  Crew.act = async (body, said) => {
    try {
      const reply = await Host.api('crew', body);
      if (said) toast(said);
      return reply;
    } catch (error) {
      // The form was out of date. Get the news now, so that it is right when it is opened again.
      if (error.code === 'dealt') await Host.sync().catch(() => {});
      throw error;
    }
  };
  // Which crew list and draft a form was filled in from: the times of their last change, 0 for none. They are in the
  // form itself, because the page's own records move on while it is open. The server refuses the form when either has
  // changed since (refuseOldForm in host/inc/crew.php). The race office does not see drafts and leaves that one out.
  Crew.seenFields = seen =>
    Object.entries(seen).map(([name, at]) => html`<input type="hidden" name="${name}" value="${at || 0}">`);
  Crew.seenIn = formData =>
    Object.fromEntries(
      ['seenList', 'seenDraft'].filter(name => formData.has(name)).map(name => [name, Number(formData.get(name))]),
    );
  // Runs an action and shows the server's own words if it refuses.
  Crew.attempt = async work => {
    try {
      return await work();
    } catch (error) {
      toast(error.text || why(error), true);
    }
  };
  // Shows an error in the dialog that is open.
  Crew.say = error => {
    $('#dlg-err').textContent = error.text || why(error);
  };

  // ---------- The crew list of one race: when it is due and how it stands ----------
  // The season of a race: the published one or, for the race office, the one on file.
  const seasonOf = race => pubSeasons().find(season => season.id === race.seasonId) || get('seasons', race.seasonId);
  // When a race's crew list is due, and whether its season collects crew lists at all.
  Crew.due = race => Rules.crewBy(seasonOf(race), race);
  Crew.isOff = race => !!seasonOf(race)?.crew?.off;
  // The race office's pages ask when a race's crew lists are due, and whether this file is there at all.
  PLUG.crewDue = Crew.due;
  // Adds "Crew lists due" to a race's deadlines.
  PLUG.steps = race => (Crew.due(race) ? [['Crew lists due', Crew.due(race)]] : []);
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
  Crew.state = (crewList, race, time, draft) => {
    const shut = time >= Rules.crewShut(race);
    if (draft && !shut) return draftState(crewList, draft, Rules.toMs(Crew.due(race)) <= time);
    if (crewList?.confirmed)
      return crewList.people.every(person => person.ready) ? ['ok', 'Confirmed'] : ['warn', 'Some details missing'];
    if (shut) return ['bad', 'Not confirmed'];
    return crewList
      ? ['bad', `Changed, confirm again${offWords(crewList.off)}`]
      : Rules.toMs(Crew.due(race)) <= time
        ? ['bad', 'Overdue']
        : ['warn', 'Not confirmed'];
  };
  // The crew list line in what an entry still needs.
  PLUG.need = (entry, race) => PLUG.crewNeed(Crew.mine.lists[entry.id], race, Crew.mine.drafts[entry.id]);
  // The same for any crew list. Nothing when the season does not collect them.
  PLUG.crewNeed = (crewList, race, draft) => {
    if (Crew.isOff(race)) return [];
    const [colour, words] = Crew.state(crewList, race, now(), draft);
    return [['Crew list', [colour, (draft || crewList)?.two ? words + ', double-handed' : words], Crew.due(race)]];
  };
  // The "Crew list" button on an entry.
  PLUG.act = entry => !Crew.isOff(entry.race) && btn('open', 'Crew list', { dialog: 'crewlist', eid: entry.id });
  // The "Crew" button on one of my boats, and who its crew manager is.
  PLUG.boat = boat => {
    const manager = Crew.mine.boats[boat.id]?.find(person => person.manager);
    return html`
      ${btn('open', 'Crew', { dialog: 'crew', bid: boat.id })}
      ${manager && html`<span class="sub">Crew manager: ${manager.name}</span>`}
    `;
  };
  // The Person In Charge's name on one of my entries. pic is a person's id on that list, or 'me'.
  PLUG.picName = eid => {
    const crewList = Crew.mine.lists[eid];
    return crewList?.people.find(person => person.id === crewList.pic)?.name;
  };
  // The same, but only when it is somebody other than the owner.
  PLUG.picOther = eid => {
    const crewList = Crew.mine.lists[eid];
    return crewList?.pic && crewList.pic !== 'me'
      ? crewList.people.find(person => person.id === crewList.pic)?.name
      : '';
  };

  // ---------- The form for a crew list ----------
  // How the invitation of somebody who has not joined stands, as [colour, words].
  Crew.inviteState = person =>
    person.declined ? ['bad', 'Declined'] : ['', person.expired ? 'Invitation ran out' : 'Invited'];
  // Somebody in the crew list form who has not joined the boat's crew yet.
  const waitingLine = person => html`
    <label class="check waiting">
      <input type="checkbox" disabled>
      <span><b>${person.name}</b> ${chip(...Crew.inviteState(person))}</span>
    </label>
  `;
  // The form for a crew list, used by the owner and by the race office: who is sailing, who is in charge, and
  // double-handed.
  // - all: the people who can be chosen, on: the ids that are ticked;
  // - waiting: people invited who have not joined yet. They are shown greyed out and cannot be chosen;
  // - pic: the id of the Person In Charge, two: whether the boat sails double-handed.
  Crew.form = (all, on, waiting = [], pic = '', two = false) =>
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
        ${waiting.map(waitingLine)}
        ${
          waiting.length > 0 &&
          html`<p class="sub">Greyed out: they can be chosen once they have joined from their invitation.</p>`
        }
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
    `;
}
