"""Private written responses: real practice, recovery, portability and conflicts.

Uses the publication's existing Chromium fixture for both root and docs builds.
"""
import json
import unittest
from pathlib import Path
from playwright.sync_api import expect
import browser_smoke as smoke


CATALOG = json.loads((smoke.ROOT / 'study-guide.json').read_text())
QUESTIONS = [entry for entry in CATALOG['entries'] if entry['type'] == 'question']
CANONICAL = 'https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/'
CONTROLLED_STORAGE = """window.denyResponses = false;
  const save = Storage.prototype.setItem;
  Storage.prototype.setItem = function(key, value) {
    if (window.denyResponses && key.startsWith('kissinger:study-responses:'))
      throw new DOMException('Blocked', 'QuotaExceededError');
    return save.call(this, key, value);
  };"""


def record(index, response, updated=1000, prompt=None):
    entry = QUESTIONS[index]
    return {'version': 1, 'questionId': entry['source'].split('#')[1],
            'answerId': entry['answer'].split('#')[1], 'title': entry['title'],
            'prompt': entry['prompt'] if prompt is None else prompt,
            'source': entry['source'], 'answer': entry['answer'],
            'response': response, 'updatedAt': updated}


def upload(page, records, version=1):
    payload = {'format': 'kissinger-study-responses', 'version': version, 'records': records}
    page.locator('#study-responses-file').set_input_files({
        'name': 'responses.json', 'mimeType': 'application/json',
        'buffer': json.dumps(payload, ensure_ascii=False).encode('utf-8'),
    })


def download(page, selector):
    with page.expect_download() as result:
        page.locator(selector).click()
    return Path(result.value.path()).read_text()


def write_saved(page, text):
    page.locator('#study-response-text').fill(text)
    expect(page.locator('#study-response-status')).to_have_text('Response saved on this device.')


def open_written(page, index):
    library = page.locator('.study-responses-library')
    if library.get_attribute('open') is None:
        library.locator('summary').click()
    page.locator('#study-responses-list').get_by_role(
        'button', name='Open ' + QUESTIONS[index]['title'], exact=True).click()


