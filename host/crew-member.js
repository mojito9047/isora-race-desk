/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Crew, the crew member's side: accepting an invitation, the details every crew member needs, "Sailing as crew" on
// My entries, and dropping out of a crew or a race. See host/crew.js for how the crew files fit together.
//
// `openedInvite` is the invitation whose link was just opened. The link's secret is kept in the browser (KEY) until it
// is accepted, because registering leads through other pages in between. Somebody who chose to join before signing in has
// said yes already, so on coming back they are in the crew without another press: YES keeps the time of that choice.
// `joinedBoat` is the boat whose crew they have just joined, so that My entries says so until the page is opened afresh.
{
  const KEY = 'rd-invite',
    YES = 'rd-invite-yes',
    YES_FOR = 2 * 3600000; // after two hours somebody else may be using the browser, so the page asks again
  // invitePage: what a visitor who opened a link sees in place of the sign-in page: 'ask', 'declined' or nothing.
  let openedInvite = null,
    joinedBoat = '',
    invitePage = '',
    ownerTold = false;
  // The secret of the invitation link that was opened, or nothing.
  const token = () => localStorage.getItem(KEY) || '';
  // Forgets the invitation whose link was opened.
  const forgetInvite = () => {
    localStorage.removeItem(KEY);
    localStorage.removeItem(YES);
    openedInvite = null;
  };

  // Runs once, before the first drawing. If the person came with an invitation, find out whose it is. A visitor is shown
  // the invitation, and somebody who chose to join and is now signed in joins. sign(mode, note) shows the sign-in page with
  // a note.
  // This is the first file to fill Host.start. Those that come later keep this function and call it.
  Host.start = async sign => {
    if (token()) {
      try {
        openedInvite = await Host.api('invited', { token: token() });
      } catch (error) {
        if (error.code === 'link') {
          forgetInvite();
          if (Host.me().id) setTimeout(() => toast(error.text, true), 900);
          else sign('login', error.text);
        }
      }
      if (openedInvite && !Host.me().id) {
        invitePage = 'ask';
        sign(
          'register',
          `You are joining the crew of ${openedInvite.boat}, at the invitation of ${openedInvite.skipper}. Create an account, or sign in if you have one.`,
        );
      } else if (openedInvite && now() - Number(localStorage.getItem(YES)) < YES_FOR) {
        localStorage.removeItem(YES);
        setTimeout(() => ACT.crewjoin({ boat: openedInvite.boat })); // after the first drawing
      }
    }
  };

  // ---------- The invitation, for a visitor who is not signed in ----------
  // The invitation with its answers: join with a new account or with one they have, or decline.
  const askPage = () => html`
    <h1>Join the crew of ${openedInvite.boat}?</h1>
    <p>
      <b>${openedInvite.skipper}</b> has invited you. Crew keep their own contact details, so joining takes an account on this website.
    </p>
    <div class="act">
      ${Host.mayRegister && btn('crewyes', 'Join with a new account', { mode: 'register' }, 'primary')}
      ${btn('crewyes', 'I have an account, sign in to join', { mode: 'login' }, Host.mayRegister ? '' : 'primary')}
      ${btn('crewno', 'Decline', { boat: openedInvite.boat })}
    </div>
    <p class="sub">To decline you need no account.</p>
  `;
  // What they see once they have declined.
  const declinedPage = () => html`
    <h1>You have declined the invitation</h1>
    <p>
      ${
        ownerTold
          ? 'The owner has been emailed.'
          : 'The owner sees it on their page. Tell them too if the race is soon.'
      } There is nothing more to do.
    </p>
  `;
  const enter = VIEW.enter;
  // Page #enter: the invitation in place of the sign-in page, until it is answered.
  VIEW.enter = () =>
    Host.me().id || !invitePage
      ? enter()
      : html`<section class="wrap sec">${invitePage === 'ask' ? askPage() : declinedPage()}</section>`;
  // Joins as a visitor: goes to registering or signing in, and Host.start does the rest on the way back.
  ACT.crewyes = data => {
    localStorage.setItem(YES, String(now()));
    invitePage = '';
    Host.door(data.mode);
  };
  // Declines an invitation, after a second press: the opened link's, or with an id one to the person's own address.
  ACT.crewno = (data, element) => {
    if (!twice(element, 'Press again to decline')) return;
    return Crew.attempt(async () => {
      const reply = data.id
        ? await Crew.act({ do: 'decline', id: data.id })
        : await Host.api('uninvite', { token: token() });
      ownerTold = reply.told;
      if (!data.id || data.id === openedInvite?.id) forgetInvite();
      if (!Host.me().id) invitePage = 'declined';
      else
        toast(`Invitation declined. ${ownerTold ? 'The owner has been emailed.' : 'The owner sees it on their page.'}`);
      render();
    });
  };

  // ---------- "Your details" ----------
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
  // The name and email of the account, for details that were never filled in.
  PLUG.account = () => Host.me();
  const profile = DLG.profile;
  // "Your details" with the age checked: a date of birth is needed under 25, and is not kept for anyone else.
  // args.joined is the boat whose crew they have just joined, when that is why the dialog opened.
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
  PLUG.crewOnly = () => Crew.mine.aboard.length || Crew.mine.invites.length || !!openedInvite;

  // ---------- "Sailing as crew" ----------
  // An invitation to a boat's crew, to accept or, when it came from a link, to put away.
  const invitationCard = invitation => html`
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
        ${btn('crewno', 'Decline', { boat: invitation.boat, ...(invitation.token ? {} : { id: invitation.id }) })}
        ${invitation.token && btn('crewnot', 'This is not for me', {}, 'text')}
      </footer>
    </article>
  `;
  // One race that this person is down to sail in, on a boat of `aboard` (see Crew.mine).
  const tripLine = (boat, trip) => html`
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
  `;
  // A boat this person sails on, with their races ahead. From the start of a race it is no longer shown.
  const aboardCard = boat => {
    const ahead = boat.races
        .map(x => ({ ...x, race: site().races.find(race => race.id === x.raceId) }))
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
            ? html`<ul class="log">${up.map(trip => tripLine(boat, trip))}</ul>`
            : html`
              <p>
                You are not on a crew list for a race ahead. The owner or crew manager chooses who sails in each race.
              </p>
            `
        }
      </article>
    `;
  };
  // The invitations this person still has to answer. The one from a link that was just opened is accepted with the
  // link's token, one found by the person's email address by its id.
  const invitations = () => [
    ...(openedInvite && !Crew.mine.invites.some(invitation => invitation.id === openedInvite.id)
      ? [{ ...openedInvite, token: 1 }]
      : []),
    ...Crew.mine.invites,
  ];
  // At the top of My entries: the invitations to answer, and that one was just accepted. Below everything else, somebody
  // who opened the link on a phone would not see them.
  PLUG.mineFirst = () => {
    const waiting = invitations(),
      joined = joinedBoat && Crew.mine.aboard.length > 0;
    return html`
      ${
        joined &&
        html`
          <p class="note ok" role="status">
            <b>You are in the crew of ${joinedBoat}.</b> There is nothing more to accept.
          </p>
        `
      }
      ${waiting.length > 0 && html`<h2>Join a crew</h2>${waiting.map(invitationCard)}`}
    `;
  };
  // "Sailing as crew" on My entries: the boats this person sails on with their races ahead.
  PLUG.mine = () => {
    if (!Crew.mine.aboard.length) return '';
    return html`
      <h2>Sailing as crew</h2>
      ${
        !Crew.mine.ready &&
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
      ${Crew.mine.aboard.map(aboardCard)}
    `;
  };
  // Accepts an invitation, then asks for the person's own details if they are not complete. When the link of an
  // invitation to their own email address was opened, the page has it twice: as the opened one and among
  // Crew.mine.invites. So accepting it by its id has to forget the opened one too.
  ACT.crewjoin = data =>
    Crew.attempt(async () => {
      await Crew.act({ do: 'join', ...(data.id ? { id: data.id } : { token: token() }) });
      if (!data.id || data.id === openedInvite?.id) forgetInvite();
      joinedBoat = data.boat;
      render();
      if (!Crew.mine.ready) openDlg('profile', { joined: joinedBoat });
    });
  // The link was meant for somebody else: forget it here. The link itself still works.
  ACT.crewnot = () => {
    forgetInvite();
    render();
    toast('Invitation put away. The link still works for the person it was meant for.');
  };
  // Leaves a boat's crew, or comes off a list. said is followed by whether the owner knows: the server emails them if
  // the site can send email.
  const dropOut = (body, said) =>
    Crew.attempt(async () => {
      const reply = await Crew.act(body);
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
}
