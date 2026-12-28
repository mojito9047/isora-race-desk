/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Sign-in and accounts for the version that runs by itself on ISORA's hosting. */
{
  let notice = '',
    mode = 'login',
    token = '';
  Host.sign = (m, n) => {
    mode = m || mode;
    notice = n;
    if (m && n) location.hash = '#enter';
  };
  Host.notice = () => notice;
  Host.join = () => {
    mode = 'register';
    notice = '';
    location.hash = '#enter';
  };
  Host.arrive = async q => {
    if (q.has('verify')) {
      Host.clean();
      try {
        await Host.api('verify', { token: q.get('verify') });
        setTimeout(() => toast('Email address confirmed. You are signed in.'), 800);
      } catch (e) {
        notice = e.text;
      }
    }
    if (q.has('reset')) {
      token = q.get('reset');
      mode = 'reset';
      Host.clean();
    }
  };
  Host.known = me => {
    if (me.setup) {
      mode = 'setup';
      S.off = 'setup';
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
    html`<section class="wrap sec">
        <form class="sign" data-mode="${mode}">
          <h1>${title}</h1>${intro && html`<p>${intro}</p>`}${notice && html`<p class="note" role="alert">${notice}</p>`}${fields}<button class="primary">${cta}</button>${more}
        </form>
      </section>`;
  const email = field('email', 'Email', '', { type: 'email', req: 1, ac: 'username' }),
    pass = (ac, hint) => field('pass', 'Password', '', { type: 'password', req: 1, ac, hint }),
    swap = (m, l) => html`<button type="button" class="text" data-act="mode" data-m="${m}">${l}</button>`;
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
  offline = () => (S.off === 'setup' ? esc(FORMS.setup()) : wait());
  // Button action "mode" (data-act="mode").
  ACT.mode = d => {
    mode = d.m;
    notice = '';
    render();
  };
  // Button action "logout" (data-act="logout").
  ACT.logout = async () => {
    await Host.api('logout', {});
    location.hash = '#schedule';
    location.reload();
  };
  ROOT.addEventListener('submit', async ev => {
    const f = ev.target.closest('.sign');
    if (!f) return;
    ev.preventDefault();
    const m = f.dataset.mode,
      v = Object.fromEntries(new FormData(f)),
      b = $('.primary', f);
    if (m === 'sent') return ACT.mode({ m: 'login' });
    b.disabled = true;
    try {
      await Host.api(m, m === 'reset' ? { ...v, token } : v);
      if (m === 'register' || m === 'forgot') {
        mode = 'sent';
        notice = '';
        return render();
      }
      location.hash = m === 'setup' ? '#admin' : '#enter';
      location.reload();
    } catch (e) {
      notice = e.text || why(e);
      const n =
        $('.note', f) ||
        f.insertBefore(Object.assign(document.createElement('p'), { className: 'note' }), f.querySelector('.field'));
      n.setAttribute('role', 'alert');
      n.textContent = notice;
      b.disabled = false;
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
    if (S.admin && !people) {
      people = [];
      load().catch(e => toast(e.text, true));
    }
    const rows = (people || []).filter(u => hit(S.f.uq, u.name, u.email));
    return desk(
      'Accounts',
      html`<p>Competitors open their own account and confirm it by email. If the email does not reach someone, copy a link and send it to them yourself: it works once, for two hours.</p>
        <div class="bar">
          ${search('uq', 'Search name or email')}
        </div>
        ${table(
          'users',
          [
            ['n', 'Name', u => html`<b>${u.name}</b>`],
            ['e', 'Email', u => u.email],
            [
              'r',
              'Access',
              u =>
                u.role === 'admin'
                  ? chip('ok', 'Race office')
                  : +u.verified
                    ? chip('', 'Competitor')
                    : chip('warn', 'Not confirmed'),
            ],
            ['s', 'Last signed in', u => (+u.seen ? L.fDT(+u.seen) : 'Never'), u => +u.seen],
            [
              'a',
              '',
              u =>
                html`${btn('ulink', 'Copy password link', { id: u.id })}${u.id !== Host.me().id && html`${+u.verified ? btn('urole', u.role === 'admin' ? 'Remove from race office' : 'Add to race office', { id: u.id, do: u.role === 'admin' ? 'competitor' : 'admin' }) : ''}${btn('udel', 'Delete', { id: u.id })}`}`,
            ],
          ],
          rows,
          'No accounts match.',
        )}`,
    );
  };
  // Button action "ulink" (data-act="ulink").
  ACT.ulink = async d => {
    const r = await Host.api('manage', { id: d.id, do: 'link' });
    await copy(r.link, 'Password link');
  };
  // Button action "urole" (data-act="urole").
  ACT.urole = async (d, el) => {
    if (!twice(el, 'Press again to change')) return;
    await Host.api('manage', { id: d.id, do: d.do });
    await load();
    toast('Access changed');
  };
  // Button action "udel" (data-act="udel").
  ACT.udel = async (d, el) => {
    if (!twice(el, 'Press again to delete')) return;
    await Host.api('manage', { id: d.id, do: 'delete' });
    await load();
    toast('Account deleted. Entries already accepted stay on file.');
  };
}
