"""Source discovery, citation navigation, and no-JavaScript checks in both Pages roots."""
import json
import unittest
from urllib.parse import quote
from playwright.sync_api import expect
import browser_smoke as smoke


class SourcesTests(unittest.TestCase):
    setUpClass = classmethod(smoke.BrowserRegressionTests.setUpClass.__func__)
    tearDownClass = classmethod(smoke.BrowserRegressionTests.tearDownClass.__func__)
    page = smoke.BrowserRegressionTests.page

    def test_filters_history_and_exact_citation_navigation(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + 'sources.html')
                expect(page.locator('.source-card:visible')).to_have_count(40)
                page.locator('#sources-references').select_option('unlinked')
                expect(page.locator('#sources-status')).to_contain_text('175 source notes match')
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
                self.assertTrue(page.locator(':target').count())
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
                expect(page.locator('.source-card:visible')).to_have_count(522)
                expect(page.locator('#sources-filter')).to_be_hidden()
            with self.subTest(mode=mode), self.page(mode, init="Object.defineProperty(window, 'localStorage', {get(){throw new Error('denied')}})") as (page, _):
                page.goto(self.urls[mode] + 'sources.html?q=Kant')
                expect(page.locator('#sources-query')).to_have_value('Kant')
                self.assertGreater(page.locator('.source-card:visible').count(), 0)
                page.locator('#sources-theme').click()


if __name__ == '__main__':
    unittest.main(verbosity=2)
