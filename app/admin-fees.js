/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// Race office page "Fees": what each boat owes for the season and has paid, and recording payments made outside
// PayPal. The sums come from Admin.account (app/admin.js) and Rules.feeDue (app/lib.js). host/pay.js adds the
// PayPal parts through hooks.

// The columns of the Fees table (see table() in app/core.js). Each row is a boat's account as Admin.account gives
// it, or a boat that is not on file yet, from newBoats below.
const feeCols = season => [
  [
    'b',
    'Boat',
    account =>
      account.boat
        ? html`<b>${account.boat.name}</b> ${account.boat.sail}`
        : btn(
            'open',
            html`<b>${boatName(account.bid)}</b> ${get('boats', account.bid)?.sail}`,
            { dialog: 'account', sid: season.id, bid: account.bid },
            'text',
          ),
  ],
  [
    'c',
    'Entry type',
    account => html`${CAT[account.pays]}${account.capped && html` <span class="sub">capped at the block fee</span>`}`,
  ],
  [
    'r',
    'Races',
    account =>
      html`
        ${account.races.length}
        ${account.sent > 0 && html` <span class="sub">${account.sent} under Submissions</span>`}
      `,
    account => account.races.length,
    1,
  ],
  ['d', 'Due', account => Rules.money(account.due, season.currency), account => account.due],
  ['p', 'Paid', account => Rules.money(account.paid, season.currency), account => account.paid],
  [
    's',
    'Balance',
    account =>
      account.refund
        ? chip('bad', Rules.money(account.refund, season.currency) + ' refund due')
        : account.paid >= account.due
          ? chip(
              'ok',
              account.paid > account.due
                ? Rules.money(account.paid - account.due, season.currency) + ' over'
                : 'Settled',
            )
          : chip('warn', Rules.money(account.due - account.paid, season.currency) + ' due'),
    account => account.due - account.paid,
  ],
];
// What all boats together owe and have paid.
const feeTotals = (all, season) => {
  const sum = key => all.reduce((total, account) => total + account[key], 0);
  return html`
    <div class="figs">
      ${[
        [Rules.money(sum('due'), season.currency), 'due in all'],
        [Rules.money(sum('paid'), season.currency), 'received'],
        [all.filter(account => account.paid < account.due).length, 'boats still to pay'],
      ].map(([count, label]) => html`<div><b>${count}</b>${label}</div>`)}
    </div>
  `;
};
// Boats of this season that are not on file yet, because their first entry still waits under Submissions. Given in the
// form of Admin.account, with boat (as the owner sent it) in place of bid.
const newBoats = season =>
  list('portal').flatMap(portal =>
    Object.entries(portal.boats || {})
      .filter(([bid, boat]) => Admin.boatFor(portal.id, bid, boat.sail)?.portal?.uid !== portal.id)
      .map(([bid, boat]) => {
        const races = Admin.sentRaces(portal.id, bid, season.id),
          pays = portal.cats?.[season.id + '_' + bid] || 'single';
        return {
          boat,
          pays,
          races,
          sent: races.length,
          due: Rules.feeDue(season, pays, races),
          paid: PLUG.online?.(season.id, { portal: { uid: portal.id, bid } }) || 0,
          capped: Rules.feeCapped(season, pays, races),
        };
      })
      .filter(account => account.races.length),
  );
