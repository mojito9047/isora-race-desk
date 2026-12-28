/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* The guides as pages of the race desk, so that anyone can open them. Their text is in guides/*.md: headings, paragraphs, lists, bold and links. */
{
  const inline = source => {
    // **bold** and [text](address); an address is a page of the app or starts with https://
    const out = [];
    let match,
      at = 0;
    const pattern = /\*\*(.+?)\*\*|\[([^\]]+)\]\((#[\w-]+|https:\/\/[^\s)]+)\)/g;
    while ((match = pattern.exec(source))) {
      out.push(
        source.slice(at, match.index),
        match[1] != null ? html`<b>${match[1]}</b>` : html`<a href="${match[3]}">${match[2]}</a>`,
      );
      at = pattern.lastIndex;
    }
    return [...out, source.slice(at)];
  };
  const slug = text =>
    text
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
      const line = raw.trim(),
        heading = /^(#{1,3})\s+(.*)$/.exec(line),
        listItem = /^(\d+\.|[-*])\s+(.*)$/.exec(line);
      if (!line) end();
      else if (heading) {
        end();
        if (heading[1].length === 1 && !title) title = heading[2];
        else blocks.push({ level: Math.max(2, heading[1].length), title: heading[2] });
      } else if (listItem) {
        const ordered = /\d/.test(listItem[1]);
        if (!list || list.ordered !== ordered) {
          end();
          blocks.push((list = { ordered, items: [] }));
        }
        list.items.push(listItem[2]);
        para = null;
      } else if (list && /^\s{2,}/.test(raw))
        list.items[list.items.length - 1] += ' ' + line; // a list item carried on
      else if (para) para.text += ' ' + line;
      else {
        end();
        blocks.push((para = { text: line }));
      }
    }
    return { title, blocks };
  };
  const NAME = { skipper: 'Owner guide', crew: 'Crew guide' };
  const OTHER = { skipper: ['Sailing as crew?', 'crew'], crew: ['Entering a boat of your own?', 'skipper'] };
  // Hook "guide": the pages call it if it is there.
  PLUG.guide = name => GUIDES[name] && link('guide-' + name, 'Read the ' + NAME[name].toLowerCase());
  // Hook "pages": the pages call it if it is there.
  PLUG.pages = [
    ...(PLUG.pages || []),
    ...Object.keys(GUIDES)
      .filter(key => NAME[key])
      .map(key => [NAME[key], 'guide-' + key]),
  ];
  const page = (guide, back) => {
    const heads = guide.blocks.filter(block => block.level === 2);
    return html`
      ${
        heads.length > 3 &&
        html`
          <nav aria-label="In this guide">
            <ul>
              ${heads.map(
                block => html`
                  <li>
                    <button type="button" class="text" data-act="gjump" data-to="g-${slug(block.title)}">
                      ${block.title}
                    </button>
                  </li>
                `,
              )}
            </ul>
          </nav>
        `
      }
      ${guide.blocks.map(block =>
        block.level === 2
          ? html`<h2 id="g-${slug(block.title)}" tabindex="-1">${block.title}</h2>`
          : block.level
            ? html`<h3>${block.title}</h3>`
            : block.items
              ? block.ordered
                ? html`<ol>${block.items.map(i => html`<li>${inline(i)}</li>`)}</ol>`
                : html`<ul>${block.items.map(i => html`<li>${inline(i)}</li>`)}</ul>`
              : html`<p>${inline(block.text)}</p>`,
      )}
      ${back}
    `;
  };
  // Page #guide.
  VIEW.guide = () => {
    const text = Object.hasOwn(GUIDES, State.arg) ? GUIDES[State.arg] : null;
    if (text == null)
      return html`
        <section class="wrap sec">
          <h1>Guides</h1>
          <ul>${Object.keys(GUIDES).map(key => html`<li>${link('guide-' + key, NAME[key] || key)}</li>`)}</ul>
        </section>
      `;
    const guide = parse(text);
    return html`
      <section class="band hero slim">
        <div class="wrap"><p>${link('register', 'Register')}</p><h1>${guide.title || NAME[State.arg]}</h1></div>
      </section>
      <section class="wrap sec guide">
        ${page(
          guide,
          OTHER[State.arg] &&
            html`
              <p class="notes">
                ${OTHER[State.arg][0]} ${link(
                  'guide-' + OTHER[State.arg][1],
                  'Read the ' + NAME[OTHER[State.arg][1]].toLowerCase(),
                )}
                .
              </p>
            `,
        )}
      </section>
    `;
  };
  /* The organizers' guide is not in any script: the server gives its text to race office users only. */
  let office = null;
  DESK.push(['guide', 'Guide']);
  NO_SEASON.add('admin-guide');
  // Page #admin-guide.
  VIEW['admin-guide'] = () => {
    if (State.admin && office == null) {
      office = '';
      Host.api('guide').then(
        reply => {
          office = parse(reply.text);
          render();
        },
        error => {
          office = null;
          toast(error.text || why(error), true);
        },
      );
    }
    return desk(
      'Guide',
      html`
        <div class="guide">
          ${
            office
              ? page(
                  office,
                  html`
                    <p class="notes">
                      For competitors: ${link('guide-skipper', 'owner guide')} and ${link('guide-crew', 'crew guide')}.
                    </p>
                  `,
                )
              : html`<p class="none">Loading the guide.</p>`
          }
        </div>
      `,
    );
  };
  // Button action "gjump" (data-act="gjump").
  ACT.gjump = data => {
    const heading = ROOT.getElementById(data.to);
    heading?.scrollIntoView({ block: 'start' });
    heading?.focus({ preventScroll: true });
  };
}
