"""Bibliography catalog, filtered reading-list exports, and retry behavior."""
import json
from pathlib import Path
import unittest
from playwright.sync_api import expect
import browser_smoke as smoke


class BibliographyTests(unittest.TestCase):
    setUpClass = classmethod(smoke.BrowserRegressionTests.setUpClass.__func__)
    tearDownClass = classmethod(smoke.BrowserRegressionTests.tearDownClass.__func__)
    page = smoke.BrowserRegressionTests.page

    def test_complete_catalog_and_entries_without_javascript(self):
        catalog = json.loads((smoke.ROOT / 'bibliography.json').read_text())
        self.assertEqual(len(catalog['entries']), 70)
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, javascript=False) as (page, _):
                page.goto(self.urls[mode] + 'bibliography.html')
                expect(page.locator('.bibliography-card:visible')).to_have_count(70)
                expect(page.locator('#bibliography-export')).to_be_hidden()
                expect(page.locator('a[href="bibliography.json"][download]')).to_be_visible()
                embedded = json.loads(page.locator('#bibliography-catalog').text_content())
                self.assertEqual(embedded, catalog)

    def test_complete_and_filtered_exports_work_offline(self):
        catalog = json.loads((smoke.ROOT / 'bibliography.json').read_text())
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, context):
                page.goto(self.urls[mode] + 'bibliography.html')
                context.set_offline(True)
                with page.expect_download() as downloaded:
                    page.locator('#bibliography-export-json').click()
                packet = json.loads(Path(downloaded.value.path()).read_text())
                self.assertEqual(packet['entries'], catalog['entries'])
                selected = catalog['entries'][0]
                page.locator('#bibliography-category').select_option(selected['category'])
                with page.expect_download() as downloaded:
                    # Export inside the input debounce interval: the packet must
                    # describe the query that is now visible in the search box.
                    page.evaluate("""label => {
                        const input = document.getElementById('bibliography-query');
                        input.value = label;
                        input.dispatchEvent(new Event('input', {bubbles:true}));
                        document.getElementById('bibliography-export-json').click();
                    }""", selected['label'])
                packet = json.loads(Path(downloaded.value.path()).read_text())
                self.assertEqual(packet['filters']['q'], selected['label'])
                self.assertEqual(packet['filters']['category'], selected['category'])
                shown = page.locator('.bibliography-card:visible').evaluate_all('(cards) => cards.map(card => card.id)')
                self.assertEqual([entry['id'] for entry in packet['entries']], shown)
                self.assertIn(selected['id'], shown)
                for entry in packet['entries']:
                    original = next(item for item in catalog['entries'] if item['id'] == entry['id'])
                    self.assertEqual(entry, original)
                with page.expect_download() as downloaded:
                    page.locator('#bibliography-export-markdown').click()
                markdown = Path(downloaded.value.path()).read_text()
                self.assertIn(f"{len(packet['entries'])} complete original bibliography entries.", markdown)
                self.assertIn('may name several works', markdown)
                self.assertIn(selected['thesisUrl'], markdown)
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 391)

    def test_changed_catalog_cannot_mix_source_links_and_retry_remains_available(self):
        with self.page('root') as (page, _):
            page.goto(self.urls['root'] + 'bibliography.html')
            original = page.locator('#bibliography-catalog').text_content()
            changed = json.loads(original)
            entry = next(entry for entry in changed['entries'] if entry['links'])
            entry['links'][0] = 'https://example.test/a-different-edition'
            page.locator('#bibliography-catalog').evaluate('(node, text) => {node.textContent=text}', json.dumps(changed))
            downloads = []
            page.on('download', lambda download: downloads.append(download))
            page.locator('#bibliography-export-json').click()
            expect(page.locator('#bibliography-export-status')).to_contain_text('Could not export')
            self.assertEqual(downloads, [])
            page.locator('#bibliography-catalog').evaluate('(node, text) => {node.textContent=text}', original)
            with page.expect_download() as downloaded:
                page.locator('#bibliography-export-json').click()
            packet = json.loads(Path(downloaded.value.path()).read_text())
            self.assertEqual(len(packet['entries']), 70)

    def test_empty_results_disable_exports_without_losing_the_complete_catalog(self):
        with self.page('root') as (page, _):
            page.goto(self.urls['root'] + 'bibliography.html')
            page.locator('#bibliography-query').fill('no original entry could contain this phrase')
            page.get_by_role('button', name='Find entries', exact=True).click()
            expect(page.locator('#bibliography-empty')).to_be_visible()
            expect(page.locator('#bibliography-export-json')).to_be_disabled()
            expect(page.locator('#bibliography-export-markdown')).to_be_disabled()
            expect(page.locator('a[href="bibliography.json"][download]')).to_be_visible()
            page.get_by_role('button', name='Clear filters', exact=True).click()
            expect(page.locator('#bibliography-export-json')).to_be_enabled()


if __name__ == '__main__':
    unittest.main(verbosity=2)