// Page #admin-fees. It lists every boat with an entry this season, also one that still waits under Submissions,
// or with an account on file, so that a payment stays visible when the entry is gone. fst is the filter
// "Payment".
VIEW['admin-fees'] = () => {
  const season = currentSeason();
  if (!season) return desk('Fees', noSeason());
  const ids = [
    ...new Set([
      ...list('boats')
        .filter(boat => boat.portal && Admin.sentRaces(boat.portal.uid, boat.portal.bid, season.id, boat.id).length)
        .map(boat => boat.id),
      ...list('entries')
        .filter(entry => entry.seasonId === season.id)
        .map(entry => entry.boatId),
      ...list('accounts')
        .filter(account => account.id.startsWith(season.id + '__'))
        .map(account => account.id.split('__')[1]),
    ]),
  ];
  const all = [...ids.map(boatId => Admin.account(season.id, boatId)), ...newBoats(season)],
    rows = all.filter(
      account =>
        hit(
          State.filters.fq,
          account.boat?.name || boatName(account.bid),
          (account.boat || get('boats', account.bid))?.sail,
        ) &&
        (!State.filters.fst ||
          (State.filters.fst === 'due' ? account.paid < account.due : account.paid >= account.due)),
    );
  return desk(
    'Fees',
    html`
      ${PLUG.feesTop?.(season)}
      ${feeTotals(all, season)}
      <div class="bar">
        ${search('fq', 'Search boats')}
        ${filter('fst', 'Payment', [
          ['', 'All'],
          ['due', 'Still to pay'],
          ['paid', 'Paid'],
        ])}
      </div>
      ${table('fees', feeCols(season), rows, 'No boats have entered this season yet.')}
      ${PLUG.feesExtra?.(season)}
    `,
  );
};
// One boat's fees: how it pays, the payments recorded by hand, and adding one. A minus amount is a refund. When the
// race office changes how the boat pays, the owner's last request is marked as dealt with (asked), so that it does
// not come back under Submissions.
DLG.account = args => {
  // paymentId names the payment recorded here, so that sending it twice does not record it twice.
  const season = get('seasons', args.sid),
    account = Admin.account(args.sid, args.bid),
    paymentId = Rules.uid();
  return {
    title: `${boatName(args.bid)}, ${season.name} fees`,
    body: html`
      <div class="grid">
        ${field('cat', 'Entry type', account.cat, {
          options: [
            ['single', 'Per race'],
            ['block', 'Block entry'],
            ['sponsor', 'Sponsor entry'],
          ],
        })}
      </div>
      <p>
        ${account.races.length} ${account.races.length === 1 ? 'race' : 'races'}
        ${account.sent > 0 && `, of which ${account.sent} under Submissions`}, ${Rules.money(
          account.due,
          season.currency,
        )} due, ${Rules.money(account.paid, season.currency)} received.
      </p>
      ${
        (account.payments || []).length > 0 &&
        html`
          <ul class="log">
            ${account.payments.map(
              payment => html`
                <li>
                  ${Rules.fFull(payment.date)}: ${Rules.money(payment.amt, season.currency)}, ${payment.method}
                  ${payment.ref ? ', ' + payment.ref : ''}
                </li>
              `,
            )}
          </ul>
        `
      }
      ${PLUG.onlineList?.(args.sid, args.bid)}
      <h3>Record a payment</h3>
      <div class="grid">
        ${field('amt', 'Amount', '', { type: 'number', step: '0.01', hint: 'Use a minus figure for a refund' })}
        ${field('date', 'Date', Rules.toLocal(now()).slice(0, 10), { type: 'date' })}
        ${field('method', 'Method', 'PayPal', { options: ['PayPal', 'Card', 'Bank transfer', 'Cash', 'Other'] })}
        ${field('ref', 'Reference')}
      </div>
    `,
    // A payment is added to those already recorded, also by a colleague since this dialog was opened: the server
    // keeps them all (withAllPayments in host/inc/guard.php). In the same way the entry type is only saved when it was
    // changed here. asked is what the owner last asked for: it is noted as dealt with only when the entry type changes.
    save: async values => {
      const amount = Rules.num(values.amt),
        current = Admin.account(args.sid, args.bid),
        changed = values.cat !== account.cat,
        sentBy = get('boats', args.bid)?.portal,
        asked = sentBy && get('portal', sentBy.uid)?.cats?.[args.sid + '_' + sentBy.bid];
      await Store.set('accounts', account.id, {
        cat: changed ? values.cat : current.cat,
        ...(changed && asked ? { asked } : current.asked && { asked: current.asked }),
        payments: [
          ...(current.payments || []),
          ...(amount
            ? [{ id: paymentId, amt: amount, date: values.date, method: values.method, ref: values.ref }]
            : []),
        ],
      });
      toast(amount ? 'Payment recorded' : 'Saved');
    },
  };
};
