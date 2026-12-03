import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const prefix of ['', 'docs/']) {
  test(`the author's two lists lead to the specified sections in ${prefix || 'root'}`, () => {
    const page = readFileSync(new URL('../' + prefix + 'kissinger_thesis.html', import.meta.url), 'utf8');
    const landing = readFileSync(new URL('../' + prefix + 'index.html', import.meta.url), 'utf8');
    const start = landing.match(/href="kissinger_thesis.html#([^"]+)"[^>]*>Kissinger’s suggested reading list/)[1];
    const intro = page.split(`<p id="${start}"`)[1].split('<h2 id="the-argument">')[0];
    const links = [...intro.matchAll(/<a href="#([^"]+)">([^<]+)<\/a>/g)];
    assert.equal(links.length, 11);
    for (const [, id] of links) assert.ok(page.includes(`id="${id}"`), id);
    const destinations = (label) => links.filter(([, , text]) => text === label).map(([, id]) => id);
    assert.deepEqual(destinations('Conclusions'), ['conclusions', 'conclusions-2']);
    assert.deepEqual(destinations('Toynbee Metaphysics'), ['metaphysics-2']);
    for (const label of ['Politics, Economics, The Machine', 'The Nature and Genesis of Civilizations']) {
      const [id] = destinations(label);
      assert.ok(page.includes(`<h3 id="${id}" data-passage="">${label}`));
    }
    const contents = page.split('<h2 id="table-of-contents">')[1].split('</ul>')[0];
    assert.equal([...contents.matchAll(/<a href="#/g)].length, 8);
  });
}
