import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const idsIn = (html) => [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
const linksIn = (html) => [...html.matchAll(/href="#([^"]+)"/g)].map((match) => decodeURIComponent(match[1]));

test('source-note links survive inserting an earlier reference while numbered notes and returns still work', () => {
  const source = 'A fact.[^kept] Again.[^kept]\n\n[^kept]: The original note with *emphasis*.\n';
  const before = renderMarkdown(source).html;
  const after = renderMarkdown('A new fact.[^new]\n\n[^new]: An earlier note.\n\n' + source).html;
  for (const [html, number] of [[before, 1], [after, 2]]) {
    assert.match(html, new RegExp(`<li id="fn${number}" class="footnote-item" data-source-note="kept">`));
    assert.match(html, /id="source-note-kept" data-reader-exclude=""><a class="source-note-link" href="#source-note-kept"[^>]*>Source note <code>\[\^kept\]<\/code><\/a><\/span><p[^>]*>The original note with <em>emphasis<\/em>/);
    assert.ok(html.includes(`href="#fn${number}" id="fnref${number}">[${number}]`));
    assert.ok(html.includes(`href="#fn${number}" id="fnref${number}:1">[${number}:1]`));
    assert.ok(html.includes(`href="#fnref${number}" class="footnote-backref"`));
    assert.ok(html.includes(`href="#fnref${number}:1" class="footnote-backref"`));
    const ids = idsIn(html);
    assert.equal(ids.length, new Set(ids).size);
    for (const link of linksIn(html)) assert.ok(ids.includes(link), `Missing target ${link}`);
  }
});

test('source-note aliases do not collide with headings or invent labels for inline notes', () => {
  const html = renderMarkdown('# source-note-kept\n\nA fact.[^kept] Inline.^[A note with no label.]\n\n[^kept]: A labeled note.').html;
  assert.match(html, /<h1 id="source-note-kept-2">/);
  assert.match(html, /<li id="fn2" class="footnote-item"><p[^>]*>A note with no label\./);
  assert.equal((html.match(/data-source-note=/g) || []).length, 1);
  assert.equal((html.match(/class="source-note-link"/g) || []).length, 1);
});

test('literal percent signs, Unicode, and markup in original labels have safe, resolvable links', () => {
  const cited = 'Kant:§%/é';
  const orphan = 'x"<>&%';
  const source = `Text.[^${cited}]\n\n[^${cited}]: Cited note.\n\n[^${orphan}]: Unlinked note.\n`;
  for (const xhtmlOut of [false, true]) {
    const html = renderMarkdown(source, { xhtmlOut }).html;
    const ids = idsIn(html);
    for (const label of [cited, orphan]) {
      const id = 'source-note-' + encodeURIComponent(label);
      assert.ok(ids.includes(id), `Stable ID for ${label}`);
      assert.ok(linksIn(html).includes(id), `Decoded URL reaches ${label}`);
    }
    assert.match(html, /data-source-note="x&quot;&lt;&gt;&amp;%"/);
    assert.match(html, /<code>\[\^x&quot;&lt;&gt;&amp;%\]<\/code>/);
    assert.ok(!html.includes('<>&'));
    for (const target of linksIn(html)) assert.ok(ids.includes(target), `Missing target ${target}`);
  }
});

test('an unlinked note retains its original target when a reference is later supplied', () => {
  const definition = '[^original]: The source definition.\n';
  const unlinked = renderMarkdown(definition).html;
  const linked = renderMarkdown('Now cited.[^original]\n\n' + definition).html;
  assert.match(unlinked, /<dt id="source-note-original" data-source-note="original">/);
  for (const html of [unlinked, linked]) {
    assert.equal(idsIn(html).filter((id) => id === 'source-note-original').length, 1);
    assert.ok(linksIn(html).includes('source-note-original'));
    assert.match(html, /class="source-note-link"[^>]*data-reader-exclude=""/);
    assert.match(html, /The source definition\./);
  }
});

test('every source definition in the thesis has exactly one labeled stable permalink', async () => {
  const source = await read('docs/kissinger_thesis.md');
  const labels = [...source.matchAll(/^\[\^([^\]]+)\]:/gm)].map((match) => match[1]);
  const { html, referencedNotes, unlinkedNotes } = renderMarkdown(source);
  const ids = idsIn(html);
  const links = linksIn(html);
  assert.equal(labels.length, 522);
  assert.equal(referencedNotes, 351);
  assert.equal(unlinkedNotes.length, 171);
  assert.equal((html.match(/class="source-note-link"/g) || []).length, labels.length);
  assert.equal((html.match(/data-source-note=/g) || []).length, labels.length);
  for (const label of labels) {
    const id = 'source-note-' + encodeURIComponent(label);
    assert.equal(ids.filter((candidate) => candidate === id).length, 1, label);
    assert.ok(links.includes(id), `Missing permalink for ${label}`);
  }
  // Editorial source labels are available to readers without adding matching
  // passages to either the reader search or the edition-wide search index.
  for (const [, metadata] of html.matchAll(/(<span class="source-note-meta"[^>]*>[\s\S]*?<\/span>)/g)) {
    assert.match(metadata, /data-reader-exclude=""/);
  }
});
