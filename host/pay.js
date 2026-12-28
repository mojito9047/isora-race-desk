/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Entry fees and PayPal, on ISORA's own hosting. The server works out what is due; this only shows it. */
{
  let pay = { mode: '', fees: {}, unsure: [] };
  S.all.payments = new Map();
  const KEY = 'rd-paid',
    test = () => pay.mode === 'sandbox',
    left = f => Math.round((f.due - f.paid) * 100) / 100;
  Host.part('fees', p => {
    pay = p;
    changed();
  });
  const settle = order => Host.api('paid', { order });
  const start = Host.start,
    mine = PLUG.mine;

  Host.start = async sign => {
    await start(sign);
    if (!Host.me().id) {
      if (localStorage.getItem(KEY)) sign('login', 'Sign in again to finish your payment.');
      return;
    }
    claude.use('db').then(
      db =>
        Host.me().role === 'admin' &&
        db.collection('payments').onSnapshot(q => {
          S.all.payments = new Map(q.docs.map(d => [d.id, { ...d.data(), id: d.id }]));
          changed();
        }),
    );
    const back = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    if (back === 'cancelled') setTimeout(() => toast('Payment cancelled. Nothing has been charged.'), 800);
    for (const order of new Set([...(back && back !== 'cancelled' ? [back] : []), ...pay.unsure])) {
      let text;
      try {
        const r = await settle(order);
        text =
          r.status === 'paid'
            ? `PayPal has confirmed your payment of ${L.money(r.amount, r.currency)}.${test() ? ' This was a test, so no real money was taken.' : ''}`
            : r.status === 'pending'
              ? 'PayPal has your payment and is still clearing it. It shows here as paid once that is done.'
              : 'PayPal has not taken a payment. You can try again.';
      } catch (e) {
        text = e.text || why(e);
      }
      setTimeout(() => openDlg('payresult', { text }), 900);
    }
  };
  // Dialog "payresult": returns its title, body and what Save does.
  DLG.payresult = a => ({ title: 'Entry fees', body: html`<p>${a.text}</p>` });

  /* ---------- the owner ---------- */
  const amount = f =>
    html`${f.waiting ? chip('', 'PayPal is clearing a payment') : left(f) > 0 ? chip('warn', L.money(left(f), f.currency) + ' due') : chip('ok', 'Paid')}`;
  const TYPE = { single: 'per race', block: 'block entry', sponsor: 'sponsor entry' };
  const button = f =>
    pay.mode &&
    !f.waiting &&
    left(f) > 0 &&
    btn('pay', `Pay ${L.money(left(f), f.currency)}`, { sid: f.sid, bid: f.bid }, 'primary');
  const seasonBy = id => pubSeasons().find(s => s.id === id) || get('seasons', id);
  /* How to pay, in the race office's words. The only way when PayPal is not set up, otherwise the other way. */
  const howTo = sid => {
    const t = (pay.how?.[sid] || '').trim();
    return t
      ? html`<div class="paynote"><b>${pay.mode ? 'Other ways to pay' : 'How to pay'}</b>${t.split(/\n+/).map(x => html`<p>${x}</p>`)}
        </div>`
      : !pay.mode &&
          html`<p class="sub">You cannot pay online yet. Contact the race office about how to pay. Payments show here once recorded.</p>`;
  };
  const AUTO = {
    off: 'No, the race office accepts each one',
    paid: 'Yes, once the fees are paid',
    now: 'Yes, as soon as they are sent',
  };
  const notes = sid =>
    html`${test() ? html`<p class="note">PayPal is in test mode. No real money is taken.</p>` : ''}${pay.mode && html`<p class="sub">You pay on PayPal's own page, by card or with a PayPal account. If you pay another way, the race office records it here.</p>`}${howTo(sid)}`;
  // Hook "mine": the pages call it if it is there.
  PLUG.mine = () => {
    const fs = Object.values(pay.fees);
    return html`${
      fs.length > 0 &&
      html`<h2>Entry fees</h2>${fs.map(
        f => html`<article class="entry">
            <header>
              <div>
                <h3>${f.boat}</h3>
                <p>${f.season}, ${TYPE[f.cat]}. ${L.money(f.due, f.currency)} in all, ${L.money(f.paid, f.currency)} paid.${f.capped ? ' You have reached the block entry fee, the most a boat pays for the season, so further races add nothing.' : ''}${left(f) < 0 ? ` That is ${L.money(-left(f), f.currency)} more than is due. Ask the race office about a refund.` : ''}</p>
              </div>
              ${amount(f)}
            </header>
            ${button(f) && html`<footer>${button(f)}</footer>`}
          </article>`,
      )}${[...new Set(fs.map(f => f.sid))].map(notes)}`
    }${mine()}`;
  };
  // Hook "fee": the pages call it if it is there.
  PLUG.fee = (e, r) => {
    const f = pay.fees[r.seasonId + '_' + e.bid];
    return f
      ? f.waiting
        ? ['', 'Payment clearing']
        : left(f) > 0
          ? ['warn', L.money(left(f), f.currency) + ' due']
          : ['ok', 'Paid']
      : ['ok', 'Nothing due'];
  };
  // Hook "payText": the pages call it if it is there.
  PLUG.payText = sid =>
    html`${pay.mode ? 'You can pay as soon as you send the entry.' : 'How to pay is shown once you send the entry.'}${seasonBy(sid)?.auto === 'paid' ? ' Your entry is accepted once it is paid.' : ''}`;
  // Hook "waiting": the pages call it if it is there.
  PLUG.waiting = r => seasonBy(r.seasonId)?.auto === 'paid' && 'Accepted once paid';
  // Hook "sentEntry": the pages call it if it is there.
  PLUG.sentEntry = async (sid, bid) => {
    const f = pay.fees[sid + '_' + bid];
    if (f && left(f) > 0 && !f.waiting) setTimeout(() => openDlg('paynow', { key: sid + '_' + bid }), 60);
  };
  // Dialog "paynow": returns its title, body and what Save does.
  DLG.paynow = a => {
    const f = pay.fees[a.key];
    return {
      title: 'Entry sent',
      extra: button(f),
      body: html`<p>Your entry has been sent. <b>${L.money(left(f), f.currency)}</b> is due now for ${f.boat}.</p>${notes(f.sid)}<p class="sub">${pay.mode ? 'You can also pay later from My entries.' : 'My entries shows this again.'} ${seasonBy(f.sid)?.auto === 'paid' ? 'The entry is accepted once it is paid.' : 'Until then the race office sees the entry as unpaid.'}</p>`,
    };
  };
  // Button action "pay" (data-act="pay").
  ACT.pay = async (d, el) => {
    el.disabled = true;
    try {
      const r = await Host.api('pay', { sid: d.sid, bid: d.bid });
      if (!/^https:\/\/([a-z0-9-]+\.)*paypal\.com\//.test(r.go) && !/^http:\/\/localhost[:/]/.test(r.go))
        throw { text: 'PayPal gave an address that cannot be used.' };
      window.top.location.href = r.go; /* PayPal will not open inside a frame */
    } catch (e) {
      el.disabled = false;
      toast(e.text || why(e), true);
      Host.sync().catch(() => {});
    }
  };

  /* ---------- the race office ---------- */
  const counts = p => p.mode === 'live' || test();
  const online = (sid, uid, bid) =>
    [...S.all.payments.values()].filter(p => p.sid === sid && p.uid === uid && p.bid === bid && counts(p));
  // Hook "online": the pages call it if it is there.
  PLUG.online = (sid, b) =>
    b?.portal ? online(sid, b.portal.uid, b.portal.bid).reduce((t, p) => t + p.amt - p.refunded, 0) : 0;
  const STATE = p =>
    p.status === 'pending'
      ? chip('warn', 'Clearing')
      : p.refunded >= p.amt
        ? chip('', 'Refunded')
        : p.refunded
          ? chip('', L.money(p.refunded, p.currency) + ' refunded')
          : chip('ok', 'Paid');
  const rows = (id, ps) =>
    table(
      id,
      [
        ['at', 'Date', p => L.fDT(p.at), p => p.at],
        ['b', 'Boat', p => p.boat],
        ['w', 'Paid by', p => p.who, , 1],
        ['a', 'Amount', p => L.money(p.amt || p.asked, p.currency), p => p.amt],
        ['s', 'Status', STATE],
        ['r', 'PayPal reference', p => html`${p.ref}${p.mode === 'sandbox' ? ' (test)' : ''}`],
        ['c', '', p => counts(p) && btn('paycheck', 'Check with PayPal', { id: p.id })],
      ],
      ps,
      '',
    );
  // Hook "onlineList": the pages call it if it is there.
  PLUG.onlineList = (sid, bid) => {
    const b = get('boats', bid),
      l = b?.portal ? online(sid, b.portal.uid, b.portal.bid) : [];
    return l.length > 0 && html`<h3>Paid through PayPal</h3>${rows('payone', l)}`;
  };
  // Hook "feesTop": the pages call it if it is there.
  PLUG.feesTop = s =>
    html`${
      !pay.mode &&
      html`<div class="note"><b>PayPal is not set up, so owners cannot pay online.</b> To switch it on, ${PLUG.payHelp || 'fill in the paypal settings in inc/config.php on the server'}.${PLUG.payLink && html` <a href="${PLUG.payLink}" target="_blank" rel="noopener">Open those settings</a>`}
        </div>`
    }<p>${s.payNote ? html`Owners are told how to pay: "${s.payNote}"` : pay.mode ? 'No other way to pay is described to owners.' : html`<b>Owners are not told how to pay.</b> They are asked to contact the race office.`} ${btn('open', s.payNote ? 'Change this' : 'Say how to pay', { d: 'paynote', sid: s.id }, 'text')}</p>`;
  // Dialog "paynote": returns its title, body and what Save does.
  DLG.paynote = a => {
    const s = get('seasons', a.sid);
    return {
      title: 'How to pay',
      body: html`${field('payNote', 'What owners are told', s.payNote, { area: 5, wide: 1, hint: 'Such as bank details and the reference to use. Shown with the amount due when an entry is sent, and in My entries. Only people signed in to the website see it.' })}`,
      save: v =>
        Store.patch('seasons', s.id, { payNote: v.payNote.trim() }).then(() => {
          toast('Saved');
        }),
    };
  };
  const form = PLUG.seasonForm,
    saved = PLUG.seasonSave,
    todo = PLUG.todo;
  // Hook "seasonForm": the pages call it if it is there.
  PLUG.seasonForm = s =>
    html`${form(s)}<h3>Accepting entries</h3>
      <div class="grid">
        ${field('auto', 'Accept entries automatically', s.auto || 'off', { options: Object.entries(AUTO), wide: 1 })}
      </div>
      <p class="sub">Works at any time, without the race office. Still left for you: entries sent or paid after entries close, entries you have declined, and the first entry of a boat or owner you already have on file, because anyone can make an account and type a sail number. Changed boat details and ratings also wait for you.${!pay.mode && ' PayPal is not set up, so with "once the fees are paid" you accept a boat\'s first entry yourself, then record its payments under Fees.'}</p>`;
  // Hook "seasonSave": the pages call it if it is there.
  PLUG.seasonSave = v => ({ ...saved(v), auto: v.auto });
  // Hook "inboxNote": the pages call it if it is there.
  PLUG.inboxNote = () => {
    const s = season();
    return (
      ['paid', 'now'].includes(s?.auto) &&
      html`<p class="note">${s.name} accepts entries automatically${s.auto === 'paid' ? ' once they are paid' : ''}. Entries listed here are ${s.auto === 'paid' ? 'unpaid, ' : ''}late, or for a boat or owner already on file, and need your decision.</p>`
    );
  };
  // Hook "todo": the pages call it if it is there.
  PLUG.todo = s =>
    [
      ...todo(s),
      !pay.mode &&
        !s.payNote &&
        s.status === 'open' && ['PayPal is not set up, and owners are not told how to pay', 'admin-fees'],
    ].filter(Boolean);
  // Hook "feesExtra": the pages call it if it is there.
  PLUG.feesExtra = s => {
    const l = [...S.all.payments.values()].filter(p => p.sid === s.id).sort((a, b) => b.at - a.at);
    return (
      (pay.mode || l.length > 0) &&
      html`<h2>PayPal payments</h2>${test() && html`<p class="note">PayPal is in test mode. No real money is taken.</p>`}${l.length ? html`<p>Refunds are made in PayPal. Then press "Check with PayPal" to record them here.</p>${rows('payall', l)}` : pay.mode && html`<p class="none">No payments yet.</p>`}`
    );
  };
  // Button action "paycheck" (data-act="paycheck").
  ACT.paycheck = async (d, el) => {
    el.disabled = true;
    try {
      await settle(d.id);
      toast('Checked with PayPal');
    } catch (e) {
      toast(e.text || why(e), true);
    }
    el.disabled = false;
  };
  /* What an entry that is waiting for a decision still owes, by the same rule as the server's feesOf. */
  PLUG.inboxFee = i => {
    const uid = i.uid,
      bid = i.e.bid,
      sid = i.race.seasonId,
      p = get('portal', uid),
      b = Admin.boatFor(uid, bid, i.b.sail),
      linked = b?.portal?.uid === uid ? b : null,
      st = {},
      s = get('seasons', sid);
    if (linked)
      for (const e of list('entries')) if (e.boatId === linked.id && e.seasonId === sid) st[e.raceId] = e.status;
    for (const e of Object.values(p.entries))
      if (e.bid === bid && get('races', e.raceId)?.seasonId === sid)
        st[e.raceId] = e.withdrawn ? 'withdrawn' : st[e.raceId] || 'pending';
    const a = linked && get('accounts', sid + '__' + linked.id),
      wants = p.cats?.[sid + '_' + bid],
      cat = a && (!wants || (a.asked || a.cat) === wants) ? a.cat : wants || 'single',
      on = Object.keys(st).filter(k => L.active({ status: st[k] }));
    const due = L.feeDue(s, cat, on.map(k => get('races', k)).filter(Boolean)),
      paid =
        (a?.payments || []).reduce((t, x) => t + x.amt, 0) +
        online(sid, uid, bid).reduce((t, x) => t + x.amt - x.refunded, 0);
    return paid >= due
      ? chip('ok', due ? 'Fees paid' : 'Nothing due')
      : chip('warn', `Unpaid, ${L.money(due - paid, s.currency)} due`);
  };
}
