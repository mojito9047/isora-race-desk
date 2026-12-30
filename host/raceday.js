/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race day: whether a boat is going to start, and its finish, finish declaration or retirement afterwards. Also the
// "Your next race" panel at the top of the first pages, and the entries feed's settings.
//
// What a boat says is saved by the server (host/inc/raceday.php) as raceday/<owner's account>~<entry id>, and
// called a `day` here:
// - start: { v: 'yes' or 'no' };
// - finish: { time, name, note, penalties, authority };
// - retired: { time, note };
// - log: who said what and when;
// For an entry the race office made, the record is raceday/office~<entry id>. dayOf() below adds old: true, which
// is never saved, for an entry worked out from results of before the race desk was used.
//
// Three people can say these things: the owner, for their own entries; the Person In Charge the owner named, for
// that one race; and the race office, for any boat. A crew manager (host/manager.js) can say whether the boat starts.
// The dialogs are the same for all of them, and askingAbout() below works out who is asking.
//
// `days` holds the days of the signed-in owner's own entries, by entry id. `charge` holds the races in which
// another boat's owner has named this person as Person In Charge: { owner, eid, raceId, boat, sail, ownerName,
// signed, day }.
{
  let days = {},
    charge = [];
  State.all.raceday = new Map();
  Host.part('day', update => {
    days = update.days;
    charge = update.charge || [];
    changed();
  });
  // Sends one thing to the server, body.do saying what: start, finish, retire, sign or clear (dayDo in
  // host/inc/raceday.php). Gives the error to show, or nothing when it went well, as a dialog's save expects.
  const send = async (body, said) => {
    try {
      await Host.api('day', body);
    } catch (error) {
      return error.text || why(error);
    }
    toast(said);
  };
  // What earlier files put in these places. The versions below call them and add to them.
  const earlierStart = Host.start,
    earlierNeed = PLUG.need,
    earlierAct = PLUG.act,
    earlierOfficeNeed = PLUG.officeNeed,
    earlierTodo = PLUG.todo;
  // How long after the start the race desk still asks for a finish or a retirement.
  const OPEN_FOR = 14 * Rules.DAY;
  // The race office also listens to every boat's race day.
  Host.start = async sign => {
    await earlierStart(sign);
    if (Host.me().role === 'admin')
      claude.use('db').then(db =>
        db.collection('raceday').onSnapshot(snapshot => {
          State.all.raceday = new Map(snapshot.docs.map(doc => [doc.id, { ...doc.data(), id: doc.id }]));
          changed();
        }),
      );
  };

  // The season of a race, from the public records or, for the race office, its own.
  const seasonOf = race => pubSeasons().find(season => season.id === race.seasonId) || get('seasons', race.seasonId);
  // By when an owner should have said whether the boat is going to start.
  const due = race => Rules.dueBy(seasonOf(race), race);
  // Whether a race has started.
  const begun = race => Rules.start(race) <= now();
  // The time of day in a saved clock time: "18:04:05" out of "2027-04-17T18:04:05".
  const clockTime = time => time.slice(11);
  // The same, with its day when that is not the day of the race.
  const when = (time, race) =>
    clockTime(time) + (time.slice(0, 10) === race.date ? '' : ' ' + Rules.fDay(time.slice(0, 10)));
  const STAY = 'This does not replace calling the race office or the Coastguard as the sailing instructions ask.';
  // Whether a boat is going to start, as [colour, words]. A boat that finished or retired must have started.
  const intent = (day, race) => {
    if (day?.old) return ['', 'Not recorded'];
    if (day?.finish || day?.retired) return ['ok', 'Started'];
    if (day?.start) return day.start.v === 'yes' ? ['ok', 'Starting'] : ['', 'Not starting'];
    // Nothing said. Once the race has started, "Overdue" would come too late to act on.
    if (Rules.crewShut(race) <= now()) return ['warn', 'Not said'];
    return Rules.toMs(due(race)) <= now() ? ['bad', 'Overdue'] : ['warn', 'Not said'];
  };
  // How a race ended for a boat, as [colour, words].
  const endState = (day, race) => {
    if (day?.old) return ['', 'See results'];
    if (day?.finish) {
      const { time, penalties, authority } = day.finish;
      const tookPenalty = penalties && penalties !== 'none';
      return [
        'ok',
        `Finished ${when(time, race)}${tookPenalty ? ', penalty taken' : ''}${authority ? ', authority instructions' : ''}`,
      ];
    }
    if (day?.retired) return ['', 'Retired ' + when(day.retired.time, race)];
    if (day?.start?.v === 'no') return ['', 'Did not start'];
    return ['warn', 'Not declared'];
  };

  // ---------- The owner's side ----------
  // What an entry still needs, with race day added. A boat that is not starting needs nothing else.
  PLUG.need = (entry, race) => {
    const day = days[entry.id];
    return [
      PLUG.startNeed(day, race),
      ...(day?.start?.v === 'no' ? [] : earlierNeed(entry, race)),
      [
        'Finish declaration',
        begun(race) ? endState(day, race) : ['', day?.start?.v === 'no' ? 'Not needed' : 'Due after the race'],
      ],
    ];
  };
  // Whether the owner said that the boat is not going to start.
  PLUG.notStarting = entry => days[entry.id]?.start?.v === 'no';
  // The line about starting on its own, for a crew manager (host/manager.js).
  PLUG.startNeed = (day, race) => ['Going to start', intent(day, race), due(race)];
  // "Going to start?" beside the crew list button.
  PLUG.act = entry =>
    html`
      ${btn('open', days[entry.id]?.start ? 'Change start' : 'Going to start?', { dialog: 'daystart', eid: entry.id })}
      ${earlierAct(entry)}
    `;
  // The state shown at the top of an entry, when race day has something to say about it: that the boat is not
  // starting, how the race ended for it, or that its finish is not declared. Otherwise app/public.js decides. It does so
  // too for a boat that has finished or retired without a signed start declaration, and says that that is missing.
  PLUG.head = (entry, past) => {
    const day = days[entry.id];
    if (day?.finish || day?.retired) return entry.decl && chip(...endState(day, entry.race));
    if (day?.start?.v === 'no') return chip('', past ? 'Did not start' : 'Not starting');
    return past && chip('warn', 'Finish not declared');
  };
  // The buttons on an entry once its race has started.
  PLUG.after = entry => {
    const day = days[entry.id];
    if (day?.start?.v === 'no') return '';
    return html`
      ${btn(
        'open',
        day?.finish ? 'Change finish' : 'Declare finish',
        { dialog: 'dayfinish', eid: entry.id },
        day?.finish || day?.retired ? '' : 'primary',
      )}
      ${
        !day?.finish &&
        btn('open', day?.retired ? 'Change retirement' : 'We have retired', { dialog: 'dayretire', eid: entry.id })
      }
    `;
  };
  const raceOf = entry => site().races.find(x => x.id === entry.raceId);
  // The entries for the "Your race now" and "Your next race" panel, so that an owner sees at once what there is to
  // do. Up to four of them:
  // - races that started in the last 14 days and still have no finish or retirement, latest first;
  // - races ahead that start within two days;
  // - if nothing is still open, also the next race, however far off, with every boat the owner has in it.
  // A boat that is not starting is left out.
  const current = () => {
    if (!State.me || !State.mine?.entries) return [];
    const time = now(),
      entries = Object.entries(State.mine.entries)
        .map(([id, entry]) => ({ ...entry, id, race: raceOf(entry) }))
        .filter(entry => entry.race && !entry.withdrawn && !entryOver(entry.id, entry.race));
    const open = entries
      .filter(entry => {
        const day = days[entry.id];
        return (
          begun(entry.race) &&
          time < Rules.start(entry.race) + OPEN_FOR &&
          !day?.old &&
          day?.start?.v !== 'no' &&
          !day?.finish &&
          !day?.retired
        );
      })
      .sort((x, y) => Rules.start(y.race) - Rules.start(x.race));
    const ahead = entries
      .filter(entry => !begun(entry.race) && days[entry.id]?.start?.v !== 'no')
      .sort((x, y) => Rules.start(x.race) - Rules.start(y.race));
    return [
      ...open,
      ...ahead.filter(
        entry => (!open.length && entry.race.id === ahead[0].race.id) || Rules.start(entry.race) - time < 2 * Rules.DAY,
      ),
    ].slice(0, 4);
  };
  // The panel itself: first the races where this person is in charge of somebody else's boat, then their own.
  const nowCard = () => {
    const entries = current(),
      cards = chargeCards();
    if (!entries.length && !cards.length) return '';
    return html`
      <section class="mynow" aria-label="Your race">
        <div class="wrap">
          ${cards}
          ${entries.map(
            entry => html`
              <div class="full">
                <small>${begun(entry.race) ? 'Your race now' : 'Your next race'}</small>
                ${
                  namedPic(entry.id) &&
                  html`
                    <p class="sub">
                      Person In Charge: <b>${namedPic(entry.id)}</b>, who can also sign and declare for this race.
                    </p>
                  `
                }
                ${entryCard(entry)}
              </div>
            `,
          )}
        </div>
      </section>
    `;
  };
  // The entries the panel shows, so that My entries does not show them twice.
  PLUG.nowIds = () => (State.route === 'enter' ? current().map(entry => entry.id) : []);
  // Whether the declaration is still to be signed and can be. Like the owner, they can sign after the start too, until
  // declarations close. A boat that is not starting needs no declaration.
  const canSign = duty => !duty.signed && duty.day?.start?.v !== 'no' && Rules.declOpen(duty.race, now());
  // What the card says about the boat. Before the start: whether the declaration is signed, and whether the boat starts.
  // After it: the finish or retirement, and a declaration that can still be signed.
  const chargeState = duty => {
    const { race, day } = duty;
    if (!begun(race))
      return html`
        ${
          duty.signed
            ? chip('ok', 'Start declaration signed')
            : canSign(duty) && chip('warn', 'Start declaration not signed')
        }
        ${chip(...intent(day, race))}
      `;
    return html`
      ${canSign(duty) && chip('warn', 'Start declaration not signed')}
      ${day?.finish || day?.retired ? chip(...endState(day, race)) : chip('warn', 'Finish not declared')}
    `;
  };
  // The buttons on the card, for what is still to be done. The first of them stands out.
  const chargeButtons = duty => {
    const { race, day } = duty,
      to = { eid: duty.eid, owner: duty.owner },
      sign = canSign(duty) && btn('open', 'Sign start declaration', { dialog: 'picsign', ...to }, 'primary');
    if (!begun(race)) {
      const label = day?.start ? 'Change start' : 'Going to start?';
      return html`${sign} ${btn('open', label, { dialog: 'daystart', ...to }, sign || day?.start ? '' : 'primary')}`;
    }
    if (day?.finish || day?.retired) return sign;
    return html`
      ${sign} ${btn('open', 'Declare finish', { dialog: 'dayfinish', ...to }, sign ? '' : 'primary')}
      ${btn('open', 'We have retired', { dialog: 'dayretire', ...to })}
    `;
  };
  // One boat this person is in charge of: what is still to be said about it, and the buttons to say it.
  const chargeCard = duty => {
    const race = duty.race,
      started = begun(race) ? 'Started ' + Rules.fDT(race.date + 'T' + (race.time || '00:00')) : Rules.fFull(race.date);
    return html`
      <article>
        <div>
          <small>You are Person In Charge</small>
          <h2>${link('race-' + race.id, raceName(race))}</h2>
          <p>${duty.boat} ${duty.sail}, for ${duty.ownerName}. ${started}</p>
          ${chargeState(duty)}
        </div>
        <div class="act">${chargeButtons(duty)}</div>
      </article>
    `;
  };
  // The races in which an owner named this person as Person In Charge. From here they can say whether the
  // boat starts, sign the declaration, and after the start declare the finish or a retirement. Nothing else. The card
  // goes once all of it is done, and a correction is then for the owner or the race office.
  const chargeCards = () => {
    const needsCard = ({ race, day, ...duty }) => {
      if (!race || race.status === 'cancelled') return false;
      if (!begun(race)) return true;
      if (now() >= Rules.start(race) + OPEN_FOR || day?.start?.v === 'no') return false;
      return (!day?.finish && !day?.retired) || canSign({ ...duty, race, day });
    };
    return charge
      .map(duty => ({ ...duty, race: raceOf(duty) }))
      .filter(needsCard)
      .sort((x, y) => Rules.start(x.race) - Rules.start(y.race))
      .slice(0, 4)
      .map(chargeCard);
  };
  // The start declaration, signed by a Person In Charge who is not the owner. The owner signs in DLG.sign
  // (app/public.js); this goes through the server, because it changes another person's entry.
  DLG.picsign = args => {
    const duty = charge.find(duty => duty.owner === args.owner && duty.eid === args.eid),
      race = raceOf(duty),
      season = pubSeasons().find(x => x.id === race.seasonId);
    return {
      title: 'Start declaration',
      cta: 'Sign',
      body: html`
        <p>
          <b>${duty.boat}</b>, ${raceName(race)}, ${Rules.fFull(race.date)}. You are signing as the Person In Charge, named by ${duty.ownerName}
          .
        </p>
        <div class="terms" tabindex="0">${(season?.declaration || '').split(/\n+/).map(x => html`<p>${x}</p>`)}</div>
        ${check('agree', 'I have read, understood and agree to be bound by this declaration.')}
        ${check(
          'privacy',
          'I consent to ISORA holding these details for race administration and safety, and publishing entry lists and results.',
        )}
        ${field('signed', 'Type your full name to sign', '', { req: 1 })}
      `,
      save: values => {
        if (!values.agree || !values.privacy) return 'Tick both statements to sign.';
        if (!season?.declaration) return 'The race office has not published the start declaration yet.';
        return send(
          {
            eid: args.eid,
            owner: args.owner,
            do: 'sign',
            agree: true,
            privacy: true,
            name: values.signed,
            ver: season.declVer || 1,
          },
          'Start declaration signed',
        );
      },
    };
  };
  // Put the panel above the schedule and My entries. If it fails for any reason, the page is shown without it.
  for (const page of ['schedule', 'enter']) {
    const view = VIEW[page];
    VIEW[page] = () => {
      const drawn = view();
      let card = '';
      try {
        card = nowCard();
      } catch (err) {
        console.error(err);
      }
      return card ? html`${card}${drawn}` : drawn;
    };
  }
  // The name of the Person In Charge when that is not the owner, else ''.
  const namedPic = eid => PLUG.picOther?.(eid) || '';
  // The name to suggest when declaring: the Person In Charge on the crew list, else the owner.
  const picName = eid => PLUG.picName?.(eid) || State.mine.profile?.name || '';
  // The boat and race at the top of each dialog.
  const line = (boatText, race) => html`<p><b>${boatText}</b>, ${raceName(race)}, ${Rules.fFull(race.date)}.</p>`;
  // The time now as a clock time with seconds, to start a finish time with.
  const nowLocal = () => Rules.toLocal(now()) + ':' + String(new Date(now()).getUTCSeconds()).padStart(2, '0');
  // Who is asking, and about which race. args has `entry` when the race office opened the dialog, `owner` and `eid`
  // when a named Person In Charge or a crew manager did, and `eid` alone when the owner did. Gives the race, the boat's name, its
  // day, the fields that tell the server which entry is meant (to), and the name to suggest.
  const askingAbout = args => {
    if (args.entry) {
      const entry = get('entries', args.entry);
      return {
        race: get('races', entry.raceId),
        boatText: boatName(entry.boatId),
        day: dayOf(entry),
        to: { entry: args.entry },
        name: '',
      };
    }
    if (args.owner) {
      const duty = charge.find(duty => duty.owner === args.owner && duty.eid === args.eid),
        entry = duty || PLUG.managedEntry(args.owner, args.eid);
      return {
        race: raceOf(entry),
        boatText: duty ? duty.boat : entry.boat.boat,
        day: entry.day,
        to: { eid: args.eid, owner: args.owner },
        name: State.mine.profile?.name || '',
      };
    }
    const entry = State.mine.entries[args.eid];
    return {
      race: raceOf(entry),
      boatText: State.mine.boats[entry.bid].name,
      day: days[args.eid],
      to: { eid: args.eid },
      name: picName(args.eid),
    };
  };
  // The two answers to "Going to start?", with the one given before chosen.
  const startForm = day =>
    html`
      <fieldset class="pick">
        ${[
          ['yes', 'Yes, we intend to start'],
          ['no', 'No, we will not start'],
        ].map(
          ([value, label]) =>
            html`
              <label class="check">
                <input type="radio" id="d-v-${value}" name="v" value="${value}" required ${
                  day?.start?.v === value && raw('checked')
                }>
                <span>${label}</span>
              </label>
            `,
        )}
      </fieldset>
    `;
  // Says whether the boat is going to start.
  DLG.daystart = args => {
    const { race, boatText, day, to } = askingAbout(args),
      dueAt = due(race);
    return {
      title: 'Going to start?',
      body: html`
        ${line(boatText, race)}
        <p>${dueAt ? `ISORA needs to know by ${Rules.fDT(dueAt)}. ` : ''}You can change this until the start.</p>
        ${startForm(day)}
      `,
      save: values => send({ ...to, do: 'start', v: values.v }, 'Recorded'),
    };
  };
  // A yes or no question whose "yes" opens more fields: those in the element d-<name>-more. chosen is the answer given
  // before ('yes', 'no' or ''), no and yes the words of the two answers. The penalties question (pen) sends "none" for
  // no, because that is what is saved.
  const yesNo = (name, legend, chosen, no, yes) =>
    html`
      <fieldset class="pick">
        <legend>${legend}</legend>
        ${[
          ['no', no],
          ['yes', yes],
        ].map(
          ([value, label]) =>
            html`
              <label class="check">
                <input type="radio" id="d-${name}-${value}" name="${name}" value="${
                  name === 'pen' && value === 'no' ? 'none' : value
                }" data-act-change="dayshow" data-question="${name}" ${chosen === value && raw('checked')}>
                <span>${label}</span>
              </label>
            `,
        )}
      </fieldset>
    `;
  // The questions of the finish declaration, filled in with what was declared before, if anything: penalties taken,
  // and instructions from the Coastguard or another authority.
  const finishForm = finish => {
    const authority = finish?.authority;
    return html`
      <p>Every boat sends this after each race, as well as the start declaration signed before it.</p>
      ${yesNo(
        'pen',
        'Penalties taken while racing',
        finish ? (finish.penalties && finish.penalties !== 'none' ? 'yes' : 'no') : '',
        'None',
        'We took one or more penalties',
      )}
      <div id="d-pen-more" hidden>
        ${field(
          'penalties',
          'Each penalty: what it was for, what you did, where and when',
          finish?.penalties !== 'none' ? finish?.penalties : '',
          { area: 3, wide: 1 },
        )}
      </div>
      ${yesNo(
        'told',
        'Instructions from the Coastguard, a harbour authority or similar',
        finish ? (authority ? 'yes' : 'no') : '',
        'We were given none',
        'We were given instructions',
      )}
      <div id="d-told-more" hidden>
        ${field('who', 'Who gave them: the vessel or authority', authority?.who, { wide: 1 })}
        ${field('what', 'What you were told to do', authority?.what, { area: 2, wide: 1 })}
        <div class="grid">
          ${field('engineOn', 'Engine started: position and time', authority?.engineOn, {
            hint: 'Leave empty if the engine was not used',
          })}
          ${field('engineOff', 'Engine stopped: position and time', authority?.engineOff)}
        </div>
        ${field('conditions', 'Weather, tide and visibility at the time', authority?.conditions, { area: 2, wide: 1 })}
        ${field('other', 'Anything else that bears on it', authority?.other, { area: 2, wide: 1 })}
      </div>
    `;
  };
  // Shows or hides the fields below a yes or no question.
  ACT.dayshow = data => {
    const on = $(`#d-${data.question}-yes`)?.checked,
      more = $(`#d-${data.question}-more`);
    if (more) more.hidden = !on;
  };
  // A finish declaration as the race office reads it.
  const declared = finish =>
    finish &&
    html`
      <h3>Finish declaration</h3>
      <dl class="said">
        <div><dt>Finish time</dt><dd>${finish.time.replace('T', ' ')}</dd></div>
        <div><dt>Declared by</dt><dd>${finish.name}</dd></div>
        ${finish.at && html`<div><dt>Sent</dt><dd>${Rules.fDT(finish.at)}, by ${finish.by}</dd></div>`}
        <div>
          <dt>Penalties taken</dt>
          <dd>
            ${
              finish.penalties
                ? finish.penalties === 'none'
                  ? 'None'
                  : finish.penalties
                : 'Not asked (declared before this was added)'
            }
          </dd>
        </div>
        ${
          finish.authority
            ? html`
              <div><dt>Instructions from</dt><dd>${finish.authority.who}</dd></div>
              <div><dt>Told to</dt><dd>${finish.authority.what}</dd></div>
              ${[
                ['engineOn', 'Engine started'],
                ['engineOff', 'Engine stopped'],
                ['conditions', 'Weather, tide, visibility'],
                ['other', 'Other'],
              ].map(
                ([key, label]) =>
                  finish.authority[key] && html`<div><dt>${label}</dt><dd>${finish.authority[key]}</dd></div>`,
              )}
            `
            : finish.penalties && html`<div><dt>Instructions from an authority</dt><dd>None</dd></div>`
        }
        ${finish.note && html`<div><dt>Note</dt><dd>${finish.note}</dd></div>`}
      </dl>
    `;
  // A retirement as the race office reads it.
  const retirement = retired =>
    retired &&
    html`
      <h3>Retirement</h3>
      <dl class="said">
        <div><dt>Time retired</dt><dd>${retired.time.replace('T', ' ')}</dd></div>
        <div><dt>Reason, and where heading</dt><dd>${retired.note || 'Not given'}</dd></div>
        ${retired.at && html`<div><dt>Sent</dt><dd>${Rules.fDT(retired.at)}, by ${retired.by}</dd></div>`}
      </dl>
    `;
  // The first thing still missing in the finish declaration as filled in, or nothing.
  const finishMissing = values => {
    if (!values.pen) return 'Say whether you took any penalties.';
    if (values.pen === 'yes' && !values.penalties.trim()) return 'Say what penalties you took.';
    if (!values.told)
      return 'Say whether you were given instructions by the Coastguard, a harbour authority or similar.';
    if (values.told === 'yes' && !(values.who.trim() && values.what.trim()))
      return 'Say who gave the instructions and what they were.';
    if (!values.correct) return 'Tick the finish declaration to send it.';
  };
  // The finish declaration as the server wants it (sayFinished in host/inc/raceday.php).
  const finishBody = values => {
    const { who, what, engineOn, engineOff, conditions, other } = values;
    return {
      do: 'finish',
      time: values.time,
      correct: true,
      name: values.name,
      note: values.note,
      pen: values.pen,
      penalties: values.penalties,
      told: values.told,
      authority: values.told === 'yes' ? { who, what, engineOn, engineOff, conditions, other } : null,
    };
  };
  // Declares the finish: the time and the finish declaration together.
  DLG.dayfinish = args => {
    const { race, boatText, day, to, name } = askingAbout(args);
    return {
      title: 'Declare finish',
      cta: 'Send finish declaration',
      body: html`
        ${line(boatText, race)}
        <div class="grid">
          ${field('time', 'Finish time, Irish and UK time', day?.finish?.time || nowLocal(), {
            type: 'datetime-local',
            step: 1,
            req: 1,
            hint: 'Hours, minutes and seconds',
          })}
        </div>
        ${finishForm(day?.finish)}
        ${field('note', 'Anything else the race office should know', day?.finish?.note, { area: 2, wide: 1 })}
        ${check('correct', 'We completed the race in line with the rules that apply and the sailing instructions.')}
        ${field('name', 'Full name of the Person In Charge', day?.finish?.name || name, { req: 1 })}
      `,
      after: () => {
        for (const question of ['pen', 'told']) ACT.dayshow({ question });
      },
      save: values => finishMissing(values) || send({ ...to, ...finishBody(values) }, 'Finish declared'),
    };
  };
  // Reports a retirement. It says plainly that this does not replace calling the race office or the Coastguard.
  DLG.dayretire = args => {
    const { race, boatText, day, to } = askingAbout(args);
    return {
      title: 'Retirement',
      cta: 'Send',
      body: html`
        ${line(boatText, race)}
        <p class="note">${STAY}</p>
        <div class="grid">
          ${field('time', 'Time you retired, Irish and UK time', (day?.retired?.time || nowLocal()).slice(0, 16), {
            type: 'datetime-local',
            req: 1,
          })}
        </div>
        ${field('note', 'Reason, and where you are heading', day?.retired?.note, { area: 2, wide: 1 })}
      `,
      save: values => send({ ...to, do: 'retire', time: values.time, note: values.note }, 'Retirement sent'),
    };
  };

  // ---------- The race office's side ----------
  // The race day of any entry. An entry worked out from old results counts as recorded elsewhere.
  const dayOf = entry =>
    State.all.raceday.get(entry.portal ? entry.portal.uid + '~' + entry.portal.eid : 'office~' + entry.id) ||
    (entry.src === 'results' ? { old: true } : undefined);
  // A boat that is not starting needs no crew list.
  PLUG.officeNeed = (entry, race) => (dayOf(entry)?.start?.v === 'no' ? null : earlierOfficeNeed(entry, race));
  // Whether a boat is going to start.
  PLUG.officeStart = (entry, race) => intent(dayOf(entry), race);
  // Its finish declaration: that it was sent or the boat retired or, without either, whether it is due. That is from
  // the start on.
  PLUG.officeFinish = (entry, race) => {
    const day = dayOf(entry);
    if (day?.old) return endState(day, race);
    if (day?.finish) return ['ok', 'Submitted'];
    if (day?.retired) return ['', 'Retired'];
    if (day?.start?.v === 'no') return ['', begun(race) ? 'Did not start' : 'Not needed'];
    return begun(race) ? ['warn', 'Due'] : ['', 'Not due'];
  };
  // The race day state of an entry in one: before the start whether it is going to start, afterwards how it ended.
  PLUG.officeDay = (entry, race) => (begun(race) ? endState : intent)(dayOf(entry), race);
  // For the page "Race day": by when owners say whether they will start.
  PLUG.officeDayBy = due;
  // Whether a boat is not going to start.
  PLUG.officeOut = entry => dayOf(entry)?.start?.v === 'no';
  // To do, from two days before a race until 14 days after it: boats that retired, boats that have not said whether
  // they start, once that is overdue, and boats not accounted for after the start.
  PLUG.todo = season => [
    ...earlierTodo(season),
    ...seasonRaces(season.id)
      .filter(
        race =>
          race.status !== 'cancelled' &&
          now() > Rules.start(race) - 2 * Rules.DAY &&
          now() < Rules.start(race) + OPEN_FOR,
      )
      .flatMap(race => {
        const entries = Admin.entries(entry => entry.raceId === race.id).filter(Rules.active),
          gone = entries.filter(entry => dayOf(entry)?.retired).length,
          open = begun(race)
            ? entries.filter(entry => endState(dayOf(entry), race)[0] === 'warn').length
            : Rules.toMs(due(race)) <= now()
              ? entries.filter(entry => !dayOf(entry)?.start).length
              : 0;
        return [
          gone && [`${race.code}: ${gone} ${gone === 1 ? 'boat has' : 'boats have'} retired`, 'admin-day-' + race.id],
          open && [
            `${race.code}: ${open} ${open === 1 ? 'boat has' : 'boats have'} not ${begun(race) ? 'declared a finish or retirement' : 'said if they will start'}`,
            'admin-day-' + race.id,
          ],
        ];
      }),
  ];
  // A column for the list of entries, before the last two (fee and state).
  entryCols.splice(-2, 0, [
    'day',
    'Race day',
    entry => {
      const race = get('races', entry.raceId);
      return race && chip(...PLUG.officeDay(entry, race));
    },
  ]);
  // The boats in a race, each with its day.
  const dayRows = race =>
    Admin.entries(entry => entry.raceId === race.id)
      .filter(Rules.active)
      .map(entry => ({ ...entry, day: dayOf(entry) }));
  // The YB fleet sheet is a file the server makes (host/inc/fleetsheet.php).
  const fleetLink = race =>
    html`
      <a class="cta ghost" href="${Host.url('fleetsheet')}&race=${encodeURIComponent(race.id)}" download>
        YB fleet sheet
      </a>
    `;
  // The fleet sheet button on the pages Entries and Race day.
  PLUG.raceTools = rid => {
    const race = get('races', rid);
    return race && fleetLink(race);
  };

  // What the page "Race day" (app/admin-day.js) shows of all this. entries are the race's accepted entries.
  //
  // What stands in a boat's cell, given its state as a label. A finish or a retirement is only the label: pressing it
  // opens all that was declared, where it can be changed too. Otherwise there is a button below it, to record what the
  // race office was told.
  PLUG.officeDayCell = (entry, label) => {
    const race = get('races', entry.raceId),
      day = dayOf(entry),
      open = words => btn('open', words, { dialog: 'dayoffice', id: entry.id }, 'text');
    if (begun(race) && (day?.finish || day?.retired)) return open(label);
    return html`
      ${label}
      ${begun(race) && day?.start?.v === 'yes' && html`<br><small>Said it would start</small>`}
      <br>
      ${open('Edit')}
    `;
  };
  // How many boats are starting, and once the race has begun how it ended for them. A missing declaration is only
  // counted: the race office decides what it means.
  PLUG.officeDayCounts = (race, entries) => {
    const count = test => entries.filter(entry => test(dayOf(entry))).length,
      missing = count(day => endState(day, race)[0] === 'warn'),
      starting = `${count(day => day?.start?.v === 'yes')} starting, ${count(day => day?.start?.v === 'no')} not starting`,
      // Boats whose finish declaration the race office should read before it scores the race.
      toRead = entries.filter(entry => {
        const finish = dayOf(entry)?.finish;
        return finish?.authority || (finish?.penalties && finish.penalties !== 'none');
      });
    if (!begun(race)) return html`<p>${starting}.</p>`;
    return html`
      <p>
        ${starting}, ${count(day => day?.finish)} finished, ${count(day => day?.retired)} retired. ${
          missing > 0 && chip('warn', `${missing} not accounted for`)
        }
      </p>
      ${
        toRead.length > 0 &&
        html`<p>Penalties or instructions declared: ${toRead.map(entry => boatName(entry.boatId)).join(', ')}.</p>`
      }
    `;
  };
  // The export button, once there is a finish or retirement to export.
  PLUG.officeDayExport = (race, entries) =>
    entries.some(entry => dayOf(entry)?.finish || dayOf(entry)?.retired) &&
    btn('daycsv', 'Export finish times', { race: race.id });
  // The instructions a boat was given by the Coastguard or another authority, in one line for the file.
  const authorityText = ({ who, what, engineOn, engineOff, conditions, other }) =>
    [
      who + ': ' + what,
      engineOn && 'Engine started ' + engineOn,
      engineOff && 'Engine stopped ' + engineOff,
      conditions,
      other,
    ]
      .filter(Boolean)
      .join('. ');
  // Saves the finish times as a file for the scorer. RET is retired and DNS did not start, as in Sailwave.
  ACT.daycsv = data => {
    const race = get('races', data.race);
    return save(
      `isora-${Rules.slug(race.code)}-finishes.csv`,
      Rules.csv([
        [
          'SailNo',
          'Boat',
          'Class',
          'Finish date',
          'Finish time',
          'Code',
          'Declared by',
          'Note',
          'Penalties taken',
          'Authority instructions',
          'Double-handed',
          'IRC class',
        ],
        ...dayRows(race).map(entry => {
          const boat = get('boats', entry.boatId) || {},
            finish = entry.day?.finish,
            retired = entry.day?.retired;
          return [
            boat.sail,
            boat.name,
            entry.cls,
            finish?.time.slice(0, 10),
            finish && clockTime(finish.time),
            finish ? '' : retired ? 'RET' : entry.day?.start?.v === 'no' ? 'DNS' : '',
            finish?.name,
            finish?.note || retired?.note,
            finish?.penalties,
            finish?.authority && authorityText(finish.authority),
            PLUG.officeTwo?.(entry) ? 'Yes' : '',
            Rules.ircClass(get('seasons', race.seasonId), entry.cls, Rules.num(Admin.need(entry).rate.tcc)) || '',
          ];
        }),
      ]),
      'Finish times',
    );
  };
  // One boat's race day for the race office, who can record what an owner said by phone.
  DLG.dayoffice = args => {
    const entry = Admin.full(get('entries', args.id)),
      race = get('races', entry.raceId),
      day = dayOf(entry),
      hasBegun = begun(race);
    return {
      title: `${boatName(entry.boatId)}, ${raceName(race)}`,
      extra:
        (day?.finish || day?.retired) &&
        btn('dayclear', day.finish ? 'Clear finish' : 'Clear retirement', { id: args.id }, 'text bad'),
      body: html`
        <dl class="need">
          ${[
            ['Going to start', intent(day, race)],
            ['Finish declaration', hasBegun ? endState(day, race) : ['', 'Due after the race']],
          ].map(([label, state]) => html`<div><dt>${label}</dt><dd>${chip(...state)}</dd></div>`)}
        </dl>
        ${PLUG.officePic?.(entry) && html`<p>Person In Charge: <b>${PLUG.officePic(entry)}</b></p>`}
        ${PLUG.officeTwo?.(entry) && html`<p>${chip('', 'Double-handed')}</p>`}
        ${declared(day?.finish)}
        ${retirement(day?.retired)}
        <p>Record something the owner or the Person In Charge told you:</p>
        <div class="act">
          ${btn('open', 'Going to start', { dialog: 'daystart', entry: args.id })}
          ${hasBegun && btn('open', day?.finish ? 'Edit finish' : 'Finish', { dialog: 'dayfinish', entry: args.id })}
          ${
            hasBegun &&
            btn('open', day?.retired ? 'Edit retirement' : 'Retirement', { dialog: 'dayretire', entry: args.id })
          }
        </div>
        ${
          day?.log &&
          html`
            <h3>History</h3>
            <ul class="log">
              ${[...day.log].reverse().map(line => html`<li>${Rules.fDT(line.at)}, ${line.who}: ${line.msg}</li>`)}
            </ul>
          `
        }
      `,
    };
  };
  // Takes back a finish or retirement entered by mistake. What was said stays in the history.
  ACT.dayclear = async (data, element) => {
    if (!twice(element, 'Press again to clear')) return;
    const err = await send({ entry: data.id, do: 'clear' }, 'Cleared');
    if (err) return toast(err, true);
    openDlg('dayoffice', { id: data.id });
  };

  // ---------- The entries feed ----------
  // The feed's address and key, on the page "Website links". host/ENTRIES-FEED.md describes the feed.
  PLUG.share = () => {
    const feedKey = get('settings', 'feedkey');
    return html`
      <h2>Entries for other race software</h2>
      <p>
        A race office, such as Pwllheli's, can read each race's boats, the IRC certificate declared and its rating. It is read-only and has no contact or crew details. ${
          feedKey ? `The current key was made ${Rules.fDT(feedKey.made)}.` : 'It is switched off until you make a key.'
        }
      </p>
      <p><code>${new URL(Host.feed || 'api.php?a=races', State.host).href}</code></p>
      <div class="act">
        ${btn('feedkey', feedKey ? 'Make a new key' : 'Make a key', { on: 1 })}
        ${feedKey && btn('feedkey', 'Switch off', {}, 'text bad')}
      </div>
    `;
  };
  // Makes a new key, which stops the old one, or switches the feed off. The server keeps only a scrambled copy of
  // the key, so it can be shown just once.
  ACT.feedkey = async (data, element) => {
    if (
      get('settings', 'feedkey') &&
      !twice(element, data.on ? 'Press again: the old key stops working' : 'Press again to switch off')
    )
      return;
    const reply = await Host.api('feedkey', { on: !!data.on });
    if (reply.key)
      openDlg('text', {
        text: reply.key,
        what: 'Key for the entries feed. It is shown only once, so give it to the other race office privately',
      });
    else toast('Switched off');
  };
}
