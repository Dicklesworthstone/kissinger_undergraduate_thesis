import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const commonJS = { exports: {} };
const context = vm.createContext({ module: commonJS });
for (const file of ['search-core.js', 'sources.js']) {
  vm.runInContext(readFileSync(new URL('../assets/' + file, import.meta.url), 'utf8'), context);
}
const { sectionPaths, inSection, listSections, createPacket, packetMarkdown } = commonJS.exports;
const plain = value => JSON.parse(JSON.stringify(value));
const ref = section => ({ section });

test('section filters follow exact chapter paths without inferring a source-note chapter', () => {
  assert.deepEqual(plain(sectionPaths('Spengler › Metaphysics › The problem')),
    ['Spengler', 'Spengler › Metaphysics', 'Spengler › Metaphysics › The problem']);
  for (const context of ['', 'The thesis', 'Source note [^spengler-1]', 'Inline note 12', null]) {
    assert.deepEqual(plain(sectionPaths(context)), []);
    assert.equal(inSection(ref(context), 'Spengler'), false);
  }
  assert.equal(inSection(ref('Spengler › Metaphysics'), 'Spengler'), true);
  assert.equal(inSection(ref('Spengler › Metaphysics'), 'Spengler › Metaphysics'), true);
  assert.equal(inSection(ref('Spengler › Metaphysics'), 'Toynbee › Metaphysics'), false);
  assert.equal(inSection(ref('Spenglerian criticism'), 'Spengler'), false);
  assert.equal(inSection(ref('Source note [^sp-1]'), ''), true, 'All sections retains note-origin citations');
});

test('section counts count each source once across repeated and nested citations', () => {
  const records = [
    { references: [ref('Spengler › Metaphysics'), ref('Spengler › Metaphysics'), ref('Spengler › Conclusions')] },
    { references: [ref('Spengler › Metaphysics'), ref('Toynbee › Metaphysics')] },
    { references: [ref('Source note [^sp-1]')] },
    { references: [] },
  ];
  assert.deepEqual(plain(listSections(records)), [
    { path: 'Spengler', notes: 2 },
    { path: 'Spengler › Conclusions', notes: 1 },
    { path: 'Spengler › Metaphysics', notes: 2 },
    { path: 'Toynbee', notes: 1 },
    { path: 'Toynbee › Metaphysics', notes: 1 },
  ]);
});

test('all real chapter filters retain precisely their explicit cited notes and passages', () => {
  const { notes } = JSON.parse(readFileSync(new URL('../sources.json', import.meta.url), 'utf8'));
  const sections = listSections(notes);
  assert.ok(sections.length > 20);
  assert.equal(sections.some(section => /^(?:Source note|Inline note)/u.test(section.path)), false);
  for (const section of sections) {
    const matching = notes.filter(note => note.references.some(reference => inSection(reference, section.path)));
    assert.equal(matching.length, section.notes);
    assert.ok(matching.every(note => note.linked));
    for (const note of matching) {
      const references = note.references.filter(reference => inSection(reference, section.path));
      assert.ok(references.length > 0);
      assert.ok(references.every(reference => reference.section === section.path ||
        reference.section.startsWith(section.path + ' › ')));
    }
  }
});

const exportedAt = '2026-11-30T00:00:00Z';
function sourceNote(id, references = []) {
  return {
    id: 'source-note-' + id, label: id, linked: !!references.length,
    text: 'Complete original note '.repeat(90) + '終', links: [{ href: 'https://example.test/book', text: 'Original source' }],
    references: references.map((section, index) => ({
      id: 'fnref-' + id + '-' + index, passageId: 'p-' + id + '-' + index,
      section, text: 'A complete citing passage '.repeat(90) + '終',
    })),
  };
}
const sourceCatalog = notes => ({ version: 1, document: 'thesis', notes });
const snapshot = note => ({ id: note.id, label: note.label, text: note.text,
  links: note.links.map(({ href, text }) => ({ href, text })),
  references: note.references.map(({ id, passageId, section }) => ({ id, passageId, section })) });

