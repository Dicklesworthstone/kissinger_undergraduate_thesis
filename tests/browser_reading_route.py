"""The author's explicit selections, preserving reader tools and session notes."""
import json
from pathlib import Path
import unittest
from urllib.parse import parse_qs, urlencode, urlsplit
from playwright.sync_api import expect
import browser_smoke as smoke


class AuthorReadingRouteTests(unittest.TestCase):
    setUpClass = classmethod(smoke.BrowserRegressionTests.setUpClass.__func__)
    tearDownClass = classmethod(smoke.BrowserRegressionTests.tearDownClass.__func__)
    page = smoke.BrowserRegressionTests.page

    def test_start_next_previous_and_history_keep_the_authors_order(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + smoke.READERS['thesis'] + '#introductory-note')
                page.locator('.reading-route-start [data-reading-route-go]').click()
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 1 of 11')
                self.assertEqual(urlsplit(page.url).fragment, 'the-argument')
                expect(page.locator('#the-argument')).to_be_focused()
                expect(page.locator('[data-reading-route-direction="next"]')).to_contain_text('Spengler (History-as-Intuition)')
                page.locator('[data-reading-route-direction="next"]').click()
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 2 of 11')
                page.locator('[data-reading-route-direction="next"]').click()
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 3 of 11')
                self.assertEqual(urlsplit(page.url).fragment, 'metaphysics')
                expect(page.locator('#metaphysics')).to_be_focused()
                page.locator('[data-reading-route-direction="previous"]').click()
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 2 of 11')
                page.go_back()
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 3 of 11')
                page.go_forward()
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 2 of 11')
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 391)

    def test_detours_keep_the_selected_step_and_next_clears_quote_identity_while_preserving_find(self):
        params = {'route': 'honors', 'step': 'metaphysics-2', 'q': 'Kant', 'mode': 'all', 'scope': 'text', 'quote': 'old-quotation'}
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + smoke.READERS['thesis'] + '?' + urlencode(params) + '#fn1')
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 6 of 11')
                expect(page.locator('#readerFindStatus')).to_contain_text('Kant')
                page.locator('.reading-route-header').click()
                self.assertEqual(urlsplit(page.url).fragment, 'metaphysics-2')
                expect(page.locator('#metaphysics-2')).to_be_focused()
                expect(page.locator('#metaphysics-2')).not_to_have_css('box-shadow', 'none')
                expect(page.locator('#fn1')).to_have_css('box-shadow', 'none')
                self.assertNotIn('quote', parse_qs(urlsplit(page.url).query))
                page.locator('#readerSearchToggle').click()
                page.locator('#readerSearchInput').fill('freedom')
                page.locator('#readerSearchInput').press('Enter')
                page.keyboard.press('Escape')
                page.locator('[data-reading-route-direction="next"]').click()
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 7 of 11')
                query = parse_qs(urlsplit(page.url).query)
                self.assertEqual(query['q'], ['freedom'])
                self.assertEqual(query['mode'], ['all'])
                self.assertEqual(query['scope'], ['text'])
                self.assertNotIn('quote', query)
                expect(page.locator('#readerFindStatus')).to_contain_text('freedom')
                anchor = urlsplit(page.url).fragment
                self.assertTrue(anchor.startswith('p-'))
                expect(page.locator('#' + anchor)).to_be_focused()

    def test_read_marks_survive_return_visits_and_sync_across_tabs(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, context):
                url = self.urls[mode] + smoke.READERS['thesis']
                page.goto(url + '?route=honors&step=the-argument#fn1')
                expect(page.locator(':target')).to_have_attribute('id', 'fn1')
                count = page.locator('.reading-route-progress [role=status]')
                expect(count).to_have_text('0 of 11 selections marked as read.')
                page.get_by_role('button', name='Mark selection as read', exact=True).click()
                expect(count).to_have_text('1 of 11 selections marked as read.')
                second = context.new_page()
                second.goto(url)
                resume = second.get_by_role('link', name='Resume reading route:', exact=False)
                expect(resume).to_contain_text('Spengler (History-as-Intuition)')
                resume.click()
                second.get_by_role('button', name='Mark selection as read', exact=True).click()
                expect(count).to_have_text('2 of 11 selections marked as read.')
                page.get_by_role('button', name='Mark selection as unread', exact=True).click()
                expect(second.locator('.reading-route-progress [role=status]')).to_have_text('1 of 11 selections marked as read.')
                second.close()
                page.goto(url + '#introductory-note')
                expect(page.locator(':target')).to_have_attribute('id', 'introductory-note')
                expect(page.locator('#reading-route-controls')).to_have_count(0)
                page.get_by_role('link', name='Resume reading route:', exact=False).click()
                self.assertEqual(urlsplit(page.url).fragment, 'metaphysics')
                expect(page.locator('#metaphysics')).to_be_focused()
                expect(count).to_have_text('1 of 11 selections marked as read.')
                page.locator('#reading-route-list summary').click()
                expect(page.locator('[data-reading-route-step="history-as-intuition-spengler"] .reading-route-mark')).to_be_visible()
                expect(page.locator('[data-reading-route-step="the-argument"] .reading-route-mark')).to_be_hidden()

    def test_failed_writes_preserve_previously_saved_marks(self):
        with self.page('root') as (page, _):
            url = self.urls['root'] + smoke.READERS['thesis']
            page.goto(url + '?route=honors&step=the-argument#the-argument')
            page.get_by_role('button', name='Mark selection as read', exact=True).click()
            page.evaluate("() => { Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); }; }")
            page.locator('[data-reading-route-direction="next"]').click()
            page.get_by_role('button', name='Mark selection as read', exact=True).click()
            expect(page.locator('.reading-route-progress [role=status]')).to_have_text(
                '2 of 11 selections marked as read. Progress is available for this visit only.')
            page.reload()
            expect(page.locator('.reading-route-progress [role=status]')).to_have_text('1 of 11 selections marked as read.')
            expect(page.get_by_role('button', name='Mark selection as read', exact=True)).to_be_visible()

    def test_marks_stay_available_for_the_visit_when_storage_is_blocked(self):
        denied = "Object.defineProperty(window, 'localStorage', {get() { throw Error('blocked'); }});"
        with self.page('root', init=denied) as (page, _):
            page.goto(self.urls['root'] + smoke.READERS['thesis'] + '?route=honors&step=the-argument#the-argument')
            page.get_by_role('button', name='Mark selection as read', exact=True).click()
            page.locator('[data-reading-route-direction="next"]').click()
            expect(page.locator('.reading-route-progress [role=status]')).to_have_text(
                '1 of 11 selections marked as read. Progress is available for this visit only.')
            page.locator('[data-reading-route-direction="previous"]').click()
            expect(page.get_by_role('button', name='Mark selection as unread')).to_be_visible()

    def test_last_destination_finishes_without_hiding_text_and_static_links_work_without_scripts(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + smoke.READERS['thesis'] + '?' + urlencode({
                    'route': 'honors', 'step': 'the-sense-of-responsibility'}) + '#the-sense-of-responsibility')
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 11 of 11')
                expect(page.locator('[data-reading-route-direction="next"]')).to_have_count(0)
                page.get_by_role('link', name='Finish reading route', exact=True).click()
                expect(page.locator('#reading-route-controls')).to_have_count(0)
                self.assertNotIn('route', parse_qs(urlsplit(page.url).query))
                expect(page.locator('#the-argument')).to_be_attached()
                expect(page.locator('#the-sense-of-responsibility')).to_be_attached()
            with self.subTest(mode=mode), self.page(mode, javascript=False) as (page, _):
                page.goto(self.urls[mode] + smoke.READERS['thesis'])
                page.locator('#reading-route-list summary').click()
                expect(page.locator('[data-reading-route-step]')).to_have_count(11)
                page.locator('[data-reading-route-step="metaphysics-2"]').click()
                expect(page.locator(':target')).to_have_attribute('id', 'metaphysics-2')

    def test_route_moves_history_and_exit_keep_session_only_notes_and_hidden_drafts(self):
        denied = "Object.defineProperty(window, 'localStorage', {get() { throw Error('blocked'); }});"
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, init=denied) as (page, _):
                page.goto(self.urls[mode] + smoke.READERS['thesis'] + '#the-argument')
                page.evaluate('window.readingRouteSession = "same document"')
                page.locator('#readerBookmarksToggle').click()
                page.locator('#readerBookmarkName').fill('Route session note')
                page.locator('#readerBookmarkNote').fill('Saved while storage is unavailable')
                page.locator('#readerBookmarkSave').click()
                expect(page.locator('#readerBookmarksDialog > .reader-dialog-body > [role=status]')).to_contain_text('Saved for this visit')
                page.locator('#readerBookmarkNote').fill('Unsaved route draft')
                page.keyboard.press('Escape')
                page.locator('#author-reading-route > p [data-reading-route-go]').click()
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 1 of 11')
                page.locator('[data-reading-route-direction="next"]').click()
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 2 of 11')
                self.assertEqual(page.evaluate('window.readingRouteSession'), 'same document')
                page.locator('#readerBookmarksToggle').click()
                page.locator('#readerBookmarkName').fill('Spengler route step')
                page.locator('#readerBookmarkNote').fill('Saved at the selected destination')
                page.locator('#readerBookmarkSave').click()
                with page.expect_download() as downloaded:
                    page.get_by_role('button', name='Export backup', exact=True).click()
                records = json.loads(Path(downloaded.value.path()).read_text())['bookmarks']
                self.assertEqual({record['anchor'] for record in records}, {'the-argument', 'history-as-intuition-spengler'})
                self.assertEqual(next(record for record in records if record['anchor'] == 'the-argument')['note'], 'Saved while storage is unavailable')
                page.get_by_role('button', name='Edit bookmark: Route session note', exact=True).click()
                expect(page.locator('#readerBookmarkNote')).to_have_value('Unsaved route draft')
                page.keyboard.press('Escape')
                page.locator('[data-reading-route-direction="previous"]').click()
                page.locator('[data-reading-route-exit]').click()
                expect(page.locator('#reading-route-controls')).to_have_count(0)
                self.assertEqual(page.evaluate('window.readingRouteSession'), 'same document')
                page.go_back()
                expect(page.locator('#reading-route-status')).to_contain_text('Selected reading step 1 of 11')
                page.go_forward()
                expect(page.locator('#reading-route-controls')).to_have_count(0)
                page.locator('#readerBookmarksToggle').click()
                expect(page.locator('#readerBookmarkNote')).to_have_value('Unsaved route draft')
                expect(page.locator('.reader-bookmarks > li')).to_have_count(2)


if __name__ == '__main__':
    unittest.main()
