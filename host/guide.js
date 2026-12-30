/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */

// The guides as pages of the race desk.
//
// The guides for owners and for crew are in guides/*.md. tools/guides.py turns them into a script that sets GUIDES:
// { skipper: text, crew: text }, so anyone can read them. The race office's own guide must not be readable by
// competitors, so it is in no script: the server gives its text to race office users only.
//
// The text uses a small part of Markdown: headings, paragraphs, lists, **bold** and [links](address). parse() turns
// it into a list of blocks and page() draws them.
{
  // Bold and links inside a paragraph, as parts for the html tag. A link's address is a page of the app or starts with
  // https://.
  const inline = source => {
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
  // A heading as part of an address, such as "how-to-pay".
  const slug = text =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  // Reads a guide into { title, blocks }. A block is one of:
  // - { level, title }: a heading, level 2 or 3;
  // - { ordered, items }: a list, numbered or not;
  // - { text }: a paragraph.
  // list and para are the block that the next line may belong to; a blank line ends both.
  const parse = text => {
    const blocks = [];
    let title = '',
      list = null,
      para = null;
    const end = () => {
      list = para = null;
    };
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim(),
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
      } else if (list && /^\s{2,}/.test(rawLine))
        list.items[list.items.length - 1] += ' ' + line; // the item goes on, on an indented line
      else if (para) para.text += ' ' + line;
      else {
        end();
        blocks.push((para = { text: line }));
      }
    }
    return { title, blocks };
  };
  // What each guide is called. The owner's guide keeps its old name, skipper, in addresses that people may have
  // saved.
  const NAME = { skipper: 'Owner guide', crew: 'Crew guide' };
  // The question and the guide to suggest at the end of each guide.
  const OTHER = { skipper: ['Sailing as crew?', 'crew'], crew: ['Entering a boat of your own?', 'skipper'] };
  // A link to one guide, for the Register page.
  PLUG.guide = name => GUIDES[name] && link('guide-' + name, 'Read the ' + NAME[name].toLowerCase());
  // Adds the guides to the pages that a website's menu can link to.
  PLUG.pages = [
    ...(PLUG.pages || []),
    ...Object.keys(GUIDES)
      .filter(key => NAME[key])
      .map(key => [NAME[key], 'guide-' + key]),
  ];
  // Draws a guide. One with more than three sections starts with a list of them. back: what to show at the end.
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
  // Draws a text written in the same way as the guides, for host/privacy.js.
  PLUG.written = text => page(parse(text));
  // Page #guide-skipper or #guide-crew. #guide alone lists the guides.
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
  // ---------- The race office's own guide ----------
  // null: not asked for yet; '': on its way; otherwise the guide as parse() gives it.
  let office = null;
  DESK.push(['guide', 'Guide']);
  NO_SEASON.add('admin-guide');
  // Page #admin-guide. The first drawing asks the server for the text, and draws again when it arrives.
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
  // Goes to a section. An ordinary link would change the address after the #, which chooses the page here.
  ACT.gjump = data => {
    const heading = ROOT.getElementById(data.to);
    heading?.scrollIntoView({ block: 'start' });
    heading?.focus({ preventScroll: true });
  };
}
