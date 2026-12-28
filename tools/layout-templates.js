// Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
// Lays long HTML templates out over several lines, so a page reads top to bottom like the HTML it makes.
// Prettier leaves the inside of a template alone, because white space there can show on the page. This tool adds
// line breaks only where a browser ignores them: between two block-level tags, and between a container tag
// and a ${...} value beside it. Run it after Prettier:  node tools/layout-templates.js app/*.js host/*.js
const ts = require(process.env.TS_LIB || 'typescript');
const fs = require('fs');

// Tags that start a new block on the page: white space between two of these never shows.
const BLOCK = new Set(
  'div p h1 h2 h3 h4 section article header footer ul ol li dl dt dd table thead tbody tr td th fieldset form nav main details summary legend figure hr'.split(
    ' ',
  ),
);
// Tags that only hold other things: white space just inside them never shows either.
const CONTAINER = new Set(
  'div section article header footer ul ol dl table thead tbody tr fieldset form nav main details'.split(' '),
);
// Classes that app.css lays out as a flex row or a grid, whatever is around them. Keep in step with app.css.
const ROW = new Set('grid act bar tools cards figs facts need steps dates'.split(' '));
// Lists and tables: white space between their rows and items never shows.
const LISTS = new Set('ul ol dl table thead tbody tr select'.split(' '));
const VOID = new Set(['hr', 'br', 'input', 'img', 'link', 'meta']);
const LONG = 110; // templates shorter than this stay on one line

function layout(file) {
  const text = fs.readFileSync(file, 'utf8');
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const inserts = []; // [position, string]
  const lineIndent = pos => {
    const start = text.lastIndexOf('\n', pos - 1) + 1;
    return text.slice(start).match(/^[ \t]*/)[0].length;
  };

  const visit = (node, level) => {
    const isTemplate =
      node.kind === ts.SyntaxKind.TemplateExpression || node.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral;
    if (isTemplate) {
      const from = node.getStart(src),
        to = node.getEnd(),
        body = text.slice(from, to);
      if (body.length > LONG && /<\/?[a-z]/.test(body)) plan(node, from, to, lineIndent(from) + 2 * (level + 1));
      level++;
    }
    ts.forEachChild(node, child => visit(child, level));
  };

  // Works on one template: its own text with every ${...} masked, so tags split by a value are still seen whole.
  const plan = (node, from, to, indent) => {
    let masked = text.slice(from, to).split('');
    const spans = node.templateSpans || [];
    for (const span of spans) {
      const a = span.expression.getFullStart() - 2 - from,
        b = span.literal.getStart(src) + 1 - from; // from "${" to "}"
      for (let i = a; i < b; i++) masked[i] = '\u0001';
    }
    masked = masked.join('');
    // tokens in order: tags and values; anything else between two tokens is text and stops a break
    const tokens = [];
    const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^<>\u0001]|\u0001+)*?)>|\u0001+/g;
    for (let m; (m = re.exec(masked));) {
      tokens.push(
        m[0][0] === '\u0001'
          ? { value: true, at: m.index, end: m.index + m[0].length }
          : {
              name: m[2].toLowerCase(),
              close: !!m[1],
              self: /\/$/.test(m[3]),
              at: m.index,
              end: m.index + m[0].length,
              row:
                LISTS.has(m[2].toLowerCase()) ||
                (/class="([^"]*)"/.exec(m[3]) || ['', ''])[1].split(/\s+/).some(c => ROW.has(c)),
            },
      );
    }
    // Walk the tags, remembering which are open. Inside a row, grid or list (see ROW and LISTS) the browser lays the
    // children out itself and ignores white space between them, so any two neighbours there can go on separate lines.
    const open = [];
    for (let i = 0; i < tokens.length; i++) {
      const a = tokens[i],
        b = tokens[i + 1];
      if (!a.value && !a.close && !VOID.has(a.name) && !a.self) open.push(a);
      if (!a.value && a.close) while (open.length && open.pop().name !== a.name);
      if (!b) break;
      const depth = open.length - (!b.value && b.close ? 1 : 0);
      if (a.end !== b.at) continue; // text between them
      const parent = !b.value && b.close ? open[open.length - 2] : open[open.length - 1];
      const inRow = parent && parent.row && !(!a.value && a === parent && false);
      const tagTag = !a.value && !b.value && BLOCK.has(a.name) && BLOCK.has(b.name);
      const tagValue = !a.value && b.value && CONTAINER.has(a.name);
      const valueTag = a.value && !b.value && CONTAINER.has(b.name);
      const closesRow = !b.value && b.close && open.length && open[open.length - 1].row;
      if (tagTag || tagValue || valueTag || inRow || closesRow)
        inserts.push([from + b.at, '\n' + ' '.repeat(indent + 2 * Math.max(0, depth))]);
    }
  };

  visit(src, 0);
  if (!inserts.length) return 0;
  inserts.sort((x, y) => y[0] - x[0]);
  let out = text;
  for (const [pos, s] of inserts) out = out.slice(0, pos) + s + out.slice(pos);
  fs.writeFileSync(file, out);
  return inserts.length;
}

for (const file of process.argv.slice(2)) console.log(file, layout(file));
