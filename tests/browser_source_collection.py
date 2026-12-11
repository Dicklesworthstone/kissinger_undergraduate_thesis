"""Persistent source collections, complete evidence exports, and safe import recovery."""
import json
from pathlib import Path
import re
import unittest
from urllib.parse import parse_qs, quote, urlsplit

from playwright.sync_api import expect

import browser_smoke as smoke


class SourceCollectionTests(unittest.TestCase):
    setUpClass = classmethod(smoke.BrowserRegressionTests.setUpClass.__func__)
    tearDownClass = classmethod(smoke.BrowserRegressionTests.tearDownClass.__func__)
    page = smoke.BrowserRegressionTests.page

    @staticmethod
    def catalog():
        return json.loads((smoke.ROOT / 'sources.json').read_text())

    @staticmethod
    def button(page, note):
        return page.locator('[data-source-collection=' + json.dumps(note['id']) + ']')

    @staticmethod
    def card(page, note):
        return page.locator('.source-card[id=' + json.dumps(note['id']) + ']')

    def selected(self, page, notes):
        buttons = page.locator('[data-source-collection][aria-pressed="true"]')
        expect(buttons).to_have_count(len(notes))
        self.assertEqual(set(buttons.evaluate_all(
            '(buttons) => buttons.map(button => button.dataset.sourceCollection)')),
            {note['id'] for note in notes})

    @staticmethod
    def backup(notes):
        return {
            'format': 'kissinger-source-collection',
            'version': 1,
            'document': 'thesis',
            'exportedAt': '2026-01-01T00:00:00.000Z',
            'notes': [{'id': note['id'], 'label': note['label']} for note in notes],
        }

    @staticmethod
    def import_payload(page, payload):
        with page.expect_file_chooser() as chosen:
            page.locator('#sources-collection-import').click()
        chosen.value.set_files({
            'name': 'source-collection.json',
            'mimeType': 'application/json',
            'buffer': json.dumps(payload).encode('utf-8'),
        })

    @staticmethod
    def download(page, selector):
        with page.expect_download() as downloaded:
            page.locator(selector).click()
        return Path(downloaded.value.path()).read_text()

    def test_preview_and_sources_share_one_choice_for_repeated_references(self):
        note = next(item for item in self.catalog()['notes'] if len(item['references']) > 1)
        first, second = [ref['id'] for ref in note['references'][:2]]
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=mode == 'docs') as (page, _):
                page.goto(self.urls[mode] + 'kissinger_thesis.html')
                reference = page.locator(f'sup.footnote-ref a[id="{first}"]')
                reference.scroll_into_view_if_needed()
                before = page.evaluate('scrollY')
                reference.click()
                toggle = page.locator('#readerNoteCollect')
                expect(toggle).to_have_attribute('aria-pressed', 'false')
                toggle.click()
                expect(toggle).to_have_attribute('aria-pressed', 'true')
                expect(page.locator('#readerNoteCollection')).to_contain_text('(1)')
                with page.expect_popup() as opened:
                    page.locator('#readerNoteCollection').click()
                sources = opened.value
                sources.wait_for_load_state('domcontentloaded')
                self.assertEqual(parse_qs(urlsplit(sources.url).query), {'collection': ['1']})
                expect(sources.locator('#sources-collection-only')).to_be_checked()
                self.selected(sources, [note])
                expect(sources.locator('.source-card:visible')).to_have_count(1)
                packet = json.loads(self.download(sources, '#sources-collection-json'))
                self.assertEqual(packet['collection']['notes'], self.backup([note])['notes'])
                self.assertEqual([ref['id'] for ref in packet['notes'][0]['references']],
                                 [ref['id'] for ref in note['references']])

                self.button(sources, note).click()
                expect(toggle).to_have_attribute('aria-pressed', 'false')
                toggle.click()
                expect(self.card(sources, note)).to_be_visible()
                page.keyboard.press('Escape')
                expect(reference).to_be_focused()
                self.assertLess(abs(before - page.evaluate('scrollY')), 5)
                page.reload()
                page.locator(f'sup.footnote-ref a[id="{second}"]').click()
                expect(toggle).to_have_attribute('aria-pressed', 'true')
                toggle.click()
                expect(sources.locator('.source-card:visible')).to_have_count(0)
                self.selected(sources, [])

    def test_preview_preserves_unsaved_choices_for_backup_and_retry(self):
        note = next(item for item in self.catalog()['notes'] if item['references'])
        marker = note['references'][0]['id']
        fixture = """
            window.blockCollection = location.pathname.endsWith('/kissinger_thesis.html');
            const get = Object.getOwnPropertyDescriptor(window, 'localStorage').get;
            Object.defineProperty(window, 'localStorage', { get() {
                if (window.blockCollection) throw new DOMException('Blocked', 'SecurityError');
                return get.call(window);
            }});
        """
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, init=fixture, mobile=True,
                                                  service_workers='block') as (page, _):
                page.goto(self.urls[mode] + 'kissinger_thesis.html')
                reference = page.locator(f'sup.footnote-ref a[id="{marker}"]')
                reference.click()
                status = page.locator('#readerNoteCollectionStatus')
                expect(status).to_contain_text('storage is unavailable')
                toggle = page.locator('#readerNoteCollect')
                toggle.click()
                expect(status).to_contain_text('only in this tab')
                expect(page.locator('#readerNoteCollection')).not_to_be_visible()
                page.keyboard.press('Escape')
                reference.click()
                expect(toggle).to_have_attribute('aria-pressed', 'true')
                backup = json.loads(self.download(page, '#readerNoteBackup'))
                self.assertEqual(backup['format'], 'kissinger-source-collection')
                self.assertEqual(backup['notes'], self.backup([note])['notes'])
                page.evaluate('window.blockCollection = false')
                page.locator('#readerNoteRetry').click()
                expect(status).not_to_be_visible()
                expect(page.locator('#readerNoteCollection')).to_be_visible()
                page.goto(self.urls[mode] + 'sources.html?collection=1')
                self.selected(page, [note])

    def test_collection_survives_pagination_typed_search_and_reload(self):
        notes = self.catalog()['notes']
        chosen = [notes[0], notes[45], notes[-1], notes[-2]]
        outside = next(note for note in notes if note not in chosen)
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                expect(page.locator('#sources-collection')).to_be_visible()
                expect(page.locator('.source-card:visible')).to_have_count(40)
                self.button(page, chosen[0]).click()
                expect(self.button(page, chosen[0])).to_have_text('Remove from collection')
                page.locator('#sources-more').click()
                expect(self.card(page, chosen[1])).to_be_visible()
                self.button(page, chosen[1]).click()

                # Save matching must use these typed values before its own snapshot.
                page.locator('#sources-query').fill(chosen[2]['label'])
                page.locator('#sources-collection-add-matching').click()
                expect(self.card(page, chosen[2])).to_be_visible()
                expect(page.locator('.source-card:visible')).to_have_count(1)
                self.selected(page, chosen[:3])

                # All previous matches are saved; typing another query must
                # still make Save matching available without submitting first.
                page.locator('#sources-query').fill(chosen[3]['label'])
                page.locator('#sources-collection-add-matching').click()
                expect(self.card(page, chosen[3])).to_be_visible()
                expect(page.locator('.source-card:visible')).to_have_count(1)
                self.selected(page, chosen)

                page.locator('#sources-clear').click()
                page.locator('#sources-collection-only').check()
                expect(page.locator('.source-card:visible')).to_have_count(len(chosen))
                self.assertEqual(parse_qs(urlsplit(page.url).query).get('collection'), ['1'])
                page.reload()
                expect(page.locator('#sources-collection-only')).to_be_checked()
                expect(page.locator('.source-card:visible')).to_have_count(len(chosen))
                self.selected(page, chosen)

                # A public note link remains usable when its note has not been saved.
                page.goto(self.urls[mode] + 'sources.html?collection=1#' + quote(outside['id'], safe=''))
                expect(self.card(page, outside)).to_be_visible()
                expect(page.locator('#sources-collection-only')).not_to_be_checked()
                self.selected(page, chosen)
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 391)

            with self.subTest(mode=mode, javascript=False), self.page(mode, javascript=False) as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                expect(page.locator('.source-card:visible')).to_have_count(len(notes))
                expect(self.card(page, notes[0]).locator('.source-body')).to_contain_text(notes[0]['text'])
                expect(page.locator('#sources-collection')).not_to_be_visible()
                expect(page.locator('[data-source-collection]')).to_have_count(0)

    def test_collection_exports_all_selected_notes_and_reimports_research_packet(self):
        catalog = self.catalog()
        repeated = next(note for note in catalog['notes']
                        if len({ref['section'] for ref in note['references']}) > 1)
        chapter = repeated['references'][0]['section']
        scanned = next(note for note in catalog['notes']
                       if catalog['scanMatches'].get(note['id'])
                       and any(ref['section'].split(' › ')[0] != chapter.split(' › ')[0]
                               for ref in note['references']))
        chosen = [repeated, scanned]
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                for note in chosen:
                    page.goto(self.urls[mode] + 'sources.html#' + quote(note['id'], safe=''))
                    self.button(page, note).click()
                    expect(self.button(page, note)).to_have_attribute('aria-pressed', 'true')

                page.locator('#sources-section').select_option(chapter)
                page.locator('#sources-query').fill(repeated['label'])
                phrase = ' '.join(repeated['references'][0]['text'].split()[:6])
                page.locator('#sources-passage').fill(phrase)
                page.get_by_role('button', name='Search sources', exact=True).click()
                expect(self.card(page, repeated)).to_be_visible()
                expect(self.card(page, scanned)).not_to_be_visible()

                packet = json.loads(self.download(page, '#sources-collection-json'))
                self.assertEqual(packet['format'], 'kissinger-source-research-packet')
                self.assertEqual({note['id'] for note in packet['notes']},
                                 {note['id'] for note in chosen})
                self.assertEqual({note['id'] for note in packet['collection']['notes']},
                                 {note['id'] for note in chosen})
                self.assertEqual(packet['collection']['format'], 'kissinger-source-collection')
                self.assertFalse(packet['filters'].get('section'))
                self.assertFalse(packet['filters'].get('passage'))
                for original in chosen:
                    exported = next(note for note in packet['notes'] if note['id'] == original['id'])
                    self.assertEqual(exported['text'], original['text'])
                    self.assertEqual([ref['id'] for ref in exported['references']],
                                     [ref['id'] for ref in original['references']])
                    self.assertEqual([ref['text'] for ref in exported['references']],
                                     [ref['text'] for ref in original['references']])
                    self.assertEqual(exported['scanMatches'], catalog['scanMatches'].get(original['id'], []))
                    for ref in exported['references']:
                        if ref['id'] in catalog['citationScans']:
                            self.assertEqual(ref['printedCitation'], catalog['citationScans'][ref['id']])

                markdown = self.download(page, '#sources-collection-markdown')
                for original in chosen:
                    self.assertIn(original['label'], markdown)
                    for reference in original['references']:
                        self.assertIn('#' + quote(reference['id'], safe=''), markdown)
                for match in catalog['scanMatches'][scanned['id']]:
                    self.assertIn(match['url'], markdown)

            # A separate context has no shared local storage: the file carries the collection.
            with self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                self.selected(page, [])
                self.import_payload(page, packet)
                self.selected(page, chosen)
                page.locator('#sources-collection-only').check()
                expect(page.locator('.source-card:visible')).to_have_count(len(chosen))

    def test_independent_tabs_add_and_remove_without_losing_other_selections(self):
        chosen = self.catalog()['notes'][:2]
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, context):
                page.goto(self.urls[mode] + 'sources.html')
                other = context.new_page()
                other_errors = []
                other.on('pageerror', lambda error: other_errors.append(str(error)))
                other.goto(self.urls[mode] + 'sources.html')
                expect(self.button(other, chosen[0])).to_have_attribute('aria-pressed', 'false')

                self.button(page, chosen[0]).click()
                expect(self.button(other, chosen[0])).to_have_attribute('aria-pressed', 'true')
                self.button(other, chosen[1]).click()
                expect(self.button(page, chosen[1])).to_have_attribute('aria-pressed', 'true')
                self.selected(page, chosen)
                self.selected(other, chosen)

                self.button(other, chosen[0]).click()
                expect(self.button(page, chosen[0])).to_have_attribute('aria-pressed', 'false')
                expect(self.button(page, chosen[0])).to_have_text('Save to collection')
                self.selected(page, [chosen[1]])
                page.reload()
                self.selected(page, [chosen[1]])
                self.assertEqual(other_errors, [])

    def test_failed_storage_keeps_collection_exportable_and_retryable(self):
        note = self.catalog()['notes'][0]
        fixture = """
            window.collectionWritesBlocked = true;
            const originalSetItem = Storage.prototype.setItem;
            Storage.prototype.setItem = function(key, value) {
                if (window.collectionWritesBlocked &&
                    String(key).startsWith('kissinger:source-collection:v1:')) {
                    throw new DOMException('Collection storage is full', 'QuotaExceededError');
                }
                return originalSetItem.call(this, key, value);
            };
        """
        for mode in self.urls:
            # These injected failures must reach the fixture, not a service worker's cached page.
            with self.subTest(mode=mode), self.page(mode, init=fixture, service_workers='block') as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                self.button(page, note).click()
                self.selected(page, [note])
                expect(page.locator('#sources-collection-retry')).to_be_visible()
                packet = json.loads(self.download(page, '#sources-collection-json'))
                self.assertEqual(packet['collection']['notes'], [{'id': note['id'], 'label': note['label']}])
                self.assertEqual([item['id'] for item in packet['notes']], [note['id']])
                # A portable membership backup needs no catalog fetch at all.
                page.route('**/sources.json', lambda route: route.abort())
                backup = json.loads(self.download(page, '#sources-collection-backup'))
                self.assertEqual(backup['format'], 'kissinger-source-collection')
                self.assertEqual(backup['notes'], packet['collection']['notes'])

                page.evaluate('window.collectionWritesBlocked = false')
                page.locator('#sources-collection-retry').click()
                expect(page.locator('#sources-collection-retry')).not_to_be_visible()
                saved = page.evaluate("""() => Object.keys(localStorage)
                    .filter(key => key.startsWith('kissinger:source-collection:v1:'))
                    .map(key => JSON.parse(localStorage.getItem(key)))""")
                self.assertEqual([(item['id'], item['selected']) for item in saved], [(note['id'], True)])
                page.reload()
                self.selected(page, [note])
                expect(page.locator('#sources-collection-retry')).not_to_be_visible()

    def test_import_is_atomic_additive_and_preserves_unavailable_identities(self):
        chosen = self.catalog()['notes'][:2]
        unavailable = {'id': 'source-note-collection-fixture-unavailable',
                       'label': 'collection-fixture-unavailable'}
        malformed = self.backup([chosen[1], chosen[0]])
        malformed['notes'][1]['label'] = 'does-not-match-the-note-id'
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                self.button(page, chosen[0]).click()
                self.selected(page, [chosen[0]])
                message = page.locator('#sources-collection-message')
                before = message.inner_text()
                self.import_payload(page, malformed)
                expect(message).not_to_have_text(before)
                self.selected(page, [chosen[0]])

                self.import_payload(page, self.backup([chosen[1], unavailable]))
                self.selected(page, chosen)
                missing = page.locator('#sources-collection-unavailable')
                expect(missing).to_contain_text(unavailable['label'])
                packet = json.loads(self.download(page, '#sources-collection-json'))
                self.assertEqual({item['id'] for item in packet['notes']},
                                 {note['id'] for note in chosen})
                self.assertEqual({item['id'] for item in packet['collection']['notes']},
                                 {note['id'] for note in chosen + [unavailable]})

                missing.locator('summary').click()
                remove = missing.get_by_role('button', name=re.compile(
                    r'Remove unavailable source note.*' + re.escape(unavailable['label'])))
                remove.click()
                expect(remove).not_to_be_visible()
                self.selected(page, chosen)
                packet = json.loads(self.download(page, '#sources-collection-json'))
                self.assertEqual({item['id'] for item in packet['collection']['notes']},
                                 {note['id'] for note in chosen})


if __name__ == '__main__':
    unittest.main()

