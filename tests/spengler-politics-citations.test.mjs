import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderMarkdown } from '../scripts/build-readers.mjs';

const { citationScans } = JSON.parse(await readFile(new URL('../sources.json', import.meta.url), 'utf8'));
const source = await readFile(new URL('../docs/kissinger_thesis.md', import.meta.url), 'utf8');

// Printed page, on-page note number, source label, exact marker, citation text,
// and previously published body paragraph. Every association was checked on
// the original page image: Internet Archive leaves n100–n136 (pp. 96–132).
const printed = [
  [96,1,"sp-41","characterizes the last phase of each Culture.","Vol. II. p. 402.","p-d4b2aaadbfaa"],
  [96,2,"sp-42","which disarmed it with its inner superiority","Vol. II. p. 444.","p-a66f0fc0d8e5"],
  [96,3,"sp-43","England's greatness,","Vol. II. p. 392.","p-a66f0fc0d8e5"],
  [97,1,"sp-44","therefore had music in it.","Vol. II. p. 403.","p-a66f0fc0d8e5"],
  [97,2,"sp-45","they represented all effective members of society.","Vol. II. p. 392.","p-a66f0fc0d8e5"],
  [97,3,"sp-46","but will not be capable of wielding it when attained.\"","Vol. II. p. 403.","p-545718a3144d"],
  [98,1,"sp-38","its freedom by means of a dictatorship.","Vol. II. p. 404.","p-780f69c5ff45"],
  [98,2,"sp-39","an authority that would never be tolerated, if legitimate.","Vol. II. p. 405.","p-780f69c5ff45"],
  [98,3,"sp-40","the inferiority of its determination.","Vol. II. p. 400.","p-be2511fd7d79"],
  [99,1,"sp-1","foreign policy is the ultimate standard of inward fitness.","Vol. II. p. 414.","p-67028ce00ae8"],
  [100,1,"sp-2","is defined by Spengler as civil war","Vol. II p. 461.","p-9c39423a89bb"],
  [100,2,"sp-3","the organization exists for its own sake.\"","Vol. II p. 452.","p-9c39423a89bb"],
  [101,1,"sp-4","every fully developed organization recruits itself.","Vol. II. p. 456.","p-9600ff82702d"],
  [101,2,"sp-5","occasional books by reviewing them.","Vol. II. p. 461.","p-9600ff82702d"],
  [101,3,"sp-6","To preserve the form even if it contradicts the advantage\"","Vol. II. p. 416.","p-06d019218d57"],
  [102,1,"sp-7","period of Contending States\"","Vol. II. p. 418.","p-60d0d7b81b68"],
  [102,2,"sp-8_2","the total collapse of all their enterprise.","Vol. II. p. 418.","p-60d0d7b81b68"],
  [103,1,"sp-9","and in time Nature broke forth.","Vol. II. p. 418.","p-60d0d7b81b68"],
  [103,2,"sp-10_2","subsidiary to the development of craftsmanship.","Vol. II. p. 420.","p-8479d7ffb2fa"],
  [104,1,"sp-11_2","limit the exploitation of military successes.","Vol. II. p. 422.","p-6164f39e6e9f"],
  [104,2,"sp-12","modify their demands with the changing-situation.","Vol. II. p. 422.","p-6164f39e6e9f"],
  [104,3,"sp-13","the Washington Conference of 1922 will have been that of others.\"","Vol. II. p. 430.","p-bdb4892220f0"],
  [105,1,"sp-14","can bring about historical results of great magnitude.","Vol. II. p. 430.","p-bdb4892220f0"],
  [105,2,"sp-15","gain the whole world and lose his own soul.\"","Vol. II. p. 344.","p-db5be227cab8"],
  [105,3,"sp-16","not as mistakenly","Written in 1918.","p-db5be227cab8"],
  [105,4,"sp-17","assumed gold,","Vol. II. p. 493.","p-db5be227cab8"],
  [106,1,"sp-18","triumph over the mere acquisitive side.","Vol. II. p. 196.","p-db5be227cab8"],
  [106,2,"sp-19","as Marx ([Das Kapital](https://www.marxists.org/archive/marx/works/1867-c1/ \"Marxists Internet Archive · Capital, volume I, with links to volumes II and III\")) supposed.","Vol. II. p. 344","p-85779c80f96b"],
  [108,1,"sp-20_2","with the individual or against him.\"","Vol. II. p. 507.","p-8fc48cb153dd"],
  [109,1,"sp-21_2","Purposiveness without an organic framework is meaningless.","The Sense of Responsibility","p-9fc3007165b0"],
  [110,1,"sp-22_2","In the chapter on mathematics,","Vol. I. p. 54.","p-9fc3007165b0"],
  [110,2,"sp-23_2","Luther was the creation, not of intellectual necessity but of destiny.\"","Vol. II. p. 295.","p-a14274e68e62"],
  [111,1,"sp-24_3","the transcendental experience of freedom,","For full development of this idea.","p-a14274e68e62"],
  [113,1,"sp-25_2","only the Faustian, Apollinian and Magian Cultures.","at end of previous section.","p-7859dc7a6b72"],
  [114,1,"sp-26_2","as the exponent of pure waking-consciousness lacks symbolism.","at the end of the respective chapters.","p-5e9ffee07318"],
  [114,2,"sp-27_2","respectively with noumenal and phenomenal occurrences.","for complete analysis.","p-5e9ffee07318"],
  [115,1,"sp-28_2","Purely analytical criticism of Spengler will, however, never discover the profounder levels of his philosophy.","philosophical assumptions from their argument.","p-d2a2cbf80108"],
  [116,1,"sp-29_2","underestimate the purposive element.","Dante has illustrated","p-e4cb5db094ef"],
  [117,1,"sp-30_2","the historical rather than the moral aspects of existence.","See foot note Vol. II. p. 216.","p-e4cb5db094ef"],
  [118,1,"sp-31_2","Pessimism in the ethical sense implies the existence of standards.","the condition for ethical progress.","p-dbb46b926cd1"],
  [119,1,"sp-32_2","the concept of the moral personality of man.","for full development.","p-ab8e0777f886"],
  [120,1,"sp-33_2","Nature as the representation of the spirit in Space","The Philosophy of History p. 72.","p-53338a5946d6"],
  [120,2,"sp-34_2","the criterion of fitness in his World-as-History.","striking counterpart is Vico","p-9188759b5ccb"],
  [121,1,"sp-35_2","Sabine's brief summary is a tirade and not an analysis.","Western Political Thought p. 705.","p-d74f1d5eb6d9"],
  [121,2,"sp-36_2","political liberty by Western man.","Open Court Vol. 47; 253, p. 8 June 1933.","p-d74f1d5eb6d9"],
  [121,3,"sp-37_2","The most profound analysis is probably that of Eduard Meyer,","Der Streit um Spengler","p-41a24b0006e1"],
  [121,4,"sp-38_2","excessive involvement in imperialistic ventures.","Curtius Verlag, Berlin.","p-41a24b0006e1"],
  [121,5,"sp-39_2","its fatedness the result, at least in part, of human volition.","this volition is itself a function of destiny.","p-41a24b0006e1"],
  [122,1,"sp-40_2","Its embodiment in actuality, however, depends on Incident.","Vol. I. p. 139 et seq.","p-8de2b3a417aa"],
  [122,2,"sp-41_2","the Classical decades to achieve.","Vol. I. p. 149.","p-8de2b3a417aa"],
  [123,1,"sp-42_2","people who can live a destiny rather than suffer it.","The Hour of Decision","p-8de2b3a417aa"],
  [123,2,"sp-43_2","negate the moral basis of the categorical imperative.","History and Man","p-98c74c6f1c99"],
  [124,1,"sp-44_2","prediction of future events.","The difficulty of the pleasure principle","p-646c314c0327"],
  [125,1,"sp-45_2","as Tolstoi already emphasized.","War and Peace - Epilogue.","p-0e7a7c95caac"],
  [126,1,"sp-46_2","always in the minds of the chief actors there existed meaningful alternatives.","To the Bitter End. Vol. II. Chapter 1.","p-ccb1bab63aa5"],
  [127,1,"sp-47","union of the categorical imperative with historical necessity in Kant.","ultimate reconciliation of this inconsistency in Kant.","p-de08ee0b28d1"],
  [128,1,"sp-48","not in the discovery of purposes in phenomena.","p. 271 et seq.","p-526c2dd6b91e"],
  [128,2,"sp-49","even inactivity postulates an absolute norm.","For full discussion of these generalities","p-526c2dd6b91e"],
  [129,1,"sp-50","It is a dilemma in which abstract argument can not go much further.","for limitation of a theory of action","p-626e631c0424"],
  [129,2,"sp-51","their death a form of disenchantment.","for Development of this Concept.","p-626e631c0424"],
  [131,1,"sp-52","distinctive character of their nationality.\"","The History of Rome - Vol. VI p. 614.","p-e2b86ff42a5f"],
  [132,1,"sp-p132-1","No mere assertion of necessity can relieve a Culture from the responsibility giving own meaning to its own existence.","The Concept of Meaning.","p-c3079207ae19"],
];

