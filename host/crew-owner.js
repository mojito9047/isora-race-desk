/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Crew, the owner's side: the people in a boat's crew, the boat's crew manager, and the crew list for each race, with
// its draft. A crew manager uses the same dialogs, with args.owner saying whose boat it is. See host/crew.js for how
// the crew files fit together.
{
  // Whose boat the server should look at: the owner's account when a crew manager asks, nothing when the owner does.
  const whose = args => (args.owner ? { owner: args.owner } : {});
  // The boat's name and crew for the dialogs below. For a crew manager they come from host/manager.js.
  const crewOf = args => {
    if (!args.owner) return { boat: State.mine.boats[args.bid].name, crew: Crew.mine.boats[args.bid] || [] };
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
  // Invites somebody by the name and email in the dialog.
  ACT.crewinvite = async (data, element) => {
    const who = $('#d-cname').value.trim(),
      email = $('#d-cemail').value.trim();
    element.disabled = true;
    $('#dlg-err').textContent = '';
    try {
      const reply = await Crew.act({ do: 'invite', ...whose(data), bid: data.bid, name: who, email });
      openDlg('crew', { ...whose(data), bid: data.bid, link: reply.link, mailed: reply.mailed, who });
    } catch (error) {
      Crew.say(error);
      element.disabled = false;
    }
  };
  // Makes a new link for somebody who has not joined yet. The old link stops working.
  ACT.crewlink = async data => {
    try {
      const reply = await Crew.act({ do: 'link', id: data.id });
      openDlg('crew', { ...whose(data), bid: data.bid, link: reply.link, who: data.who });
      $('#d-invlink').scrollIntoView({ block: 'nearest' });
    } catch (error) {
      Crew.say(error);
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
      await Crew.act({ do: 'leave', id: data.id });
      openDlg('crew', { ...whose(data), bid: data.bid });
    } catch (error) {
      Crew.say(error);
    }
  };
  // Says what a crew manager may do, before the owner makes somebody one. They take the place of the one before, if
  // there is one.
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
          await Crew.act({ do: 'manager', id: args.id }, 'Crew manager named');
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
      await Crew.act({ do: 'nomanager', bid: data.bid }, 'This boat has no crew manager now');
      openDlg('crew', { bid: data.bid });
    } catch (error) {
      Crew.say(error);
    }
  };

  // ---------- The crew list for one race ----------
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
      crewList: Crew.mine.lists[args.eid],
      draft: Crew.mine.drafts[args.eid],
      bid: entry.bid,
      ...crewOf({ bid: entry.bid }),
      owner: { id: 'me', me: 1, name: State.mine.profile?.name || 'You', ready: Crew.mine.ready },
    };
  };
  // The crew list once the race has started: only to read, because a change then has to go through the race office.
  const startedList = (race, crewList) => ({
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
  });
  // What the crew list dialog says above the form: when the list is due, that it is late, and that this is a draft.
  const listNotes = (race, crewList, draft) => {
    const dueAt = Crew.due(race);
    return html`
      <p>
        ${dueAt ? `Due by ${Rules.fDT(dueAt)}. ` : ''}You can change it until the start, and the race office sees each change.
      </p>
      ${
        dueAt &&
        Rules.toMs(dueAt) <= now() &&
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
    `;
  };
  // What to add to a message about whom the server has emailed.
  const mailWords = ({ mailed, missed }) =>
    (mailed ? ` ${mailed} ${mailed === 1 ? 'person' : 'people'} emailed.` : '') +
    (missed ? ` ${missed} could not be emailed, so tell them yourself.` : '');
  // Confirms the crew list as chosen in the dialog. seen is what the form was filled in from (Crew.seenIn). Gives the words
  // to show when something is wrong.
  const confirmList = async (args, values, aboard, seen) => {
    if (!values.agree) return 'Tick to say that these are all the people who will be aboard.';
    try {
      // The server checks these two again; here they only save a round trip.
      if (values.two && aboard.length > 2)
        return 'A boat sailing double-handed has two people aboard. Untick it, or choose the two who are sailing.';
      if (!aboard.includes(values.pic)) return 'The Person In Charge has to be one of the people sailing.';
      const reply = await Crew.act({
        do: 'list',
        ...whose(args),
        eid: args.eid,
        people: aboard,
        pic: values.pic,
        two: !!values.two,
        mail: !!values.mail,
        ...seen,
      });
      toast('Crew list confirmed.' + mailWords(reply), reply.missed);
    } catch (error) {
      return error.text || why(error);
    }
  };
  // The crew list for one race. The owner is on it to begin with. From the start of the race it can only be read,
  // because a change then has to go through the race office (Rules.crewShut). It opens with the draft if there is one,
  // or with args.picked, the choices to go back to from the dialog "crewdraft".
  DLG.crewlist = args => {
    const { raceId, bid, boat, crew, crewList, draft, owner } = listAsked(args),
      race = site().races.find(x => x.id === raceId);
    if (now() >= Rules.crewShut(race)) return startedList(race, crewList);
    const all = [owner, ...crew.filter(person => person.joined)],
      chosen = args.picked || draft || crewList,
      on = chosen ? chosen.people.map(person => person.id) : ['me'],
      seen = args.picked?.seen || { seenList: crewList?.at, seenDraft: draft?.at };
    return {
      title: 'Crew list',
      cta: 'Confirm crew list',
      extra: html`
        ${btn('open', 'Invite crew', { dialog: 'crew', bid, ...whose(args) })}
        ${btn('crewdraft', 'Save draft', { eid: args.eid, ...whose(args) })}
      `,
      body: html`
        <p><b>${boat}</b>, ${raceName(race)}, ${Rules.fFull(race.date)}.</p>
        ${Crew.seenFields(seen)}
        ${listNotes(race, crewList, draft)}
        ${Crew.form(
          all,
          on,
          crew.filter(person => !person.joined),
          chosen?.pic,
          chosen?.two,
        )}
        ${check('mail', 'Email the crew I have added or taken off.', true)}
        ${check('agree', 'These are all the people who will be aboard.')}
      `,
      save: (values, formData) => confirmList(args, values, formData.getAll('who'), Crew.seenIn(formData)),
    };
  };
  // "Save draft" in the crew list dialog: takes the choices as they are to the dialog "crewdraft".
  ACT.crewdraft = data => {
    const formData = new FormData($('#dlg-form')),
      people = formData.getAll('who').map(id => ({ id }));
    if (!people.length) return ($('#dlg-err').textContent = 'Choose who is sailing.');
    const picked = { people, pic: formData.get('pic'), two: !!formData.get('two'), seen: Crew.seenIn(formData) };
    openDlg('crewdraft', { eid: data.eid, ...whose(data), picked });
  };
  // Saves a draft, and asks whether the crew should hear about it. args.picked has the choices: { people, pic, two, seen }.
  DLG.crewdraft = args => {
    const { boat, raceId, crew, owner } = listAsked(args),
      ids = args.picked.people.map(person => person.id),
      names = Crew.names([owner, ...crew].filter(person => ids.includes(person.id)));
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
          const reply = await Crew.act({
            do: 'draft',
            ...whose(args),
            eid: args.eid,
            people: ids,
            pic: args.picked.pic,
            two: args.picked.two,
            mail: !!values.mail,
            ...args.picked.seen,
          });
          toast('Draft saved.' + mailWords(reply), reply.missed);
        } catch (error) {
          return error.text || why(error);
        }
      },
    };
  };
}
