"""Study guide navigation, filters, original destinations, and static fallback."""
import json
import re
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
                expect(page.locator(':target')).to_have_count(1)
                page.goto(self.urls[mode] + smoke.READERS['thesis'])
                link = page.locator('.study-guide-link a').first
                destination = link.get_attribute('href')
                link.click()
                self.assertEqual(page.url, self.urls[mode] + destination)
                expect(page.locator('.study-card:visible').first).to_be_visible()
                page.locator('.study-card:visible .study-routes a').first.click()
                self.assertIn(smoke.READERS['thesis'] + '#', page.url)
                expect(page.locator(':target')).to_have_count(1)

    def test_every_material_remains_readable_without_javascript(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, javascript=False) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html')
                expect(page.locator('.study-card:visible')).to_have_count(592)
                expect(page.locator('[data-study-type="question"]:visible')).to_have_count(448)
                expect(page.locator('#study-filters')).to_be_hidden()
                expect(page.locator('#study-more')).to_be_hidden()
                self.assertEqual(page.locator('a').filter(has_text='Read generated answer').count(), 448)

    def test_practice_uses_every_matching_question_and_preserves_complete_existing_answers(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html')
                page.locator('#study-more').click()
                page.locator('#study-practice-start').click()
                expect(page.locator('#study-practice-position')).to_contain_text('1 of 448')
                expect(page.locator('#study-practice-title')).to_be_focused()
                expect(page.locator('#study-results')).to_be_hidden()
                page.locator('#study-practice-reveal').click()
                expect(page.locator('#study-practice-answer')).to_be_visible()
                expect(page.locator('#study-practice-answer-title')).to_be_focused()
                self.assertGreater(len(page.locator('#study-practice-answer-text').inner_text()), 1500)
                expect(page.locator('#study-practice-answer-text [id], #study-practice-answer-text script')).to_have_count(0)
                page.locator('#study-practice-next').click()
                expect(page.locator('#study-practice-position')).to_contain_text('2 of 448')
                expect(page.locator('#study-practice-answer')).to_be_hidden()
                page.locator('#study-practice-previous').click()
                expect(page.locator('#study-practice-position')).to_contain_text('1 of 448')
                page.locator('#study-practice-close').click()
                expect(page.locator('#study-practice-start')).to_be_focused()
                expect(page.locator('.study-card:visible')).to_have_count(60)
                page.locator('#study-section').select_option('unassigned')
                page.locator('#study-type').select_option('question')
                page.locator('#study-practice-start').click()
                expect(page.locator('#study-practice-position')).to_contain_text('1 of 274')
                expect(page.locator('#study-practice-routes')).to_contain_text('No topical thesis route supplied')
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 391)

    def test_resume_returns_to_exact_filtered_question_after_following_a_source(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, context):
                url = self.urls[mode] + 'study-guide.html'
                page.goto(url + '?section=unassigned&type=question')
                page.locator('#study-practice-start').click()
                page.locator('#study-practice-next').click()
                prompt = page.locator('#study-practice-prompt').text_content()
                page.get_by_role('link', name='Read question in context').click()
                expect(page.locator(':target')).to_be_visible()
                other = context.new_page()
                other.goto(url + '#study-outline')
                # Incoming links still reveal their destination until Resume is chosen.
                expect(other.locator('#study-type')).to_have_value('outline')
                expect(other.locator('#study-saved-place')).to_contain_text('2 of 274')
                other.locator('#study-practice-resume').click()
                expect(other.locator('#study-practice-prompt')).to_have_text(prompt)
                expect(other.locator('#study-practice-position')).to_contain_text('2 of 274')
                expect(other.locator('#study-practice-title')).to_be_focused()
                expect(other.locator('#study-practice-answer')).to_be_hidden()
                other.reload()
                expect(other.locator('#study-section')).to_have_value('unassigned')
                expect(other.locator('#study-type')).to_have_value('question')
                other.locator('#study-practice-forget').click()
                other.reload()
                expect(other.locator('#study-saved')).to_be_hidden()

    def test_completion_clears_place_and_changed_question_is_never_resumed(self):
        catalog = json.loads((smoke.ROOT / 'study-guide.json').read_text())
        one = next(entry for entry in catalog['entries'] if entry['type'] == 'question')
        with self.page('root') as (page, _):
            page.goto(self.urls['root'] + 'study-guide.html')
            # Use an exact question title/prompt subset that identifies one card.
            page.locator('#study-query').fill(one['prompt'][:190])
            page.locator('#study-query').press('Enter')
            page.locator('#study-practice-start').click()
            expect(page.locator('#study-practice-position')).to_contain_text('1 of 1')
            page.locator('#study-practice-next').click()
            expect(page.locator('#study-location-notice')).to_contain_text('Finished this set')
            page.reload()
            expect(page.locator('#study-saved')).to_be_hidden()
            page.locator('#study-practice-start').click()
            page.evaluate("""() => {
                const key = Object.keys(localStorage).find(k => k.includes('study-practice'));
                const record = JSON.parse(localStorage[key]);
                record.prompt = 'A question from a previous edition';
                localStorage[key] = JSON.stringify(record);
            }""")
            page.reload()
            expect(page.locator('#study-saved-place')).to_contain_text('unavailable in this edition')
            expect(page.locator('#study-practice-resume')).to_be_hidden()
            page.locator('#study-practice-forget').click()
            expect(page.locator('#study-saved')).to_be_hidden()

    def test_practice_remains_usable_with_blocked_storage(self):
        with self.page('root', init="""Object.defineProperty(window, 'localStorage', {
            get() { throw new DOMException('Unavailable', 'SecurityError'); }
        });""") as (page, _):
            page.goto(self.urls['root'] + 'study-guide.html')
            page.locator('#study-practice-start').click()
            page.locator('#study-practice-next').click()
            expect(page.locator('#study-practice-saving')).to_contain_text('this tab only')
            page.locator('#study-practice-close').click()
            page.locator('#study-practice-resume').click()
            expect(page.locator('#study-practice-position')).to_contain_text('2 of 448')
            page.reload()
            expect(page.locator('#study-saved')).to_be_hidden()

    def test_practice_retries_unavailable_and_mismatched_summaries_and_discards_late_answers(self):
        summary = (smoke.ROOT / smoke.READERS['summary']).read_text()
        catalog = json.loads((smoke.ROOT / 'study-guide.json').read_text())
        first = next(entry for entry in catalog['entries'] if entry['type'] == 'question')
        stale = summary.replace(first['prompt'], 'An unrelated question from a different edition.')
        self.assertNotEqual(summary, stale)
        # The fixture must intercept every attempt, including the first failed request.
        with self.page('root', service_workers='block') as (page, _):
            attempts, pending = [], []

            def response(route):
                attempts.append(True)
                if len(attempts) == 1:
                    route.abort()
                elif len(attempts) == 2:
                    route.fulfill(status=200, content_type='text/html', body=stale)
                else:
                    pending.append(route)

            page.route('**/' + smoke.READERS['summary'], response)
            page.goto(self.urls['root'] + 'study-guide.html')
            page.locator('#study-practice-start').click()
            page.locator('#study-practice-reveal').click()
            expect(page.locator('#study-practice-status')).to_contain_text('unavailable')
            page.locator('#study-practice-reveal').click()
            expect(page.locator('#study-practice-status')).to_contain_text('does not match this question')
            expect(page.locator('#study-practice-answer')).to_be_hidden()
            page.locator('#study-practice-reveal').click()
            page.locator('#study-practice-next').click()
            expect(page.locator('#study-practice-position')).to_contain_text('2 of 448')
            self.assertEqual(len(pending), 1)
            pending[0].fulfill(status=200, content_type='text/html', body=summary)
            page.wait_for_function("document.querySelector('#study-practice-status').textContent === ''")
            expect(page.locator('#study-practice-answer')).to_be_hidden()
            page.locator('#study-practice-reveal').click()
            expect(page.locator('#study-practice-answer')).to_be_visible()
            self.assertEqual(len(attempts), 3)
            page.locator('#study-practice-next').click()
            page.evaluate("document.querySelector('#study-practice-reveal').click(); document.querySelector('#study-practice-close').click()")
            expect(page.locator('#study-practice')).to_be_hidden()
            expect(page.locator('#study-practice-answer-text')).to_be_empty()
            page.locator('#study-practice-start').click()
            page.evaluate("""document.querySelector('#study-practice-reveal').click();
                const section = document.querySelector('#study-section'); section.value = 'unassigned';
                section.dispatchEvent(new Event('change'));""")
            expect(page.locator('#study-practice')).to_be_hidden()
            expect(page.locator('#study-practice-answer-text')).to_be_empty()


    def test_practice_times_out_stalled_summary_and_retries_the_same_question(self):
        summary = (smoke.ROOT / smoke.READERS['summary']).read_text()
        faster_deadline = """const originalTimeout = window.setTimeout;
          window.setTimeout = (callback, delay, ...args) => originalTimeout(callback, delay === 15000 ? 200 : delay, ...args);"""
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, init=faster_deadline, service_workers='block') as (page, _):
                attempts = []

                def response(route):
                    attempts.append(route)
                    if len(attempts) > 1:
                        route.fulfill(status=200, content_type='text/html', body=summary)

                page.route('**/' + smoke.READERS['summary'], response)
                page.goto(self.urls[mode] + 'study-guide.html')
                page.locator('#study-practice-start').click()
                page.locator('#study-practice-reveal').click()
                expect(page.locator('#study-practice-status')).to_contain_text('timed out')
                expect(page.locator('#study-practice-reveal')).to_be_enabled()
                expect(page.locator('#study-practice-answer')).to_be_hidden()
                expect(page.locator('#study-practice-position')).to_contain_text('1 of 448')
                page.locator('#study-practice-reveal').click()
                expect(page.locator('#study-practice-answer')).to_be_visible()
                self.assertEqual(len(attempts), 2)

    def test_practice_refreshes_cached_answers_when_its_offline_edition_changes(self):
        summary = (smoke.ROOT / smoke.READERS['summary']).read_text()
        catalog = json.loads((smoke.ROOT / 'study-guide.json').read_text())
        first = next(entry for entry in catalog['entries'] if entry['type'] == 'question')
        answer_id = first['answer'].split('#')[1]
        marker = 'Answer text from the replacement offline edition.'
        revised, changed = re.subn(r'(<h[1-6]\b[^>]*\bid="' + re.escape(answer_id) + r'"[^>]*>.*?</h[1-6]>)',
                                  lambda match: match[0] + '<p>' + marker + '</p>', summary, count=1, flags=re.S)
        self.assertEqual(changed, 1)
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, service_workers='block') as (page, _):
                attempts = []

                def response(route):
                    attempts.append(route)
                    route.fulfill(status=200, content_type='text/html', body=summary if len(attempts) == 1 else revised)

                page.route('**/' + smoke.READERS['summary'], response)
                page.goto(self.urls[mode] + 'study-guide.html')
                page.locator('#study-practice-start').click()
                page.locator('#study-practice-reveal').click()
                expect(page.locator('#study-practice-answer')).to_be_visible()
                expect(page.locator('#study-practice-answer-text')).not_to_contain_text(marker)
                saved = page.evaluate("localStorage.getItem('kissinger:study-practice:v1:' + location.pathname)")
                page.evaluate("""dispatchEvent(new CustomEvent('offline-edition-change', {
                  detail: { scope: new URL('../unrelated/', document.baseURI).href }
                }))""")
                expect(page.locator('#study-practice-answer')).to_be_visible()
                page.evaluate("""dispatchEvent(new CustomEvent('offline-edition-change', {
                  detail: { scope: new URL('./', document.baseURI).href }
                }))""")
                expect(page.locator('#study-practice-answer')).to_be_hidden()
                expect(page.locator('#study-practice-answer-text')).to_be_empty()
                expect(page.locator('#study-practice-status')).to_contain_text('offline edition changed')
                expect(page.locator('#study-practice-reveal')).to_be_enabled()
                self.assertEqual(page.evaluate("localStorage.getItem('kissinger:study-practice:v1:' + location.pathname)"), saved)
                page.locator('#study-practice-reveal').click()
                expect(page.locator('#study-practice-answer-text')).to_contain_text(marker)
                page.locator('#study-practice-next').click()
                page.locator('#study-practice-reveal').click()
                expect(page.locator('#study-practice-answer')).to_be_visible()
                self.assertEqual(len(attempts), 2, 'The refreshed summary remains available to the next question')


if __name__ == '__main__':
    unittest.main()
