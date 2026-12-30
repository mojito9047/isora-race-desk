/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Ratings looked up in the published IRC and YTC lists. The server reads the lists and does the matching
// (host/inc/ratings.php). This file switches the pages over to that way of working, asks the server to look when
// something is due, and shows the race office what was found and why a boat could not be matched.
//
// What the server finds is saved in two places:
// - boat.list: what today's list says about a boat: { k, st, p, s, near } (see Rules.listed);
// - entry.look: what the list said at the race's rating deadline: { st, tcc, cert, no, issued, near }. If a
//   rating was found, entry.lock holds it, and that is what the race uses.
// st is 'ok' or a key of Rules.LOOK. near holds rows of the list that nearly matched, to help the race office.
Rules.byList = true;
{
  let busy = false;
  // Asks the server to look ratings up. now true reads the lists again at once, false only does what is due. busy
  // stops a second request while one is under way.
  const look = async now => {
    if (busy) return;
    busy = true;
    try {
      return await Host.api('ratings', { now });
    } finally {
      busy = false;
    }
  };
  // The server says that a look-up is due, because it cannot start one by itself. Whoever has a page open,
  // competitor or race office, sets it off.
  Host.part('due', () => {
    look(false).catch(() => {});
  });

  // Names of the two lists, and one row of a list in words.
  const NAME = { irc: 'IRC', ytc: 'YTC' },
    one = row => html`${row.name} ${row.sail}${row.sec ? ', secondary' : ''}, ${Rules.tcc(row.tcc)}`;
  // Which list an entry class uses, and the ratings the owner last typed.
  const scheme = cls => (Rules.isYtc(cls) ? 'ytc' : 'irc'),
    typed = boat => {
      const typedRating = Rules.latest(boat?.ratings, now());
      return { primary: typedRating?.p ?? null, secondary: typedRating?.s ?? null };
    };
  // Why there is no rating, in full sentences. The keys are those of Rules.LOOK.
  const REASON = {
    none: listName => `No boat with this name or sail number is on the ${listName} list.`,
    check: listName =>
      `The ${listName} list has no boat with both this name and this sail number. If one of these is the boat, correct the name or sail number on the Boats page, and the rating is looked up again. Or set the rating yourself.`,
    many: listName => `The ${listName} list has more than one certificate for this boat, with different ratings.`,
    nocert: listName =>
      `The boat is on the ${listName} list, but without this certificate, or without a rating for this class.`,
    late: listName => `The only certificate on the ${listName} list was issued after the rating deadline.`,
  };
  // The rows of the list that nearly matched.
  const nearRows = rows =>
    rows?.length > 0 && html`<ul class="near">${rows.map(row => html`<li>${one(row)}</li>`)}</ul>`;
  // The reason as a note, with those rows. state is a key of Rules.LOOK; for 'ok' there is nothing to say.
  const whyNoRating = (state, cls, rows) =>
    state && REASON[state] && html`<p class="note">${REASON[state](NAME[scheme(cls)])}</p>${nearRows(rows)}`;

  // What today's list says about a boat, beside what its owner typed.
  const says = boat => {
    const listed = boat.list,
      typedRating = typed(boat);
    if (!listed) return html`<p>Not looked up yet.</p>`;
    if (listed.st !== 'ok') return whyNoRating(listed.st, boat.cls, listed.near);
    return html`
      <dl class="need">
        ${[
          ['Primary', listed.p, typedRating.primary],
          ['Secondary', listed.s, typedRating.secondary],
        ]
          .filter(x => x[1] || x[2] != null)
          .map(
            ([certName, row, own]) =>
              html`
                <div>
                  <dt>${certName}</dt>
                  <dd>
                    ${
                      row
                        ? html`
                          <b>
                            ${
                              Rules.tcc(Rules.listed(boat, boat.cls, certName.toLowerCase())) ||
                              'No rating for this class'
                            }
                          </b>
                        `
                        : 'Not listed'
                    }
                  </dd>
                  <small>
                    ${[
                      row?.no && 'certificate ' + row.no,
                      row?.issued && 'issued ' + Rules.fFull(row.issued),
                      own != null &&
                        Rules.tcc(own) !== Rules.tcc(Rules.listed(boat, boat.cls, certName.toLowerCase())) &&
                        'owner gave ' + Rules.tcc(own),
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </small>
                </div>
              `,
          )}
      </dl>
    `;
  };
  // Added to the race office's boat dialog.
  PLUG.boatRating = boat =>
    boat.id &&
    html`
      <h3>On the ${NAME[scheme(boat.cls)]} list today</h3>
      ${says(boat)}
      <p class="sub">
        Each race uses this list as it stands at the race's rating deadline. The ratings typed above are only for information.
      </p>
    `;

  // Added to the race office's entry dialog: which rating the race uses and where it came from. In this order: set
  // by the race office; from old results; fixed from the list, or before lists were used; after the deadline but
  // not fixed, why not; and before the deadline, what the list says today.
  PLUG.entryRating = (entry, race, boat) => {
    const rating = Rules.ratingState(entry, boat, race, now()),
      looked = entry.look,
      typedRating = typed(boat)[rating.cert],
      listName = NAME[scheme(entry.cls)];
    // What the look-up after the deadline gave, in words.
    const found =
      looked?.tcc != null
        ? html`
          ${Rules.tcc(looked.tcc)}, ${looked.cert}
          ${looked.no ? `, certificate ${looked.no}` : ''}
          ${looked.issued ? `, issued ${Rules.fFull(looked.issued)}` : ''}
        `
        : looked
          ? Rules.LOOK[looked.st]
          : null;
    // The rating the race uses and where it came from.
    const ratingUsed = () => {
      const lock = entry.lock;
      if (lock?.by === 'office')
        return html`
          <p><b>${Rules.tcc(lock.tcc)}</b> (${lock.cert}), set by the race office: ${lock.why}</p>
          ${found && html`<p>${listName} list at the deadline: ${found}.</p>`}
        `;
      if (lock?.by === 'results') return html`<p><b>${Rules.tcc(lock.tcc)}</b>, the rating in the race results.</p>`;
      if (lock) {
        const issued = looked?.issued ? `, issued ${Rules.fFull(looked.issued)}` : '';
        return html`
          <p>
            <b>${Rules.tcc(lock.tcc)}</b> (${lock.cert}), ${
              lock.by === 'list'
                ? html`
                  from the ${listName} list as at the deadline, ${Rules.fDT(race.ratingBy)}.
                  ${looked?.no ? ` Certificate ${looked.no}${issued}.` : ''}
                `
                : 'recorded before ratings were looked up in the list.'
            }
          </p>
        `;
      }
      if (rating.passed)
        return looked
          ? whyNoRating(looked.st, entry.cls, looked.near)
          : html`<p>The deadline has passed. The rating is being looked up.</p>`;
      return html`
        <p>
          ${
            rating.tcc != null
              ? html`<b>${Rules.tcc(rating.tcc)}</b> (${rating.cert}) on the ${listName} list today. `
              : ''
          }
          The race's rating is looked up just after the deadline, ${Rules.fDT(race.ratingBy)}.
        </p>
        ${rating.tcc == null && whyNoRating(rating.st, entry.cls, boat.list?.near)}
      `;
    };
    return html`
      ${ratingUsed()}
      ${
        typedRating != null &&
        Rules.tcc(typedRating) !== Rules.tcc(rating.tcc) &&
        html`<p class="sub">The owner gave ${Rules.tcc(typedRating)}. That is only for information.</p>`
      }
    `;
  };

  // How the last reading of each list went (settings/ratings).
  const state = () => get('settings', 'ratings') || {};
  // Which lists the boats on file need.
  const listsUsed = () => [...new Set(list('boats').map(boat => scheme(boat.cls)))];
  // The state of the lists, on the Boats page.
  PLUG.lists = () =>
    html`
      <div class="facts lists">
        <div>
          ${listsUsed().map(scheme => {
            const listState = state()[scheme];
            return html`
              <p>
                <b>${NAME[scheme]} list</b> ${
                  listState?.at
                    ? `read ${Rules.fDT(listState.at)}, ${listState.n.toLocaleString('en-GB')} certificates${listState.published ? `, published ${Rules.fDay(Rules.toLocal(listState.published).slice(0, 10))}` : ''}.`
                    : 'not read yet.'
                }
                ${
                  listState?.error &&
                  html` ${chip('bad', 'Last try failed')} ${listState.error}. It is tried again by itself.`
                }
              </p>
            `;
          })}
          <p class="sub">Read once a day, and again just after each rating deadline.</p>
        </div>
        <div class="act">${btn('looknow', 'Read the lists now')}</div>
      </div>
    `;
  // Reads the lists now. The server refuses to do that too often.
  ACT.looknow = async (data, element) => {
    element.disabled = true;
    try {
      const reply = await look(true);
      toast(reply?.wrong ? 'Could not be read. ' + reply.wrong : 'The lists are up to date', !!reply?.wrong);
    } catch (error) {
      toast(error.text || 'The lists could not be read. Try again.', true);
    }
    element.disabled = false;
  };
  // Drops a rating the race office set by hand, so that the server looks the entry up again.
  ACT.relook = async (data, element) => {
    if (!twice(element, 'Press again to drop the override')) return;
    const entry = get('entries', data.id);
    await Store.patch('entries', data.id, {
      lock: null,
      look: null,
      log: note(entry, 'Override dropped, rating to be taken from the list again'),
    });
    $('#dlg').close();
    toast('The rating is looked up again');
  };
  const earlierTodo = PLUG.todo;
  // To do: boats without a rating for a race ahead, and a list that failed to be read three times or more.
  PLUG.todo = season => {
    const time = now(),
      open = Admin.entries(entry => entry.seasonId === season.id).filter(entry => {
        const race = get('races', entry.raceId);
        return (
          Rules.active(entry) &&
          race &&
          race.status !== 'cancelled' &&
          Rules.start(race) > time &&
          Admin.need(entry).rating[0] === 'bad'
        );
      }),
      count = new Set(open.map(entry => entry.boatId)).size;
    return [
      ...(earlierTodo?.(season) || []),
      count && [`${count} ${count === 1 ? 'boat has' : 'boats have'} no rating from the list`, 'admin-boats'],
      ...listsUsed()
        .filter(scheme => state()[scheme]?.fails > 2)
        .map(scheme => [`The ${NAME[scheme]} list could not be read: ${state()[scheme].error}`, 'admin-boats']),
    ];
  };
}