for (const xhtmlOut of [false, true]) {
  test('Spengler politics and conclusions follow all 62 printed citations (' + (xhtmlOut ? 'EPUB' : 'HTML') + ')', () => {
    const {sourceNotes, html} = renderMarkdown(source, {xhtmlOut});
    const notes = new Map(sourceNotes.map(note => [note.label, note]));
    for (const [page, number, label, marker, citation, passageId] of printed) {
      const where = 'p. ' + page + ', note ' + number + ' (' + label + ')';
      assert.ok(source.includes(marker + '[^' + label + ']'), where + ': printed marker');
      const note = notes.get(label);
      assert.ok(note.text.toLowerCase().includes(citation.toLowerCase()), where + ': printed definition');
      const references = note.references.filter(ref => ref.passageId === passageId);
      assert.equal(references.length, 1, where + ': original body paragraph');
      const reference = references[0];
      const scan = citationScans[reference.id];
      assert.deepEqual([scan.page, scan.number, scan.leaf], [page, number, page + 4], where);
      assert.ok(reference.section.startsWith('History-as-Intuition (Spengler)'), where);
      const numberedTarget = reference.id.replace('fnref', 'fn').split(':')[0];
      assert.ok(html.includes('href="#' + numberedTarget + '" id="' + reference.id + '"'), where + ': note target');
      assert.ok(html.includes('href="#' + reference.id + '" class="footnote-backref"'), where + ': return link');
    }
  });
}

