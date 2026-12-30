/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// The crew manager: a person from a boat's crew whom the owner has asked to look after its entries. The owner names
// and removes them in the "Crew" dialog (host/crew-owner.js). This file is their side of it, "Boats you manage" on My
// entries, and what the race office sees of it.
//
// A crew manager can enter the boat in races, choose the certificate, confirm the crew list, name the Person In Charge
// and say whether the boat starts. The owner still pays, signs the declaration and looks after the boat's own details.
// The server (host/inc/manager.php) decides all that. Here are only the pages.
//
// What the server sends is kept in `managed`, one for each boat:
// - owner (their account), ownerName, ownerReady (whether the owner's own details are complete);
// - bid (the owner's id of the boat), boat, sail, cls, tcc and tcc2 as the owner typed them;
// - listed: what the published rating lists say about the boat (see Rules.listed);
// - kinds: how the boat pays in each season, by season id;
// - crew: the same as an owner gets for their own boat (see host/crew.js);
// - entries, by the owner's entry id: { raceId, by, certs, signed, status, lock, look, crewList, draft, day }.
{
  let managed = [];
  State.all.managers = new Map();
  Host.part('managed', update => {
    managed = update;
    changed();
  });
  // What earlier files put in these places.
  const earlierStart = Host.start,
    earlierMine = PLUG.mine;
  // The race office also gets who manages which boat.
  Host.start = async sign => {
    await earlierStart(sign);
    if (Host.me().role === 'admin')
      claude.use('db').then(db =>
        db.collection('managers').onSnapshot(snapshot => {
          State.all.managers = new Map(snapshot.docs.map(doc => [doc.id, doc.data()]));
          changed();
        }),
      );
  };
  // Sends one thing to the server. Gives the error to show, or nothing when it went well, as a dialog's save expects.
  const send = async (body, said) => {
    try {
      await Host.api('crew', body);
    } catch (error) {
      return error.text || why(error);
    }
    toast(said);
  };

  // ---------- For the dialogs in other files ----------
  // One boat this person manages, or nothing.
  PLUG.managedBoat = (owner, bid) => managed.find(boat => boat.owner === owner && boat.bid === bid);
  // One of its entries by the owner's entry id, with its boat.
  PLUG.managedEntry = (owner, eid) => {
    const boat = managed.find(boat => boat.owner === owner && boat.entries[eid]);
    return boat && { ...boat.entries[eid], boat };
  };

  // ---------- The crew manager's page ----------
  const raceOf = entry => site().races.find(race => race.id === entry.raceId);
  // The races this boat can still be entered in, in the season that is open.
  const openRaces = boat => {
    const season = pubSeasons().find(season => season.status === 'open'),
      entered = Object.values(boat.entries).map(entry => entry.raceId);
    return season
      ? pubRaces(season.id).filter(
          race => race.status !== 'cancelled' && Rules.toMs(race.entryBy) > now() && !entered.includes(race.id),
        )
      : [];
  };
  // Whether the race office has declined the entry or taken it out. Nothing is left to do for it then.
  const isOut = entry => ['rejected', 'withdrawn'].includes(entry.status);
  // What the race office decided about an entry, or that it still has to, as [colour, words].
  const entryState = (entry, race) =>
    entry.status === 'accepted'
      ? ['ok', 'Accepted']
      : entry.status === 'rejected'
        ? ['bad', 'Declined']
        : entry.status === 'withdrawn'
          ? ['', 'Taken out by the race office']
          : ['', PLUG.waiting?.(race) || 'With the race office'];
  // Everything one entry still needs, as needList (app/public.js) shows it. A boat that is not starting has nothing else
  // to do. The fee is not here, because that is between the owner and ISORA.
  const needs = (boat, entry, race) => {
    const entryLine = ['Entry', entryState(entry, race), race.entryBy];
    if (isOut(entry) || race.status === 'cancelled') return [entryLine];
    if (Rules.staysOut(entry.day)) return [entryLine, PLUG.startNeed(entry.day, race)];
    const pic = entry.crewList?.people.find(person => person.id === entry.crewList.pic)?.name;
    return [
      entryLine,
      ...ratingNeeds(entry, race, boat, entry, boat.listed),
      PLUG.startNeed(entry.day, race),
      ...PLUG.crewNeed(entry.crewList, race, entry.draft),
      ...(pic ? [['Person In Charge', ['', pic]]] : []),
      [
        'Start declaration',
        entry.signed ? ['ok', 'Signed'] : ['warn', 'Not signed. The owner or Person In Charge signs it'],
        race.declBy,
      ],
    ];
  };
  // One race of a managed boat.
  const entryPart = (boat, eid, entry, race) => {
    const items = needs(boat, entry, race),
      to = { owner: boat.owner, eid },
      staysOut = Rules.staysOut(entry.day),
      certOpen = !staysOut && !entry.lock && Rules.toMs(race.ratingBy) > now() && has2(boat, boat.listed);
    return html`
      <section class="managed">
        <h4>${link('race-' + race.id, raceName(race))} <span class="sub">${Rules.fFull(race.date)}</span></h4>
        ${entry.by && html`<p class="sub">Entered by ${entry.by}, crew manager.</p>`}
        ${needList(items)}
        ${
          !isOut(entry) &&
          race.status !== 'cancelled' &&
          html`
            <footer>
              ${btn('open', entry.day.start ? 'Change start' : 'Going to start?', { dialog: 'daystart', ...to })}
              ${
                PLUG.crewNeed(entry.crewList, race, entry.draft).length > 0 &&
                btn('open', 'Crew list', { dialog: 'crewlist', ...to })
              }
              ${certOpen && btn('open', 'Certificate in use', { dialog: 'managecert', ...to })}
            </footer>
          `
        }
      </section>
    `;
  };
  // One managed boat with its races ahead. After the start there is nothing left for a crew manager to do.
  const boatCard = boat => {
    const ahead = Object.entries(boat.entries)
        .map(([eid, entry]) => ({ eid, entry, race: raceOf(entry) }))
        .filter(({ race }) => race && race.status !== 'cancelled' && Rules.start(race) > now())
        .sort((x, y) => byDate(x.race, y.race)),
      to = { owner: boat.owner, bid: boat.bid };
    return html`
      <article class="entry">
        <header>
          <div>
            <h3>${boat.boat} <span class="sub">${boat.sail}</span></h3>
            <p>
              ${boat.ownerName} has made you crew manager. You look after the entries. The boat's details and the fees stay with the owner.
            </p>
          </div>
          ${btn('managerstop', 'Stop managing', to, 'text')}
        </header>
        <footer>
          ${openRaces(boat).length > 0 && btn('open', 'Enter races', { dialog: 'manageenter', ...to }, 'primary')}
          ${btn('open', 'Crew', { dialog: 'crew', ...to })}
        </footer>
        ${ahead.map(({ eid, entry, race }) => entryPart(boat, eid, entry, race))}
        ${!ahead.length && html`<p>The boat is not entered in a race ahead.</p>`}
      </article>
    `;
  };
  // "Boats you manage" comes before fees and "Sailing as crew" on My entries.
  PLUG.mine = () => html`
    ${managed.length > 0 && html`<h2>${managed.length > 1 ? 'Boats' : 'Boat'} you manage</h2>${managed.map(boatCard)}`}
    ${earlierMine()}
  `;
  // The crew manager gives it up.
  ACT.managerstop = async (data, element) => {
    if (!twice(element, 'Press again to stop')) return;
    const error = await send({ do: 'nomanager', owner: data.owner, bid: data.bid }, 'You no longer manage this boat');
    if (error) toast(error, true);
  };

  // Enters the boat in races for its owner. It shows what that adds to the fee, and has to be ticked, because somebody
  // else pays.
  DLG.manageenter = args => {
    const boat = PLUG.managedBoat(args.owner, args.bid),
      races = openRaces(boat),
      season = pubSeasons().find(season => season.id === races[0].seasonId),
      kind = boat.kinds[season.id] || 'single',
      money = amount => Rules.money(amount, season.currency);
    // The races that count towards the fee already.
    const alreadyEntered = Object.values(boat.entries)
      .filter(entry => !isOut(entry))
      .map(raceOf)
      .filter(race => race?.seasonId === season.id);
    // A block or sponsor entry costs the same from the first race on, so without any race nothing is due yet.
    const before = alreadyEntered.length ? Rules.feeDue(season, kind, alreadyEntered) : 0;
    // Shows the fee with the ticks as they are now. The server works out the real amount by the same rule.
    const total = () => {
      const ids = [...ROOT.querySelectorAll('#dlg-form [name=races]:checked')].map(tick => tick.value),
        after = ids.length
          ? Rules.feeDue(season, kind, [...alreadyEntered, ...races.filter(race => ids.includes(race.id))])
          : before;
      $('#d-total').textContent = `${money(after - before)} more, ${money(after)} for the season`;
    };
    return {
      title: `Enter ${boat.boat}`,
      cta: 'Send entry',
      body: html`
        <fieldset>
          <legend>Races open for entry</legend>
          ${races.map(race =>
            check(
              'races',
              html`<b>${raceName(race)}</b> ${Rules.fDay(race.date)}, closes ${Rules.fDT(race.entryBy)}`,
              false,
              race.id,
            ),
          )}
        </fieldset>
        <p>${boat.ownerName} will owe: <b id="d-total"></b></p>
        <p class="note">
          The fee is due from the owner as soon as you send the entry. It is not refunded if the boat does not start or the race is cancelled, and an entry cannot be taken back. The owner sees that you made it.
        </p>
        ${check('agree', `${boat.ownerName} knows about these races and that the fee is due.`)}
      `,
      after: () => {
        total();
        $('#dlg-form').onchange = total;
      },
      save: (values, formData) => {
        const picked = formData.getAll('races');
        if (!picked.length) return 'Choose at least one race.';
        if (!values.agree) return 'Tick to say that the owner knows the fee is due.';
        return send(
          { do: 'enter', owner: args.owner, bid: args.bid, races: picked, agree: true },
          'Entry sent to the race office',
        );
      },
    };
  };
  // Chooses the certificate for one race, with the owner's own form (certForm in app/public.js).
  DLG.managecert = args => {
    const entry = PLUG.managedEntry(args.owner, args.eid),
      { boat } = entry;
    return {
      title: 'Certificate in use',
      body: certForm(entry, raceOf(entry), boat, boat.listed),
      save: values =>
        send({ do: 'cert', owner: args.owner, eid: args.eid, v: values.v }, 'Certificate choice recorded'),
    };
  };

  // ---------- The race office's side ----------
  // The name of the crew manager of an entry's boat, or nothing. entry.portal.eid is <race>__<the owner's boat id>.
  PLUG.officeManager = entry =>
    entry.portal &&
    State.all.managers.get(`${entry.portal.uid}~${entry.portal.eid.slice(entry.raceId.length + 2)}`)?.name;
}
