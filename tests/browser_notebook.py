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


if __name__ == "__main__":
    unittest.main()
