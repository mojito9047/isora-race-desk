/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Ratings looked up in the published IRC and YTC lists. The server does it (inc/ratings.php): this asks it to when something is due,
   and shows the race office what was found. */
L.byList = true;
{
  let busy = false;
  const look = async now => {
    if (busy) return;
    busy = true;
    try {
      return await Host.api('ratings', { now });
    } finally {
      busy = false;
    }
  };
  Host.part('due', () => {
    look(false).catch(() => {});
  }); // whoever has a page open sets it off

  const NAME = { irc: 'IRC', ytc: 'YTC' },
    one = r => html`${r.name} ${r.sail}${r.sec ? ', secondary' : ''}, ${L.tcc(r.tcc)}`;
  const scheme = cls => (L.isYtc(cls) ? 'ytc' : 'irc'),
    typed = b => {
      const r = L.latest(b?.ratings, now());
      return { primary: r?.p ?? null, secondary: r?.s ?? null };
    };
  const REASON = {
    none: n => `No boat with this name or sail number is on the ${n} list.`,
    check: n =>
      `The ${n} list has no boat with both this name and this sail number. If one of these is the boat, correct the name or sail number on the Boats page, and the rating is looked up again. Or set the rating yourself.`,
    many: n => `The ${n} list has more than one certificate for this boat, with different ratings.`,
    nocert: n => `The boat is on the ${n} list, but without this certificate, or without a rating for this class.`,
    late: n => `The only certificate on the ${n} list was issued after the rating deadline.`,
  };
  const near = l => l?.length > 0 && html`<ul class="near">${l.map(r => html`<li>${one(r)}</li>`)}</ul>`;
  const why = (st, cls, l) => st && REASON[st] && html`<p class="note">${REASON[st](NAME[scheme(cls)])}</p>${near(l)}`;

  /* For a boat: what the list says today, next to what was typed. */
  const says = b => {
    const l = b.list,
      t = typed(b);
    if (!l) return html`<p>Not looked up yet.</p>`;
    if (l.st !== 'ok') return why(l.st, b.cls, l.near);
    return html`<dl class="need">
        ${[
          ['Primary', l.p, t.primary],
          ['Secondary', l.s, t.secondary],
        ]
          .filter(x => x[1] || x[2] != null)
          .map(
            ([k, r, own]) =>
              html`<div>
                <dt>${k}</dt>
                <dd>${r ? html`<b>${L.tcc(L.listed(b, b.cls, k.toLowerCase())) || 'No rating for this class'}</b>` : 'Not listed'}</dd><small>${[r?.no && 'certificate ' + r.no, r?.issued && 'issued ' + L.fFull(r.issued), own != null && L.tcc(own) !== L.tcc(L.listed(b, b.cls, k.toLowerCase())) && 'owner gave ' + L.tcc(own)].filter(Boolean).join(', ')}</small></div>`,
          )}
      </dl>`;
  };
  // Hook "boatRating": the pages call it if it is there.
  PLUG.boatRating = b =>
    b.id &&
    html`<h3>On the ${NAME[scheme(b.cls)]} list today</h3>${says(b)}<p class="sub">Each race uses this list as it stands at the race's rating deadline. The ratings typed above are only for information.</p>`;

  /* For an entry: what the race uses and why. */
  PLUG.entryRating = (e, r, b) => {
    const rs = L.ratingState(e, b, r, now()),
      k = e.look,
      t = typed(b)[rs.cert],
      n = NAME[scheme(e.cls)];
    const found =
      k?.tcc != null
        ? html`${L.tcc(k.tcc)}, ${k.cert}${k.no ? `, certificate ${k.no}` : ''}${k.issued ? `, issued ${L.fFull(k.issued)}` : ''}`
        : k
          ? L.LOOK[k.st]
          : null;
    return html`${
      e.lock?.by === 'office'
        ? html`<p><b>${L.tcc(e.lock.tcc)}</b> (${e.lock.cert}), set by the race office: ${e.lock.why}</p>${found && html`<p>${n} list at the deadline: ${found}.</p>`}`
        : e.lock?.by === 'results'
          ? html`<p><b>${L.tcc(e.lock.tcc)}</b>, the rating in the race results.</p>`
          : e.lock
            ? html`<p><b>${L.tcc(e.lock.tcc)}</b> (${e.lock.cert}), ${e.lock.by === 'list' ? html`from the ${n} list as at the deadline, ${L.fDT(r.ratingBy)}.${k?.no ? ` Certificate ${k.no}${k.issued ? `, issued ${L.fFull(k.issued)}` : ''}.` : ''}` : 'recorded before ratings were looked up in the list.'}</p>`
            : rs.passed
              ? k
                ? why(k.st, e.cls, k.near)
                : html`<p>The deadline has passed. The rating is being looked up.</p>`
              : html`<p>${rs.tcc != null ? html`<b>${L.tcc(rs.tcc)}</b> (${rs.cert}) on the ${n} list today. ` : ''}The race's rating is looked up just after the deadline, ${L.fDT(r.ratingBy)}.</p>${rs.tcc == null && why(rs.st, e.cls, b.list?.near)}`
    }
      ${t != null && L.tcc(t) !== L.tcc(rs.tcc) && html`<p class="sub">The owner gave ${L.tcc(t)}. That is only for information.</p>`}`;
  };

  /* The state of the lists, on the Boats page and, when something is wrong, under To do. */
  const state = () => get('settings', 'ratings') || {},
    used = () => [...new Set(list('boats').map(b => scheme(b.cls)))];
  // Hook "lists": the pages call it if it is there.
  PLUG.lists = () =>
    html`<div class="facts lists">
        <div>
          ${used().map(k => {
            const s = state()[k];
            return html`<p><b>${NAME[k]} list</b> ${s?.at ? `read ${L.fDT(s.at)}, ${s.n.toLocaleString('en-GB')} certificates${s.published ? `, published ${L.fDay(L.toLocal(s.published).slice(0, 10))}` : ''}.` : 'not read yet.'}${s?.error && html` ${chip('bad', 'Last try failed')} ${s.error}. It is tried again by itself.`}</p>`;
          })}<p class="sub">Read once a day, and again just after each rating deadline.</p>
        </div>
        <div class="act">
          ${btn('looknow', 'Read the lists now')}
        </div>
      </div>`;
  // Button action "looknow" (data-act="looknow").
  ACT.looknow = async (d, el) => {
    el.disabled = true;
    try {
      const r = await look(true);
      toast(r?.wrong ? 'Could not be read. ' + r.wrong : 'The lists are up to date', !!r?.wrong);
    } catch (e) {
      toast(e.text || 'The lists could not be read. Try again.', true);
    }
    el.disabled = false;
  };
  // Button action "relook" (data-act="relook").
  ACT.relook = async (d, el) => {
    if (!twice(el, 'Press again to drop the override')) return;
    const e = get('entries', d.id);
    await Store.patch('entries', d.id, {
      lock: null,
      look: null,
      log: note(e, 'Override dropped, rating to be taken from the list again'),
    });
    $('#dlg').close();
    toast('The rating is looked up again');
  };
  const todo = PLUG.todo;
  // Hook "todo": the pages call it if it is there.
  PLUG.todo = s => {
    const t = now(),
      open = Admin.entries(e => e.seasonId === s.id).filter(e => {
        const r = get('races', e.raceId);
        return (
          L.active(e) && r && r.status !== 'cancelled' && L.start(r) > t && ['bad'].includes(Admin.need(e).rating[0])
        );
      }),
      n = new Set(open.map(e => e.boatId)).size;
    return [
      ...(todo?.(s) || []),
      n && [`${n} ${n === 1 ? 'boat has' : 'boats have'} no rating from the list`, 'admin-boats'],
      ...used()
        .filter(k => state()[k]?.fails > 2)
        .map(k => [`The ${NAME[k]} list could not be read: ${state()[k].error}`, 'admin-boats']),
    ];
  };
}
