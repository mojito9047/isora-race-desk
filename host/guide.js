/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* The guides as pages of the race desk, so that anyone can open them. Their text is in guides/*.md: headings, paragraphs, lists, bold and links. */
{
  const inline = t => {
    // **bold** and [text](address); an address is a page of the app or starts with https://
    const out = [];
    let m,
      at = 0;
    const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\((#[\w-]+|https:\/\/[^\s)]+)\)/g;
    while ((m = re.exec(t))) {
      out.push(t.slice(at, m.index), m[1] != null ? html`<b>${m[1]}</b>` : html`<a href="${m[3]}">${m[2]}</a>`);
      at = re.lastIndex;
    }
    return [...out, t.slice(at)];
  };
  const slug = t =>
    t
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  const parse = text => {
    const blocks = [];
    let title = '',
      list = null,
      para = null;
    const end = () => {
      list = para = null;
    };
    for (const raw of text.split(/\r?\n/)) {
      const l = raw.trim(),
        h = /^(#{1,3})\s+(.*)$/.exec(l),
        li = /^(\d+\.|[-*])\s+(.*)$/.exec(l);
      if (!l) end();
      else if (h) {
        end();
        if (h[1].length === 1 && !title) title = h[2];
        else blocks.push({ h: Math.max(2, h[1].length), t: h[2] });
      } else if (li) {
        const ol = /\d/.test(li[1]);
        if (!list || list.ol !== ol) {
          end();
          blocks.push((list = { ol, items: [] }));
        }
        list.items.push(li[2]);
        para = null;
      } else if (list && /^\s{2,}/.test(raw))
        list.items[list.items.length - 1] += ' ' + l; // a list item carried on
      else if (para) para.p += ' ' + l;
      else {
        end();
        blocks.push((para = { p: l }));
      }
    }
    return { title, blocks };
  };
  const NAME = { skipper: 'Owner guide', crew: 'Crew guide' };
  const OTHER = { skipper: ['Sailing as crew?', 'crew'], crew: ['Entering a boat of your own?', 'skipper'] };
  // Hook "guide": the pages call it if it is there.
  PLUG.guide = k => GUIDES[k] && link('guide-' + k, 'Read the ' + NAME[k].toLowerCase());
  // Hook "pages": the pages call it if it is there.
  PLUG.pages = [
    ...(PLUG.pages || []),
    ...Object.keys(GUIDES)
      .filter(k => NAME[k])
      .map(k => [NAME[k], 'guide-' + k]),
  ];
  const page = (g, back) => {
    const heads = g.blocks.filter(b => b.h === 2);
    return html`${
      heads.length > 3 &&
      html`<nav aria-label="In this guide">
          <ul>
            ${heads.map(b => html`<li><button type="button" class="text" data-act="gjump" data-to="g-${slug(b.t)}">${b.t}</button></li>`)}
          </ul>
        </nav>`
    }
    ${g.blocks.map(b => (b.h === 2 ? html`<h2 id="g-${slug(b.t)}" tabindex="-1">${b.t}</h2>` : b.h ? html`<h3>${b.t}</h3>` : b.items ? (b.ol ? html`<ol>${b.items.map(i => html`<li>${inline(i)}</li>`)}</ol>` : html`<ul>${b.items.map(i => html`<li>${inline(i)}</li>`)}</ul>`) : html`<p>${inline(b.p)}</p>`))}${back}`;
  };
  // Page #guide.
  VIEW.guide = () => {
    const text = Object.hasOwn(GUIDES, S.arg) ? GUIDES[S.arg] : null;
    if (text == null)
      return html`<section class="wrap sec">
          <h1>Guides</h1>
          <ul>
            ${Object.keys(GUIDES).map(k => html`<li>${link('guide-' + k, NAME[k] || k)}</li>`)}
          </ul>
        </section>`;
    const g = parse(text);
    return html`<section class="band hero slim">
        <div class="wrap">
          <p>${link('register', 'Register')}</p>
          <h1>${g.title || NAME[S.arg]}</h1>
        </div>
      </section>
    <section class="wrap sec guide">
        ${page(g, OTHER[S.arg] && html`<p class="notes">${OTHER[S.arg][0]} ${link('guide-' + OTHER[S.arg][1], 'Read the ' + NAME[OTHER[S.arg][1]].toLowerCase())}.</p>`)}
      </section>`;
  };
  /* The organizers' guide is not in any script: the server gives its text to race office users only. */
  let office = null;
  DESK.push(['guide', 'Guide']);
  NO_SEASON.add('admin-guide');
  // Page #admin-guide.
  VIEW['admin-guide'] = () => {
    if (S.admin && office == null) {
      office = '';
      Host.api('guide').then(
        r => {
          office = parse(r.text);
          render();
        },
        e => {
          office = null;
          toast(e.text || why(e), true);
        },
      );
    }
    return desk(
      'Guide',
      html`<div class="guide">
          ${office ? page(office, html`<p class="notes">For competitors: ${link('guide-skipper', 'owner guide')} and ${link('guide-crew', 'crew guide')}.</p>`) : html`<p class="none">Loading the guide.</p>`}
        </div>`,
    );
  };
  // Button action "gjump" (data-act="gjump").
  ACT.gjump = d => {
    const e = ROOT.getElementById(d.to);
    e?.scrollIntoView({ block: 'start' });
    e?.focus({ preventScroll: true });
  };
}
