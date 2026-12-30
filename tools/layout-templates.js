// Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE.
// Lays long HTML templates out over several lines, so that they read top to bottom like the HTML they make.
// The html tag in app/core.js drops a line break and the indentation after it, so a break may go between any two tags
// or values. A space that should show is never put beside a break. Prettier formats the JavaScript around the templates
// but not their text, so run both, in turn, with:  sh tools/format.sh
const ts = require('typescript');
const fs = require('fs');

const WIDTH = 120;
const VOID = new Set(['hr', 'br', 'input', 'img', 'link', 'meta', 'col', 'path', 'circle']);

// Splits a template into tags, values and text. A value inside a tag, such as class="${...}", stays part of the tag.
function tokensOf(template, text, source) {
  const from = template.getStart(source) + 1;
  const pieces = []; // [static text] or {value}
  const spans = template.templateSpans || [];
  let at = from;
  for (const span of spans) {
    const open = span.expression.getFullStart() - 2;
    const close = span.literal.getStart(source) + 1;
    pieces.push(text.slice(at, open), { value: text.slice(open, close) });
    at = close;
  }
  pieces.push(text.slice(at, template.getEnd() - 1));

  const tokens = [];
  let tag = null; // the tag being read, until its ">"
  let quote = '';
  const add = (kind, string) => {
    const last = tokens[tokens.length - 1];
    if (kind === 'text' && last?.kind === 'text') last.string += string;
    else if (string) tokens.push({ kind, string });
  };
  for (const piece of pieces) {
    if (piece.value) {
      if (tag !== null) tag += piece.value;
      else add('value', piece.value);
      continue;
    }
    for (const char of piece.replace(/\n\s*/g, '')) {
      if (tag !== null) {
        tag += char;
        if (quote) {
          if (char === quote) quote = '';
        } else if (char === '"' || char === "'") quote = char;
        else if (char === '>') {
          const [, slash, name] = /^<(\/?)([a-zA-Z][\w-]*)/.exec(tag) || [];
          tokens.push({
            kind: slash ? 'close' : VOID.has(name) || tag.endsWith('/>') ? 'void' : name ? 'open' : 'void',
            string: tag,
            name,
          });
          tag = null;
        }
      } else if (char === '<') tag = '<';
      else add('text', char);
    }
  }
  if (tag !== null) return null; // a template that is not whole HTML: leave it alone
  return tokens;
}

// Nests the tokens: an element holds what is between its open and close tags.
function treeOf(tokens) {
  const root = { children: [] };
  const open = [root];
  for (const token of tokens) {
    const parent = open[open.length - 1];
    if (token.kind === 'open') {
      const element = { open: token.string, name: token.name, children: [], close: '' };
      parent.children.push(element);
      open.push(element);
    } else if (token.kind === 'close') {
      if (parent.name === token.name) {
        parent.close = token.string;
        open.pop();
      } else parent.children.push({ string: token.string });
    } else parent.children.push(token);
  }
  return root.children;
}

// A node as it was, on one line.
const flat = node => (node.open ? node.open + node.children.map(flat).join('') + node.close : node.string);
// How long the last line of a text is.
const lastLineLength = string => string.length - (string.lastIndexOf('\n') + 1);
// Whether a text stays within the width when it starts after so many spaces.
const fits = (string, indent) => !string.includes('\n') && indent + string.length <= WIDTH;

// Lines for a list of siblings, each at the same indentation. Neighbours that a space joins stay on one line.
function lay(nodes, indent) {
  const pad = '\n' + ' '.repeat(indent);
  let out = '';
  nodes.forEach((node, index) => {
    const string = fits(flat(node), indent) || !node.open ? flat(node) : element(node, indent);
    const before = nodes[index - 1];
    // A space that shows stands between the two, so no line break may go there.
    const joined = before && (/\s$/.test(flat(before)) || /^\s/.test(string));
    // Two short neighbours of which one is text read better on one line.
    const sameLine =
      before &&
      fits(flat(before), indent) &&
      (before.kind === 'text' || node.kind === 'text') &&
      lastLineLength(out) + string.length <= WIDTH;
    out += (index === 0 ? '' : joined || sameLine ? '' : pad) + string;
  });
  return out;
}

// Lines for one element that does not fit on one: its tags on lines of their own, and what it holds two spaces further in.
// No break goes where the content begins or ends with a space that shows.
function element(node, indent) {
  if (!node.children.length) return node.open + node.close;
  const first = flat(node.children[0]);
  const last = flat(node.children[node.children.length - 1]);
  const pad = extra => '\n' + ' '.repeat(indent + extra);
  return (
    node.open +
    (/^\s/.test(first) ? '' : pad(2)) +
    lay(node.children, indent + 2) +
    (!node.close || /\s$/.test(last) ? '' : pad(0)) +
    node.close
  );
}

// One pass over a file, changing the outermost templates that need it. Returns how many changed.
function layoutFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const edits = [];
  const visit = node => {
    if (ts.isTaggedTemplateExpression(node) && node.tag.getText(source) === 'html') {
      const template = node.template;
      const start = template.getStart(source);
      const lineStart = text.lastIndexOf('\n', start) + 1;
      const indent = /^ */.exec(text.slice(lineStart))[0].length;
      const tokens = tokensOf(template, text, source);
      if (tokens) {
        const nodes = treeOf(tokens);
        const whole = nodes.map(flat).join('');
        let body = whole;
        // Too long for one line: a template of nothing but text stays as it is, any other is laid out.
        if (whole.includes('\n') || start - lineStart + whole.length + 2 > WIDTH) {
          body =
            nodes.length === 1 && !nodes[0].open
              ? whole
              : (/^\s/.test(whole) ? '' : '\n' + ' '.repeat(indent + 2)) +
                lay(nodes, indent + 2) +
                (/\s$/.test(whole) ? '' : '\n' + ' '.repeat(indent));
        }
        if (body !== text.slice(start + 1, template.getEnd() - 1)) {
          edits.push([start + 1, template.getEnd() - 1, body]);
          return; // what is inside has moved: the next pass sees to it
        }
      }
      // a long value: a break just inside it makes Prettier lay the expression out
      for (const span of template.templateSpans || []) {
        const from = span.expression.getFullStart();
        const to = span.literal.getStart(source);
        const line = text.lastIndexOf('\n', from) + 1;
        const value = text.slice(from, to);
        if (!value.includes('\n') && from - line + value.length > WIDTH && /[({[?&|]/.test(value))
          edits.push([from, from, '\n']);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  let out = text;
  for (const [from, to, string] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, from) + string + out.slice(to);
  if (edits.length) fs.writeFileSync(file, out);
  return edits.length;
}

let changed = 0;
for (const file of process.argv.slice(2)) changed += layoutFile(file);
console.log(changed);
