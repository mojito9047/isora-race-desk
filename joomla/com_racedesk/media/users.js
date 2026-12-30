/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// On a phone the race desk fills the screen (joomla/js/mount.js). Joomla's sign-in and registration pages, when
// reached from the race desk, do the same, so that people do not get the whole website, in small letters, in between.
//
// The user plugin (joomla/plg_user_racedesk) loads this on those pages and sends the options: desk and site
// (addresses for the bar at the top), item (the race desk's menu item), base (where Joomla is) and messages (what Joomla
// has to say, each { text, kind }). The page has the class rd-full until this has run, so it does not jump.
(() => {
  const options = Joomla.getOptions('com_racedesk.users') || {},
    html = document.documentElement,
    phone = matchMedia('(max-width:760px)');
  // Joomla's form on this page. Without one there is nothing to do.
  const box = document.querySelector(
    '.com-users-login,.com-users-registration,.com-users-reset,.com-users-remind,.com-users-reset-confirm,.com-users-reset-complete,.com-users-profile',
  );
  if (!box) return html.classList.remove('rd-full');
  // The parts of the full screen: a bar with two links, and the form below it. marks: where each moved part came
  // from.
  const frame = document.createElement('div'),
    bar = document.createElement('div'),
    body = document.createElement('div'),
    marks = new Map();
  // A link with plain text.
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
  // Joomla's links to its other account pages leave the race desk's menu item behind, and with it the phone view.
  // So the menu item is put back into them. The link for a forgotten username goes, because nobody needs one.
  if (options.item)
    for (const anchor of box.querySelectorAll('a[href]')) {
      const page =
        /[?&]view=(registration|reset|remind|login)\b|\/component\/users\/(registration|reset|remind|login)\b/.exec(
          anchor.getAttribute('href'),
        );
      if (page && (page[1] || page[2]) === 'remind') anchor.remove();
      else if (page)
        anchor.href =
          (options.base || '') + '/index.php?option=com_users&view=' + (page[1] || page[2]) + '&Itemid=' + options.item;
    }
  // On a phone people expect to stay signed in, so Joomla's "Remember me" starts ticked there. They can still
  // untick it, and Sign out ends it.
  if (phone.matches) {
    const keep = box.querySelector('input[type=checkbox][name=remember]');
    if (keep) keep.checked = true;
  }
  // Joomla's messages, such as "You may now log in" or "The email address is already in use". A website's template is supposed
  // to show them, but not every one does, and then a form with a mistake just comes back without a word. So they are
  // shown here above the form, unless the template has done it.
  const container = document.getElementById('system-message-container'),
    shown = container && container.textContent.trim() !== '';
  if (!shown && options.messages?.length) {
    const list = document.createElement('div');
    list.setAttribute('role', 'alert');
    for (const message of options.messages) {
      const line = document.createElement('p');
      line.className = 'rd-message ' + message.kind;
      line.textContent = message.text;
      list.append(line);
    }
    // What usually helps after a sign-in that did not work. It must not depend on whether the account exists.
    if (box.matches('.com-users-login') && !options.messages.some(message => message.kind === 'good')) {
      const hint = document.createElement('p');
      hint.className = 'rd-message note';
      hint.textContent =
        'Use the email address you registered with. If you chose a username, that works too. New here? Create an account first.';
      list.append(hint);
    }
    box.prepend(list);
  }
  // What moves into the full screen: Joomla's messages and the form.
  const parts = [container, box].filter(Boolean);
  // Moves the parts to where they belong for this width of screen, now and whenever it changes.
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
      // An empty box that is selected shows its warning as soon as it is left, and that moves the links below it just as
      // somebody presses one. So nothing is selected at first.
      frame.tabIndex = -1;
      frame.style.outline = 'none';
      const takeFocus = () => frame.focus({ preventScroll: true });
      takeFocus();
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (box.contains(document.activeElement) && !document.activeElement.value) takeFocus();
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
