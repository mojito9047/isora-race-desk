/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Sign-in and accounts for the version that runs by itself on ISORA's hosting. */
{
  let notice = '',
    mode = 'login',
    token = '';
  Host.sign = (newMode, newNote) => {
    mode = newMode || mode;
    notice = newNote;
    if (newMode && newNote) location.hash = '#enter';
  };
  Host.notice = () => notice;
  Host.join = () => {
    mode = 'register';
    notice = '';
    location.hash = '#enter';
  };
  Host.arrive = async params => {
    if (params.has('verify')) {
      Host.clean();
      try {
        await Host.api('verify', { token: params.get('verify') });
        setTimeout(() => toast('Email address confirmed. You are signed in.'), 800);
      } catch (error) {
        notice = error.text;
      }
    }
    if (params.has('reset')) {
      token = params.get('reset');
      mode = 'reset';
      Host.clean();
    }
  };
  Host.known = me => {
    if (me.setup) {
      mode = 'setup';
      State.off = 'setup';
    }
    const slot = document.createElement('span');
    slot.id = 'acct';
    $('#nav').after(slot);
    slot.innerHTML = esc(
      me.id
        ? html`<button type="button" data-act="logout" title="${me.email}">Sign out</button>`
        : html`<a href="#enter">Sign in</a>`,
    );
    if (token || notice) location.hash = '#enter';
  };

  /* ---------- sign-in ---------- */
  const box = (title, intro, fields, cta, more) =>
    html`
      <section class="wrap sec">
        <form class="sign" data-mode="${mode}">
          <h1>${title}</h1>
          ${intro && html`<p>${intro}</p>`}
          ${notice && html`<p class="note" role="alert">${notice}</p>`}
          ${fields}
          <button class="primary">${cta}</button>
          ${more}
        </form>
      </section>
    `;
  const email = field('email', 'Email', '', { type: 'email', req: 1, ac: 'username' }),
    pass = (autocomplete, hint) => field('pass', 'Password', '', { type: 'password', req: 1, ac: autocomplete, hint }),
    swap = (mode, label) =>
      html`<button type="button" class="text" data-act="mode" data-mode="${mode}">${label}</button>`;
  const FORMS = {
    login: () =>
      box(
        'Sign in',
        'Sign in to enter races, choose your certificate and sign declarations, or to keep your own details as crew. Schedules, entry lists and results are open to everyone.',
        [email, pass('current-password')],
        'Sign in',
        html`<p>${swap('register', 'Create an account')}</p><p>${swap('forgot', 'Forgotten password')}</p>`,
      ),
    register: () =>
      box(
        'Create an account',
        'One account covers all your boats and races, as boat owner or crew.',
        [field('name', 'Full name', '', { req: 1, ac: 'name' }), email, pass('new-password', 'At least 10 characters')],
        'Create account',
        html`<p>${swap('login', 'I already have an account')}</p>`,
      ),
    forgot: () =>
      box(
        'Forgotten password',
        'We will email you a link to choose a new one.',
        [email],
        'Send the link',
        html`<p>${swap('login', 'Back to sign in')}</p>`,
      ),
    reset: () =>
      box('Choose a new password', '', [pass('new-password', 'At least 10 characters')], 'Save and sign in', ''),
    sent: () =>
      box(
        'Check your email',
        'If that address can be used, a link is on its way to it. Look in the junk folder too.',
        [],
        'Back to sign in',
        '',
      ),
    setup: () =>
      box(
        'Set up the race desk',
        'Create the first race office account. The set-up phrase is the one in inc/config.php.',
        [
          field('key', 'Set-up phrase', '', { type: 'password', req: 1 }),
          field('name', 'Full name', '', { req: 1, ac: 'name' }),
          email,
          pass('new-password', 'At least 10 characters'),
        ],
        'Set up',
        '',
      ),
  };
  const enter = VIEW.enter;
  // Page #enter.
  VIEW.enter = () => (Host.me().id && mode !== 'reset' ? enter() : FORMS[mode]());
  const wait = offline;
  offline = () => (State.off === 'setup' ? esc(FORMS.setup()) : wait());
  // Button action "mode" (data-act="mode").
  ACT.mode = data => {
    mode = data.mode;
    notice = '';
    render();
  };
  // Button action "logout" (data-act="logout").
  ACT.logout = async () => {
    await Host.api('logout', {});
    location.hash = '#schedule';
    location.reload();
  };
  ROOT.addEventListener('submit', async event => {
    const form = event.target.closest('.sign');
    if (!form) return;
    event.preventDefault();
    const formMode = form.dataset.mode,
      values = Object.fromEntries(new FormData(form)),
      button = $('.primary', form);
    if (formMode === 'sent') return ACT.mode({ mode: 'login' });
    button.disabled = true;
    try {
      await Host.api(formMode, formMode === 'reset' ? { ...values, token } : values);
      if (formMode === 'register' || formMode === 'forgot') {
        mode = 'sent';
        notice = '';
        return render();
      }
      location.hash = formMode === 'setup' ? '#admin' : '#enter';
      location.reload();
    } catch (error) {
      notice = error.text || why(error);
      const box =
        $('.note', form) ||
        form.insertBefore(
          Object.assign(document.createElement('p'), { className: 'note' }),
          form.querySelector('.field'),
        );
      box.setAttribute('role', 'alert');
      box.textContent = notice;
      button.disabled = false;
    }
  });

  /* ---------- accounts, for the race office ---------- */
  let people = null;
  const load = async () => {
    people = await Host.api('users');
    render();
  };
  DESK.push(['accounts', 'Accounts']);
  // Page #admin-accounts.
  VIEW['admin-accounts'] = () => {
    if (State.admin && !people) {
      people = [];
      load().catch(error => toast(error.text, true));
    }
    const rows = (people || []).filter(account => hit(State.filters.uq, account.name, account.email));
    return desk(
      'Accounts',
      html`
        <p>
          Competitors open their own account and confirm it by email. If the email does not reach someone, copy a link and send it to them yourself: it works once, for two hours.
        </p>
        <div class="bar">${search('uq', 'Search name or email')}</div>
        ${table(
          'users',
          [
            ['n', 'Name', account => html`<b>${account.name}</b>`],
            ['e', 'Email', account => account.email],
            [
              'r',
              'Access',
              account =>
                account.role === 'admin'
                  ? chip('ok', 'Race office')
                  : +account.verified
                    ? chip('', 'Competitor')
                    : chip('warn', 'Not confirmed'),
            ],
            [
              's',
              'Last signed in',
              account => (+account.seen ? Rules.fDT(+account.seen) : 'Never'),
              account => +account.seen,
            ],
            [
              'a',
              '',
              account =>
                html`
                  ${btn('ulink', 'Copy password link', { id: account.id })}
                  ${
                    account.id !== Host.me().id &&
                    html`
                      ${
                        +account.verified
                          ? btn('urole', account.role === 'admin' ? 'Remove from race office' : 'Add to race office', {
                              id: account.id,
                              do: account.role === 'admin' ? 'competitor' : 'admin',
                            })
                          : ''
                      }
                      ${btn('udel', 'Delete', { id: account.id })}
                    `
                  }
                `,
            ],
          ],
          rows,
          'No accounts match.',
        )}
      `,
    );
  };
  // Button action "ulink" (data-act="ulink").
  ACT.ulink = async data => {
    const reply = await Host.api('manage', { id: data.id, do: 'link' });
    await copy(reply.link, 'Password link');
  };
  // Button action "urole" (data-act="urole").
  ACT.urole = async (data, element) => {
    if (!twice(element, 'Press again to change')) return;
    await Host.api('manage', { id: data.id, do: data.do });
    await load();
    toast('Access changed');
  };
  // Button action "udel" (data-act="udel").
  ACT.udel = async (data, element) => {
    if (!twice(element, 'Press again to delete')) return;
    await Host.api('manage', { id: data.id, do: 'delete' });
    await load();
    toast('Account deleted. Entries already accepted stay on file.');
  };
}