test('the repaired Spengler sequence removes demonstrably false associations without deleting source definitions', () => {
  const {sourceNotes, html} = renderMarkdown(source);
  const notes = new Map(sourceNotes.map(note => [note.label, note]));
  assert.equal(notes.get('sp-45_2').references.length, 1);
  assert.equal(notes.get('sp-45_2').references[0].passageId, 'p-0e7a7c95caac');
  assert.equal(notes.get('sp-46_2').references.length, 1);
  assert.equal(notes.get('sp-46_2').references[0].passageId, 'p-ccb1bab63aa5');
  assert.equal(notes.get('sp-40_2').references.length, 1);
  assert.equal(notes.get('sp-40_2').references[0].passageId, 'p-8de2b3a417aa');
  assert.equal(notes.get('sp-24_2').linked, false);
  assert.equal(notes.get('sp-24_2').references.length, 0);
  assert.equal(notes.get('sp-24_2').text, notes.get('sp-28_2').text);
  assert.ok(html.includes('data-source-note="sp-24_2"><span id="fn117"'));
  assert.ok(html.includes('<p id="p-3eb5cc3af1bb"'));
  assert.match(html, /data-source-note="sp-28_2">[^]*?<p id="p-3eb5cc3af1bb-2"/);
  const missing = notes.get('sp-p132-1');
  assert.equal(missing.text, 'See post Ch. “The Sense of Responsibility”. Also Appendix A “The Concept of Meaning.”');
  assert.equal(missing.references.length, 1);
  assert.ok(missing.html.includes('kissinger_thesis.html#the-sense-of-responsibility'));
  assert.ok(missing.html.includes('kissinger_thesis.html#appendix'));
});

test('Spengler repairs preserve published numbered notes, reference aliases and the neighboring Toynbee sequence', () => {
  const {html, sourceNotes} = renderMarkdown(source, {xhtmlOut: true});
  const notes = new Map(sourceNotes.map(note => [note.label, note]));
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (let number = 1; number <= 19; number++) {
    assert.ok(html.includes('id="fn' + (number + 17) + '" class="footnote-item" data-source-note="sp-' + number + '"'));
  }
  const previous = [
    'sp-44', 'sp-45_2', 'sp-38', 'sp-39_2', 'sp-46_2', 'sp-40_2', 'sp-11_2',
    'sp-24_2', 'sp-30_2', 'sp-31_2', 'sp-35_2', 'sp-42_2', 'sp-44_2',
    'sp-47', 'sp-48', 'sp-50', 'sp-52', 'to-1', 'to-2', 'to-3',
  ];
  for (const [offset, label] of previous.entries()) {
    const number = offset + 110;
    if (label === 'sp-24_2') {
      assert.ok(html.includes('data-source-note="sp-24_2"><span id="fn117"'));
    } else {
      assert.ok(html.includes('id="fn' + number + '" class="footnote-item" data-source-note="' + label + '"'), label);
    }
  }
  const aliases = [
    ['sp-46', 'fnref110'], ['sp-38', 'fnref111'],
    ['sp-1', 'fnref114'], ['sp-2', 'fnref115'],
    ['sp-13', 'fnref116'], ['sp-17', 'fnref31:2'],
    ['sp-20_2', 'fnref37:2'], ['sp-21_2', 'fnref93:1'],
    ['sp-23_2', 'fnref94:1'], ['sp-24_3', 'fnref95:1'], ['sp-24_3', 'fnref117'],
  ];
  for (const [label, oldId] of aliases) {
    const reference = notes.get(label).references.at(-1);
    const paragraph = html.match(new RegExp('<p id="' + reference.passageId + '"[^>]*>([^]*?)</p>'))?.[1];
    assert.ok(paragraph?.includes('id="' + oldId + '" aria-hidden="true"'), oldId);
    assert.ok(paragraph.includes('id="' + reference.id + '"'), label);
  }
  for (const [label, id] of [
    ['sp-44', 'fnref110:1'], ['sp-45_2', 'fnref111:1'],
    ['sp-46_2', 'fnref114:1'], ['sp-40_2', 'fnref115:1'],
    ['sp-11_2', 'fnref116:1'], ['sp-14', 'fnref31:3'],
  ]) {
    assert.ok(notes.get(label).references.some(ref => ref.id === id), label);
    assert.ok(html.includes('href="#' + id + '" class="footnote-backref"'), label);
  }
  assert.ok(html.includes('id="fn415" class="footnote-item" data-source-note="1_30"'));
  assert.ok(html.includes('id="fn416" class="footnote-item" data-source-note="sp-41"'));
  assert.ok(html.includes('id="fn445" class="footnote-item" data-source-note="sp-p132-1"'));
});
