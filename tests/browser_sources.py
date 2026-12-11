"""Source discovery, citation navigation, and no-JavaScript checks in both Pages roots."""
import json
from pathlib import Path
import unittest
from urllib.parse import quote, unquote, urlencode, urlsplit
from playwright.sync_api import expect
import browser_smoke as smoke


class SourcesTests(unittest.TestCase):
    setUpClass = classmethod(smoke.BrowserRegressionTests.setUpClass.__func__)
    tearDownClass = classmethod(smoke.BrowserRegressionTests.tearDownClass.__func__)
    page = smoke.BrowserRegressionTests.page

    def test_identical_wording_across_filters_collections_and_static_links(self):
        notes = json.loads((smoke.ROOT / 'sources.json').read_text())['notes']
        matches = [note for note in notes if not note['linked'] and any(
            other['linked'] and other['text'] == note['text'] for other in notes)]
        self.assertEqual(len(matches), 48)
        first = matches[0]
        peer = next(note for note in notes if note['linked'] and note['text'] == first['text'])
        details = '#' + first['id'] + ' .source-wording'

        def download(page, selector):
            with page.expect_download() as saved:
                page.locator(selector).click()
            return Path(saved.value.path()).read_text()

        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                wording = page.locator('#sources-wording')
                page.locator('#sources-references').select_option('unlinked')
                wording.select_option('cited')
                expect(page.locator('#sources-status')).to_contain_text('48 source notes match')
                self.assertIn('wording=cited', page.url)
                page.evaluate('dispatchEvent(new Event("beforeprint"))')
                expect(page.locator('.source-card:visible .source-wording[open]')).to_have_count(48)
                page.evaluate('dispatchEvent(new Event("afterprint"))')
                expect(page.locator('.source-wording[open]')).to_have_count(0)
                expect(page.locator('.source-card:visible')).to_have_count(40)

                packet = json.loads(download(page, '#sources-export-json'))
                self.assertEqual(packet['filters']['wording'], 'cited')
                self.assertEqual([note['id'] for note in packet['notes']], [note['id'] for note in matches])
                self.assertTrue(all(not note['references'] for note in packet['notes']))
                cited = next(other for other in packet['notes'][0]['sameWording'] if other['linked'])
                self.assertEqual(cited['id'], peer['id'])
                self.assertEqual(cited['label'], peer['label'])
                page.locator('#sources-collection-add-matching').click()
                collection = json.loads(download(page, '#sources-collection-json'))
                self.assertEqual(collection['notes'], packet['notes'])
                for button in ['#sources-export-markdown', '#sources-collection-markdown']:
                    markdown = download(page, button)
                    self.assertIn(cited['catalogUrl'], markdown)
                    self.assertEqual(markdown.count('### Other notes with identical wording'), 48)
                    self.assertNotIn('### Explicit citing passages', markdown)

                page.locator(details + ' summary').click()
                page.locator(details + ' a[data-wording-linked="true"]').first.click()
                expect(page.locator('#' + peer['id'])).to_be_focused()
                expect(wording).to_have_value('all')
                page.go_back()
                expect(wording).to_have_value('cited')
                expect(page.locator('#sources-references')).to_have_value('unlinked')
                page.locator('#sources-clear').click()
                wording.select_option('repeated')
                expect(page.locator('#sources-status')).to_contain_text('182 source notes match')
                wording.select_option('unique')
                expect(page.locator('#sources-status')).to_contain_text('370 source notes match')
                expect(page.locator('.source-card:visible .source-wording')).to_have_count(0)
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 391)
            with self.subTest(mode=mode, static=True), self.page(mode, javascript=False) as (page, _):
                page.goto(self.urls[mode] + 'sources.html#' + first['id'])
                page.locator(details + ' summary').click()
                page.locator(details + ' a[data-wording-linked="true"]').first.click()
                expect(page.locator(':target')).to_have_attribute('id', peer['id'])

    def test_compare_keeps_matched_and_short_printed_notes_in_context(self):
        catalog = json.loads((smoke.ROOT / 'sources.json').read_text())
        matched = next(note for note in catalog['notes'] if catalog['scanMatches'].get(note['id']))
        short = next(note for note in catalog['notes']
                     if not catalog['scanMatches'].get(note['id'])
                     and any(ref['id'] in catalog['citationScans'] for ref in note['references']))
        printed = next(catalog['citationScans'][ref['id']] for ref in short['references']
                       if ref['id'] in catalog['citationScans'])
        cases = [(matched, catalog['scanMatches'][matched['id']][0]['leaf'], '.source-scans', True),
                 (short, printed['leaf'], '.source-references', False)]
        for mode in self.urls:
            for note, leaf, selector, has_witness in cases:
                with self.subTest(mode=mode, note=note['id']), self.page(mode, mobile=True) as (page, _):
                    page.goto(self.urls[mode] + 'sources.html#' + quote(note['id'], safe=''))
                    details = page.locator('#' + note['id'] + ' ' + selector)
                    details.locator('summary').click()
                    href = f'facsimile.html?compare=n{leaf}&passage={quote(note["id"], safe="")}#scan-n{leaf}'
                    details.locator(f'a[data-source-comparison][href="{href}"]').first.click()
                    expect(page.locator('#comparison')).to_be_visible()
                    selected = page.locator('.comparison-selected')
                    expect(selected).to_have_attribute('data-comparison-id', note['id'])
                    expect(selected).to_contain_text(note['text'])
                    expect(selected.locator('mark')).to_have_count(1 if has_witness else 0)
                    self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 391)

    def test_scan_evidence_survives_exports_and_links_to_the_page_index(self):
        catalog = json.loads((smoke.ROOT / 'sources.json').read_text())
        note = next(note for note in catalog['notes']
                    if not note['linked'] and catalog['scanMatches'].get(note['id']))
        match = catalog['scanMatches'][note['id']][0]
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'sources.html#' + note['id'])
                card = page.locator('#' + note['id'])
                details = card.locator('.source-scans')
                details.locator('summary').click()
                expect(details.locator('blockquote').first).to_have_text(match['witness'])
                expect(details.get_by_role('link', name=match['label'] + ' · n' + str(match['leaf']))).to_have_attribute('href', match['url'])
                page.locator('#sources-query').fill(note['label'])
                page.get_by_role('button', name='Search sources', exact=True).click()
                with page.expect_download() as downloaded:
                    page.locator('#sources-export-json').click()
                packet = json.loads(Path(downloaded.value.path()).read_text())
                saved = next(item for item in packet['notes'] if item['id'] == note['id'])
                self.assertEqual(saved['scanMatches'], catalog['scanMatches'][note['id']])
                self.assertEqual(saved['references'], [])
                with page.expect_download() as downloaded:
                    page.locator('#sources-export-markdown').click()
                markdown = Path(downloaded.value.path()).read_text()
                self.assertIn(match['url'], markdown)
                self.assertIn('Matching text in the original typescript', markdown)
                details.get_by_role('link', name='Page index').first.click()
                expect(page.locator(':target')).to_have_attribute('id', 'scan-n' + str(match['leaf']))
            with self.page(mode, javascript=False) as (page, _):
                page.goto(self.urls[mode] + 'sources.html#' + note['id'])
                details = page.locator('#' + note['id'] + ' .source-scans')
                details.locator('summary').click()
                expect(details.locator('blockquote').first).to_have_text(match['witness'])

    def test_search_full_citing_passages_and_export_exact_occurrences(self):
        catalog = json.loads((smoke.ROOT / 'sources.json').read_text())
        phrase = 'inward bliss'
        matches = {note['id']: [ref for ref in note['references'] if phrase in ref['text'].lower()]
                   for note in catalog['notes']}
        matches = {key: refs for key, refs in matches.items() if refs}
        self.assertTrue(any(ref['text'].lower().index(phrase) > 260
                            for refs in matches.values() for ref in refs))
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                field = page.get_by_label('Words in the citing passage')
                field.fill(phrase)
                field.press('Enter')
                cards = page.locator('.source-card:visible')
                expect(cards).to_have_count(len(matches))
                self.assertIn('passage=', page.url)
                for note_id, refs in matches.items():
                    group = page.locator('#' + note_id + ' .source-references')
                    expect(group.locator('mark:visible').first).to_have_text(phrase)
                    self.assertEqual(group.locator('li:visible [data-source-reference]').evaluate_all(
                        '(links) => links.map(link => link.hash.slice(1))'), [ref['id'] for ref in refs])
                with page.expect_download() as saved:
                    page.locator('#sources-export-json').click()
                packet = json.loads(Path(saved.value.path()).read_text())
                self.assertEqual(packet['filters']['passage'], phrase)
                self.assertEqual({note['id']: [r['id'] for r in note['references']] for note in packet['notes']},
                                 {key: [r['id'] for r in refs] for key, refs in matches.items()})
                page.reload()
                expect(field).to_have_value(phrase)
                page.locator('#sources-references').select_option('unlinked')
                expect(page.locator('#sources-empty')).to_be_visible()
                page.go_back()
                expect(cards).to_have_count(len(matches))
                page.locator('#sources-clear').click()
                expect(field).to_have_value('')
                expect(page.locator('.source-references[open]')).to_have_count(0)

    def test_chapter_filters_preserve_context_and_history(self):
        catalog = json.loads((smoke.ROOT / 'sources.json').read_text())
        chapter = 'History-as-Intuition (Spengler)'
        matches = [note for note in catalog['notes'] if any(
            ref['section'] == chapter or ref['section'].startswith(chapter + ' › ')
            for ref in note['references'])]
        target = next(note for note in catalog['notes'] if not note['linked'])
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + 'sources.html?' + urlencode({'section': chapter}))
                expect(page.locator('#sources-section')).to_have_value(chapter)
                expect(page.locator('#sources-status')).to_contain_text(f'{len(matches)} source notes match')
                choices = page.locator('#sources-section option').all_text_contents()
                self.assertFalse(any(value.startswith(('Source note ', 'Inline note ')) for value in choices))
                self.assertTrue(page.locator('.source-card:visible').evaluate_all(
                    '''(cards, chapter) => cards.every(card => [...card.querySelectorAll('.source-references li:not([hidden]) [data-source-passage]')]
                      .every(link => link.textContent === chapter || link.textContent.startsWith(chapter + ' › ')))''', chapter))
                subsection = next(ref['section'] for note in matches for ref in note['references']
                                  if ref['section'].startswith(chapter + ' › '))
                page.locator('#sources-section').select_option(subsection)
                self.assertIn('section=', page.url)
                page.go_back()
                expect(page.locator('#sources-section')).to_have_value(chapter)
                page.reload()
                expect(page.locator('#sources-section')).to_have_value(chapter)
                page.goto(self.urls[mode] + 'sources.html?' + urlencode({'section': chapter}) + '#' + quote(target['id'], safe=''))
                expect(page.locator('#sources-section')).to_have_value('')
                expect(page.locator('#' + target['id'])).to_be_visible()
                self.assertNotIn('section=', page.url)
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 391)

    def test_research_exports_include_all_matches_and_complete_citing_passages(self):
        catalog = json.loads((smoke.ROOT / 'sources.json').read_text())
        chapter = 'History-as-Intuition (Spengler)'
        matching = [note for note in catalog['notes'] if any(
            ref['section'] == chapter or ref['section'].startswith(chapter + ' › ')
            for ref in note['references'])]
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                expect(page.locator('.source-card:visible')).to_have_count(40)
                with page.expect_download() as downloaded:
                    page.locator('#sources-export-json').click()
                packet = json.loads(Path(downloaded.value.path()).read_text())
                self.assertEqual(len(packet['notes']), 552)
                self.assertEqual(sum(len(note['references']) for note in packet['notes']), 533)
                for actual, original in zip(packet['notes'], catalog['notes']):
                    self.assertEqual(actual['text'], original['text'])
                    self.assertEqual([ref['text'] for ref in actual['references']],
                                     [ref['text'] for ref in original['references']])
                page.locator('#sources-section').select_option(chapter)
                page.locator('#sources-query').fill('a draft query that has not been submitted')
                with page.expect_download() as downloaded:
                    page.locator('#sources-export-json').click()
                packet = json.loads(Path(downloaded.value.path()).read_text())
                self.assertEqual(packet['filters']['q'], '')
                self.assertEqual(packet['filters']['section'], chapter)
                self.assertEqual(len(packet['notes']), len(matching))
                self.assertTrue(all(ref['section'] == chapter or ref['section'].startswith(chapter + ' › ')
                                    for note in packet['notes'] for ref in note['references']))
                with page.expect_download() as downloaded:
                    page.locator('#sources-export-markdown').click()
                markdown = Path(downloaded.value.path()).read_text()
                self.assertIn(f'{len(matching)} complete source notes.', markdown)
                self.assertEqual(markdown.count('\n## Source note '), len(matching))
                self.assertIn('https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/', markdown)

    def test_changed_catalog_export_fails_atomically_and_can_retry(self):
        catalog = json.loads((smoke.ROOT / 'sources.json').read_text())
        changed = json.loads(json.dumps(catalog))
        supplied = next(note for note in changed['notes'] if note['links'])
        supplied['links'][0]['href'] = 'https://example.test/another-edition'
        # Route both catalog responses through the test's network handler.
        with self.page('root', service_workers='block') as (page, _):
            attempts = []

            def response(route):
                attempts.append(True)
                route.fulfill(status=200, content_type='application/json',
                              body=json.dumps(changed if len(attempts) == 1 else catalog))

            page.route('**/sources.json', response)
            page.goto(self.urls['root'] + 'sources.html')
            downloads = []
            page.on('download', lambda download: downloads.append(download))
            page.locator('#sources-export-json').click()
            expect(page.locator('#sources-export-status')).to_contain_text('does not match this page')
            self.assertEqual(downloads, [])
            with page.expect_download() as downloaded:
                page.locator('#sources-export-json').click()
            self.assertEqual(len(json.loads(Path(downloaded.value.path()).read_text())['notes']), 552)
            self.assertEqual(len(attempts), 2)

    def test_print_includes_all_matches_then_restores_reading_state(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                page.locator('.source-card:visible .source-references').first.locator('summary').click()
                before = page.locator('.source-references').evaluate_all('(details) => details.map(detail => detail.open)')
                page.evaluate('dispatchEvent(new Event("beforeprint"))')
                expect(page.locator('.source-card:visible')).to_have_count(552)
                self.assertTrue(page.locator('.source-references').evaluate_all('(details) => details.every(detail => detail.open)'))
                page.evaluate('dispatchEvent(new Event("afterprint"))')
                expect(page.locator('.source-card:visible')).to_have_count(40)
                after = page.locator('.source-references').evaluate_all('(details) => details.map(detail => detail.open)')
                self.assertEqual(before, after)
                page.locator('#sources-references').select_option('unlinked')
                page.evaluate('dispatchEvent(new Event("beforeprint"))')
                expect(page.locator('.source-card:visible')).to_have_count(62)
                self.assertTrue(page.locator('.source-card:visible').evaluate_all(
                    '(cards) => cards.every(card => card.dataset.sourceLinked === "false")'))
                page.evaluate('dispatchEvent(new Event("afterprint"))')
                expect(page.locator('.source-card:visible')).to_have_count(40)
                expect(page.locator('#sources-references')).to_have_value('unlinked')

    def test_filters_history_and_exact_citation_navigation(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                expect(page.locator('.source-card:visible')).to_have_count(40)
                page.locator('#sources-references').select_option('unlinked')
                expect(page.locator('#sources-status')).to_contain_text('62 source notes match')
                self.assertIn('references=unlinked', page.url)
                page.locator('#sources-query').fill('a deliberately nonexistent source phrase')
                page.get_by_role('button', name='Search sources', exact=True).click()
                expect(page.locator('#sources-empty')).to_be_visible()
                page.go_back()
                expect(page.locator('#sources-query')).to_have_value('')
                expect(page.locator('#sources-references')).to_have_value('unlinked')
                page.get_by_role('button', name='Clear filters').click()
                page.locator('#sources-host').select_option(index=1)
                website = page.locator('#sources-host').input_value()
                self.assertTrue(page.locator('.source-card:visible').evaluate_all(
                    '(cards, host) => cards.every(card => JSON.parse(card.dataset.sourceHosts).includes(host))', website))
                page.get_by_role('button', name='Clear filters').click()
                card = page.locator('.source-card[data-source-linked="true"]:visible').first
                card.locator('summary').click()
                target = card.locator('[data-source-reference]').first.get_attribute('href')
                card.locator('[data-source-reference]').first.click()
                self.assertEqual(page.url, self.urls[mode] + target)
                expect(page.locator(':target')).to_have_attribute('id', unquote(urlsplit(target).fragment))
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 391)

    def test_deep_link_reveals_a_note_beyond_the_first_batch(self):
        catalog = json.loads((smoke.ROOT / 'sources.json').read_text())
        target = catalog['notes'][-1]['id']
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'sources.html?q=nonexistent#' + quote(target, safe=''))
                expect(page.locator('#' + target)).to_be_visible()
                expect(page.locator('#' + target)).to_be_focused()
                expect(page.locator('#sources-query')).to_have_value('')
                self.assertNotIn('q=nonexistent', page.url)
                page.reload()
                expect(page.locator('#' + target)).to_be_visible()

    def test_complete_catalog_without_javascript_and_with_storage_denied(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, javascript=False) as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                expect(page.locator('.source-card:visible')).to_have_count(552)
                expect(page.locator('#sources-filter')).to_be_hidden()
            with self.subTest(mode=mode), self.page(mode, init="Object.defineProperty(window, 'localStorage', {get(){throw new Error('denied')}})") as (page, _):
                page.goto(self.urls[mode] + 'sources.html?q=Kant')
                expect(page.locator('#sources-query')).to_have_value('Kant')
                self.assertGreater(page.locator('.source-card:visible').count(), 0)
                page.locator('#sources-theme').click()


if __name__ == '__main__':
    unittest.main(verbosity=2)
