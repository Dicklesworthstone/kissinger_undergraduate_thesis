"""Study guide navigation, filters, original destinations, and static fallback."""
import json
import unittest
from urllib.parse import quote, urlencode
from playwright.sync_api import expect
import browser_smoke as smoke


class StudyGuideTests(unittest.TestCase):
    setUpClass = classmethod(smoke.BrowserRegressionTests.setUpClass.__func__)
    tearDownClass = classmethod(smoke.BrowserRegressionTests.tearDownClass.__func__)
    page = smoke.BrowserRegressionTests.page

    def test_section_search_filters_history_and_pagination(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html')
                expect(page.locator('.study-card:visible')).to_have_count(30)
                page.locator('#study-more').click()
                expect(page.locator('.study-card:visible')).to_have_count(60)
                expect(page.locator('.study-card:visible').nth(30)).to_be_focused()
                page.locator('#study-section').select_option('history-as-intuition-spengler')
                expect(page.locator('#study-status')).to_contain_text('of 54 matching materials')
                page.locator('#study-type').select_option('question')
                expect(page.locator('#study-status')).to_contain_text('of 46 matching materials')
                page.locator('#study-section').select_option('unassigned')
                expect(page.locator('#study-status')).to_contain_text('of 274 matching materials')
                self.assertTrue(page.locator('.study-card:visible').evaluate_all(
                    "cards => cards.every(card => card.dataset.studySections === '')"))
                page.locator('#study-query').fill('a deliberately absent phrase 987654321')
                page.locator('#study-query').press('Enter')
                expect(page.locator('#study-empty')).to_be_visible()
                page.go_back()
                expect(page.locator('#study-query')).to_have_value('')
                expect(page.locator('#study-section')).to_have_value('unassigned')
                page.go_forward()
                expect(page.locator('#study-empty')).to_be_visible()
                page.locator('#study-clear').click()
                page.locator('#study-query').fill('Kant freedom')
                page.locator('#study-query').press('Enter')
                self.assertGreater(page.locator('.study-card:visible').count(), 0)
                self.assertTrue(page.locator('.study-card:visible').evaluate_all('''cards => cards.every(card => {
                    const text = [...card.querySelectorAll('[data-study-text]')].map(node => node.textContent).join(' ').toLowerCase();
                    return text.includes('kant') && text.includes('freedom');
                })'''))
                page.reload()
                expect(page.locator('#study-query')).to_have_value('Kant freedom')
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 391)

    def test_linked_entries_and_collections_are_revealed_even_beyond_the_first_batch(self):
        catalog = json.loads((smoke.ROOT / 'study-guide.json').read_text())
        target = [entry for entry in catalog['entries'] if entry['type'] == 'question'][-1]
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html?' + urlencode({
                    'q': 'nonexistent', 'section': 'the-argument', 'type': 'synthesis'}) + '#' + quote(target['id'], safe=''))
                expect(page.locator('#' + target['id'])).to_be_visible()
                expect(page.locator('#' + target['id'])).to_be_focused()
                expect(page.locator('#study-query')).to_have_value('')
                expect(page.locator('#study-location-notice')).to_be_visible()
                page.reload()
                expect(page.locator('#' + target['id'])).to_be_visible()
                page.goto(self.urls[mode] + 'study-guide.html#study-outline')
                expect(page.locator('#study-type')).to_have_value('outline')
                expect(page.locator('#study-outline')).to_be_visible()
                self.assertTrue(page.locator('.study-card:visible').evaluate_all(
                    "cards => cards.every(card => card.dataset.studyType === 'outline')"))

    def test_original_answer_and_thesis_section_links_form_a_reading_route(self):
        catalog = json.loads((smoke.ROOT / 'study-guide.json').read_text())
        question = next(entry for entry in catalog['entries'] if entry['type'] == 'question' and entry['related'])
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html#' + quote(question['id'], safe=''))
                page.locator('#' + question['id']).get_by_role('link', name='Read generated answer').click()
                self.assertEqual(page.url, self.urls[mode] + question['answer'])
                self.assertEqual(page.locator(':target').count(), 1)
                page.goto(self.urls[mode] + smoke.READERS['thesis'])
                link = page.locator('.study-guide-link a').first
                destination = link.get_attribute('href')
                link.click()
                self.assertEqual(page.url, self.urls[mode] + destination)
                self.assertGreater(page.locator('.study-card:visible').count(), 0)
                page.locator('.study-card:visible .study-routes a').first.click()
                self.assertIn(smoke.READERS['thesis'] + '#', page.url)
                self.assertEqual(page.locator(':target').count(), 1)

    def test_every_material_remains_readable_without_javascript(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, javascript=False) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html')
                expect(page.locator('.study-card:visible')).to_have_count(592)
                expect(page.locator('[data-study-type="question"]:visible')).to_have_count(448)
                expect(page.locator('#study-filters')).to_be_hidden()
                expect(page.locator('#study-more')).to_be_hidden()
                self.assertEqual(page.locator('a').filter(has_text='Read generated answer').count(), 448)


if __name__ == '__main__':
    unittest.main()
