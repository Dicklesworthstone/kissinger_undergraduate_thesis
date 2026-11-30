"""Notebook backup/restore checks in a real browser, including both Pages roots."""

import json
from pathlib import Path
import unittest

from playwright.sync_api import expect
import browser_smoke as smoke


def entry(document="thesis", anchor="the-argument", **fields):
    value = dict(documentId=document, anchor=anchor, name="On freedom", note="My notes\nA second line.",
                 section="Introduction", excerpt="A saved excerpt.", updatedAt=100)
    value.update(fields)
    return value


def payload(records):
    return json.dumps(dict(format="kissinger-reading-notebook", version=1, bookmarks=records)).encode()


class NotebookTests(unittest.TestCase):
    setUpClass = classmethod(smoke.BrowserRegressionTests.setUpClass.__func__)
    tearDownClass = classmethod(smoke.BrowserRegressionTests.tearDownClass.__func__)
    page = smoke.BrowserRegressionTests.page
    visit = smoke.BrowserRegressionTests.visit

    def upload(self, page, content):
        page.locator("#readerNotebookFile").set_input_files({
            "name": "notebook.json", "mimeType": "application/json", "buffer": content
        })

    def test_legacy_bookmark_can_gain_notes_and_survive_reload(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                self.visit(page, mode)
                page.evaluate("localStorage.setItem('reader:bookmark:thesis:the-argument', 'Legacy bookmark')")
                self.visit(page, mode, fragment="#the-argument")
                page.locator("#readerBookmarksToggle").click()
                expect(page.locator("#readerBookmarkName")).to_have_value("Legacy bookmark")
                page.get_by_label("Your notes (optional)").fill("Freedom and responsibility.\nCompare Kant.")
                page.get_by_role("button", name="Update notes", exact=True).click()
                page.reload()
                page.locator("#readerBookmarksToggle").click()
                expect(page.locator("#readerBookmarkName")).to_have_value("Legacy bookmark")
                expect(page.locator("#readerBookmarkNote")).to_have_value("Freedom and responsibility.\nCompare Kant.")
                expect(page.locator(".reader-bookmark-saved-note")).to_have_text("Freedom and responsibility.\nCompare Kant.")
                self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 391)
                page.get_by_role("button", name="Edit bookmark: Legacy bookmark", exact=True).click()
                expect(page.locator("#readerBookmarkName")).to_be_focused()
                page.locator("#readerBookmarkNote").fill("A draft kept while the dialog is closed")
                page.keyboard.press("Escape")
                page.locator("#readerBookmarksToggle").click()
                expect(page.locator("#readerBookmarkNote")).to_have_value("A draft kept while the dialog is closed")

    def test_export_and_import_all_three_documents(self):
        records = [entry(document=doc) for doc in ("thesis", "outline", "summary")]
        for mode in self.urls:
            with self.subTest(mode=mode):
                with self.page(mode) as (page, _):
                    self.visit(page, mode)
                    page.locator("#readerBookmarksToggle").click()
                    self.upload(page, payload(records))
                    expect(page.locator("#readerNotebookStatus")).to_contain_text("3 imported")
                    with page.expect_download() as downloaded:
                        page.get_by_role("button", name="Export backup", exact=True).click()
                    backup = Path(downloaded.value.path()).read_bytes()
                    parsed = json.loads(backup)
                    self.assertEqual({item["documentId"] for item in parsed["bookmarks"]}, {"thesis", "outline", "summary"})
                    self.assertTrue(all(item["note"] == "My notes\nA second line." for item in parsed["bookmarks"]))
                    with page.expect_download() as downloaded:
                        page.get_by_role("button", name="Export Markdown", exact=True).click()
                    markdown = Path(downloaded.value.path()).read_text()
                    self.assertIn("## The thesis", markdown)
                    self.assertIn("## Mindmap outline", markdown)
                    self.assertIn("## Summary & questions", markdown)
                    self.assertIn("kissinger_thesis.html#the-argument", markdown)
                    self.assertIn("My notes\nA second line.", markdown)
                # A new browser context has no localStorage from the source notebook.
                with self.page(mode, mobile=True) as (page, _):
                    self.visit(page, mode)
                    page.locator("#readerBookmarksToggle").click()
                    self.upload(page, backup)
                    expect(page.locator("#readerNotebookStatus")).to_contain_text("3 imported")
                    page.get_by_label("Show saved passages from").select_option("edition")
                    expect(page.locator(".reader-bookmarks > li")).to_have_count(3)
                    expect(page.locator(".reader-bookmark-saved-note")).to_have_count(3)
                    self.upload(page, backup)
                    expect(page.locator("#readerNotebookStatus")).to_contain_text("0 imported; 3 existing")

    def test_import_preserves_newer_notes_and_rejects_whole_invalid_file(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                self.visit(page, mode, fragment="#the-argument")
                page.locator("#readerBookmarksToggle").click()
                page.locator("#readerBookmarkNote").fill("This is the newer local note")
                page.locator("#readerBookmarkSave").click()
                self.upload(page, payload([entry(), entry(anchor="old-missing-anchor")]))
                expect(page.locator("#readerNotebookStatus")).to_contain_text("1 imported; 1 existing")
                expect(page.locator("#readerBookmarkNote")).to_have_value("This is the newer local note")
                expect(page.get_by_text("Passage unavailable in this edition; saved notes retained.", exact=True)).to_be_visible()
                invalid = entry(anchor="not-to-be-added")
                bad = entry(document="unrelated")
                self.upload(page, payload([invalid, bad]))
                expect(page.locator("#readerNotebookStatus")).to_contain_text("invalid passage")
                self.assertIsNone(page.evaluate("localStorage.getItem('reader:bookmark:thesis:not-to-be-added')"))
                expect(page.locator(".reader-bookmarks > li")).to_have_count(2)

    def test_storage_denied_still_allows_notes_backup_and_import(self):
        denied = "Object.defineProperty(window, 'localStorage', {get() { throw Error('blocked'); }});"
        with self.page("root", init=denied) as (page, _):
            self.visit(page, "root", fragment="#the-argument")
            page.locator("#readerBookmarksToggle").click()
            page.locator("#readerBookmarkNote").fill("Export this before leaving")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarksDialog > .reader-dialog-body > [role=status]")).to_contain_text("Saved for this visit")
            with page.expect_download() as downloaded:
                page.get_by_role("button", name="Export backup", exact=True).click()
            backup = json.loads(Path(downloaded.value.path()).read_bytes())
            self.assertEqual(backup["bookmarks"][0]["note"], "Export this before leaving")
            self.upload(page, payload([entry(anchor="another-passage")]))
            expect(page.locator("#readerNotebookStatus")).to_contain_text("storage is unavailable")
            expect(page.locator(".reader-bookmarks > li")).to_have_count(2)

    def test_other_tab_updates_refresh_saved_notes_without_erasing_drafts(self):
        with self.page("root") as (page, context):
            self.visit(page, "root", fragment="#the-argument")
            page.locator("#readerBookmarksToggle").click()
            page.locator("#readerBookmarkNote").fill("Original note")
            page.locator("#readerBookmarkSave").click()
            other = context.new_page()
            self.visit(other, "root", fragment="#the-argument")
            other.locator("#readerBookmarksToggle").click()
            other.locator("#readerBookmarkNote").fill("Updated in another tab")
            other.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkNote")).to_have_value("Updated in another tab")
            expect(page.locator("#readerBookmarkSave")).to_be_disabled()
            page.locator("#readerBookmarkNote").fill("My unsaved draft")
            other.locator("#readerBookmarkNote").fill("A still newer saved note")
            other.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkNote")).to_have_value("My unsaved draft")
            expect(page.locator("#readerBookmarksDialog > .reader-dialog-body > [role=status]")).to_contain_text("changed in another tab")
            expect(page.locator(".reader-bookmark-saved-note")).to_have_text("A still newer saved note")
            other.close()


    def test_conflicting_tab_edits_require_an_explicit_reviewed_choice(self):
        with self.page("root", mobile=True) as (page, context):
            self.visit(page, "root", fragment="#the-argument")
            page.locator("#readerBookmarksToggle").click()
            page.locator("#readerBookmarkNote").fill("Original")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator(".reader-bookmark-saved-note")).to_have_text("Original")
            other = context.new_page()
            self.visit(other, "root", fragment="#the-argument")
            other.locator("#readerBookmarksToggle").click()
            page.locator("#readerBookmarkNote").fill("My draft")
            other.locator("#readerBookmarkNote").fill("Other tab's first edit")
            other.locator("#readerBookmarkSave").click()
            expect(page.locator(".reader-bookmark-saved-note")).to_have_text("Other tab's first edit")

            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkConflict")).to_be_visible()
            expect(page.locator("#readerBookmarkConflictNote")).to_have_text("Other tab's first edit")
            expect(page.locator("#readerBookmarkNote")).to_have_value("My draft")
            self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('reader:bookmark:thesis:the-argument')).note"),
                             "Other tab's first edit")

            # A replacement is conditional on the version the reader actually saw.
            other.locator("#readerBookmarkNote").fill("Other tab's second edit")
            other.locator("#readerBookmarkSave").click()
            expect(page.locator(".reader-bookmark-saved-note")).to_have_text("Other tab's second edit")
            page.locator("#readerBookmarkReplace").click()
            expect(page.locator("#readerBookmarkConflictNote")).to_have_text("Other tab's second edit")
            expect(page.locator("#readerBookmarkNote")).to_have_value("My draft")
            page.locator("#readerBookmarkReplace").click()
            expect(page.locator("#readerBookmarkConflict")).to_be_hidden()
            expect(page.locator(".reader-bookmark-saved-note")).to_have_text("My draft")
            expect(page.locator("#readerBookmarkSave")).to_be_disabled()

            page.locator("#readerBookmarkNote").fill("Another unsaved draft")
            expect(other.locator("#readerBookmarkNote")).to_have_value("My draft")
            other.locator("#readerBookmarkNote").fill("Use this saved version")
            other.locator("#readerBookmarkSave").click()
            expect(page.locator(".reader-bookmark-saved-note")).to_have_text("Use this saved version")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkConflict")).to_be_visible()
            page.locator("#readerBookmarkUseSaved").click()
            expect(page.locator("#readerBookmarkNote")).to_have_value("Use this saved version")
            expect(page.locator("#readerBookmarkConflict")).to_be_hidden()
            expect(page.locator("#readerBookmarkSave")).to_be_disabled()
            self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 391)
            other.close()

    def test_import_conflict_preserves_the_editable_draft_and_rejects_malformed_anchors(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                self.visit(page, mode, fragment="#the-argument")
                page.locator("#readerBookmarksToggle").click()
                self.upload(page, payload([entry(note="Original imported note")]))
                expect(page.locator("#readerNotebookStatus")).to_contain_text("1 imported")
                page.locator("#readerBookmarkNote").fill("My unsaved edit")
                self.upload(page, payload([entry(note="Newer imported note", updatedAt=200)]))
                expect(page.locator("#readerNotebookStatus")).to_contain_text("1 imported")
                expect(page.locator("#readerBookmarkNote")).to_have_value("My unsaved edit")
                page.locator("#readerBookmarkSave").click()
                expect(page.locator("#readerBookmarkConflictNote")).to_have_text("Newer imported note")
                expect(page.locator(".reader-bookmark-saved-note")).to_have_text("Newer imported note")
                page.locator("#readerBookmarkUseSaved").click()
                expect(page.locator("#readerBookmarkNote")).to_have_value("Newer imported note")

                self.upload(page, payload([entry(anchor="must-not-import"), entry(anchor="\ud800")]))
                expect(page.locator("#readerNotebookStatus")).to_contain_text("invalid passage")
                self.assertIsNone(page.evaluate("localStorage.getItem('reader:bookmark:thesis:must-not-import')"))
                expect(page.locator(".reader-bookmark-saved-note")).to_have_text("Newer imported note")
                page.locator("#readerBookmarkNote").fill("Tools still work after rejection")
                page.locator("#readerBookmarkSave").click()
                expect(page.locator(".reader-bookmark-saved-note")).to_have_text("Tools still work after rejection")

    def test_typing_during_a_queued_save_is_not_cleared(self):
        with self.page("root") as (page, _):
            self.visit(page, "root", fragment="#the-argument")
            page.locator("#readerBookmarksToggle").click()
            page.locator("#readerBookmarkNote").fill("First version to save")
            page.evaluate("""() => {
                window.notebookLockAcquired = false;
                void navigator.locks.request('kissinger-reading-notebook', () => {
                    window.notebookLockAcquired = true;
                    return new Promise(resolve => { window.releaseNotebookLock = resolve; });
                });
            }""")
            page.wait_for_function("window.notebookLockAcquired")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkSave")).to_have_text("Saving…")
            page.locator("#readerBookmarkNote").fill("New typing while waiting")
            page.evaluate("window.releaseNotebookLock()")
            expect(page.locator(".reader-bookmark-saved-note")).to_have_text("First version to save")
            expect(page.locator("#readerBookmarkNote")).to_have_value("New typing while waiting")
            expect(page.locator("#readerBookmarksDialog > .reader-dialog-body > [role=status]")).to_contain_text("newer unsaved edits")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator(".reader-bookmark-saved-note")).to_have_text("New typing while waiting")


    def install_quotation_fixture(self, page):
        """Keep the same test passages across reloads without editing publication files."""
        state = {"changed": False}
        def serve(route):
            response = route.fetch()
            word = "liberty" if state["changed"] else "freedom"
            fixture = ('<p id="quote-fixture-first">' + 'Before '.ljust(1200, 'x') +
                       '<em>' + word + '</em><sup class="footnote-ref"><a href="#fn1">321</a></sup>' +
                       ' and <strong>responsibility</strong><span data-reader-exclude>GENERATED UI</span> remain.</p>' +
                       '<p data-reader-exclude>GENERATED CHAPTER NAVIGATION</p>' +
                       '<p id="quote-fixture-second">A second paragraph. More context remains.</p>')
            body = response.text()
            marker = '<article id="reader" tabindex="-1" aria-label="The thesis">'
            self.assertIn(marker, body)
            route.fulfill(response=response, body=body.replace(marker, marker + fixture, 1))
        page.route("**/kissinger_thesis.html*", serve)
        return state

    def select_fixture_quotation(self, page, backwards=False):
        page.evaluate("""backwards => {
          const first = document.querySelector('#quote-fixture-first em').firstChild;
          const second = document.querySelector('#quote-fixture-second').firstChild;
          const selection = window.getSelection();
          selection.removeAllRanges();
          if (backwards) selection.setBaseAndExtent(second, 'A second paragraph.'.length, first, 0);
          else selection.setBaseAndExtent(first, 0, second, 'A second paragraph.'.length);
        }""", backwards)

    def test_exact_quotation_crosses_formatting_and_paragraphs_and_survives_reload(self):
        expected = "freedom and responsibility remain.\n\nA second paragraph."
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                self.install_quotation_fixture(page)
                self.visit(page, mode, fragment="#quote-fixture-first")
                original = page.locator("#quote-fixture-first").inner_html()
                self.select_fixture_quotation(page, backwards=True)
                page.locator("#readerBookmarksToggle").click()
                expect(page.locator(".reader-bookmark-quotation")).to_have_text(expected)
                page.locator("#readerBookmarkName").fill("Exact quotation")
                page.locator("#readerBookmarkNote").fill("Keep this precise argument.")
                page.get_by_role("button", name="Save quotation", exact=True).click()
                expect(page.locator("#readerBookmarkSave")).to_be_disabled()
                with page.expect_download() as downloaded:
                    page.get_by_role("button", name="Export backup", exact=True).click()
                backup = json.loads(Path(downloaded.value.path()).read_bytes())
                self.assertEqual(backup["version"], 2)
                quote = backup["bookmarks"][0]["quote"]
                self.assertEqual(quote["parts"][0]["start"], 1200)
                self.assertEqual(len(quote["parts"]), 2)
                self.assertEqual("\n\n".join(part["exact"] for part in quote["parts"]), expected)
                self.assertNotIn("321", json.dumps(quote))
                self.assertNotIn("GENERATED", json.dumps(quote))
                page.locator(".reader-bookmarks a").click()
                expect(page.locator("#readerBookmarksDialog")).not_to_be_visible()
                expect(page.locator("#readerAnnounce")).to_have_text("Saved quotation located.")
                self.assertEqual(page.locator("#quote-fixture-first").inner_html(), original)
                self.assertTrue(page.evaluate("CSS.highlights.has('reader-saved-quote')"))
                page.reload()
                expect(page.locator("#readerAnnounce")).to_have_text("Saved quotation located.")
                self.assertTrue(page.evaluate("CSS.highlights.has('reader-saved-quote')"))
                page.locator("#readerBookmarksToggle").click()
                page.get_by_role("button", name="Edit bookmark: Exact quotation", exact=True).click()
                expect(page.locator(".reader-bookmark-quotation")).to_have_text(expected)
                expect(page.locator("#readerBookmarkNote")).to_have_value("Keep this precise argument.")
                with page.expect_download() as downloaded:
                    page.get_by_role("button", name="Export Markdown", exact=True).click()
                markdown = Path(downloaded.value.path()).read_text()
                self.assertIn("> freedom and responsibility remain.", markdown)
                self.assertIn("> A second paragraph.", markdown)
                self.assertNotIn("GENERATED", markdown)

    def test_multiple_quotations_in_one_paragraph_remain_independent(self):
        with self.page("root") as (page, _):
            self.install_quotation_fixture(page)
            self.visit(page, "root", fragment="#quote-fixture-first")
            for selector, name, note in [("em", "Freedom quote", "First note"), ("strong", "Responsibility quote", "Second note")]:
                page.evaluate("""selector => {
                  const node = document.querySelector('#quote-fixture-first ' + selector);
                  const range = document.createRange(); range.selectNodeContents(node);
                  const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
                }""", selector)
                page.locator("#readerBookmarksToggle").click()
                page.locator("#readerBookmarkName").fill(name)
                page.locator("#readerBookmarkNote").fill(note)
                page.locator("#readerBookmarkSave").click()
                expect(page.locator("#readerBookmarkSave")).to_be_disabled()
                page.keyboard.press("Escape")
            page.evaluate("window.getSelection().removeAllRanges()")
            page.locator("#readerBookmarksToggle").click()
            expect(page.locator(".reader-bookmarks > li")).to_have_count(2)
            page.get_by_role("button", name="Edit bookmark: Freedom quote", exact=True).click()
            expect(page.locator("#readerBookmarkNote")).to_have_value("First note")
            page.locator("#readerBookmarkNote").fill("Edited first note")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkSave")).to_be_disabled()
            page.get_by_role("button", name="Edit bookmark: Responsibility quote", exact=True).click()
            expect(page.locator("#readerBookmarkNote")).to_have_value("Second note")
            page.get_by_role("button", name="Remove bookmark: Freedom quote", exact=True).click()
            expect(page.locator(".reader-bookmarks > li")).to_have_count(1)
            expect(page.locator(".reader-bookmark-saved-note")).to_have_text("Second note")

    def test_changed_quotation_is_retained_without_rebinding(self):
        with self.page("root") as (page, _):
            state = self.install_quotation_fixture(page)
            self.visit(page, "root", fragment="#quote-fixture-first")
            self.select_fixture_quotation(page)
            page.locator("#readerBookmarksToggle").click()
            page.locator("#readerBookmarkName").fill("Preserved quotation")
            page.locator("#readerBookmarkNote").fill("Keep my source text and notes.")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkSave")).to_be_disabled()
            page.locator(".reader-bookmarks a").click()
            state["changed"] = True
            page.reload()
            expect(page.locator("#readerAnnounce")).to_contain_text("no longer matches")
            page.locator("#readerBookmarksToggle").click()
            page.locator(".reader-bookmarks a").click()
            expect(page.locator("#readerBookmarksDialog")).to_be_visible()
            page.get_by_role("button", name="Edit bookmark: Preserved quotation", exact=True).click()
            expect(page.locator(".reader-bookmark-quotation")).to_contain_text("freedom")
            expect(page.locator("#readerBookmarkNote")).to_have_value("Keep my source text and notes.")
            page.locator("#readerBookmarkNote").fill("Updated notes on the unavailable quote.")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkSave")).to_be_disabled()
            with page.expect_download() as downloaded:
                page.get_by_role("button", name="Export backup", exact=True).click()
            entry = json.loads(Path(downloaded.value.path()).read_bytes())["bookmarks"][0]
            self.assertIn("freedom", entry["quote"]["parts"][0]["exact"])
            self.assertEqual(entry["note"], "Updated notes on the unavailable quote.")

    def test_oversized_selection_is_rejected_without_truncation_or_disabled_future_editing(self):
        with self.page("root") as (page, _):
            self.install_quotation_fixture(page)
            self.visit(page, "root", fragment="#quote-fixture-first")
            page.evaluate("""() => {
              const range = document.createRange(); range.selectNodeContents(document.querySelector('#reader'));
              const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
            }""")
            page.locator("#readerBookmarksToggle").click()
            expect(page.locator("#readerBookmarksDialog")).to_contain_text("nothing has been saved or truncated")
            expect(page.locator("#readerBookmarkSave")).to_be_disabled()
            expect(page.locator("#readerBookmarkNote")).to_be_disabled()
            self.assertEqual(page.evaluate("Object.keys(localStorage).filter(key => key.startsWith('reader:bookmark:')).length"), 0)
            page.keyboard.press("Escape")
            self.select_fixture_quotation(page)
            page.locator("#readerBookmarksToggle").click()
            expect(page.locator("#readerBookmarkNote")).to_be_enabled()
            page.locator("#readerBookmarkNote").fill("A shorter exact quotation.")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkSave")).to_be_disabled()



    def test_recovered_storage_reviews_hidden_durable_conflicts_before_resolving(self):
        flaky = """(() => {
            window.notebookWritesBlocked = false;
            window.notebookReadsBlocked = false;
            const set = Storage.prototype.setItem;
            const get = Storage.prototype.getItem;
            Storage.prototype.setItem = function(key, value) {
                if (window.notebookWritesBlocked && key.startsWith('reader:bookmark:'))
                    throw new DOMException('Quota exceeded', 'QuotaExceededError');
                return set.call(this, key, value);
            };
            Storage.prototype.getItem = function(key) {
                if (window.notebookReadsBlocked && key.startsWith('reader:bookmark:'))
                    throw new DOMException('Read denied', 'SecurityError');
                return get.call(this, key);
            };
        })();"""
        for choice in ("saved", "draft"):
            with self.subTest(choice=choice), self.page("root", init=flaky) as (page, context):
                self.visit(page, "root", fragment="#the-argument")
                page.locator("#readerBookmarksToggle").click()
                page.locator("#readerBookmarkNote").fill("Original")
                page.locator("#readerBookmarkSave").click()
                expect(page.locator(".reader-bookmark-saved-note")).to_have_text("Original")
                page.evaluate("window.notebookWritesBlocked = true")
                page.locator("#readerBookmarkNote").fill("Session-only contribution")
                page.locator("#readerBookmarkSave").click()
                expect(page.locator("#readerBookmarksDialog > .reader-dialog-body > [role=status]")).to_contain_text("Saved for this visit")

                other = context.new_page()
                self.visit(other, "root", fragment="#the-argument")
                other.locator("#readerBookmarksToggle").click()
                other.locator("#readerBookmarkNote").fill("Other tab's durable contribution")
                other.locator("#readerBookmarkSave").click()
                expect(other.locator(".reader-bookmark-saved-note")).to_have_text("Other tab's durable contribution")
                page.evaluate("window.notebookWritesBlocked = false")
                page.locator("#readerBookmarkNote").fill("My edited draft")
                page.locator("#readerBookmarkSave").click()
                expect(page.locator("#readerBookmarkConflictNote")).to_have_text("Other tab's durable contribution")
                expect(page.locator("#readerBookmarkNote")).to_have_value("My edited draft")
                with page.expect_download() as downloaded:
                    page.locator("#readerNotebookExport").click()
                exported = json.loads(Path(downloaded.value.path()).read_bytes())
                self.assertEqual(exported["bookmarks"][0]["note"], "Session-only contribution")

                if choice == "saved":
                    page.evaluate("window.notebookReadsBlocked = true")
                    page.locator("#readerBookmarkUseSaved").click()
                    expect(page.locator("#readerBookmarkConflict")).to_be_visible()
                    expect(page.locator("#readerBookmarkNote")).to_have_value("My edited draft")
                    expect(page.locator("#readerBookmarksDialog > .reader-dialog-body > [role=status]")).to_contain_text("session-only note are still here")
                    page.evaluate("window.notebookReadsBlocked = false")
                    page.locator("#readerBookmarkUseSaved").click()
                    expected = "Other tab's durable contribution"
                else:
                    page.locator("#readerBookmarkReplace").click()
                    expected = "My edited draft"
                expect(page.locator("#readerBookmarkConflict")).to_be_hidden()
                expect(page.locator("#readerBookmarkNote")).to_have_value(expected)
                expect(page.locator(".reader-bookmark-saved-note")).to_have_text(expected)
                self.assertEqual(page.evaluate("JSON.parse(localStorage.getItem('reader:bookmark:thesis:the-argument')).note"), expected)
                other.close()



    def test_unchanged_session_only_note_can_retry_and_survive_reload(self):
        flaky = """(() => {
            window.notebookWritesBlocked = true;
            const set = Storage.prototype.setItem;
            Storage.prototype.setItem = function(key, value) {
                if (window.notebookWritesBlocked && key.startsWith('reader:bookmark:'))
                    throw new DOMException('Quota exceeded', 'QuotaExceededError');
                return set.call(this, key, value);
            };
        })();"""
        with self.page("root", init=flaky) as (page, _):
            self.visit(page, "root", fragment="#the-argument")
            page.locator("#readerBookmarksToggle").click()
            page.locator("#readerBookmarkNote").fill("Persist this unchanged session-only note")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkSave")).to_have_text("Retry saving")
            expect(page.locator("#readerBookmarkSave")).to_be_enabled()
            page.keyboard.press("Escape")
            page.evaluate("window.notebookWritesBlocked = false")
            page.locator("#readerBookmarksToggle").click()
            expect(page.locator("#readerBookmarkSave")).to_have_text("Retry saving")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkSave")).to_have_text("Saved")
            expect(page.locator("#readerBookmarkSave")).to_be_disabled()
            page.reload()
            page.locator("#readerBookmarksToggle").click()
            expect(page.locator("#readerBookmarkNote")).to_have_value("Persist this unchanged session-only note")



    def test_pending_exact_quotation_retries_without_changing_its_identity_or_selectors(self):
        flaky = """(() => {
            window.notebookWritesBlocked = true;
            const set = Storage.prototype.setItem;
            Storage.prototype.setItem = function(key, value) {
                if (window.notebookWritesBlocked && key.startsWith('reader:bookmark:'))
                    throw new DOMException('Quota exceeded', 'QuotaExceededError');
                return set.call(this, key, value);
            };
        })();"""
        with self.page("root", init=flaky) as (page, _):
            self.install_quotation_fixture(page)
            self.visit(page, "root", fragment="#quote-fixture-first")
            self.select_fixture_quotation(page)
            page.locator("#readerBookmarksToggle").click()
            page.locator("#readerBookmarkName").fill("Session quotation")
            page.locator("#readerBookmarkNote").fill("Keep these exact source selectors")
            page.get_by_role("button", name="Save quotation", exact=True).click()
            expect(page.locator("#readerBookmarkSave")).to_have_text("Retry saving")
            with page.expect_download() as downloaded:
                page.locator("#readerNotebookExport").click()
            pending = json.loads(Path(downloaded.value.path()).read_bytes())
            self.assertEqual(pending["version"], 2)
            quote = pending["bookmarks"][0]["quote"]
            page.evaluate("window.notebookWritesBlocked = false")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkSave")).to_have_text("Saved")
            self.assertEqual(page.evaluate("""id => JSON.parse(localStorage.getItem(
                'reader:bookmark:quote:thesis:' + id)).quote""", quote["id"]), quote)
            page.reload()
            page.locator("#readerBookmarksToggle").click()
            page.get_by_role("button", name="Edit bookmark: Session quotation", exact=True).click()
            expect(page.locator("#readerBookmarkNote")).to_have_value("Keep these exact source selectors")
            expect(page.locator(".reader-bookmark-quotation")).to_have_text(
                "freedom and responsibility remain.\n\nA second paragraph.")


if __name__ == "__main__":
    unittest.main()
