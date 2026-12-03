"""Durable personal question review, frozen practice queues and portable backups."""
import json
import unittest
from pathlib import Path
from playwright.sync_api import expect
import browser_smoke as smoke


CATALOG = json.loads((smoke.ROOT / 'study-guide.json').read_text())
QUESTIONS = [entry for entry in CATALOG['entries'] if entry['type'] == 'question']


def record(index, state, updated=1000, prompt=None):
    entry = QUESTIONS[index]
    return {'version': 1, 'questionId': entry['source'].split('#')[1],
            'prompt': entry['prompt'] if prompt is None else prompt,
            'state': state, 'updatedAt': updated}


def upload(page, records, version=1):
    payload = {'format': 'kissinger-study-progress', 'version': version, 'records': records}
    page.locator('#study-progress-file').set_input_files({
        'name': 'progress.json', 'mimeType': 'application/json',
        'buffer': json.dumps(payload, ensure_ascii=False).encode('utf-8'),
    })


class StudyProgressTests(unittest.TestCase):
    setUpClass = classmethod(smoke.BrowserRegressionTests.setUpClass.__func__)
    tearDownClass = classmethod(smoke.BrowserRegressionTests.tearDownClass.__func__)
    page = smoke.BrowserRegressionTests.page

    def test_review_counts_filters_and_finished_sets_keep_all_question_progress(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html')
                expect(page.locator('#study-progress-total')).to_have_text(
                    'All 448 questions: 0 understood · 0 review again · 448 unreviewed.')
                page.locator('#study-progress-filter').select_option('unreviewed')
                expect(page.locator('#study-type')).to_have_value('question')
                self.assertNotIn('unreviewed', page.url, 'Personal progress filters must stay out of shared URLs')
                page.locator('#study-practice-start').click()
                expect(page.locator('#study-practice-position')).to_contain_text('1 of 448')
                page.locator('button[data-review-state="understood"]').click()
                expect(page.locator('#study-practice-position')).to_contain_text('1 of 448')
                expect(page.locator('#study-practice-review-state')).to_have_text('Your assessment: Understood.')
                expect(page.locator('#study-practice-set-progress')).to_contain_text('1 understood')
                page.locator('#study-practice-next').click()
                page.locator('button[data-review-state="review"]').click()
                second = page.locator('#study-practice-prompt').text_content()
                page.reload()
                page.locator('#study-practice-resume').click()
                expect(page.locator('#study-practice-position')).to_contain_text('2 of 448')
                expect(page.locator('#study-practice-prompt')).to_have_text(second)
                expect(page.locator('button[data-review-state="review"]')).to_have_attribute('aria-pressed', 'true')
                page.locator('#study-practice-close').click()
                expect(page.locator('#study-progress-filter')).to_have_value('unreviewed')
                expect(page.locator('#study-status')).to_contain_text('446 matching materials')
                page.locator('#study-progress-filter').select_option('review')
                expect(page.locator('#study-status')).to_contain_text('1 matching materials')
                page.locator('#study-practice-start').click()
                expect(page.locator('#study-practice-position')).to_contain_text('1 of 1')
                page.locator('button[data-review-state="understood"]').click()
                page.locator('#study-practice-next').click()
                expect(page.locator('#study-saved')).to_be_hidden()
                expect(page.locator('#study-progress-total')).to_contain_text('2 understood · 0 review again · 446 unreviewed')
                page.locator('#study-progress-filter').select_option('understood')
                expect(page.locator('.study-card:visible')).to_have_count(2)
                page.locator('#study-practice-start').click()
                page.locator('button[data-review-state="unreviewed"]').click()
                page.locator('#study-practice-close').click()
                page.locator('#study-practice-forget').click()
                page.reload()
                expect(page.locator('#study-progress-total')).to_contain_text('1 understood · 0 review again · 447 unreviewed')
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 391)

    def test_card_entry_and_review_counts_cover_questions_beyond_pagination_and_across_sections(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html')
                upload(page, [record(447, 'review'), record(0, 'understood')])
                expect(page.locator('#study-progress-message')).to_contain_text('Imported 2 newer question records')
                page.locator('#study-progress-filter').select_option('review')
                expect(page.locator('.study-card:visible')).to_have_count(1)
                card = page.locator('#' + QUESTIONS[447]['id'])
                expect(card).to_be_visible()
                card.get_by_role('button', name='Practice from this question').click()
                expect(page.locator('#study-practice-prompt')).to_have_text(QUESTIONS[447]['prompt'])
                expect(page.locator('#study-practice-position')).to_contain_text('1 of 1')
                page.locator('#study-practice-close').click()
                page.locator('#study-progress-filter').select_option('unfinished')
                expect(page.locator('#study-status')).to_contain_text('447 matching materials')
                page.locator('#study-section').select_option('history-and-mans-experience-of-morality-kant')
                expected = sum('history-and-mans-experience-of-morality-kant' in entry['sections'] for entry in QUESTIONS)
                expect(page.locator('#study-progress-matching')).to_contain_text(str(expected) + ' questions')
                page.locator('#study-clear').click()
                expect(page.locator('#study-progress-filter')).to_have_value('all')
                expect(page.locator('#study-progress-total')).to_contain_text('1 understood · 1 review again · 446 unreviewed')

    def test_cross_tab_updates_keep_the_active_prompt_answer_and_unsaved_assessment(self):
        controlled = """window.denyProgress = false;
          const save = Storage.prototype.setItem;
          Storage.prototype.setItem = function(key, value) {
            if (window.denyProgress && key.startsWith('kissinger:study-progress:')) throw new DOMException('Blocked', 'QuotaExceededError');
            return save.call(this, key, value);
          };"""
        with self.page('root', init=controlled) as (page, context):
            url = self.urls['root'] + 'study-guide.html'
            page.goto(url)
            page.locator('#study-practice-start').click()
            page.locator('#study-practice-reveal').click()
            expect(page.locator('#study-practice-answer')).to_be_visible()
            answer = page.locator('#study-practice-answer-text').text_content()
            prompt = page.locator('#study-practice-prompt').text_content()
            other = context.new_page()
            other.goto(url)
            other.locator('#study-practice-start').click()
            other.locator('#study-practice-next').click()
            other.locator('button[data-review-state="understood"]').click()
            expect(page.locator('#study-practice-set-progress')).to_contain_text('1 understood')
            expect(page.locator('#study-practice-prompt')).to_have_text(prompt)
            self.assertEqual(page.locator('#study-practice-answer-text').text_content(), answer)
            other.locator('#study-practice-previous').click()
            other.locator('button[data-review-state="review"]').click()
            expect(page.locator('button[data-review-state="review"]')).to_have_attribute('aria-pressed', 'true')
            page.evaluate('window.denyProgress = true')
            page.locator('button[data-review-state="understood"]').click()
            expect(page.locator('#study-practice-progress-saving')).to_contain_text('only in this tab')
            other.locator('button[data-review-state="unreviewed"]').click()
            expect(page.locator('#study-practice-progress-retry')).to_have_text('Save my current choices')
            expect(page.locator('button[data-review-state="understood"]')).to_have_attribute('aria-pressed', 'true')
            expect(other.locator('button[data-review-state="unreviewed"]')).to_have_attribute('aria-pressed', 'true')
            self.assertEqual(page.locator('#study-practice-answer-text').text_content(), answer)
            page.evaluate('window.denyProgress = false')
            page.locator('#study-practice-progress-retry').click()
            expect(page.locator('#study-practice-progress-retry')).to_be_hidden()
            expect(other.locator('button[data-review-state="understood"]')).to_have_attribute('aria-pressed', 'true')
            expect(page.locator('#study-practice-answer')).to_be_visible()
            other.close()

    def test_portable_backups_merge_exact_prompts_and_invalid_files_leave_existing_progress(self):
        exported = None
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html')
                if exported is None:
                    page.locator('#study-practice-start').click()
                    page.locator('button[data-review-state="understood"]').click()
                    page.locator('#study-practice-close').click()
                else:
                    page.locator('#study-progress-file').set_input_files({
                        'name': 'progress.json', 'mimeType': 'application/json', 'buffer': exported})
                expect(page.locator('#study-progress-total')).to_contain_text('1 understood')
                with page.expect_download() as download:
                    page.locator('#study-progress-export').click()
                exported = Path(download.value.path()).read_bytes()
                saved = json.loads(exported)
                self.assertEqual(saved['format'], 'kissinger-study-progress')
                self.assertEqual(saved['records'][0]['prompt'], QUESTIONS[0]['prompt'])
                self.assertEqual(saved['records'][0]['state'], 'understood')
                upload(page, [record(0, 'review', 0), record(447, 'review', 5000)])
                expect(page.locator('#study-progress-message')).to_contain_text('Imported 1 newer question record; kept 1')
                expect(page.locator('#study-progress-total')).to_contain_text('1 understood · 1 review again')
                upload(page, [record(1, 'understood')], version=99)
                expect(page.locator('#study-progress-message')).to_contain_text('No progress was imported')
                expect(page.locator('#study-progress-total')).to_contain_text('1 understood · 1 review again')
                upload(page, [record(2, 'understood', prompt=QUESTIONS[2]['prompt'] + ' A changed edition.')])
                expect(page.locator('#study-progress-message')).to_contain_text('does not match the current prompts')
                expect(page.locator('#study-progress-total')).to_contain_text('1 understood · 1 review again')
                with page.expect_download() as download:
                    page.locator('#study-progress-export').click()
                complete = json.loads(Path(download.value.path()).read_text())
                self.assertEqual(len(complete['records']), 3, 'Unmatched question versions must remain in backups')

    def test_blocked_storage_keeps_progress_filtering_and_backup_usable_without_false_saved_message(self):
        blocked = "Object.defineProperty(window, 'localStorage', { get() { throw new Error('Unavailable'); } });"
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, init=blocked) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html')
                expect(page.locator('#study-progress-message')).to_contain_text('Browser storage is unavailable')
                page.locator('#study-practice-start').click()
                page.locator('button[data-review-state="review"]').click()
                expect(page.locator('#study-practice-progress-saving')).to_contain_text('only in this tab')
                expect(page.locator('#study-practice-progress-saving')).not_to_contain_text('are saved on this device')
                page.locator('#study-practice-close').click()
                page.locator('#study-progress-filter').select_option('review')
                expect(page.locator('.study-card:visible')).to_have_count(1)
                with page.expect_download() as download:
                    page.locator('#study-progress-export').click()
                saved = json.loads(Path(download.value.path()).read_text())
                self.assertEqual(len(saved['records']), 1)
                self.assertEqual(saved['records'][0]['state'], 'review')
                page.locator('#study-progress-retry').click()
                expect(page.locator('#study-progress-message')).to_contain_text('only in this tab')


if __name__ == '__main__':
    unittest.main()