class StudyResponseTests(unittest.TestCase):
    setUpClass = classmethod(smoke.BrowserRegressionTests.setUpClass.__func__)
    tearDownClass = classmethod(smoke.BrowserRegressionTests.tearDownClass.__func__)
    page = smoke.BrowserRegressionTests.page

    def test_write_before_reveal_navigate_reload_and_reopen_across_filters(self):
        writing = 'My own interpretation of freedom.\n\nA second paragraph — 雪.'
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html')
                expect(page.locator('#study-responses-count')).to_have_text('0 written responses')
                page.locator('#study-practice-start').click()
                expect(page.locator('#study-response-text')).to_be_visible()
                expect(page.locator('#study-practice-answer')).to_be_hidden()
                self.assertTrue(page.locator('#study-response-text').evaluate(
                    "node => Boolean(node.compareDocumentPosition(document.querySelector('#study-practice-reveal')) & Node.DOCUMENT_POSITION_FOLLOWING)"))
                page.locator('#study-response-text').fill(writing)
                # Navigation must flush immediately, without waiting for autosave.
                page.locator('#study-practice-next').click()
                expect(page.locator('#study-response-text')).to_have_value('')
                page.locator('#study-response-text').fill('My response to the second question.')
                page.locator('#study-practice-previous').click()
                expect(page.locator('#study-response-text')).to_have_value(writing)
                page.locator('#study-practice-reveal').click()
                expect(page.locator('#study-practice-answer')).to_be_visible()
                expect(page.locator('#study-response-text')).to_have_value(writing)
                page.locator('button[data-review-state="understood"]').click()
                page.locator('#study-practice-close').click()
                expect(page.locator('#study-responses-count')).to_have_text('2 written responses')
                expect(page.locator('#study-progress-total')).to_contain_text('1 understood')
                page.locator('#study-query').fill('no-matching-question-zzzz')
                page.locator('#study-filters').get_by_role('button', name='Find materials').click()
                expect(page.locator('#study-empty')).to_be_visible()
                open_written(page, 0)
                expect(page.locator('#study-response-text')).to_have_value(writing)
                expect(page.locator('#study-practice-position')).to_contain_text('1 of 1')
                self.assertNotIn('no-matching-question-zzzz', page.url)
                self.assertNotIn('interpretation', page.url)
                page.reload()
                page.locator('#study-practice-resume').click()
                expect(page.locator('#study-response-text')).to_have_value(writing)
                expect(page.locator('#study-practice-review-state')).to_have_text('Your assessment: Understood.')
                page.emulate_media(media='print')
                expect(page.locator('#study-response-print')).to_be_visible()
                expect(page.locator('#study-response-print')).to_have_text(writing)
                page.emulate_media(media='screen')
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 391)

    def test_failed_writes_keep_multiple_drafts_exportable_and_retryable(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, init=CONTROLLED_STORAGE) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html')
                page.evaluate('window.denyResponses = true')
                page.locator('#study-practice-start').click()
                page.locator('#study-response-text').fill('First response held only in this tab.')
                page.locator('#study-practice-next').click()
                page.locator('#study-response-text').fill('Second response held only in this tab.')
                page.locator('#study-practice-previous').click()
                expect(page.locator('#study-response-text')).to_have_value('First response held only in this tab.')
                expect(page.locator('#study-response-status')).to_contain_text('only in this tab')
                expect(page.locator('#study-response-status')).not_to_contain_text('Response saved')
                exported = json.loads(download(page, '#study-response-backup'))
                self.assertEqual(len(exported['records']), 2)
                self.assertEqual({item['response'] for item in exported['records']}, {
                    'First response held only in this tab.', 'Second response held only in this tab.'})
                prose = download(page, '#study-response-markdown')
                self.assertIn(QUESTIONS[0]['prompt'], prose)
                self.assertIn('Second response held only in this tab.', prose)
                self.assertIn(CANONICAL + QUESTIONS[0]['source'], prose)
                self.assertIn(CANONICAL + QUESTIONS[0]['answer'], prose)
                page.evaluate('window.denyResponses = false')
                page.locator('#study-responses-retry').click()
                expect(page.locator('#study-responses-count')).to_have_text('2 written responses')
                expect(page.locator('#study-response-status')).to_have_text('Response saved on this device.')
                page.reload()
                page.locator('#study-practice-resume').click()
                expect(page.locator('#study-response-text')).to_have_value('First response held only in this tab.')

    def test_same_question_in_two_tabs_requires_an_explicit_choice(self):
        with self.page('root', init=CONTROLLED_STORAGE) as (page, context):
            url = self.urls['root'] + 'study-guide.html'
            page.goto(url)
            page.locator('#study-practice-start').click()
            write_saved(page, 'Original response.')
            other = context.new_page()
            other.goto(url)
            other.locator('#study-practice-start').click()
            expect(other.locator('#study-response-text')).to_have_value('Original response.')
            page.evaluate('window.denyResponses = true')
            page.locator('#study-response-text').fill('My unfinished argument.')
            expect(page.locator('#study-response-status')).to_contain_text('only in this tab')
            write_saved(other, 'Different argument from the other tab.')
            expect(page.locator('#study-response-conflict')).to_be_visible()
            expect(page.locator('#study-response-saved-text')).to_have_text('Different argument from the other tab.')
            expect(page.locator('#study-response-text')).to_have_value('My unfinished argument.')
            page.evaluate('window.denyResponses = false')
            page.locator('#study-responses-retry').click()
            expect(page.locator('#study-response-conflict')).to_be_visible()
            expect(other.locator('#study-response-text')).to_have_value('Different argument from the other tab.')
            page.locator('#study-response-keep-mine').click()
            expect(page.locator('#study-response-conflict')).to_be_hidden()
            # The other tab also keeps its own last written version available
            # until the reader deliberately adopts the newer saved response.
            expect(other.locator('#study-response-conflict')).to_be_visible()
            other.locator('#study-response-use-saved').click()
            expect(other.locator('#study-response-text')).to_have_value('My unfinished argument.')
            page.evaluate('window.denyResponses = true')
            page.locator('#study-response-text').fill('A second local draft.')
            expect(page.locator('#study-response-status')).to_contain_text('only in this tab')
            write_saved(other, 'The saved version I choose to adopt.')
            expect(page.locator('#study-response-conflict')).to_be_visible()
            page.locator('#study-response-use-saved').click()
            expect(page.locator('#study-response-text')).to_have_value('The saved version I choose to adopt.')
            expect(page.locator('#study-response-conflict')).to_be_hidden()
            expect(page.locator('#study-responses-retry')).to_be_hidden()
            other.close()

    def test_backup_moves_between_build_roots_and_preserves_changed_question_wording(self):
        exported = None
        original_prompt = QUESTIONS[0]['prompt'] + ' Earlier question wording.'
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + 'study-guide.html')
                if exported is None:
                    upload(page, [record(0, 'A current response.'),
                                  record(0, 'My response to earlier wording.', prompt=original_prompt),
                                  record(447, 'My final question response.')])
                else:
                    page.locator('#study-responses-file').set_input_files({
                        'name': 'responses.json', 'mimeType': 'application/json', 'buffer': exported.encode()})
                expect(page.locator('#study-responses-count')).to_have_text('3 written responses')
                expect(page.locator('#study-responses-message')).to_contain_text('1 response belongs to older or removed questions')
                open_written(page, 0)
                expect(page.locator('#study-response-text')).to_have_value('A current response.')
                if exported is None:
                    exported = download(page, '#study-response-backup')
                upload(page, [record(0, 'An older response that must not replace it.', updated=0),
                              record(1, 'A newly imported response.')])
                expect(page.locator('#study-responses-message')).to_contain_text('Imported 1 newer response versions; kept 1')
                expect(page.locator('#study-response-text')).to_have_value('A current response.')
                upload(page, [record(2, 'Invalid file contents.')], version=99)
                expect(page.locator('#study-responses-message')).to_contain_text('No responses were imported')
                expect(page.locator('#study-responses-count')).to_have_text('4 written responses')
                prose = download(page, '#study-response-markdown')
                self.assertIn('Saved question wording is no longer', prose)
                self.assertIn('My response to earlier wording.', prose)
                complete = download(page, '#study-response-backup')
                self.assertEqual(len(json.loads(complete)['records']), 4)

    def test_import_keeps_a_draft_while_the_file_is_read_and_questions_change(self):
        with self.page('root', init=CONTROLLED_STORAGE) as (page, _):
            page.goto(self.urls['root'] + 'study-guide.html')
            page.locator('#study-practice-start').click()
            page.evaluate('window.denyResponses = true')
            page.locator('#study-response-text').fill('My active draft.')
            expect(page.locator('#study-response-status')).to_contain_text('only in this tab')
            page.evaluate("""() => {
              window.denyResponses = false;
              const read = File.prototype.text;
              File.prototype.text = function() {
                return read.call(this).then(text => new Promise(resolve => {
                  window.releaseResponseImport = () => resolve(text);
                }));
              };
            }""")
            upload(page, [record(0, 'A newer imported response.', updated=4_000_000_000_000),
                          record(447, 'Writing from the backup.')])
            page.wait_for_function("typeof window.releaseResponseImport === 'function'")
            page.locator('#study-response-text').fill('My active draft continued during import.')
            page.locator('#study-practice-next').click()
            page.evaluate('window.releaseResponseImport()')
            expect(page.locator('#study-responses-message')).to_contain_text('Imported 1 newer response versions; kept 1')
            page.locator('#study-practice-previous').click()
            expect(page.locator('#study-response-text')).to_have_value('My active draft continued during import.')
            expect(page.locator('#study-response-status')).to_have_text('Response saved on this device.')
            saved = json.loads(download(page, '#study-response-backup'))
            self.assertEqual(next(item['response'] for item in saved['records']
                                  if item['questionId'] == QUESTIONS[0]['source'].split('#')[1]),
                             'My active draft continued during import.')

    def test_unavailable_storage_and_oversized_writing_remain_recoverable(self):
        blocked = "Object.defineProperty(window, 'localStorage', { get() { throw Error('Unavailable'); } });"
        with self.page('root', init=blocked) as (page, _):
            page.goto(self.urls['root'] + 'study-guide.html')
            expect(page.locator('#study-responses-message')).to_contain_text('Browser storage is unavailable')
            page.locator('#study-practice-start').click()
            page.locator('#study-response-text').fill('Writing without browser storage.')
            page.locator('#study-practice-next').click()
            page.locator('#study-practice-previous').click()
            expect(page.locator('#study-response-text')).to_have_value('Writing without browser storage.')
            saved = json.loads(download(page, '#study-response-backup'))
            self.assertEqual(saved['records'][0]['response'], 'Writing without browser storage.')

        with self.page('docs') as (page, _):
            page.goto(self.urls['docs'] + 'study-guide.html')
            page.locator('#study-practice-start').click()
            complete = 'Long private draft ' + ('x' * 20000) + '\n<script>literal writing</script>'
            page.locator('#study-response-text').fill(complete)
            expect(page.locator('#study-response-status')).to_contain_text('exceeds 20,000 characters')
            page.locator('#study-practice-next').click()
            page.locator('#study-practice-previous').click()
            expect(page.locator('#study-response-text')).to_have_value(complete)
            page.locator('#study-response-backup').click()
            expect(page.locator('#study-responses-message')).to_contain_text('export Markdown')
            prose = download(page, '#study-response-markdown')
            self.assertIn(complete, prose)
            write_saved(page, 'A shorter saved response.')

    def test_saved_edition_keeps_written_responses_and_generated_answers_usable_offline(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, context):
                page.goto(self.urls[mode] + 'study-guide.html')
                expect(page.locator('[data-offline-save]')).to_be_enabled(timeout=30000)
                page.locator('[data-offline-save]').click()
                expect(page.locator('[data-offline-status]')).to_have_attribute('data-state', 'saved', timeout=30000)
                page.wait_for_function('navigator.serviceWorker.controller !== null', timeout=30000)
                context.set_offline(True)
                page.reload(wait_until='domcontentloaded')
                page.locator('#study-practice-start').click()
                write_saved(page, 'My offline interpretation.')
                page.locator('#study-practice-reveal').click()
                expect(page.locator('#study-practice-answer')).to_be_visible()
                expect(page.locator('#study-response-text')).to_have_value('My offline interpretation.')
                page.reload(wait_until='domcontentloaded')
                page.locator('#study-practice-resume').click()
                expect(page.locator('#study-response-text')).to_have_value('My offline interpretation.')
                self.assertIn('My offline interpretation.', download(page, '#study-response-markdown'))


if __name__ == '__main__':
    unittest.main()

