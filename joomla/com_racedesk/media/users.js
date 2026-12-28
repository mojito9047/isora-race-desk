/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* On a phone, Joomla's sign-in and registration pages reached from the race desk fill the screen as the race desk does. */
(() => {
  const o = Joomla.getOptions('com_racedesk.users') || {},
    html = document.documentElement,
    mq = matchMedia('(max-width:760px)');
  const box = document.querySelector(
    '.com-users-login,.com-users-registration,.com-users-reset,.com-users-remind,.com-users-reset-confirm,.com-users-reset-complete,.com-users-profile',
  );
  if (!box) return html.classList.remove('rd-full');
  const frame = document.createElement('div'),
    bar = document.createElement('div'),
    body = document.createElement('div'),
    marks = new Map();
  const a = (text, href) => {
    const x = document.createElement('a');
    x.textContent = text;
    x.href = href;
    return x;
  };
  frame.id = 'racedesk-users';
  bar.className = 'rd-bar';
  body.className = 'rd-body';
  bar.append(a('ISORA Race Desk', o.desk || '/'), a('ISORA website', o.site || '/'));
  frame.append(bar, body);
  // Joomla's links to its other account pages leave the race desk's menu item behind, and with it the phone view
  if (o.item)
    for (const x of box.querySelectorAll('a[href]')) {
      const m =
        /[?&]view=(registration|reset|remind|login)\b|\/component\/users\/(registration|reset|remind|login)\b/.exec(
          x.getAttribute('href'),
        );
      if (m) x.href = (o.base || '') + '/index.php?option=com_users&view=' + (m[1] || m[2]) + '&Itemid=' + o.item;
    }
  // On a phone people expect to stay signed in, so Joomla's "Remember me" starts ticked there. They can still untick it, and Sign out ends it.
  if (mq.matches) {
    const keep = box.querySelector('input[type=checkbox][name=remember]');
    if (keep) keep.checked = true;
  }
  const parts = [document.getElementById('system-message-container'), box].filter(Boolean);
  const fit = () => {
    const full = mq.matches;
    html.classList.toggle('rd-full', full);
    if (full && !frame.isConnected) {
      for (const p of parts) {
        const m = document.createComment('racedesk');
        p.before(m);
        marks.set(p, m);
        body.append(p);
      }
      document.body.append(frame);
      /* a selected empty box shows its warning when left, which moves the links below as they are pressed */ frame.tabIndex =
        -1;
      frame.style.outline = 'none';
      const calm = () => frame.focus({ preventScroll: true });
      calm();
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (box.contains(document.activeElement) && !document.activeElement.value) calm();
        }),
      );
    }
    if (!full && frame.isConnected) {
      for (const [p, m] of marks) m.replaceWith(p);
      marks.clear();
      frame.remove();
    }
  };
  mq.addEventListener('change', fit);
  fit();
})();
