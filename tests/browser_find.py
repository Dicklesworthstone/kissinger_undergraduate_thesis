"""Reading-text find navigation in both static publishing roots.

Run after rebuilding: python3 tests/browser_find.py
Uses the local-only browser fixture from browser_smoke.py.
"""
import re
import unittest
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect
import browser_smoke as smoke


class ReadingFindTests(unittest.TestCase):
    setUpClass = classmethod(smoke.BrowserRegressionTests.setUpClass.__func__)
    tearDownClass = classmethod(smoke.BrowserRegressionTests.tearDownClass.__func__)
    page = smoke.BrowserRegressionTests.page

    def search(self, page, value):
        page.locator("#readerSearchToggle").click()
        page.locator("#readerSearchInput").fill(value)
        page.locator("#readerSearchInput").press("Enter")

    def test_search_distinguishes_the_reading_text_from_its_transcription_variants(self):
        phrase = "in the provincial Prussian town of Koenigsberg"
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + smoke.READERS["thesis"])
                self.search(page, phrase)
                results = page.locator("#readerSearchResults a")
                expect(results).to_have_count(1)
                canonical = results.first.get_attribute("data-reader-target")
                page.locator("#readerSearchScope").select_option("variants")
                expect(results).to_have_count(1)
                alternate = results.first.get_attribute("data-reader-target")
                self.assertNotEqual(canonical, alternate)
                results.first.click()
                expect(page.locator(f".transcription-variants [id='{alternate}']")).to_be_focused()
                self.assertEqual(urlsplit(page.url).fragment, alternate)
                expect(page.locator("#readerFindStatus")).to_contain_text("Transcription variants only")
                page.reload()
                expect(page.locator("#readerFindStatus")).to_contain_text("Transcription variants only")
                self.assertEqual(parse_qs(urlsplit(page.url).query)["scope"], ["variants"])

    def test_search_highlights_text_cycles_passages_and_clears_without_changing_content(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + smoke.READERS["thesis"])
                page.evaluate("window.originalReadingText = document.querySelector('#reader').textContent")
                self.search(page, "Kant")
                result = page.locator("#readerSearchResults a").first
                first = urlsplit(result.get_attribute("href")).fragment
                self.assertEqual(parse_qs(urlsplit(result.get_attribute("href")).query)["q"], ["Kant"])
                result.click()
                expect(page.locator("#readerSearchDialog")).not_to_be_visible()
                expect(page.locator("#readerFindStatus")).to_have_text(re.compile(r"Passage 1 of \d+ for “Kant”\."))
                expect(page.locator(":target")).to_have_attribute("id", first)
                page.wait_for_function("""() => {
                    const ranges = globalThis.CSS?.highlights?.get('reader-find-match');
                    return ranges?.size || document.querySelectorAll('#reader mark.reader-find-match').length;
                }""")
                actual = page.evaluate("""() => {
                    const ranges = globalThis.CSS?.highlights?.get('reader-find-match');
                    return ranges ? [...ranges].map(range => range.toString()).join('')
                      : [...document.querySelectorAll('#reader mark.reader-find-match')].map(node => node.textContent).join('');
                }""")
                self.assertIn("kant", actual.lower())
                page.locator("#readerFindPrevious").click()
                expect(page.locator("#readerFindPrevious")).to_be_focused()
                status = page.locator("#readerFindStatus").inner_text()
                position = re.search(r"Passage (\d+) of (\d+)", status)
                self.assertIsNotNone(position)
                self.assertEqual(position.group(1), position.group(2))
                page.locator("#readerFindNext").click()
                expect(page.locator(":target")).to_have_attribute("id", first)
                expect(page.locator("#readerFindNext")).to_be_focused()
                expect(page.locator("#readerFindStatus")).to_have_text(re.compile(r"Passage 1 of \d+"))
                page.locator("#readerFindClear").click()
                expect(page.locator("#readerFindBar")).to_be_hidden()
                expect(page.locator(":target")).to_be_focused()
                self.assertNotIn("q", parse_qs(urlsplit(page.url).query))
                self.assertTrue(page.evaluate("document.querySelector('#reader').textContent === window.originalReadingText"))
                self.assertEqual(page.locator("#reader mark.reader-find-match").count(), 0)

    def test_scanned_page_links_highlight_the_original_primary_and_additional_phrases(self):
        for mode in self.urls:
            for secondary in [False, True]:
                with self.subTest(mode=mode, secondary=secondary), self.page(mode) as (page, _):
                    page.goto(self.urls[mode] + 'facsimile.html#scan-n2')
                    row = page.locator('#scan-n2')
                    if secondary:
                        row.locator('summary').click()
                        link = row.locator('details a').first
                    else:
                        link = row.get_by_role('link', name='Read passage')
                    url = urlsplit(link.get_attribute('href'))
                    phrase = parse_qs(url.query)['q'][0]
                    link.click()
                    expect(page.locator(':target')).to_have_attribute('id', url.fragment)
                    expect(page.locator('#readerFindStatus')).to_have_attribute('title', phrase)
                    page.wait_for_function("""phrase => {
                        const active = CSS.highlights?.get('reader-find-match');
                        const words = active ? [...active].map(range => range.toString()) :
                          [...document.querySelectorAll('mark.reader-find-match')].map(el => el.textContent);
                        return words.join('') === phrase;
                    }""", arg=phrase)
            with self.subTest(mode=mode, javascript=False), self.page(mode, javascript=False) as (page, _):
                page.goto(self.urls[mode] + 'facsimile.html#scan-n2')
                link = page.locator('#scan-n2').get_by_role('link', name='Read passage')
                target = urlsplit(link.get_attribute('href')).fragment
                link.click()
                expect(page.locator(':target')).to_have_attribute('id', target)

    def test_incoming_query_and_history_restore_without_per_character_entries(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + smoke.READERS["thesis"])
                self.search(page, "Kant's philosophy")
                result = page.locator("#readerSearchResults a").first
                destination = result.get_attribute("href")
                page.goto(destination)
                expect(page.locator("#readerSearchDialog")).not_to_be_visible()
                expect(page.locator("#readerFindStatus")).to_contain_text("Kant's philosophy")
                expect(page.locator("#readerSearchInput")).to_have_value("Kant's philosophy")
                self.assertTrue(page.locator(":target").count())
                page.reload()
                expect(page.locator("#readerFindStatus")).to_contain_text("Kant's philosophy")
                baseline = page.evaluate("history.length")
                page.locator("#readerSearchToggle").click()
                for query in ["K", "Ka", "Kant"]:
                    page.locator("#readerSearchInput").fill(query)
                    page.wait_for_function("(q) => new URL(location.href).searchParams.get('q') === q", arg=query)
                self.assertEqual(page.evaluate("history.length"), baseline + 1)
                page.keyboard.press("Escape")
                page.locator("#readerSearchToggle").click()
                page.locator("#readerSearchInput").fill("Spengler")
                page.locator("#readerSearchInput").press("Enter")
                self.assertEqual(page.evaluate("history.length"), baseline + 2)
                page.keyboard.press("Escape")
                page.go_back()
                expect(page.locator("#readerSearchInput")).to_have_value("Kant")
                expect(page.locator("#readerFindStatus")).to_contain_text("Kant")
                page.go_forward()
                expect(page.locator("#readerSearchInput")).to_have_value("Spengler")
                expect(page.locator("#readerFindStatus")).to_contain_text("Spengler")

    def test_pending_query_immediately_invalidates_old_results_and_passage_controls(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + smoke.READERS["thesis"])
                self.search(page, "Kant")
                page.locator("#readerSearchResults a").first.click()
                page.locator("#readerFindResults").click()
                pending = page.evaluate("""() => {
                    const input = document.getElementById('readerSearchInput');
                    input.value = 'Spengler';
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    return {
                        count: document.querySelectorAll('#readerSearchResults a').length,
                        previousDisabled: document.getElementById('readerFindPrevious').disabled,
                        nextDisabled: document.getElementById('readerFindNext').disabled,
                        moreHidden: document.getElementById('readerSearchMore').hidden,
                        status: document.getElementById('readerFindStatus').textContent,
                        query: new URL(location.href).searchParams.get('q'),
                    };
                }""")
                self.assertEqual(pending["count"], 0)
                self.assertTrue(pending["previousDisabled"])
                self.assertTrue(pending["nextDisabled"])
                self.assertTrue(pending["moreHidden"])
                self.assertEqual(pending["status"], "Searching for “Spengler”…")
                self.assertEqual(pending["query"], "Spengler")
                page.keyboard.press("Escape")
                expect(page.locator("#readerFindNext")).to_be_enabled()
                page.locator("#readerFindNext").click()
                expect(page.locator("#readerFindStatus")).to_have_text(re.compile(r"Passage \d+ of \d+ for “Spengler”\."))
                expect(page.locator(":target")).to_contain_text(re.compile("Spengler", re.I))

    def test_mark_fallback_preserves_real_dom_links_exclusions_and_clear(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(
                mode, init="Object.defineProperty(window, 'Highlight', {value: undefined, configurable: true})"
            ) as (page, _):
                page.goto(self.urls[mode] + smoke.READERS["thesis"])
                result = page.evaluate("""() => {
                    const reader = document.getElementById('reader');
                    const passage = document.createElement('p');
                    passage.id = 'find-fixture';
                    passage.innerHTML = 're<sup class="footnote-ref">123</sup><a id="find-source" href="#find-fixture">spon</a><em>sibility</em> and responsibility.';
                    reader.append(passage);
                    const original = passage.textContent;
                    const source = document.getElementById('find-source');
                    let clicks = 0;
                    source.addEventListener('click', event => { event.preventDefault(); clicks++; });
                    const find = ReaderFind.createHighlighter(reader);
                    const range = find.show(passage, 'responsibility');
                    const highlighted = [...passage.querySelectorAll('mark.reader-find-match')].map(node => node.textContent);
                    const excluded = passage.querySelectorAll('.footnote-ref mark').length;
                    source.click();
                    const visibleRange = range.getBoundingClientRect().width > 0;
                    find.clear();
                    const restored = passage.textContent === original &&
                        passage.querySelector('#find-source') === source &&
                        !passage.querySelector('mark.reader-find-match');
                    for (let index = 0; index < 3; index++) { find.show(passage, 'responsibility'); find.clear(); }
                    const stable = passage.textContent === original;
                    passage.remove();
                    return { highlighted, excluded, clicks, restored, stable, visibleRange };
                }""")
                self.assertEqual(result["highlighted"], ["re", "spon", "sibility", "responsibility"])
                self.assertEqual(result["excluded"], 0)
                self.assertEqual(result["clicks"], 1)
                self.assertTrue(result["restored"])
                self.assertTrue(result["stable"])
                self.assertTrue(result["visibleRange"])


    def test_word_modes_highlight_all_terms_and_restore_the_source_note_scope(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + smoke.READERS["thesis"])
                self.search(page, "Kant freedom")
                page.locator("#readerSearchMode").select_option("all")
                page.locator("#readerSearchScope").select_option("text")
                first = page.locator("#readerSearchResults a").first
                body_target = urlsplit(first.get_attribute("href")).fragment
                query = parse_qs(urlsplit(first.get_attribute("href")).query)
                self.assertEqual(query["mode"], ["all"])
                self.assertEqual(query["scope"], ["text"])
                first.click()
                expect(page.locator("#readerFindStatus")).to_contain_text("All words · Main text only")
                self.assertFalse(page.locator(":target").evaluate("node => !!node.closest('.footnotes,.unlinked-notes')"))
                page.wait_for_function("""() => {
                    const ranges = globalThis.CSS?.highlights?.get('reader-find-match');
                    const text = (ranges ? [...ranges].map(range => range.toString()).join('')
                      : [...document.querySelectorAll('#reader mark.reader-find-match')].map(node => node.textContent).join('')).toLowerCase();
                    return text.includes('kant') && text.includes('freedom');
                }""")
                page.locator("#readerFindResults").click()
                page.locator("#readerSearchMode").select_option("any")
                page.locator("#readerSearchScope").select_option("notes")
                source = page.locator("#readerSearchResults a").first
                self.assertEqual(parse_qs(urlsplit(source.get_attribute("href")).query)["mode"], ["any"])
                self.assertEqual(parse_qs(urlsplit(source.get_attribute("href")).query)["scope"], ["notes"])
                source.click()
                expect(page.locator("#readerFindStatus")).to_contain_text("Any word · Source notes only")
                self.assertTrue(page.locator(":target").evaluate("node => !!node.closest('.footnotes,.unlinked-notes')"))
                page.reload()
                expect(page.locator("#readerSearchMode")).to_have_value("any")
                expect(page.locator("#readerSearchScope")).to_have_value("notes")
                expect(page.locator("#readerFindStatus")).to_contain_text("Any word · Source notes only")
                page.go_back()
                page.go_back()
                expect(page.locator("#readerSearchMode")).to_have_value("any")
                expect(page.locator("#readerSearchScope")).to_have_value("text")
                page.go_back()
                expect(page.locator("#readerSearchMode")).to_have_value("all")
                expect(page.locator("#readerSearchScope")).to_have_value("text")
                expect(page.locator(":target")).to_have_attribute("id", body_target)
                expect(page.locator("#readerFindStatus")).to_contain_text("All words · Main text only")


if __name__ == "__main__":
    unittest.main(verbosity=2)
