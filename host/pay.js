/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Entry fees and PayPal, for owners and for the race office. The server works out what is due and talks to PayPal
// (host/inc/pay.php). Nothing here decides an amount; it shows what the server says and sends the owner to PayPal's
// own page.
//
// How a payment goes:
// 1. the owner presses Pay. The server makes an order with PayPal, and the browser goes to PayPal's page;
// 2. PayPal sends the owner back with the order's number in the address. host/sync.js keeps it in the browser
//    (KEY), because the owner may have to sign in again first;
// 3. Host.start below asks the server to settle that order, and says how it went. Orders whose end the server is
//    not sure of (pay.unsure) are asked about again as well.
//
// PayPal also tells the server about payments directly, once the race office has switched that on (ACT.paytell), so
// a payment is collected even if the owner closes the page at step 2, and one that was held shows as paid by itself.
//
// What the server sends is kept in `pay`:
// - mode: '' when PayPal is not set up, 'sandbox' for tests, 'live';
// - told: for the race office only, whether PayPal tells the server about payments;
// - fees: what each boat owes, by "<season id>_<owner's boat id>": { boat, sid, bid, season, cat, due, paid, waiting,
//   capped, currency };
// - how: how to pay, in the race office's words, by season id;
// - unsure: the orders whose end the server is not sure of.
{
  let pay = { mode: '', fees: {}, unsure: [] };
  State.all.payments = new Map();
  const KEY = 'rd-paid';
  // Whether PayPal is in test mode, where no real money moves.
  const test = () => pay.mode === 'sandbox';
  // What is still due, to the cent. Below zero when too much was paid.
  const left = fee => Math.round((fee.due - fee.paid) * 100) / 100;
  Host.part('fees', update => {
    pay = update;
    changed();
  });
  // Asks the server to check an order with PayPal and record what was paid.
  const settle = order => Host.api('paid', { order });
  // What earlier files put in these places. The versions below call them and add to them.
  const earlierStart = Host.start,
    earlierMine = PLUG.mine,
    earlierTodo = PLUG.todo;

  // When the race desk opens: finish a payment the owner has just come back from. The race office also listens to
  // all payments.
  Host.start = async sign => {
    await earlierStart(sign);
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
  // How the payment went.
  DLG.payresult = args => ({ title: 'Entry fees', body: html`<p>${args.text}</p>` });

  // ---------- The owner's side ----------
  // What is still due, as a chip.
  const amount = fee =>
    html`${
      fee.waiting
        ? chip('', 'PayPal is clearing a payment')
        : left(fee) > 0
          ? chip('warn', Rules.money(left(fee), fee.currency) + ' due')
          : chip('ok', 'Paid')
    }`;
  // The ways of paying, in the words of a sentence.
  const TYPE = { single: 'per race', block: 'block entry', sponsor: 'sponsor entry' };
  // The Pay button, if there is something to pay and PayPal is set up.
  const button = fee =>
    pay.mode &&
    !fee.waiting &&
    left(fee) > 0 &&
    btn('pay', `Pay ${Rules.money(left(fee), fee.currency)}`, { sid: fee.sid, bid: fee.bid }, 'primary');
  // A season by its id, from the public records or, for the race office, its own.
  const seasonBy = id => pubSeasons().find(season => season.id === id) || get('seasons', id);
  // How to pay, in the race office's words: the only way when PayPal is not set up, otherwise the other way.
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
  // The three ways a season can accept entries by itself (season.auto). The server does it (host/inc/accept.php).
  const AUTO = {
    off: 'No, the race office accepts each one',
    paid: 'Yes, once the fees are paid',
    now: 'Yes, as soon as they are sent',
  };
  // What an owner is told about paying: that PayPal is only being tested, how PayPal works, and how else to pay.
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
  // "Entry fees" on My entries, above "Sailing as crew" from host/crew-member.js.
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
      ${earlierMine()}
    `;
  };
  // What is still due for one entry of the owner's. fee is what the boat owes for the season, some of which may be for
  // races entered later. A block or sponsor entry, and one that has reached the block price, is one price for the whole
  // season, so then it is all of it.
  const leftFor = (fee, entry) => {
    const season = seasonBy(fee.sid),
      raceOf = one => site().races.find(race => race.id === one.raceId);
    const entered = Object.values(State.mine.entries || {})
      .filter(one => one.bid === fee.bid && raceOf(one)?.seasonId === fee.sid)
      .filter(one => !['rejected', 'withdrawn'].includes(decisionOn(one.raceId + '__' + one.bid, raceOf(one))))
      .filter(one => !one.withdrawn)
      .sort((one, other) => one.at - other.at || byDate(raceOf(one), raceOf(other)));
    const races = entered.map(raceOf),
      place = entered.findIndex(one => one.raceId === entry.raceId),
      paysByRace = fee.cat === 'single' && !fee.capped;
    // The server knows entries that this page does not when the race office made them. Then the sums differ.
    const sameSum = Rules.feeDue(season, 'single', races) === fee.due;
    return paysByRace && sameSum && place >= 0 ? Rules.raceOwes(season, races, place, fee.paid) : left(fee);
  };
  // The fee line in what an entry still needs.
  PLUG.fee = (entry, race) => {
    const fee = pay.fees[race.seasonId + '_' + entry.bid];
    if (!fee) return ['ok', 'Nothing due'];
    if (fee.waiting) return ['', 'Payment clearing'];
    const due = left(fee) > 0 ? leftFor(fee, entry) : 0;
    return due > 0 ? ['warn', Rules.money(due, fee.currency) + ' due'] : ['ok', 'Paid'];
  };
  // Added to the "Choose races" dialog.
  PLUG.payText = sid =>
    html`
      ${pay.mode ? 'You can pay as soon as you send the entry.' : 'How to pay is shown once you send the entry.'}
      ${seasonBy(sid)?.auto === 'paid' ? ' Your entry is accepted once it is paid.' : ''}
    `;
  // What an entry says while it waits, in a season that accepts entries once they are paid.
  PLUG.waiting = race => seasonBy(race.seasonId)?.auto === 'paid' && 'Accepted once paid';
  // Runs after an entry was sent: shows what is due and how to pay. The short wait lets the first dialog close.
  PLUG.sentEntry = async (sid, bid) => {
    const fee = pay.fees[sid + '_' + bid];
    if (fee && left(fee) > 0 && !fee.waiting) setTimeout(() => openDlg('paynow', { key: sid + '_' + bid }), 60);
  };
  // Opens after an entry was sent: what is due, and the button to pay it.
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
  // Starts a payment. The address the server gives is only followed when it is PayPal's own, or this computer's in
  // tests.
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

  // ---------- The race office's side ----------
  // Whether a payment counts: a test payment only while PayPal is in test mode.
  const counts = payment => payment.mode === 'live' || test();
  // A boat's PayPal payments for a season. uid is the owner's account and bid the owner's boat id.
  const online = (sid, uid, bid) =>
    [...State.all.payments.values()].filter(
      payment => payment.sid === sid && payment.uid === uid && payment.bid === bid && counts(payment),
    );
  // How much a boat has paid through PayPal this season, less refunds.
  PLUG.online = (sid, boat) =>
    boat?.portal
      ? online(sid, boat.portal.uid, boat.portal.bid).reduce((sum, payment) => sum + payment.amt - payment.refunded, 0)
      : 0;
  // Whether anybody has paid through PayPal for a season.
  PLUG.paidOnline = sid => [...State.all.payments.values()].some(payment => payment.sid === sid && counts(payment));
  // Why PayPal has not cleared a payment, and what the race office can do. The keys are PayPal's own words
  // (status_details.reason of a capture, in PayPal's documentation of its Payments API).
  const CLEARING = {
    RECEIVING_PREFERENCE_MANDATES_MANUAL_ACTION: 'open it in the PayPal account that receives the fees and accept it',
    INTERNATIONAL_WITHDRAWAL: 'open it in the PayPal account that receives the fees and accept it',
    UNILATERAL: 'the PayPal account that receives the fees does not exist, or its email address is not confirmed',
    VERIFICATION_REQUIRED: 'the PayPal account that receives the fees has to be verified',
    PENDING_REVIEW: 'PayPal is reviewing it, so wait for PayPal',
    ECHECK: 'the payer’s bank has not sent the money yet, so wait',
    TRANSACTION_APPROVED_AWAITING_FUNDING: 'the payer still has to send the money to PayPal',
    BUYER_COMPLAINT: 'the payer has opened a dispute at PayPal',
    CHARGEBACK: 'the payer has disputed it with their card company',
  };
  // The reason of one payment. One that PayPal added since is shown as PayPal gives it.
  const clearingWhy = payment => {
    const other = 'look at it in the PayPal account that receives the fees';
    if (!payment.why) return 'Press "Check with PayPal" to see why.';
    return `Waiting: ${CLEARING[payment.why] || (payment.why === 'OTHER' ? other : `${other} (${payment.why})`)}.`;
  };
  // How a payment stands.
  const paymentChip = payment =>
    payment.status === 'pending'
      ? html`${chip('warn', 'Clearing')}<br><small>${clearingWhy(payment)}</small>`
      : payment.status === 'denied'
        ? chip('bad', 'Not paid')
        : payment.refunded >= payment.amt
          ? chip('', 'Refunded')
          : payment.refunded
            ? chip('', Rules.money(payment.refunded, payment.currency) + ' refunded')
            : chip('ok', 'Paid');
  // A table of payments. id is the table's own name (see table() in app/core.js).
  const paymentTable = (id, payments) =>
    table(
      id,
      [
        ['at', 'Date', payment => Rules.fDT(payment.at), payment => payment.at],
        ['b', 'Boat', payment => payment.boat],
        ['w', 'Paid by', payment => payment.who, , 1],
        ['a', 'Amount', payment => Rules.money(payment.amt || payment.asked, payment.currency), payment => payment.amt],
        ['s', 'Status', paymentChip],
        ['r', 'PayPal reference', payment => html`${payment.ref}${payment.mode === 'sandbox' ? ' (test)' : ''}`],
        ['c', '', payment => counts(payment) && btn('paycheck', 'Check with PayPal', { id: payment.id })],
      ],
      payments,
      '',
    );
  // A boat's PayPal payments, in its fees dialog.
  PLUG.onlineList = (sid, bid) => {
    const boat = get('boats', bid),
      payments = boat?.portal ? online(sid, boat.portal.uid, boat.portal.bid) : [];
    return payments.length > 0 && html`<h3>Paid through PayPal</h3>${paymentTable('payone', payments)}`;
  };
  // The top of the Fees page: whether PayPal is set up, and what owners are told about paying.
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
  // How to pay, as owners will read it.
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
        Store.patch('seasons', season.id, { payNote: values.payNote.trim() }, season).then(() => {
          toast('Saved');
        }),
    };
  };
  // Accepting entries automatically, in the season dialog.
  PLUG.seasonForm = season =>
    html`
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
  // What that field saves.
  PLUG.seasonSave = values => ({ auto: values.auto });
  // On the Submissions page: why something is listed there when the season accepts entries by itself.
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
  // To do: nobody told the owners how to pay, or PayPal does not tell the race desk about payments.
  PLUG.todo = season =>
    [
      ...earlierTodo(season),
      !pay.mode &&
        !season.payNote &&
        season.status === 'open' && ['PayPal is not set up, and owners are not told how to pay', 'admin-fees'],
      pay.mode && !pay.told && ['PayPal does not tell the race desk about payments yet', 'admin-fees'],
    ].filter(Boolean);
  // Whether PayPal tells the race desk about payments, and the button that switches it on.
  const notices = () =>
    pay.told
      ? html`<p>PayPal tells the race desk about every payment, so this list keeps itself up to date.</p>`
      : html`
        <div class="note">
          <b>PayPal does not tell the race desk about payments yet.</b> Until it does, a payment is not collected if the owner closes the page before coming back from PayPal.
          <div class="act">${btn('paytell', 'Switch on notices from PayPal')}</div>
        </div>
      `;
  // Asks the server to have PayPal send notices to this website. PayPal needs an https address.
  ACT.paytell = async (data, element) => {
    element.disabled = true;
    try {
      await Host.api('paytell', { secure: location.protocol === 'https:' });
      toast('PayPal now tells the race desk about payments');
    } catch (error) {
      toast(error.text || why(error), true);
      element.disabled = false;
    }
  };
  // Every PayPal payment of the season, below the fees.
  PLUG.feesExtra = season => {
    const payments = [...State.all.payments.values()]
      .filter(payment => payment.sid === season.id)
      .sort((a, b) => b.at - a.at);
    return (
      (pay.mode || payments.length > 0) &&
      html`
        <h2>PayPal payments</h2>
        ${test() && html`<p class="note">PayPal is in test mode. No real money is taken.</p>`}
        ${pay.mode && notices()}
        ${
          payments.length
            ? html`
              <p>
                Refunds are made in PayPal. ${
                  pay.told ? 'They show here by themselves.' : 'Then press "Check with PayPal" to record them here.'
                }
              </p>
              ${paymentTable('payall', payments)}
            `
            : pay.mode && html`<p class="none">No payments yet.</p>`
        }
      `
    );
  };
  // Asks PayPal about a payment again, for example after a refund, which is made on PayPal's own site.
  ACT.paycheck = async (data, element) => {
    element.disabled = true;
    try {
      const { status } = await settle(data.id);
      toast(status === 'pending' ? 'PayPal has not cleared it yet' : 'Checked with PayPal');
    } catch (error) {
      toast(error.text || why(error), true);
    }
    element.disabled = false;
  };
  // What the boat of an entry under Submissions still owes, as [colour, words]. The entry is not in the race office's
  // records yet, so this works from the owner's own record, by the same rule as feesOf in host/inc/pay.php.
  PLUG.inboxFee = item => {
    const uid = item.uid,
      bid = item.entry.bid,
      sid = item.race.seasonId,
      portal = get('portal', uid),
      boat = Admin.boatFor(uid, bid, item.boat.sail),
      linked = boat?.portal?.uid === uid ? boat : null,
      statuses = {},
      season = get('seasons', sid);
    // The state of every race the boat is in this season: what the race office decided, and 'pending' for what was
    // only sent.
    if (linked)
      for (const entry of list('entries'))
        if (entry.boatId === linked.id && entry.seasonId === sid) statuses[entry.raceId] = entry.status;
    for (const entry of Object.values(portal.entries))
      if (entry.bid === bid && get('races', entry.raceId)?.seasonId === sid)
        statuses[entry.raceId] = entry.withdrawn ? 'withdrawn' : statuses[entry.raceId] || 'pending';
    const account = linked && get('accounts', sid + '__' + linked.id),
      cat = Admin.paysAs(account, portal.cats?.[sid + '_' + bid]),
      on = Object.keys(statuses).filter(key => Rules.active({ status: statuses[key] }));
    const due = Rules.feeDue(season, cat, on.map(raceId => get('races', raceId)).filter(Boolean)),
      paid =
        (account?.payments || []).reduce((sum, x) => sum + x.amt, 0) +
        online(sid, uid, bid).reduce((sum, payment) => sum + payment.amt - payment.refunded, 0);
    return paid >= due
      ? ['ok', due ? 'Fees paid' : 'Nothing due']
      : ['warn', `Unpaid, ${Rules.money(due - paid, season.currency)} due`];
  };
}