test('research packets include all matching notes and full passages beyond pagination and excerpt limits', () => {
  const notes = Array.from({ length: 75 }, (_, index) => sourceNote(String(index), ['Chapter › Argument']));
  const packet = createPacket(sourceCatalog(notes), notes.map(note => note.id), { references: 'all' }, exportedAt);
  assert.equal(packet.notes.length, 75);
  assert.equal(packet.exportedAt, exportedAt);
  assert.equal(packet.canonical, 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/kissinger_thesis.html');
  for (const [index, note] of packet.notes.entries()) {
    assert.equal(note.text, notes[index].text);
    assert.equal(note.references[0].text, notes[index].references[0].text);
    assert.ok(note.url.endsWith('#' + note.id));
    assert.ok(note.references[0].referenceUrl.endsWith('#' + notes[index].references[0].id));
  }
  const markdown = packetMarkdown(packet);
  assert.match(markdown, /75 complete source notes/);
  assert.equal((markdown.match(/^## Source note /gm) || []).length, 75);
  assert.ok(markdown.includes(notes[74].text));
  assert.ok(markdown.includes(notes[74].references[0].text));
  assert.equal(markdown.includes('…'), false);
});

test('chapter packets retain shared note text but include only explicitly matching citing passages', () => {
  const note = sourceNote('shared', ['Spengler › Metaphysics', 'Toynbee › Metaphysics', 'Source note [^another]']);
  const packet = createPacket(sourceCatalog([note]), [note.id], { section: 'Spengler', q: 'freedom' }, exportedAt);
  assert.equal(packet.notes[0].text, note.text);
  assert.equal(packet.notes[0].totalReferences, 3);
  assert.equal(packet.notes[0].references.length, 1);
  assert.equal(packet.notes[0].references[0].section, 'Spengler › Metaphysics');
  assert.equal(packet.filters.q, 'freedom');
  const markdown = packetMarkdown(packet);
  assert.match(markdown, /1 of 3 explicit references are in the selected section/);
  assert.doesNotMatch(markdown, /Toynbee/);
  const all = createPacket(sourceCatalog([note]), [note.id], {}, exportedAt);
  assert.equal(all.notes[0].references.length, 3, 'Unfiltered exports retain note-origin citations');
});

test('exports reject incomplete, duplicate, or changed catalog records before producing a packet', () => {
  const note = sourceNote('work', ['Chapter']);
  const catalog = sourceCatalog([note]);
  const selected = snapshot(note);
  assert.equal(createPacket(catalog, [selected], {}, exportedAt).notes.length, 1);
  for (const selection of [[], ['missing'], [note.id, note.id], [null],
    [{ ...selected, text: 'Text from a different edition' }],
    [{ ...selected, references: [] }],
    [{ ...selected, references: [{ ...selected.references[0], passageId: 'a-different-passage' }] }]]) {
    assert.throws(() => createPacket(catalog, selection, {}, exportedAt), /catalog does not match/);
  }
  assert.throws(() => createPacket(sourceCatalog([note, note]), [note.id]), /catalog does not match/);
  const changedURL = { ...note, links: [{ ...note.links[0], href: 'https://example.test/another-edition' }] };
  assert.throws(() => createPacket(sourceCatalog([changedURL]), [selected]), /catalog does not match/,
    'An unchanged visible link label cannot conceal a changed supplied source URL');
  const changedLinkLabel = { ...note, links: [{ ...note.links[0], text: 'A different link label' }] };
  assert.throws(() => createPacket(sourceCatalog([changedLinkLabel]), [selected]), /catalog does not match/);
  assert.throws(() => createPacket(sourceCatalog([{ ...note, links: [{ text: 'Bad', href: 'javascript:alert(1)' }] }]), [note.id]), /catalog does not match/);
  assert.throws(() => createPacket(catalog, [note.id], { section: 'Different chapter' }), /catalog does not match/);
  assert.throws(() => createPacket({ ...catalog, version: 99 }, [note.id]), /catalog does not match/);
});

test('Markdown packets escape source text and retain encoded canonical destinations', () => {
  const note = sourceNote('Kant:§%/é');
  note.id = 'source-note-' + encodeURIComponent(note.label);
  note.text = 'A <script>literal</script> and [untrusted](javascript:alert(1)).\n# A source heading';
  note.links = [{ text: '[book]', href: 'https://example.test/a(b)?q=<tag>' }];
  const packet = createPacket(sourceCatalog([note]), [snapshot(note)], { q: '<img onerror=x>' }, exportedAt);
  const markdown = packetMarkdown(packet);
  assert.ok(markdown.includes('#' + encodeURIComponent(note.id)), 'Encode the entire original note target, including literal percent signs');
  assert.ok(markdown.includes('https://example.test/a(b)?q=%3Ctag%3E'));
  assert.ok(markdown.includes('> A \\<script\\>literal\\</script\\>'));
  assert.ok(markdown.includes('> \\# A source heading'));
  assert.doesNotMatch(markdown, /(?<!\\)<(?:script>|img onerror)/);
  assert.match(markdown, /No matching in-text reference/);
});

test('full-corpus packets preserve all 547 notes and 533 explicit reference texts', () => {
  const catalog = JSON.parse(readFileSync(new URL('../sources.json', import.meta.url), 'utf8'));
  const selection = catalog.notes.map(note => {
    const selected = snapshot(note);
    for (const reference of selected.references) reference.printedCitation = catalog.citationScans[reference.id];
    return { ...selected, scanMatches: catalog.scanMatches?.[note.id] || [] };
  });
  const packet = createPacket(catalog, selection, {}, exportedAt);
  assert.equal(packet.notes.length, 547);
  assert.equal(packet.notes.reduce((count, note) => count + note.references.length, 0), 533);
  for (const [index, note] of packet.notes.entries()) {
    assert.equal(note.text, catalog.notes[index].text);
    assert.deepEqual(plain(note.references.map(reference => reference.text)),
      catalog.notes[index].references.map(reference => reference.text));
  }
});

test('a research packet keeps the printed page and note number on the checked occurrence', () => {
  const catalog = JSON.parse(readFileSync(new URL('../sources.json', import.meta.url), 'utf8'));
  const note = catalog.notes.find(note => note.label === 'sp-13');
  const checked = note.references.find(ref => catalog.citationScans[ref.id]);
  const selected = { ...snapshot(note), scanMatches: catalog.scanMatches[note.id] || [] };
  assert.throws(() => createPacket(catalog, [selected]), /catalog does not match/);
  selected.references.find(ref => ref.id === checked.id).printedCitation = catalog.citationScans[checked.id];
  const packet = createPacket(catalog, [selected]);
  const [evidence] = packet.notes[0].references.filter(ref => ref.printedCitation);
  assert.equal(evidence.id, checked.id);
  assert.equal(evidence.printedCitation.page, 104);
  assert.equal(evidence.printedCitation.number, 3);
  assert.ok(packet.notes[0].references.some(ref => !ref.printedCitation));
  const markdown = packetMarkdown(packet);
  assert.match(markdown, /Printed page 104, note 3/);
  assert.equal(markdown.split(evidence.printedCitation.url).length - 1, 1);
});

test('passage search exports only matching paragraphs and every explicit occurrence in the chosen section', () => {
  const note = sourceNote('shared', ['Chapter A', 'Chapter A', 'Chapter B', 'Chapter A']);
  const phrase = "Man’s choice";
  const text = 'A complete passage. '.repeat(20) + phrase;
  for (const i of [0, 1, 2]) note.references[i].text = text;
  note.references[1].passageId = note.references[0].passageId;
  const filters = { passage: "man's choice", section: 'Chapter A' };
  const packet = createPacket(sourceCatalog([note]), [note.id], filters, exportedAt);
  assert.equal(packet.notes[0].totalReferences, 4);
  assert.deepEqual(plain(packet.notes[0].references.map(r => r.id)), note.references.slice(0, 2).map(r => r.id));
  const markdown = packetMarkdown(packet);
  assert.ok(markdown.includes(text));
  assert.ok(markdown.includes(filters.passage));
  for (const r of note.references.slice(0, 2)) assert.ok(markdown.includes('#' + r.id));
  assert.doesNotMatch(markdown, /Chapter B/);
  assert.throws(() => createPacket(sourceCatalog([note]), [note.id],
    { ...filters, section: 'Chapter C' }), /does not match/);
  const unlinked = sourceNote('unlinked');
  unlinked.text = text;
  assert.throws(() => createPacket(sourceCatalog([unlinked]), [unlinked.id], filters), /does not match/);
  const stale = snapshot(note);
  stale.references[0].text = 'Earlier edition';
  assert.throws(() => createPacket(sourceCatalog([note]), [stale], filters), /does not match/);
});
