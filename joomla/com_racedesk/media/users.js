/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* On a phone, Joomla's sign-in and registration pages reached from the race desk fill the screen as the race desk does. */
(() => {
  const options = Joomla.getOptions('com_racedesk.users') || {},
    html = document.documentElement,
    phone = matchMedia('(max-width:760px)');
  const box = document.querySelector(
    '.com-users-login,.com-users-registration,.com-users-reset,.com-users-remind,.com-users-reset-confirm,.com-users-reset-complete,.com-users-profile',
  );
  if (!box) return html.classList.remove('rd-full');
  const frame = document.createElement('div'),
    bar = document.createElement('div'),
    body = document.createElement('div'),
    marks = new Map();
  const makeLink = (text, href) => {
    const anchor = document.createElement('a');
    anchor.textContent = text;
    anchor.href = href;
    return anchor;
  };
  frame.id = 'racedesk-users';
  bar.className = 'rd-bar';
  body.className = 'rd-body';
  bar.append(makeLink('ISORA Race Desk', options.desk || '/'), makeLink('ISORA website', options.site || '/'));
  frame.append(bar, body);
  // Joomla's links to its other account pages leave the race desk's menu item behind, and with it the phone view
  if (options.item)
    for (const anchor of box.querySelectorAll('a[href]')) {
      const message =
        /[?&]view=(registration|reset|remind|login)\b|\/component\/users\/(registration|reset|remind|login)\b/.exec(
          anchor.getAttribute('href'),
        );
      if (message)
        anchor.href =
          (options.base || '') +
          '/index.php?option=com_users&view=' +
          (message[1] || message[2]) +
          '&Itemid=' +
          options.item;
    }
  // On a phone people expect to stay signed in, so Joomla's "Remember me" starts ticked there. They can still untick it, and Sign out ends it.
  if (phone.matches) {
    const keep = box.querySelector('input[type=checkbox][name=remember]');
    if (keep) keep.checked = true;
  }
  const parts = [document.getElementById('system-message-container'), box].filter(Boolean);
  const fit = () => {
    const full = phone.matches;
    html.classList.toggle('rd-full', full);
    if (full && !frame.isConnected) {
      for (const part of parts) {
        const marker = document.createComment('racedesk');
        part.before(marker);
        marks.set(part, marker);
        body.append(part);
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
      for (const [part, marker] of marks) marker.replaceWith(part);
      marks.clear();
      frame.remove();
    }
  };
  phone.addEventListener('change', fit);
  fit();
})();
