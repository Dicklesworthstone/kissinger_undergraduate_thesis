"""Notebook backup/restore checks in a real browser, including both Pages roots."""

import json
import re
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit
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

    def test_scan_comparison_entrypoints_keep_passage_and_note_context(self):
        catalog = json.loads((smoke.ROOT / "sources.json").read_text())
        leaves = json.loads((smoke.ROOT / "content/facsimile-index.json").read_text())["leaves"]
        paragraph = next(leaf for leaf in leaves if leaf.get("passage"))
        # A printed citation is enough to compare a short note, even when it
        # has no independent ten-word witness on that leaf.
        note, reference, printed = next(
            (note, ref, catalog["citationScans"][ref["id"]])
            for note in catalog["notes"] for ref in note["references"]
            if ref["id"] in catalog["citationScans"]
            and not any(match["leaf"] == catalog["citationScans"][ref["id"]]["leaf"]
                        for match in catalog["scanMatches"].get(note["id"], []))
        )
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=(mode == "root"), service_workers="block") as (page, context):
                self.visit(page, mode)

                def compare_and_return(link, leaf, anchor, fragment=None):
                    address = urlsplit(link.get_attribute("href"))
                    self.assertEqual(parse_qs(address.query), {"compare": [f"n{leaf}"], "passage": [anchor]})
                    self.assertEqual(address.fragment, fragment or f"scan-n{leaf}")
                    link.click()
                    panel = page.locator("#comparison")
                    expect(panel).to_be_visible()
                    chosen = panel.locator(f'[data-comparison-id="{anchor}"]')
                    expect(chosen).to_have_class(re.compile(r"\bcomparison-selected\b"))
                    encoded = quote(anchor, safe="-_.!~*'()")
                    chosen.locator(f'a[href^="kissinger_thesis.html"][href$="#{encoded}"]').first.click()
                    expect(page).to_have_url(re.compile(r"kissinger_thesis\.html(?:\?[^#]*)?#" + re.escape(encoded) + r"$"))
                    self.assertNotIn("Private", page.url)

                # Beside the prose, comparison and the original static index
                # remain separate destinations.
                anchor, leaf = paragraph["passage"], paragraph["leaf"]
                controls = page.locator(f'#{anchor} + .scan-passage')
                expect(controls.locator(f'a[href="facsimile.html#scan-n{leaf}"]')).to_have_count(1)
                compare_and_return(controls.get_by_role("link", name=f"Compare this passage with scan leaf n{leaf}", exact=True), leaf, anchor)

                # The footnote preview uses its own verified occurrence and
                # opens the source note, not an unrelated paragraph on the page.
                page.locator(f'[id="{reference["id"]}"]').click()
                preview = page.locator("#readerNoteDialog")
                expect(preview).to_be_visible()
                compare_and_return(preview.get_by_role("link", name=f'Compare source note with printed page {printed["page"]}, note {printed["number"]}', exact=True),
                                   printed["leaf"], note["id"], f'scan-n{printed["leaf"]}-note-{printed["number"]}')

                # Public quotation/search/route state survives the round trip.
                # Opening a separate comparison must retain an unsaved private
                # draft in the original editor and never put it in the URL.
                self.visit(page, mode, fragment="?q=history&mode=all&scope=text&route=honors&step=the-argument#" + anchor)
                page.locator(f'#{anchor}').evaluate("""p => {
                  const range = document.createRange(); range.selectNodeContents(p);
                  getSelection().removeAllRanges(); getSelection().addRange(range);
                }""")
                page.locator("#readerBookmarksToggle").click()
                page.locator("#readerBookmarkName").fill("Private comparison bookmark")
                page.locator("#readerBookmarkNote").fill("Private interpretation of the passage")
                quotation = page.locator(".reader-bookmark-quotation").text_content()
                evidence = page.locator(".reader-bookmark-scan")
                expect(evidence).to_be_visible()
                evidence.locator("summary").click()
                link = evidence.locator(f'a[href*="compare=n{leaf}&"]')
                expect(link).to_have_text("Compare with transcription")
                address = urlsplit(link.get_attribute("href"))
                query = parse_qs(address.query)
                self.assertEqual(query["compare"], [f"n{leaf}"])
                self.assertEqual(query["passage"], [anchor])
                self.assertEqual(query["anchor"], [anchor])
                self.assertTrue(query["quote"][0].startswith("v1."))
                self.assertEqual([query[key][0] for key in ("q", "mode", "scope", "route", "step")],
                                 ["history", "all", "text", "honors", "the-argument"])
                self.assertNotIn("Private", address.geturl())
                with context.expect_page() as opened:
                    link.click()
                comparison = opened.value
                expect(comparison.locator("#comparison-context")).to_have_attribute("data-context-state", "verified")
                self.assertEqual(comparison.locator("#comparison-context-text").text_content(), quotation)
                expect(comparison.locator("#comparison-context-evidence")).to_contain_text("do not establish the position of every selected word")
                expect(comparison.locator("#comparison-image-frame img")).to_have_count(0)
                expect(page.locator("#readerBookmarkName")).to_have_value("Private comparison bookmark")
                expect(page.locator("#readerBookmarkNote")).to_have_value("Private interpretation of the passage")
                comparison.reload()
                expect(comparison.locator("#comparison-context")).to_have_attribute("data-context-state", "verified")
                returned = urlsplit(comparison.locator("#comparison-return").get_attribute("href"))
                expected = {key: value for key, value in query.items() if key not in ("compare", "passage", "anchor")}
                self.assertEqual(parse_qs(returned.query), expected)
                self.assertEqual(returned.fragment, anchor)
                comparison.locator("#comparison-return").click()
                expect(comparison.locator("#readerAnnounce")).to_have_text("Shared quotation located.")
                comparison.locator("#readerBookmarksToggle").click()
                self.assertEqual(comparison.locator(".reader-bookmark-quotation").text_content(), quotation)
                expect(comparison.locator("#readerBookmarkName")).to_have_value("")
                expect(comparison.locator("#readerBookmarkNote")).to_have_value("")
                comparison.close()


    def test_source_note_scan_evidence_survives_copy_and_cross_reader_exports(self):
        catalog = json.loads((smoke.ROOT / "sources.json").read_text())
        notes = {note["id"]: note for note in catalog["notes"]}
        unlinked = next(note["id"] for note in catalog["notes"] if not note["linked"] and note["id"] in catalog["scanMatches"])
        examples = ["source-note-arg-p4-2", unlinked, "source-note-ka-16_2",
                    "source-note-sp-1f", "source-note-sp-27_2", "source-note-2_7"]
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, service_workers="block") as (page, _):
                self.visit(page, mode)
                page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
                  configurable: true, value: { writeText: async () => { throw Error('Denied'); } }
                })""")
                evidence = page.locator("#reader-scan-evidence").evaluate("el => JSON.parse(el.textContent)")
                for note_id in examples:
                    anchor = evidence["notes"][note_id]["passages"][-1]
                    page.locator("#" + anchor).evaluate("""p => {
                      const range = document.createRange(); range.selectNodeContents(p);
                      getSelection().removeAllRanges(); getSelection().addRange(range);
                    }""")
                    page.locator("#readerBookmarksToggle").click()
                    page.locator("#readerBookmarkName").fill(note_id)
                    page.locator("#readerBookmarkNote").fill("Private note about " + note_id)
                    scan = page.locator(".reader-bookmark-scan")
                    expect(scan).to_be_visible()
                    expect(scan.locator("summary")).to_contain_text("source notes")
                    if not scan.evaluate("el => el.open"):
                        scan.locator("summary").click()
                    expect(scan).to_contain_text("complete selection could not be assigned")
                    for marker in evidence["notes"][note_id]["markers"]:
                        fragment = f'scan-n{marker["leaf"]}-note-{marker["number"]}'
                        expect(scan.locator(f'a[href="facsimile.html#{fragment}"]')).to_contain_text("Printed marker")
                        link = scan.locator(f'a[href*="compare="][href$="#{fragment}"]')
                        address = urlsplit(link.get_attribute("href"))
                        self.assertEqual(parse_qs(address.query)["passage"], [note_id])
                        self.assertNotIn("Private", address.geturl())
                        if note_id == "source-note-sp-1f":
                            with page.context.expect_page() as opened:
                                link.click()
                            comparison = opened.value
                            expect(comparison.locator("#comparison-context")).to_have_attribute("data-context-state", "verified")
                            comparison.close()
                    page.locator("#readerBookmarkSave").click()
                    expect(page.get_by_role("button", name="Edit bookmark: " + note_id, exact=True)).to_be_visible()
                    page.get_by_role("button", name="Copy citation", exact=True).click()
                    copy = page.get_by_role("textbox", name="Citation to copy")
                    expect(copy).to_be_visible()
                    copied = copy.input_value()
                    self.assertIn("Source note [^" + notes[note_id]["label"] + "]", copied)
                    for match in catalog["scanMatches"].get(note_id, []):
                        self.assertIn(match["url"], copied)
                    for marker in evidence["notes"][note_id]["markers"]:
                        self.assertIn(catalog["citationScans"][marker["referenceId"]]["url"], copied)
                        self.assertIn("Printed marker for", copied)
                    if note_id == "source-note-sp-1f":
                        self.assertNotIn("Matching words", copied)
                    self.assertNotIn("Private note about", copied)
                    self.assertNotIn("continuous word match", copied)
                    page.keyboard.press("Escape")

                    if notes[note_id]["linked"]:
                        target = page.locator("#" + note_id).evaluate("el => el.closest('.footnote-item').id")
                        page.locator(f'.footnote-ref a[href="#{target}"]').first.click()
                        preview = page.locator("#readerNoteDialog")
                        expect(preview).to_be_visible()
                        expect(preview.locator(".reader-saved-passage")).to_have_count(0)
                        expect(preview.locator("#readerNoteSources")).to_have_attribute("href", "sources.html#" + note_id)
                        page.keyboard.press("Escape")
                        expect(page.locator(f'[data-reader-saved-passage="{anchor}"]')).to_have_count(1)

                # Changing an unselected part of a compound note invalidates
                # the whole-note evidence even though the saved quote is intact.
                first = evidence["notes"]["source-note-ka-16_2"]["passages"][0]
                page.locator("#" + first).evaluate("p => p.append(' Changed outside the quotation.')")
                page.locator("#readerBookmarksToggle").click()
                page.get_by_role("button", name="Edit bookmark: source-note-ka-16_2", exact=True).click()
                expect(page.locator(".reader-bookmark-scan")).to_be_hidden()
                page.get_by_role("button", name="Copy citation", exact=True).click()
                copy = page.get_by_role("textbox", name="Citation to copy")
                expect(copy).to_be_visible()
                self.assertNotIn("/page/n", copy.input_value())
                self.assertIn("no verified scan match", copy.input_value())
                page.keyboard.press("Escape")

                self.visit(page, mode, document="summary")
                page.locator("#readerBookmarksToggle").click()
                with page.expect_download() as downloaded:
                    page.get_by_role("button", name="Export Markdown", exact=True).click()
                markdown = Path(downloaded.value.path()).read_text()
                for note_id in examples:
                    self.assertIn("Private note about " + note_id.replace("_", r"\_"), markdown)
                    for match in catalog["scanMatches"].get(note_id, []):
                        self.assertIn(match["url"], markdown)
                    for marker in evidence["notes"][note_id]["markers"]:
                        self.assertIn(catalog["citationScans"][marker["referenceId"]]["url"], markdown)
                    self.assertIn("#" + note_id, markdown)
                self.assertIn("complete selection could not be assigned", markdown)
                self.assertNotIn("evidence could not be loaded", markdown)

    def test_verify_selected_words_against_scan_and_keep_ocr_gaps(self):
        anchor = "p-ad00fb47b3ce"
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                self.visit(page, mode, fragment="#" + anchor)
                passage = page.locator("#" + anchor)
                button = page.locator("#readerBookmarksToggle")
                scan = page.locator(".reader-bookmark-scan")
                for first, last, precise in [(13, 34, True), (30, 50, False)]:
                    passage.evaluate("""(p, offsets) => {
                        const node = p.firstChild;
                        const words = [...node.nodeValue.matchAll(/[A-Za-z0-9]+/g)];
                        const [first, last] = offsets.map(i => words[i]);
                        const range = document.createRange();
                        range.setStart(node, first.index);
                        range.setEnd(node, last.index + last[0].length);
                        const sel = window.getSelection();
                        sel.removeAllRanges(); sel.addRange(range);
                    }""", [first, last])
                    button.click()
                    summary = scan.locator("summary")
                    expect(summary).to_contain_text("selected words" if precise else "this passage")
                    if not scan.evaluate("el => el.open"):
                        summary.click()
                    expect(scan.get_by_role("link", name="Printed page I · scan leaf n2")).to_be_visible()
                    expect(scan.get_by_role("link", name="Open image")).to_have_attribute("href", re.compile(r"/page/n2/mode/1up$"))
                    if not precise:
                        expect(scan).to_contain_text("complete selection could not be assigned")
                    page.keyboard.press("Escape")

    def test_copy_citation_and_markdown_exports_use_current_scan_evidence(self):
        anchor = "p-ad00fb47b3ce"
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, service_workers="block") as (page, _):
                self.visit(page, mode, fragment="#" + anchor)
                page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
                  configurable: true, value: { writeText: async () => { throw Error('Denied'); } }
                })""")
                for name, first, last in [("Exact source", 13, 34), ("Across the gap", 30, 50)]:
                    page.locator("#" + anchor).evaluate("""(p, bounds) => {
                      const node = p.firstChild, words = [...node.data.matchAll(/[A-Za-z0-9]+/g)];
                      const a = words[bounds[0]], b = words[bounds[1]];
                      const range = document.createRange();
                      range.setStart(node, a.index); range.setEnd(node, b.index + b[0].length);
                      getSelection().removeAllRanges(); getSelection().addRange(range);
                    }""", [first, last])
                    page.locator("#readerBookmarksToggle").click()
                    page.locator("#readerBookmarkName").fill(name)
                    page.locator("#readerBookmarkNote").fill("Private notes for " + name)
                    page.locator("#readerBookmarkSave").click()
                    page.get_by_role("button", name="Copy citation", exact=True).click()
                    copied = page.get_by_role("textbox", name="Citation to copy")
                    expect(copied).to_be_visible()
                    text = copied.input_value()
                    self.assertIn("Henry A. Kissinger, The Meaning of History", text)
                    self.assertIn("Printed page I · scan leaf n2", text)
                    self.assertIn("kissinger_thesis.html?quote=v1.", text)
                    self.assertNotIn("Private notes", text)
                    self.assertNotIn(name, text)
                    self.assertIn("continuous word match" if name == "Exact source" else "could not be assigned", text)
                    page.keyboard.press("Escape")

                self.visit(page, mode, document="summary")
                page.locator("#readerBookmarksToggle").click()
                with page.expect_download() as downloaded:
                    page.get_by_role("button", name="Export Markdown", exact=True).click()
                markdown = Path(downloaded.value.path()).read_text()
                self.assertIn("Private notes for Exact source", markdown)
                self.assertIn("Private notes for Across the gap", markdown)
                self.assertIn("Printed page I · scan leaf n2", markdown)
                self.assertIn("/page/n2/mode/1up", markdown)
                self.assertIn("continuous word match", markdown)
                self.assertIn("could not be assigned", markdown)

                page.get_by_label("Show saved passages from").select_option("edition")
                page.get_by_label("Search your notebook").fill("Exact source")
                with page.expect_download() as downloaded:
                    page.get_by_role("button", name="Export matching Markdown", exact=True).click()
                markdown = Path(downloaded.value.path()).read_text()
                self.assertIn("Private notes for Exact source", markdown)
                self.assertNotIn("Private notes for Across the gap", markdown)
                self.assertIn("Printed page I · scan leaf n2", markdown)
                with page.expect_download() as downloaded:
                    page.get_by_role("button", name="Export backup", exact=True).click()
                backup = json.loads(Path(downloaded.value.path()).read_text())
                self.assertEqual(backup["version"], 2)
                self.assertEqual(len(backup["bookmarks"]), 2)
                self.assertTrue(all("pages" not in item and "citation" not in item for item in backup["bookmarks"]))

                # A missing local thesis still yields the complete personal notebook.
                page.route("**/kissinger_thesis.html", lambda route: route.abort())
                with page.expect_download() as downloaded:
                    page.get_by_role("button", name="Export Markdown", exact=True).click()
                markdown = Path(downloaded.value.path()).read_text()
                self.assertIn("Private notes for Exact source", markdown)
                self.assertIn("evidence could not be loaded", markdown)
                self.assertNotIn("/page/n2/mode/1up", markdown)
                page.unroute("**/kissinger_thesis.html")

                self.visit(page, mode, fragment="#" + anchor)
                page.locator("#" + anchor).evaluate("p => p.firstChild.data = 'Changed text ' + p.firstChild.data")
                page.locator("#readerBookmarksToggle").click()
                with page.expect_download() as downloaded:
                    page.get_by_role("button", name="Export Markdown", exact=True).click()
                markdown = Path(downloaded.value.path()).read_text()
                self.assertIn("quotation could not be verified", markdown)
                self.assertNotIn("/page/n2/mode/1up", markdown)
                self.assertIn("Private notes for Across the gap", markdown)

    def upload(self, page, content):
        page.locator("#readerNotebookFile").set_input_files({
            "name": "notebook.json", "mimeType": "application/json", "buffer": content
        })

    def test_saved_source_text_survives_exports_and_annotation_edits(self):
        anchor = "p-ad00fb47b3ce"
        saved = entry(anchor=anchor, name="Historical source", section="Earlier chapter title",
                      excerpt="Historical source wording retained from an earlier edition.")
        quoted = entry(anchor=anchor, name="Historical quotation", section="Earlier chapter title",
                       quote=dict(id="quote-historical-source-0001", parts=[dict(anchor=anchor, start=0,
                           exact="Historical quotation kept word for word.", prefix="", suffix=" Earlier surrounding text.")]))
        backup = json.dumps(dict(format="kissinger-reading-notebook", version=2, bookmarks=[saved, quoted])).encode()
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, service_workers="block") as (page, _):
                self.visit(page, mode, fragment="#" + anchor)
                page.locator("#readerBookmarksToggle").click()
                self.upload(page, backup)
                expect(page.locator("#readerNotebookStatus")).to_contain_text("2 imported")
                page.get_by_role("button", name="Edit bookmark: Historical source", exact=True).click()
                expect(page.locator("#readerBookmarksDialog .reader-dialog-body > .reader-bookmark-excerpt")).to_have_text(saved["excerpt"])
                expect(page.locator(".reader-bookmark-scan")).to_be_hidden()
                page.locator("#readerBookmarkNote").fill("Annotations updated after the transcription correction.")
                page.locator("#readerBookmarkSave").click()
                expect(page.locator("#readerBookmarksDialog .reader-dialog-body > [role=status]")).to_contain_text("saved in this browser")
                for document in ["thesis", "summary"]:
                    page.keyboard.press("Escape")
                    self.visit(page, mode, document=document)
                    page.locator("#readerNotebookToggle").click()
                    with page.expect_download() as downloaded:
                        page.get_by_role("button", name="Export Markdown", exact=True).click()
                    markdown = Path(downloaded.value.path()).read_text()
                    self.assertIn(saved["excerpt"], markdown)
                    self.assertIn("Section: " + saved["section"], markdown)
                    self.assertIn(quoted["quote"]["parts"][0]["exact"], markdown)
                    self.assertIn("Annotations updated after the transcription correction.", markdown)
                    self.assertIn("saved passage excerpt could not be verified", markdown)
                    self.assertIn("quotation could not be verified", markdown)
                    self.assertNotIn("/page/n2/", markdown, "Current scan evidence cannot certify historical saved words")
                    page.get_by_label("Search your notebook").fill("Historical source")
                    with page.expect_download() as downloaded:
                        page.get_by_role("button", name="Export matching Markdown", exact=True).click()
                    filtered = Path(downloaded.value.path()).read_text()
                    self.assertIn(saved["excerpt"], filtered)
                    self.assertIn("Section: " + saved["section"], filtered)
                    self.assertNotIn(quoted["quote"]["parts"][0]["exact"], filtered)
                    with page.expect_download() as downloaded:
                        page.get_by_role("button", name="Export backup", exact=True).click()
                    records = json.loads(Path(downloaded.value.path()).read_text())["bookmarks"]
                    historical = next(record for record in records if not record.get("quote"))
                    self.assertEqual(historical["section"], saved["section"])
                    self.assertEqual(historical["excerpt"], saved["excerpt"])
                    self.assertEqual(next(record["quote"] for record in records if record.get("quote")), quoted["quote"])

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
        """Keep test passages across reloads without editing publication files.

        Fixture contexts block service workers: worker-handled reloads bypass
        Playwright's page routes and would silently remove these paragraphs.
        Offline publication behavior is exercised by the separate offline suite.
        """
        state = {"changed": False}
        def serve(route):
            mode = next(mode for mode, origin in self.urls.items() if route.request.url.startswith(origin))
            directory = smoke.ROOT / "docs" if mode == "docs" else smoke.ROOT
            word = "liberty" if state["changed"] else "freedom"
            fixture = ('<p id="quote-fixture-first">' + 'Before '.ljust(1200, 'x') + state.get("insertion", "") +
                       '<em>' + word + '</em><sup class="footnote-ref"><a href="#fn1">321</a></sup>' +
                       ' and <strong>responsibility</strong><span data-reader-exclude>GENERATED UI</span> remain.</p>' +
                       '<p data-reader-exclude>GENERATED CHAPTER NAVIGATION</p>' +
                       '<p id="quote-fixture-second">A second paragraph. More context remains.</p>')
            body = (directory / smoke.READERS["thesis"]).read_text(encoding="utf-8")
            marker = '<article id="reader" tabindex="-1" aria-label="The thesis">'
            self.assertIn(marker, body)
            route.fulfill(status=200, content_type="text/html; charset=utf-8", body=body.replace(marker, marker + fixture, 1))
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
            with self.subTest(mode=mode), self.page(mode, mobile=True, service_workers="block") as (page, _):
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

    def test_quotation_links_work_in_a_fresh_browser_and_verify_each_segment(self):
        expected = "freedom and responsibility remain.\n\nA second paragraph."
        for mode in self.urls:
            with self.subTest(mode=mode):
                with self.page(mode, service_workers="block") as (sender, _):
                    self.install_quotation_fixture(sender)
                    self.visit(sender, mode, fragment="?q=history&mode=all&route=honors&step=the-argument#quote-fixture-first")
                    self.select_fixture_quotation(sender)
                    sender.locator("#readerBookmarksToggle").click()
                    sender.locator("#readerBookmarkName").fill("Private title")
                    sender.locator("#readerBookmarkNote").fill("Private interpretation")
                    # Exercise the manual-copy path, including sharing without saving first.
                    sender.evaluate("""Object.defineProperty(navigator, 'clipboard', {
                      configurable: true, value: { writeText: async () => { throw Error('Denied'); } }
                    })""")
                    sender.get_by_role("button", name="Copy quotation link").click()
                    url = sender.get_by_role("textbox", name="Quotation link to copy").input_value()
                    self.assertLess(len(url), 250)
                    self.assertNotIn("Private", url)
                    self.assertNotIn("freedom", url)
                    sender.locator("#readerBookmarkSave").click()
                    expect(sender.locator("#readerBookmarkSave")).to_be_disabled()
                    with sender.expect_download() as downloaded:
                        sender.get_by_role("button", name="Export Markdown", exact=True).click()
                    self.assertIn(url.split("kissinger_thesis.html", 1)[1], Path(downloaded.value.path()).read_text())

                    # A link copied from the notebook row or opened in a new tab is
                    # also the destination of an ordinary click in the current reader.
                    link = sender.locator(".reader-bookmarks a")
                    href = link.evaluate("a => a.href")
                    query = parse_qs(urlsplit(href).query)
                    self.assertEqual(query["quote"], parse_qs(urlsplit(url).query)["quote"])
                    self.assertEqual(urlsplit(href).fragment, "quote-fixture-first")
                    self.assertEqual([query[k][0] for k in ("q", "mode", "route", "step")],
                                     ["history", "all", "honors", "the-argument"])
                    link.click()
                    expect(sender.locator("#readerAnnounce")).to_have_text("Saved quotation located.")
                    self.assertEqual(sender.url, href)
                    sender.reload()
                    expect(sender.locator("#readerAnnounce")).to_have_text("Saved quotation located.")
                    sender.locator("#readerBookmarksToggle").click()
                    expect(sender.locator("#readerBookmarkName")).to_have_value("Private title")
                    expect(sender.locator("#readerBookmarkNote")).to_have_value("Private interpretation")

                with self.page(mode, mobile=True, service_workers="block") as (recipient, _):
                    state = self.install_quotation_fixture(recipient)
                    recipient.goto(href)
                    expect(recipient.locator("#readerAnnounce")).to_have_text("Shared quotation located.")
                    highlighted = recipient.evaluate("""() => Array.from(
                      CSS.highlights.get('reader-saved-quote'), range => range.toString()).join('')""")
                    self.assertEqual(highlighted, expected.replace("\n\n", ""))
                    self.assertFalse(recipient.evaluate("Object.keys(localStorage).some(k => k.startsWith('reader:bookmark:'))"))
                    recipient.locator("#readerBookmarksToggle").click()
                    expect(recipient.locator(".reader-bookmark-quotation")).to_have_text(expected)
                    expect(recipient.locator("#readerBookmarkName")).to_have_value("")
                    expect(recipient.locator("#readerBookmarkNote")).to_have_value("")
                    state["changed"] = True
                    recipient.reload()
                    expect(recipient.locator("#readerAnnounce")).to_contain_text("could not be verified")
                    self.assertFalse(recipient.evaluate("CSS.highlights.has('reader-saved-quote')"))

    def test_quotation_across_the_original_kant_splice(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                self.visit(page, mode)
                # Recreate the original adjacency and save an actual selection.
                # Reload restores the collated DOM in the sender and recipient.
                expected = page.evaluate("""() => {
                  const last = document.querySelector('.transcription-variants p[data-passage]:last-child');
                  const continuation = document.querySelector('#p-7154addc987c');
                  continuation.before(last);
                  const tail = last.lastChild, head = continuation.firstChild;
                  const range = document.createRange();
                  range.setStart(tail, tail.length - 28);
                  range.setEnd(head, 37);
                  getSelection().removeAllRanges();
                  getSelection().addRange(range);
                  return [tail.data.slice(-28).trimStart(), head.data.slice(0, 37).trimEnd()];
                }""")
                page.locator("#readerBookmarksToggle").click()
                page.locator("#readerBookmarkSave").click()
                link = page.locator(".reader-bookmarks a").evaluate("a => a.href")
                with self.page(mode) as (recipient, _):
                    recipient.goto(link)
                    expect(recipient.locator("#readerAnnounce")).to_contain_text("continues in the main text")
                    actual = recipient.evaluate("""() => Array.from(
                      CSS.highlights.get('reader-saved-quote'), r => r.toString())""")
                    self.assertEqual(actual, expected)
                page.goto(link)
                expect(page.locator("#readerAnnounce")).to_contain_text("Saved quotation located.")
                page.locator("#readerBookmarksToggle").click()
                expect(page.locator(".reader-bookmark-quotation").first).to_have_text("\n\n".join(expected))

    def test_arbitrary_reversed_passages_are_not_a_legacy_quotation(self):
        with self.page("root") as (page, _):
            self.visit(page, "root")
            page.evaluate("""() => {
              const a = document.getElementById('p-7154addc987c');
              let b = a.nextElementSibling;
              while (b && !b.matches('p[data-passage]:not([data-reader-exclude])')) b = b.nextElementSibling;
              if (!b) throw Error('The next source paragraph is missing');
              a.before(b);
              const text = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
              const chunks = [];
              while (text.nextNode()) {
                const node = text.currentNode;
                if (!node.parentElement.closest('.footnote-ref,[data-reader-exclude]') && node.length >= 20) chunks.push(node);
              }
              const tail = chunks.at(-1);
              if (!tail) throw Error('The next source paragraph has no selectable text');
              const range = document.createRange();
              range.setStart(tail, tail.length - 20);
              range.setEnd(a.firstChild, 30);
              getSelection().removeAllRanges();
              getSelection().addRange(range);
            }""")
            page.locator("#readerBookmarksToggle").click()
            page.locator("#readerBookmarkSave").click()
            url = page.locator(".reader-bookmarks a").evaluate("a => a.href")
            page.goto(url)
            expect(page.locator("#readerAnnounce")).to_contain_text("no longer matches")
            self.assertFalse(page.evaluate("CSS.highlights.has('reader-saved-quote')"))

    def test_multiple_quotations_in_one_paragraph_remain_independent(self):
        with self.page("root", service_workers="block") as (page, _):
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

    def test_review_and_save_shifted_quotation_without_replacing_the_original(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=(mode == "docs"), service_workers="block") as (page, _):
                state = self.install_quotation_fixture(page)
                self.visit(page, mode, fragment="#quote-fixture-first")
                self.select_fixture_quotation(page)
                page.locator("#readerBookmarksToggle").click()
                page.locator("#readerBookmarkName").fill("Private quotation title")
                page.locator("#readerBookmarkNote").fill("Private saved note")
                page.locator("#readerBookmarkSave").click()
                records = """() => Object.keys(localStorage).filter(k => k.startsWith('reader:bookmark:quote:'))
                    .map(k => JSON.parse(localStorage.getItem(k)))"""
                expect(page.locator(".reader-bookmarks a")).to_have_count(1)
                original, = page.evaluate(records)
                page.locator(".reader-bookmarks a").click()
                old_url = page.url
                state["insertion"] = "Corrected introduction. "
                page.reload()
                expect(page.locator("#readerAnnounce")).to_contain_text("no longer matches")
                page.locator("#readerNotebookToggle").click()
                page.locator(".reader-bookmarks a").click()
                panel = page.locator("#readerQuoteRecovery")
                expect(panel).to_be_visible()
                expect(panel).to_contain_text(state["insertion"].strip())
                expect(panel.locator("mark")).to_have_text("freedom and responsibility remain. A second paragraph.")
                link = panel.locator("a").evaluate("a => a.href")
                self.assertNotEqual(link, old_url)
                self.assertNotIn("Private", link)
                self.assertEqual(page.evaluate(records), [original])
                save = page.locator("#readerQuoteRecoverySave")
                page.locator("#readerBookmarkNote").fill("Unsaved draft")
                expect(save).to_be_disabled()
                page.locator("#readerBookmarkNote").fill(original["note"])
                expect(save).to_be_enabled()

                # The original selectors must not silently skip new prose
                # inserted between two otherwise unique matching passages.
                page.evaluate("""() => document.getElementById('quote-fixture-second')
                    .insertAdjacentHTML('beforebegin', '<p id="inserted">Intervening text.</p>')""")
                save.click()
                expect(page.locator("#readerBookmarksDialog > .reader-dialog-body > [role=status]")).to_contain_text("text changed")
                self.assertEqual(page.evaluate(records), [original])
                page.locator("#inserted").evaluate("el => el.remove()")
                page.locator(".reader-bookmarks a").click()
                save.click()
                expect(page.locator(".reader-bookmarks a")).to_have_count(2)
                expect(panel).to_be_hidden()
                saved = page.evaluate(records)
                self.assertIn(original, saved)
                copy, = [record for record in saved if record != original]
                self.assertEqual(copy["name"], original["name"])
                self.assertEqual(copy["note"], original["note"])
                self.assertNotEqual(copy["quote"]["id"], original["quote"]["id"])
                self.assertEqual(copy["quote"]["parts"][0]["start"], 1200 + len(state["insertion"]))
                self.assertEqual([p["exact"] for p in copy["quote"]["parts"]],
                                 [p["exact"] for p in original["quote"]["parts"]])
                page.goto(link)
                expect(page.locator("#readerAnnounce")).to_have_text("Saved quotation located.")
                self.assertTrue(page.evaluate("CSS.highlights.has('reader-saved-quote')"))
                page.goto(old_url)
                expect(page.locator("#readerAnnounce")).to_contain_text("no longer matches")
                self.assertEqual(len(page.evaluate(records)), 2)

    def test_changed_quotation_is_retained_without_rebinding(self):
        with self.page("root", service_workers="block") as (page, _):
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
            expect(page.locator("#readerQuoteRecovery")).to_contain_text("No single exact match")
            expect(page.locator("#readerQuoteRecoverySave")).to_be_hidden()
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
        with self.page("root", service_workers="block") as (page, _):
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
        with self.page("root", init=flaky, service_workers="block") as (page, _):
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


    def research_entries(self):
        records = [entry(document=("thesis", "outline", "summary")[number % 3], anchor=f"research-p-{number}",
                         name=f"Research entry {number}", section=f"Section {number % 4}",
                         excerpt=f"Preserved excerpt {number}",
                         note=f"Personal research note {number}" if number % 2 == 0 else "", updatedAt=number + 100)
                   for number in range(85)]
        records[80]["note"] = "Earlier notes. " * 150 + "late-needle full annotation"
        return records

    def test_searchable_notebook_paginates_and_exports_every_matching_entry(self):
        records = self.research_entries()
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                self.visit(page, mode)
                page.locator("#readerNotebookToggle").click()
                expect(page.locator("#readerNotebookSearch")).to_be_focused()
                expect(page.locator("#readerBookmarkScope")).to_have_value("edition")
                self.upload(page, payload(records))
                expect(page.locator("#readerNotebookCount")).to_contain_text("85 matching entries")
                expect(page.locator(".reader-bookmarks > li")).to_have_count(40)
                page.locator("#readerNotebookMore").click()
                expect(page.locator(".reader-bookmarks > li")).to_have_count(80)
                page.locator("#readerNotebookMore").click()
                expect(page.locator(".reader-bookmarks > li")).to_have_count(85)
                expect(page.locator("#readerNotebookMore")).not_to_be_visible()
                original_url = page.url
                page.locator("#readerNotebookSearch").fill("late-needle")
                expect(page.locator(".reader-bookmarks > li")).to_have_count(1)
                expect(page.locator(".reader-bookmark-saved-note mark")).to_have_text("late-needle")
                expect(page.locator(".reader-bookmark-saved-note")).to_contain_text("full annotation")
                self.assertEqual(page.url, original_url, "Private notebook queries must not enter the URL")
                with page.expect_download() as downloaded:
                    page.locator("#readerNotebookExport").click()
                backup = json.loads(Path(downloaded.value.path()).read_bytes())
                self.assertEqual(len(backup["bookmarks"]), 85, "Full backups ignore active filters")
                page.locator("#readerNotebookClear").click()
                page.locator("#readerNotebookSearch").fill("research")
                expect(page.locator(".reader-bookmarks > li")).to_have_count(40)
                with page.expect_download() as downloaded:
                    page.locator("#readerNotebookExportMatching").click()
                markdown = Path(downloaded.value.path()).read_text()
                for number in range(85):
                    self.assertIn(f"Research entry {number}", markdown)
                self.assertIn("late-needle full annotation", markdown)
                expect(page.locator("#readerNotebookStatus")).to_contain_text("85 matching entries exported")
                page.locator("#readerNotebookClear").click()
                page.locator("#readerBookmarkScope").select_option("summary")
                page.locator("#readerNotebookNotes").select_option("without")
                expected = sum(record["documentId"] == "summary" and not record["note"].strip() for record in records)
                expect(page.locator(".reader-bookmarks > li")).to_have_count(expected)
                page.locator("#readerNotebookKind").select_option("quotations")
                expect(page.locator("#readerNotebookCount")).to_contain_text("0 matching entries")
                expect(page.locator("#readerNotebookExportMatching")).to_be_disabled()

    def test_notebook_filtering_retains_drafts_and_refreshes_when_another_tab_changes_notes(self):
        records = self.research_entries()
        with self.page("root") as (page, context):
            self.visit(page, "root")
            page.locator("#readerNotebookToggle").click()
            self.upload(page, payload(records))
            page.locator("#readerNotebookSearch").fill("late-needle")
            page.get_by_role("button", name="Edit bookmark: Research entry 80", exact=True).click()
            page.locator("#readerBookmarkNote").fill("An unsaved private interpretation")
            page.locator("#readerNotebookSearch").fill("no-matching-entry")
            page.locator("#readerNotebookSort").select_option("document")
            page.locator("#readerNotebookClear").click()
            expect(page.locator("#readerBookmarkNote")).to_have_value("An unsaved private interpretation")
            page.locator("#readerNotebookSearch").fill("late-needle")
            page.get_by_role("button", name="Edit bookmark: Research entry 80", exact=True).click()
            expect(page.locator("#readerBookmarkNote")).to_have_value("An unsaved private interpretation")
            with page.expect_download() as downloaded:
                page.locator("#readerNotebookExportMatching").click()
            self.assertNotIn("An unsaved private interpretation", Path(downloaded.value.path()).read_text())
            expect(page.locator("#readerNotebookStatus")).to_contain_text("Unsaved edits are not included")
            other = context.new_page()
            self.visit(other, "root")
            other.evaluate("""() => {
              const key = 'reader:bookmark:summary:research-p-80';
              const record = JSON.parse(localStorage.getItem(key));
              record.note = 'A newer saved interpretation'; record.updatedAt = 9000;
              localStorage.setItem(key, JSON.stringify(record));
            }""")
            expect(page.locator("#readerNotebookCount")).to_contain_text("0 matching entries")
            expect(page.locator("#readerBookmarkNote")).to_have_value("An unsaved private interpretation")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkConflict")).to_be_visible()
            expect(page.locator("#readerBookmarkConflictNote")).to_have_text("A newer saved interpretation")
            expect(page.locator("#readerBookmarkNote")).to_have_value("An unsaved private interpretation")
            other.close()

    def test_notebook_type_filter_opens_the_exact_saved_quotation(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True, service_workers="block") as (page, _):
                self.install_quotation_fixture(page)
                self.visit(page, mode, fragment="#quote-fixture-first")
                self.select_fixture_quotation(page, backwards=True)
                page.locator("#readerBookmarksToggle").click()
                page.locator("#readerBookmarkName").fill("Collected argument")
                page.locator("#readerBookmarkNote").fill("Preserve precision")
                page.locator("#readerBookmarkSave").click()
                expect(page.locator("#readerBookmarkSave")).to_be_disabled()
                page.keyboard.press("Escape")
                page.locator("#readerNotebookToggle").click()
                self.upload(page, payload([entry(document="summary", name="A study-aid passage")]))
                page.locator("#readerNotebookKind").select_option("quotations")
                page.locator("#readerNotebookSearch").fill("precision argument")
                expect(page.locator(".reader-bookmarks > li")).to_have_count(1)
                link = page.locator(".reader-bookmarks a")
                self.assertIn("?quote=", link.get_attribute("href"))
                link.click()
                expect(page.locator("#readerBookmarksDialog")).not_to_be_visible()
                expect(page.locator("#readerAnnounce")).to_have_text("Saved quotation located.")
                self.assertTrue(page.evaluate("CSS.highlights.has('reader-saved-quote')"))
                page.locator("#readerNotebookToggle").click()
                page.locator("#readerNotebookClear").click()
                page.locator("#readerBookmarkScope").select_option("summary")
                self.assertIn(smoke.READERS["summary"], page.locator(".reader-bookmarks a").get_attribute("href"))

    def test_saved_entry_markers_reopen_later_quote_segments_without_altering_text(self):
        expected = "freedom and responsibility remain.\n\nA second paragraph."
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True, service_workers="block") as (page, _):
                self.install_quotation_fixture(page)
                self.visit(page, mode, fragment="?q=freedom&route=honors&step=the-argument#quote-fixture-first")
                original = [page.locator("#quote-fixture-" + name).inner_html() for name in ("first", "second")]
                self.select_fixture_quotation(page)
                page.locator("#readerBookmarksToggle").click()
                page.locator("#readerBookmarkName").fill("Cross-paragraph quotation")
                page.locator("#readerBookmarkNote").fill("Reopen from either paragraph.")
                page.locator("#readerBookmarkSave").click()
                expect(page.locator("#readerBookmarkSave")).to_be_disabled()
                markers = page.locator("[data-reader-saved-passage]")
                expect(markers).to_have_count(2)
                for name in ("first", "second"):
                    marker = page.locator('[data-reader-saved-passage="quote-fixture-' + name + '"]')
                    expect(marker).to_have_text("1 saved entry")
                    self.assertTrue(marker.evaluate("button => button.parentElement.previousElementSibling.id === button.dataset.readerSavedPassage"))
                page.keyboard.press("Escape")
                later = page.locator('[data-reader-saved-passage="quote-fixture-second"]')
                later.click()
                expect(page.locator("#readerPassageBookmarks")).to_be_visible()
                self.assertTrue(page.locator("#readerPassageBookmarkChoice").evaluate("""select => {
                  const bounds = select.getBoundingClientRect(), body = select.closest('.reader-dialog-body').getBoundingClientRect();
                  return bounds.top >= body.top && bounds.bottom <= body.bottom;
                }"""), "The passage chooser must open in view after a previous notebook visit")
                expect(page.locator("#readerPassageBookmarkChoice option")).to_have_count(1)
                expect(page.locator(".reader-bookmark-quotation")).to_have_text(expected)
                expect(page.locator("#readerBookmarkNote")).to_have_value("Reopen from either paragraph.")
                link = page.locator("#readerPassageBookmarkRead")
                params = parse_qs(urlsplit(link.get_attribute("href")).query)
                self.assertEqual(params["q"], ["freedom"])
                self.assertEqual(params["route"], ["honors"])
                self.assertEqual(params["step"], ["the-argument"])
                self.assertTrue(params["quote"][0].startswith("v1."))
                link.click()
                expect(page.locator("#readerAnnounce")).to_have_text("Saved quotation located.")
                self.assertEqual(page.evaluate("location.hash"), "#quote-fixture-first")
                self.assertEqual([page.locator("#quote-fixture-" + name).inner_html() for name in ("first", "second")], original)

                # Capturing across the new sibling control still finds the same
                # quotation identity and exact source offsets, never its label.
                self.select_fixture_quotation(page, backwards=True)
                page.locator("#readerBookmarksToggle").click()
                expect(page.locator(".reader-bookmark-quotation")).to_have_text(expected)
                expect(page.locator("#readerBookmarkName")).to_have_value("Cross-paragraph quotation")
                expect(page.locator("#readerBookmarkSave")).to_be_disabled()
                expect(page.locator("#readerPassageBookmarks")).to_be_hidden()
                page.keyboard.press("Escape")
                page.reload()
                expect(markers).to_have_count(2)
                later.click()
                page.keyboard.press("Escape")
                expect(later).to_be_focused()
                page.emulate_media(media="print")
                expect(later).not_to_be_visible()

    def test_passage_chooser_keeps_filters_and_drafts_through_imports_and_removals(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True, service_workers="block") as (page, _):
                self.install_quotation_fixture(page)
                self.visit(page, mode, fragment="#quote-fixture-first")
                for selector, name in [("em", "Freedom quote"), ("strong", "Responsibility quote")]:
                    page.locator("#quote-fixture-first " + selector).evaluate("""node => {
                      const range = document.createRange(); range.selectNodeContents(node);
                      getSelection().removeAllRanges(); getSelection().addRange(range);
                    }""")
                    page.locator("#readerBookmarksToggle").click()
                    page.locator("#readerBookmarkName").fill(name)
                    page.locator("#readerBookmarkNote").fill("Saved notes for " + name)
                    page.locator("#readerBookmarkSave").click()
                    expect(page.locator("#readerBookmarkSave")).to_be_disabled()
                    page.keyboard.press("Escape")
                page.locator("#readerNotebookToggle").click()
                self.upload(page, payload([
                    entry(anchor="quote-fixture-first", name="Whole passage"),
                    entry(document="summary", anchor="quote-fixture-first", name="Another document"),
                    entry(anchor="missing-passage", name="Retained missing passage"),
                ]))
                expect(page.locator("#readerNotebookStatus")).to_contain_text("3 imported")
                page.locator("#readerNotebookSearch").fill("not-in-any-saved-entry")
                page.locator("#readerNotebookKind").select_option("quotations")
                page.locator("#readerBookmarkScope").select_option("summary")
                page.keyboard.press("Escape")
                marker = page.locator('[data-reader-saved-passage="quote-fixture-first"]')
                expect(marker).to_have_text("3 saved entries")
                expect(page.locator("[data-reader-saved-passage]")).to_have_count(1)
                marker.click()
                choice = page.locator("#readerPassageBookmarkChoice")
                self.assertEqual(page.locator("#readerBookmarksDialog > .reader-dialog-body").evaluate("body => body.scrollTop"), 0)
                expect(choice.locator("option")).to_have_count(3)
                expect(page.locator("#readerNotebookSearch")).to_have_value("not-in-any-saved-entry")
                expect(page.locator("#readerNotebookKind")).to_have_value("quotations")
                expect(page.locator("#readerBookmarkScope")).to_have_value("summary")
                choice.select_option(label="Quotation · Freedom quote")
                page.locator("#readerBookmarkNote").fill("An unfinished interpretation")
                choice.select_option(label="Passage · Whole passage")
                expect(page.locator("#readerBookmarkName")).to_have_value("Whole passage")
                choice.select_option(label="Quotation · Freedom quote")
                expect(page.locator("#readerBookmarkNote")).to_have_value("An unfinished interpretation")

                imported = page.evaluate("""() => Object.keys(localStorage).filter(key => key.startsWith('reader:bookmark:quote:'))
                  .map(key => JSON.parse(localStorage.getItem(key))).find(record => record.name === 'Freedom quote')""")
                imported["note"] = "A newer imported interpretation"
                imported["updatedAt"] += 1000
                self.upload(page, json.dumps(dict(format="kissinger-reading-notebook", version=2, bookmarks=[imported])).encode())
                expect(page.locator("#readerNotebookStatus")).to_contain_text("1 imported")
                expect(page.locator("#readerBookmarkNote")).to_have_value("An unfinished interpretation")
                expect(marker).to_have_text("3 saved entries")
                page.locator("#readerBookmarkSave").click()
                expect(page.locator("#readerBookmarkConflictNote")).to_have_text("A newer imported interpretation")
                page.locator("#readerBookmarkUseSaved").click()
                expect(page.locator("#readerBookmarkNote")).to_have_value("A newer imported interpretation")
                expect(choice).to_have_value("reader:bookmark:quote:thesis:" + imported["quote"]["id"])
                page.locator("#readerNotebookClear").click()
                for name, remaining in [("Whole passage", 2), ("Responsibility quote", 1), ("Freedom quote", 0)]:
                    page.get_by_role("button", name="Remove bookmark: " + name, exact=True).click()
                    if remaining:
                        expect(marker).to_have_text(str(remaining) + (" saved entry" if remaining == 1 else " saved entries"))
                        expect(choice.locator("option")).to_have_count(remaining)
                    else:
                        expect(marker).to_have_count(0)
                        expect(choice).to_be_disabled()
                        expect(page.locator("#readerPassageBookmarksStatus")).to_contain_text("No saved entries remain")
                expect(page.locator(".reader-bookmarks > li")).to_have_count(2)
                page.keyboard.press("Escape")
                expect(page.locator("#readerBookmarksToggle")).to_be_focused()

    def test_saved_markers_follow_storage_events_while_closed_and_preserve_open_drafts(self):
        with self.page("root") as (page, context):
            self.visit(page, "root", fragment="#the-argument")
            marker = page.locator('[data-reader-saved-passage="the-argument"]')
            expect(marker).to_have_count(0)
            other = context.new_page()
            self.visit(other, "root", fragment="#the-argument")
            other.locator("#readerBookmarksToggle").click()
            other.locator("#readerBookmarkName").fill("Saved elsewhere")
            other.locator("#readerBookmarkNote").fill("The original saved note")
            other.locator("#readerBookmarkSave").click()
            expect(other.locator("#readerBookmarkSave")).to_be_disabled()
            expect(marker).to_have_text("1 saved entry")
            marker.click()
            page.locator("#readerBookmarkNote").fill("Keep my local draft")
            other.locator("#readerBookmarkName").fill("Renamed elsewhere")
            other.locator("#readerBookmarkNote").fill("The later saved note")
            other.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerPassageBookmarkChoice option")).to_have_text("Passage · Renamed elsewhere")
            expect(page.locator("#readerBookmarkNote")).to_have_value("Keep my local draft")
            page.locator("#readerBookmarkSave").click()
            expect(page.locator("#readerBookmarkConflictNote")).to_have_text("The later saved note")
            other.evaluate("localStorage.clear()")
            expect(marker).to_have_count(0)
            expect(page.locator("#readerPassageBookmarksStatus")).to_contain_text("No saved entries remain")
            expect(page.locator("#readerBookmarkNote")).to_have_value("Keep my local draft")
            other.close()


if __name__ == "__main__":
    unittest.main()
