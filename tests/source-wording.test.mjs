import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { groupWording, renderSources } from '../scripts/build-sources.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const catalog = JSON.parse(read('sources.json'));
const context = { module: { exports: {} } };
vm.runInNewContext(read('assets/sources.js'), context);
const { createPacket, packetMarkdown } = context.module.exports;
const plain = value => JSON.parse(JSON.stringify(value));

test('every shared definition points only to separate notes with identical complete text in both roots and exports', () => {
  const html = read('sources.html');
  assert.equal(html, read('docs/sources.html'));
  const cards = new Map([...html.matchAll(/<article class="source-card" id="([^"]+)"[^>]*>([^]*?)<\/article>/gu)]
    .map(match => [match[1], match[2]]));
  const packet = createPacket(catalog, catalog.notes.map(note => note.id));
  assert.equal(catalog.wordingGroups.length, 81);
  assert.equal(catalog.wordingGroups.flat().length, 182);
  let unlinkedWithCited = 0;
  for (const [index, note] of catalog.notes.entries()) {
    const others = catalog.notes.filter(item => item.id !== note.id && item.text === note.text && item.text.trim());
    const actual = packet.notes[index];
    assert.deepEqual(plain(actual.sameWording), others.map(({ id, label, linked }) => ({
      id, label, linked, catalogUrl: 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/sources.html#' + encodeURIComponent(id),
    })));
    assert.deepEqual(plain(actual.references.map(ref => ref.id)), note.references.map(ref => ref.id));
    const card = cards.get(note.id);
    assert.equal((card.match(/data-wording-linked=/gu) || []).length, others.length);
    for (const peer of others) {
      assert.ok(card.includes('<a href="#' + encodeURIComponent(peer.id) + '" data-wording-linked="' +
        peer.linked + '"><code>[^' + peer.label + ']</code></a>'), note.label);
    }
    if (!note.linked && others.some(peer => peer.linked)) {
      unlinkedWithCited++;
      assert.equal(actual.totalReferences, 0);
      assert.deepEqual(plain(actual.references), []);
    }
  }
  assert.equal(unlinkedWithCited, 48);
});

test('same wording requires exact case, punctuation and spacing, independently of supplied links', () => {
  const note = (id, text) => ({ id, label: id, linked: false, text, html: '<p>Text</p>', links: [], references: [] });
  const notes = ['Identical.', 'Identical.', 'identical.', 'Identical!', ' Identical.', '', ''].map((text, i) => note('n' + i, text));
  notes[1].links.push({ href: 'https://example.test/edition', text: 'Edition' });
  const groups = groupWording(notes);
  assert.deepEqual(groups.get('Identical.').map(n => n.id), ['n0', 'n1']);
  assert.equal((renderSources(notes).match(/data-wording-linked=/gu) || []).length, 2);
  const sample = { version: 1, document: 'thesis', notes, wordingGroups: [['n0', 'n1']] };
  const selected = { ...notes[0], sameWording: [{ id: 'n1', label: 'n1', linked: false }] };
  const packet = createPacket(sample, [selected], { wording: 'repeated' });
  assert.equal(packet.notes.length, 1);
  assert.equal(packet.notes[0].links.length, 0);
  assert.equal(packet.notes[0].sameWording.length, 1);
  const markdown = packetMarkdown(packet);
  assert.ok(markdown.includes('sources.html#n1'));
  assert.ok(markdown.includes('Matching wording alone cannot establish a missing reference.'));
  assert.ok(!markdown.includes('https://example.test/edition'));
  for (const wording of ['unique', 'cited', 'unknown']) {
    assert.throws(() => createPacket(sample, [selected], { wording }), /does not match/);
  }
  for (const bad of [[], [['n0', 'n1', 'n2']], [['n0', 'n0']], [['n1', 'n0']], [['n0', 'missing']]]) {
    assert.throws(() => createPacket({ ...sample, wordingGroups: bad }, [selected]), /does not match/);
  }
  assert.throws(() => createPacket(sample, [{ ...selected, sameWording: [] }]), /does not match/);
  assert.throws(() => createPacket(sample, [{ ...selected, sameWording: [{ id: 'n1', label: 'n1', linked: true }] }]), /does not match/);
  const legacy = { ...sample };
  delete legacy.wordingGroups;
  assert.equal(createPacket(legacy, ['n0']).notes[0].sameWording.length, 0);
  assert.throws(() => createPacket(legacy, [selected]), /does not match/);
});
