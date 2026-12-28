/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Entry fees and PayPal, on ISORA's own hosting. The server works out what is due; this only shows it. */
{
  let pay = { mode: '', fees: {}, unsure: [] };
  State.all.payments = new Map();
  const KEY = 'rd-paid',
    test = () => pay.mode === 'sandbox',
    left = fee => Math.round((fee.due - fee.paid) * 100) / 100;
  Host.part('fees', update => {
    pay = update;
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
        db.collection('payments').onSnapshot(snapshot => {
          State.all.payments = new Map(snapshot.docs.map(doc => [doc.id, { ...doc.data(), id: doc.id }]));
          changed();
        }),
    );
    const back = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    if (back === 'cancelled') setTimeout(() => toast('Payment cancelled. Nothing has been charged.'), 800);
    for (const order of new Set([...(back && back !== 'cancelled' ? [back] : []), ...pay.unsure])) {
      let text;
      try {
        const reply = await settle(order);
        text =
          reply.status === 'paid'
            ? `PayPal has confirmed your payment of ${Rules.money(reply.amount, reply.currency)}.${test() ? ' This was a test, so no real money was taken.' : ''}`
            : reply.status === 'pending'
              ? 'PayPal has your payment and is still clearing it. It shows here as paid once that is done.'
              : 'PayPal has not taken a payment. You can try again.';
      } catch (error) {
        text = error.text || why(error);
      }
      setTimeout(() => openDlg('payresult', { text }), 900);
    }
  };
  // Dialog "payresult": returns its title, body and what Save does.
  DLG.payresult = args => ({ title: 'Entry fees', body: html`<p>${args.text}</p>` });

  /* ---------- the owner ---------- */
  const amount = fee =>
    html`${
      fee.waiting
        ? chip('', 'PayPal is clearing a payment')
        : left(fee) > 0
          ? chip('warn', Rules.money(left(fee), fee.currency) + ' due')
          : chip('ok', 'Paid')
    }`;
  const TYPE = { single: 'per race', block: 'block entry', sponsor: 'sponsor entry' };
  const button = fee =>
    pay.mode &&
    !fee.waiting &&
    left(fee) > 0 &&
    btn('pay', `Pay ${Rules.money(left(fee), fee.currency)}`, { sid: fee.sid, bid: fee.bid }, 'primary');
  const seasonBy = id => pubSeasons().find(season => season.id === id) || get('seasons', id);
  /* How to pay, in the race office's words. The only way when PayPal is not set up, otherwise the other way. */
  const howTo = sid => {
    const note = (pay.how?.[sid] || '').trim();
    return note
      ? html`
        <div class="paynote">
          <b>${pay.mode ? 'Other ways to pay' : 'How to pay'}</b>
          ${note.split(/\n+/).map(x => html`<p>${x}</p>`)}
        </div>
      `
      : !pay.mode &&
          html`
            <p class="sub">
              You cannot pay online yet. Contact the race office about how to pay. Payments show here once recorded.
            </p>
          `;
  };
  const AUTO = {
    off: 'No, the race office accepts each one',
    paid: 'Yes, once the fees are paid',
    now: 'Yes, as soon as they are sent',
  };
  const notes = sid =>
    html`
      ${test() ? html`<p class="note">PayPal is in test mode. No real money is taken.</p>` : ''}
      ${
        pay.mode &&
        html`
          <p class="sub">
            You pay on PayPal's own page, by card or with a PayPal account. If you pay another way, the race office records it here.
          </p>
        `
      }
      ${howTo(sid)}
    `;
  // Hook "mine": the pages call it if it is there.
  PLUG.mine = () => {
    const fees = Object.values(pay.fees);
    return html`
      ${
        fees.length > 0 &&
        html`
          <h2>Entry fees</h2>
          ${fees.map(
            fee => html`
              <article class="entry">
                <header>
                  <div>
                    <h3>${fee.boat}</h3>
                    <p>
                      ${fee.season}, ${TYPE[fee.cat]}. ${Rules.money(fee.due, fee.currency)} in all, ${Rules.money(
                        fee.paid,
                        fee.currency,
                      )} paid.
                      ${
                        fee.capped
                          ? ' You have reached the block entry fee, the most a boat pays for the season, so further races add nothing.'
                          : ''
                      }
                      ${
                        left(fee) < 0
                          ? ` That is ${Rules.money(-left(fee), fee.currency)} more than is due. Ask the race office about a refund.`
                          : ''
                      }
                    </p>
                  </div>
                  ${amount(fee)}
                </header>
                ${button(fee) && html`<footer>${button(fee)}</footer>`}
              </article>
            `,
          )}
          ${[...new Set(fees.map(fee => fee.sid))].map(notes)}
        `
      }
      ${mine()}
    `;
  };
  // Hook "fee": the pages call it if it is there.
  PLUG.fee = (entry, race) => {
    const fee = pay.fees[race.seasonId + '_' + entry.bid];
    return fee
      ? fee.waiting
        ? ['', 'Payment clearing']
        : left(fee) > 0
          ? ['warn', Rules.money(left(fee), fee.currency) + ' due']
          : ['ok', 'Paid']
      : ['ok', 'Nothing due'];
  };
  // Hook "payText": the pages call it if it is there.
  PLUG.payText = sid =>
    html`
      ${pay.mode ? 'You can pay as soon as you send the entry.' : 'How to pay is shown once you send the entry.'}
      ${seasonBy(sid)?.auto === 'paid' ? ' Your entry is accepted once it is paid.' : ''}
    `;
  // Hook "waiting": the pages call it if it is there.
  PLUG.waiting = race => seasonBy(race.seasonId)?.auto === 'paid' && 'Accepted once paid';
  // Hook "sentEntry": the pages call it if it is there.
  PLUG.sentEntry = async (sid, bid) => {
    const fee = pay.fees[sid + '_' + bid];
    if (fee && left(fee) > 0 && !fee.waiting) setTimeout(() => openDlg('paynow', { key: sid + '_' + bid }), 60);
  };
  // Dialog "paynow": returns its title, body and what Save does.
  DLG.paynow = args => {
    const fee = pay.fees[args.key];
    return {
      title: 'Entry sent',
      extra: button(fee),
      body: html`
        <p>Your entry has been sent. <b>${Rules.money(left(fee), fee.currency)}</b> is due now for ${fee.boat}.</p>
        ${notes(fee.sid)}
        <p class="sub">
          ${pay.mode ? 'You can also pay later from My entries.' : 'My entries shows this again.'} ${
            seasonBy(fee.sid)?.auto === 'paid'
              ? 'The entry is accepted once it is paid.'
              : 'Until then the race office sees the entry as unpaid.'
          }
        </p>
      `,
    };
  };
  // Button action "pay" (data-act="pay").
  ACT.pay = async (data, element) => {
    element.disabled = true;
    try {
      const reply = await Host.api('pay', { sid: data.sid, bid: data.bid });
      if (!/^https:\/\/([a-z0-9-]+\.)*paypal\.com\//.test(reply.go) && !/^http:\/\/localhost[:/]/.test(reply.go))
        throw { text: 'PayPal gave an address that cannot be used.' };
      window.top.location.href = reply.go; /* PayPal will not open inside a frame */
    } catch (error) {
      element.disabled = false;
      toast(error.text || why(error), true);
      Host.sync().catch(() => {});
    }
  };

  /* ---------- the race office ---------- */
  const counts = payment => payment.mode === 'live' || test();
  const online = (sid, uid, bid) =>
    [...State.all.payments.values()].filter(
      payment => payment.sid === sid && payment.uid === uid && payment.bid === bid && counts(payment),
    );
  // Hook "online": the pages call it if it is there.
  PLUG.online = (sid, boat) =>
    boat?.portal
      ? online(sid, boat.portal.uid, boat.portal.bid).reduce((sum, payment) => sum + payment.amt - payment.refunded, 0)
      : 0;
  const STATE = payment =>
    payment.status === 'pending'
      ? chip('warn', 'Clearing')
      : payment.refunded >= payment.amt
        ? chip('', 'Refunded')
        : payment.refunded
          ? chip('', Rules.money(payment.refunded, payment.currency) + ' refunded')
          : chip('ok', 'Paid');
  const rows = (id, payments) =>
    table(
      id,
      [
        ['at', 'Date', payment => Rules.fDT(payment.at), payment => payment.at],
        ['b', 'Boat', payment => payment.boat],
        ['w', 'Paid by', payment => payment.who, , 1],
        ['a', 'Amount', payment => Rules.money(payment.amt || payment.asked, payment.currency), payment => payment.amt],
        ['s', 'Status', STATE],
        ['r', 'PayPal reference', payment => html`${payment.ref}${payment.mode === 'sandbox' ? ' (test)' : ''}`],
        ['c', '', payment => counts(payment) && btn('paycheck', 'Check with PayPal', { id: payment.id })],
      ],
      payments,
      '',
    );
  // Hook "onlineList": the pages call it if it is there.
  PLUG.onlineList = (sid, bid) => {
    const boat = get('boats', bid),
      payments = boat?.portal ? online(sid, boat.portal.uid, boat.portal.bid) : [];
    return payments.length > 0 && html`<h3>Paid through PayPal</h3>${rows('payone', payments)}`;
  };
  // Hook "feesTop": the pages call it if it is there.
  PLUG.feesTop = season =>
    html`
      ${
        !pay.mode &&
        html`
          <div class="note">
            <b>PayPal is not set up, so owners cannot pay online.</b> To switch it on, ${
              PLUG.payHelp || 'fill in the paypal settings in inc/config.php on the server'
            }
            .${PLUG.payLink && html` <a href="${PLUG.payLink}" target="_blank" rel="noopener">Open those settings</a>`}
          </div>
        `
      }
      <p>
        ${
          season.payNote
            ? html`Owners are told how to pay: "${season.payNote}"`
            : pay.mode
              ? 'No other way to pay is described to owners.'
              : html`<b>Owners are not told how to pay.</b> They are asked to contact the race office.`
        } ${btn(
          'open',
          season.payNote ? 'Change this' : 'Say how to pay',
          { dialog: 'paynote', sid: season.id },
          'text',
        )}
      </p>
    `;
  // Dialog "paynote": returns its title, body and what Save does.
  DLG.paynote = args => {
    const season = get('seasons', args.sid);
    return {
      title: 'How to pay',
      body: html`${field('payNote', 'What owners are told', season.payNote, {
        area: 5,
        wide: 1,
        hint: 'Such as bank details and the reference to use. Shown with the amount due when an entry is sent, and in My entries. Only people signed in to the website see it.',
      })}`,
      save: values =>
        Store.patch('seasons', season.id, { payNote: values.payNote.trim() }).then(() => {
          toast('Saved');
        }),
    };
  };
  const form = PLUG.seasonForm,
    saved = PLUG.seasonSave,
    todo = PLUG.todo;
  // Hook "seasonForm": the pages call it if it is there.
  PLUG.seasonForm = season =>
    html`
      ${form(season)}
      <h3>Accepting entries</h3>
      <div class="grid">
        ${field('auto', 'Accept entries automatically', season.auto || 'off', {
          options: Object.entries(AUTO),
          wide: 1,
        })}
      </div>
      <p class="sub">
        Works at any time, without the race office. Still left for you: entries sent or paid after entries close, entries you have declined, and the first entry of a boat or owner you already have on file, because anyone can make an account and type a sail number. Changed boat details and ratings also wait for you.
        ${
          !pay.mode &&
          ' PayPal is not set up, so with "once the fees are paid" you accept a boat\'s first entry yourself, then record its payments under Fees.'
        }
      </p>
    `;
  // Hook "seasonSave": the pages call it if it is there.
  PLUG.seasonSave = values => ({ ...saved(values), auto: values.auto });
  // Hook "inboxNote": the pages call it if it is there.
  PLUG.inboxNote = () => {
    const season = currentSeason();
    return (
      ['paid', 'now'].includes(season?.auto) &&
      html`
        <p class="note">
          ${season.name} accepts entries automatically${season.auto === 'paid' ? ' once they are paid' : ''}
          . Entries listed here are ${season.auto === 'paid' ? 'unpaid, ' : ''}
          late, or for a boat or owner already on file, and need your decision.
        </p>
      `
    );
  };
  // Hook "todo": the pages call it if it is there.
  PLUG.todo = season =>
    [
      ...todo(season),
      !pay.mode &&
        !season.payNote &&
        season.status === 'open' && ['PayPal is not set up, and owners are not told how to pay', 'admin-fees'],
    ].filter(Boolean);
  // Hook "feesExtra": the pages call it if it is there.
  PLUG.feesExtra = season => {
    const payments = [...State.all.payments.values()]
      .filter(payment => payment.sid === season.id)
      .sort((a, b) => b.at - a.at);
    return (
      (pay.mode || payments.length > 0) &&
      html`
        <h2>PayPal payments</h2>
        ${test() && html`<p class="note">PayPal is in test mode. No real money is taken.</p>`}
        ${
          payments.length
            ? html`
              <p>Refunds are made in PayPal. Then press "Check with PayPal" to record them here.</p>
              ${rows('payall', payments)}
            `
            : pay.mode && html`<p class="none">No payments yet.</p>`
        }
      `
    );
  };
  // Button action "paycheck" (data-act="paycheck").
  ACT.paycheck = async (data, element) => {
    element.disabled = true;
    try {
      await settle(data.id);
      toast('Checked with PayPal');
    } catch (error) {
      toast(error.text || why(error), true);
    }
    element.disabled = false;
  };
  /* What an entry that is waiting for a decision still owes, by the same rule as the server's feesOf. */
  PLUG.inboxFee = item => {
    const uid = item.uid,
      bid = item.entry.bid,
      sid = item.race.seasonId,
      portal = get('portal', uid),
      boat = Admin.boatFor(uid, bid, item.boat.sail),
      linked = boat?.portal?.uid === uid ? boat : null,
      statuses = {},
      season = get('seasons', sid);
    if (linked)
      for (const entry of list('entries'))
        if (entry.boatId === linked.id && entry.seasonId === sid) statuses[entry.raceId] = entry.status;
    for (const entry of Object.values(portal.entries))
      if (entry.bid === bid && get('races', entry.raceId)?.seasonId === sid)
        statuses[entry.raceId] = entry.withdrawn ? 'withdrawn' : statuses[entry.raceId] || 'pending';
    const account = linked && get('accounts', sid + '__' + linked.id),
      wants = portal.cats?.[sid + '_' + bid],
      cat = account && (!wants || (account.asked || account.cat) === wants) ? account.cat : wants || 'single',
      on = Object.keys(statuses).filter(key => Rules.active({ status: statuses[key] }));
    const due = Rules.feeDue(season, cat, on.map(raceId => get('races', raceId)).filter(Boolean)),
      paid =
        (account?.payments || []).reduce((sum, x) => sum + x.amt, 0) +
        online(sid, uid, bid).reduce((sum, payment) => sum + payment.amt - payment.refunded, 0);
    return paid >= due
      ? chip('ok', due ? 'Fees paid' : 'Nothing due')
      : chip('warn', `Unpaid, ${Rules.money(due - paid, season.currency)} due`);
  };
}
