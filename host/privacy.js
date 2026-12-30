/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// ISORA's privacy notice. The race office pastes the text in on its page "Yearly check" (host/details.js). It is kept in
// public/privacy as { text, at }, written in the same simple way as the guides, and shown on the page #privacy. Until
// there is a text, no link to it is shown anywhere.
{
  const notice = () => get('public', 'privacy');
  // The link beside "Your details" and on the Register page.
  PLUG.notice = () => notice()?.text && link('privacy', 'Read the privacy notice');
  // So that the website's own menu can link to it.
  PLUG.pages = [...(PLUG.pages || []), ['Privacy notice', 'privacy']];
  // Page #privacy.
  VIEW.privacy = () => html`
    <section class="band hero slim"><div class="wrap"><h1>Privacy notice</h1></div></section>
    <section class="wrap sec guide">
      ${
        notice()?.text
          ? html`${PLUG.written(notice().text)}<p class="sub">Last changed on ${Rules.fOn(notice().at)}.</p>`
          : html`<p class="none">There is no privacy notice here yet.</p>`
      }
    </section>
  `;
  // The race office's part, on the page "Yearly check".
  PLUG.noticeOffice = () => html`
    <h2>Privacy notice</h2>
    <p>
      ${
        notice()?.text
          ? html`${link('privacy', 'Read it as everyone sees it')}. Last changed on ${Rules.fOn(notice().at)}.`
          : 'There is none yet. Once you add it, it is linked from Your details and from the Register page.'
      }
    </p>
    <p>${btn('open', notice()?.text ? 'Change the notice' : 'Add the notice', { dialog: 'privacy' })}</p>
  `;
  // Writes the notice. Saving it without a text takes it down.
  DLG.privacy = () => ({
    title: 'Privacy notice',
    cta: 'Publish',
    body: html`
      <p>
        Everyone can read this. Start a heading with ## and a list item with a hyphen, and leave an empty line between paragraphs. Write a link as [words](https://address) and bold words as **words**.
      </p>
      ${field('text', 'Text', notice()?.text, { area: 18, wide: 1 })}
    `,
    save: values =>
      (values.text.trim()
        ? Store.set('public', 'privacy', { text: values.text.trim(), at: now() })
        : Store.del('public', 'privacy')
      ).then(() => {
        toast(values.text.trim() ? 'Notice published' : 'Notice taken down');
      }),
  });
}
