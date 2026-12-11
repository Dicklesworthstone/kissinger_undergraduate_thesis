"""Real-browser regression checks for both supported GitHub Pages roots.

Run: CHROMIUM_EXECUTABLE=/path/to/chromium python3 tests/browser_smoke.py
Install Playwright and its Chromium browser first if no executable is provided.
Every test blocks external requests; the publication must stand on its own.
"""

from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
import os
import re
import threading
import unittest

from playwright.sync_api import sync_playwright, expect


ROOT = Path(__file__).resolve().parents[1]
PREFIX = "henry_a_kissinger_the_meaning_of_history_reflections_on_spengler_toynbee_and_kant_0aa02530_pdf_"
READERS = {
    "thesis": "kissinger_thesis.html",
    "outline": PREFIX + "mindmap_outline.html",
    "summary": PREFIX + "summary.html",
}


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


class BrowserRegressionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.servers = []
        cls.urls = {}
        for mode, directory in [("root", ROOT), ("docs", ROOT / "docs")]:
            server = ThreadingHTTPServer(
                ("127.0.0.1", 0), partial(QuietHandler, directory=str(directory))
            )
            threading.Thread(target=server.serve_forever, daemon=True).start()
            cls.servers.append(server)
            cls.urls[mode] = f"http://127.0.0.1:{server.server_port}/"
        cls.playwright = sync_playwright().start()
        launch = {"headless": True, "args": ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]}
        if os.environ.get("CHROMIUM_EXECUTABLE"):
            launch["executable_path"] = os.environ["CHROMIUM_EXECUTABLE"]
        cls.browser = cls.playwright.chromium.launch(**launch)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        for server in cls.servers:
            server.shutdown()
            server.server_close()

    @contextmanager
    def page(self, mode, *, javascript=True, mobile=False, init=None, color_scheme="light", service_workers="allow"):
        context = self.browser.new_context(
            java_script_enabled=javascript,
            service_workers=service_workers,
            viewport={"width": 390, "height": 844} if mobile else {"width": 1440, "height": 960},
            reduced_motion="reduce",
            color_scheme=color_scheme,
        )
        external, errors, failed = [], [], []

        def route(request):
            if request.request.url.startswith(self.urls[mode]):
                request.continue_()
            else:
                external.append(request.request.url)
                request.abort()

        context.route("**/*", route)
        if init:
            context.add_init_script(init)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("response", lambda response: failed.append(response.url) if response.status >= 400 else None)
        try:
            yield page, context
            self.assertEqual(errors, [], "Unexpected browser errors")
            self.assertEqual(failed, [], "Missing local publication files")
            self.assertEqual(external, [], "Reader attempted an external runtime request")
        finally:
            context.close()

    def visit(self, page, mode, document="thesis", fragment=""):
        page.goto(self.urls[mode] + READERS[document] + fragment, wait_until="networkidle")

    def test_bookmark_selected_passages_and_return_after_reload(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                self.visit(page, mode)
                name = page.get_by_label("Bookmark name (optional)")
                bookmarks = page.get_by_role("dialog", name="Bookmarks")
                expected = []
                for number, label in [(20, "On historical time"), (60, "On freedom")]:
                    passage = page.locator("#reader p[data-passage]").nth(number)
                    passage.scroll_into_view_if_needed()
                    anchor = passage.get_attribute("id")
                    expected.append(anchor)
                    passage.evaluate("""p => {
                        const range = document.createRange();
                        range.selectNodeContents(p);
                        getSelection().removeAllRanges();
                        getSelection().addRange(range);
                    }""")
                    page.get_by_role("button", name="Bookmarks", exact=True).click()
                    name.fill(label)
                    name.press("Enter")
                    expect(bookmarks.get_by_role("link", name=label, exact=False)).to_have_attribute(
                        "href", re.compile(r"^\?quote=[^#]+#" + re.escape(anchor) + "$"))
                    page.keyboard.press("Escape")

                self.visit(page, mode, document="outline")
                page.locator("#readerBookmarksToggle").click()
                expect(bookmarks.get_by_text("No saved passages yet.")).to_be_visible()
                self.visit(page, mode)
                page.locator("#readerBookmarksToggle").click()
                expect(bookmarks.get_by_role("link")).to_have_count(2)
                bookmarks.get_by_role("link", name="On freedom", exact=False).click()
                expect(page.locator("#" + expected[1])).to_be_focused()
                self.assertEqual(page.evaluate("location.hash"), "#" + expected[1])
                page.locator("#readerBookmarksToggle").click()
                expect(name).to_have_value("On freedom")
                name.fill("Freedom and necessity")
                bookmarks.get_by_role("button", name="Update name").click()
                expect(bookmarks.get_by_role("link", name="Freedom and necessity", exact=False)).to_be_visible()
                bookmarks.get_by_role("button", name="Remove bookmark: On historical time").click()
                expect(bookmarks.get_by_role("link")).to_have_count(1)
                self.visit(page, mode)
                page.locator("#readerBookmarksToggle").click()
                expect(bookmarks.get_by_role("link")).to_have_count(1)

    def test_bookmarks_without_storage_or_clipboard_permission(self):
        denied = """Object.defineProperty(window, 'localStorage', { get() { throw Error('blocked'); } });
                    Object.defineProperty(navigator, 'clipboard', { value: undefined });"""
        with self.page("root", init=denied) as (page, _):
            self.visit(page, "root", fragment="#the-argument")
            page.locator("#readerBookmarksToggle").click()
            page.locator("#readerBookmarkSave").click()
            dialog = page.locator("#readerBookmarksDialog")
            expect(dialog.locator(".reader-dialog-body > [role=status]")).to_contain_text("Saved for this visit")
            link = dialog.get_by_role("link")
            expect(link).to_have_attribute("href", "#the-argument")
            page.locator("#readerBookmarkCopy").click()
            fallback = dialog.get_by_label("Passage link to copy")
            expect(fallback).to_be_focused()
            self.assertEqual(fallback.input_value(), page.url)
            page.keyboard.press("Escape")
            page.locator("#readerBookmarksToggle").click()
            expect(link).to_have_count(1)
            dialog.get_by_role("button", name="Remove bookmark:", exact=False).click()
            expect(link).to_have_count(0)

    def test_all_readers_are_complete_without_javascript(self):
        for mode in self.urls:
            for document, minimum_length in [("thesis", 500_000), ("summary", 300_000), ("outline", 25_000)]:
                with self.subTest(mode=mode, document=document), self.page(mode, javascript=False) as (page, _):
                    self.visit(page, mode, document)
                    text = page.locator("#reader").inner_text()
                    self.assertGreater(len(text), minimum_length)
                    self.assertNotIn("Loading thesis", text)
                    ids = page.locator("[id]").evaluate_all("els => els.map(el => el.id)")
                    self.assertEqual(len(ids), len(set(ids)), "Duplicate IDs break section and footnote links")
                    broken = page.locator('a[href^="#"]').evaluate_all(
                        "links => links.filter(a => a.hash.length > 1 && !document.getElementById(decodeURIComponent(a.hash.slice(1)))).map(a => a.hash)"
                    )
                    self.assertEqual(broken, [])

    def test_search_finds_passages_and_preserves_literal_input(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                self.visit(page, mode)
                page.locator("#readerSearchToggle").click()
                expect(page.locator("#readerSearchInput")).to_be_focused()
                page.locator("#readerSearchInput").fill("necessity and freedom")
                expect(page.locator("#readerSearchResults a[data-reader-target]").first).to_be_visible()
                target = page.locator("#readerSearchResults a[data-reader-target]").first.get_attribute("data-reader-target")
                page.locator("#readerSearchResults a[data-reader-target]").first.click()
                expect(page.locator("#readerSearchDialog")).not_to_be_visible()
                self.assertEqual(page.evaluate("decodeURIComponent(location.hash.slice(1))"), target)
                page.wait_for_function("id => document.getElementById(id).getBoundingClientRect().top < 500", arg=target)
                page.locator("#readerSearchToggle").click()
                page.locator("#readerSearchInput").fill('<img src=x onerror="window.injected=true">')
                expect(page.locator("#readerSearchResults a[data-reader-target]")).to_have_count(0)
                self.assertIsNone(page.evaluate("window.injected"))
                page.keyboard.press("Escape")
                expect(page.locator("#readerSearchToggle")).to_be_focused()

    def test_mobile_contents_can_reach_late_chapters(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                self.visit(page, mode)
                page.locator("#readerContentsToggle").click()
                expect(page.locator("#readerContentsFilter")).to_be_focused()
                page.locator("#readerContentsFilter").fill("responsibility")
                link = page.locator('#readerContentsDialog a[href="#the-sense-of-responsibility"]')
                expect(link).to_be_visible()
                link.click()
                expect(page.locator("#readerContentsDialog")).not_to_be_visible()
                self.assertEqual(page.evaluate("location.hash"), "#the-sense-of-responsibility")
                self.assertLess(page.locator("#the-sense-of-responsibility").bounding_box()["y"], 500)
                self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 391)

    def test_lookup_printed_number_and_scan_leaf(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + "facsimile.html")
                number = page.get_by_label("Find a printed page, scan leaf, or source note")
                for query, target in [("260", "scan-n267"), ("n0", "scan-n0"), ("III", "scan-n4")]:
                    number.fill(query)
                    number.press("Enter")
                    expect(page.locator("tr:target")).to_have_attribute("id", target)
                number.fill("228")
                number.press("Enter")
                choices = page.locator("#page-lookup-results a")
                expect(choices).to_have_count(2)
                choices.last.click()
                expect(page.locator("tr:target")).to_have_attribute("data-printed", "228")
                selected = urlsplit(page.url).fragment
                number.fill("9999")
                number.press("Enter")
                expect(page.locator("#page-lookup-results")).to_contain_text("No matching page")
                self.assertEqual(urlsplit(page.url).fragment, selected)

    def test_lookup_printed_footnote_number(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + "facsimile.html")
                search = page.locator("#page-number")
                search.fill("p. 96, note 2")
                search.press("Enter")
                target = page.locator("li:target")
                expect(target).to_have_attribute("id", "scan-n100-note-2")
                expect(target).to_be_focused()
                page.reload()
                expect(target).to_be_visible()
                search.fill("96, note 99")
                search.press("Enter")
                expect(page.locator("#page-lookup-results")).to_contain_text("No verified footnote")
                link = target.get_by_role("link", name="Note 2 in the text")
                marker = link.get_attribute("href").split("#")[1]
                link.click()
                expect(page.locator("sup.footnote-ref a:target")).to_have_attribute("id", marker)

    def test_find_note_wording_on_scan_pages(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + "facsimile.html")
                search = page.locator("#page-number")
                search.fill("[^arg-7]")
                search.press("Enter")
                expect(page.locator("li:target")).to_be_focused()
                expect(page.locator('li:target a[href^="sources.html#"]')).to_have_attribute("href", "sources.html#source-note-arg-7")
                search.fill("[^2_7]")
                search.press("Enter")
                choices = page.locator("#page-lookup-results a")
                # Both forms of evidence now point to n285 after collation.
                expect(page.locator("li:target")).to_have_attribute("id", "scan-n285-source-note-2_7")
                expect(page.locator("#scan-n285-note-2")).to_be_visible()
                expect(choices).to_have_count(0)
                search.fill("[^sp-27_2]")
                search.press("Enter")
                expect(choices).to_have_count(2)
                expect(choices.first).to_contain_text("n46 · matching words")
                expect(choices.last).to_contain_text("n118 · printed note 2")
                choices.last.click()
                expect(page.locator("li:target")).to_have_attribute("id", "scan-n118-note-2")
                page.reload()
                expect(page.locator("li:target")).to_be_visible()
                page.locator('li:target a[href^="sources.html#"]').click()
                expect(page.locator("article:target")).to_have_attribute("id", "source-note-sp-27_2")
                expect(page.locator("article:target")).to_be_visible()

    def test_lookup_short_notes_and_notes_without_a_scan(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + "facsimile.html")
                search = page.locator("#page-number")
                search.fill("[^SP-1F]")
                search.press("Enter")
                expect(page.locator("li:target")).to_have_attribute("id", "scan-n59-note-1")
                expect(page.locator("li:target")).to_be_focused()
                search.fill("[^arg-1]")
                search.press("Enter")
                results = page.locator("#page-lookup-results")
                expect(results).to_contain_text("no verified scan location")
                expect(results.locator("a")).to_have_attribute("href", "sources.html#source-note-arg-1")
                search.fill("[^invented]")
                search.press("Enter")
                expect(results).to_contain_text("Unknown source-note label")
                expect(results.locator("a")).to_have_count(0)

    def test_scanned_page_round_trip_without_javascript(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, javascript=False, mobile=True) as (page, _):
                page.goto(self.urls[mode])
                page.get_by_role("link", name="Find a scanned page").click()
                row = page.locator("#scan-n267")
                expect(row).to_contain_text("260")
                passage_link = row.get_by_role("link", name="Read passage")
                anchor = passage_link.get_attribute("href").split("#")[1]
                passage_link.click()
                expect(page.locator(":target")).to_have_attribute("id", anchor)
                links = page.locator(f'[id="{anchor}"] + .scan-passage')
                expect(links.locator('a[href*="/page/n267/"]')).to_have_count(1)
                links.locator('a[href="facsimile.html#scan-n267"]').click()
                expect(page.locator("tr:target")).to_have_attribute("id", "scan-n267")
                self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 391)

    def test_additional_passage_and_source_note_routes_without_javascript(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, javascript=False, mobile=True) as (page, _):
                page.goto(self.urls[mode] + "facsimile.html")
                extra = page.locator('details:has(a[href^="kissinger_thesis.html?"])').first
                row_id = extra.evaluate("node => node.closest('tr').id")
                extra.locator("summary").click()
                passage = extra.locator('a[href^="kissinger_thesis.html?"]').first
                anchor = urlsplit(passage.get_attribute("href")).fragment
                passage.click()
                expect(page.locator(":target")).to_have_attribute("id", anchor)
                controls = page.locator(f'[id="{anchor}"] + .scan-passage')
                controls.locator(f'a[href="facsimile.html#{row_id}"]').click()
                expect(page.locator("tr:target")).to_have_attribute("id", row_id)

                notes = page.locator('details:has([data-note-label])').first
                notes.locator("summary").click()
                note = notes.locator('a[href^="kissinger_thesis.html#source-note-"]').first
                anchor = urlsplit(note.get_attribute("href")).fragment
                note.click()
                expect(page.locator(":target")).to_have_attribute("id", anchor)
                expect(page.locator(":target")).to_be_visible()
                self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 391)

    def test_footnote_preview_does_not_move_the_reader(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                self.visit(page, mode)
                reference = page.locator("sup.footnote-ref a").first
                reference.scroll_into_view_if_needed()
                before = page.evaluate("scrollY")
                reference.click()
                expect(page.locator("#readerNoteDialog")).to_be_visible()
                self.assertIn("Kant", page.locator("#readerNoteDialog").inner_text())
                self.assertLess(abs(before - page.evaluate("scrollY")), 5)
                page.keyboard.press("Escape")
                expect(reference).to_be_focused()
                self.assertLess(abs(before - page.evaluate("scrollY")), 5)

    def test_preview_shows_only_the_clicked_printed_citation(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                self.visit(page, mode)
                dialog = page.locator("#readerNoteDialog")
                # Find two actual occurrences of one note so the test also
                # works when subsequent collations repair a reused label.
                pair = page.evaluate("""() => {
                    for (const note of document.querySelectorAll('.footnote-item')) {
                        const printed = note.querySelector('[data-printed-citation]');
                        if (!printed) continue;
                        const first = printed.dataset.printedCitation;
                        const other = [...note.querySelectorAll('.footnote-backref')].map(a => a.hash.slice(1))
                            .find(id => id !== first);
                        if (other) return [first, other, printed.querySelector('a[href^="facsimile.html"]').hash.slice(1)];
                    }
                }""")
                self.assertIsNotNone(pair)
                first, other, index_id = pair
                page.locator(f'sup.footnote-ref a[id="{first}"]').click()
                printed = dialog.locator("[data-printed-citation]")
                expect(printed).to_have_count(1)
                expect(printed).to_have_attribute("data-printed-citation", first)
                printed.get_by_role("link", name="index").click()
                expect(page.locator("li:target")).to_have_attribute("id", index_id)
                page.locator('li:target a[href^="kissinger_thesis.html#"]').click()
                expect(page.locator("sup.footnote-ref a:target")).to_have_attribute("id", first)
                page.locator(f'sup.footnote-ref a[id="{other}"]').click()
                expect(dialog).to_be_visible()
                expect(dialog.locator(f'[data-printed-citation="{first}"]')).to_have_count(0)

    def test_follow_named_chapter_from_footnote_preview(self):
        target = "history-and-mans-experience-of-morality-kant"
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                self.visit(page, mode)
                note_id = page.locator('li[data-source-note="arg-2"]').get_attribute("id")
                page.locator(f'sup.footnote-ref a[href="#{note_id}"]').first.click()
                dialog = page.locator("#readerNoteDialog")
                dialog.locator(f'a[href="#{target}"]').click()
                expect(dialog).not_to_be_visible()
                expect(page.locator("#" + target)).to_be_focused()
                self.assertEqual(page.evaluate("location.hash"), "#" + target)

    def test_source_note_permalink_from_preview_and_legacy_numbered_target(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                self.visit(page, mode)
                reference = page.locator("sup.footnote-ref a").first
                numbered = reference.get_attribute("href")
                stable = page.locator(numbered + " .source-note-meta").get_attribute("id")
                reference.click()
                dialog = page.locator("#readerNoteDialog")
                expect(dialog).to_be_visible()
                expect(dialog.locator("#readerNoteGoTo")).to_have_attribute("href", "#" + stable)
                expect(dialog.locator("#readerNoteSources")).to_have_attribute("href", "sources.html#" + stable)
                dialog.locator(".source-note-link").click()
                expect(dialog).not_to_be_visible()
                expect(page.locator("#" + stable)).to_be_focused()
                self.assertEqual(page.evaluate("decodeURIComponent(location.hash.slice(1))"), stable)
                page.reload(wait_until="networkidle")
                self.assertLess(page.locator("#" + stable).bounding_box()["y"], 500)
                self.visit(page, mode, fragment=numbered)
                expect(page.locator(numbered)).to_be_visible()


    def test_explicit_resume_and_incoming_section_links(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                self.visit(page, mode)
                page.mouse.wheel(0, 500)
                page.locator("#the-sense-of-responsibility").scroll_into_view_if_needed()
                page.evaluate("window.dispatchEvent(new Event('scroll'))")
                page.wait_for_timeout(1200)
                saved_scroll = page.evaluate("scrollY")
                self.assertGreater(saved_scroll, 20_000)
                self.visit(page, mode)
                expect(page.locator("#readerResume")).to_be_visible()
                self.assertLess(page.evaluate("scrollY"), 1000, "Resume should be an explicit choice")
                page.locator("#readerResume").click()
                self.assertLess(abs(page.evaluate("scrollY") - saved_scroll), 2000)
                self.visit(page, mode, fragment="#the-argument")
                self.assertLess(page.locator("#the-argument").bounding_box()["y"], 500)
                self.assertLess(page.evaluate("scrollY"), saved_scroll)

    def test_search_paginates_and_matches_across_inline_formatting(self):
        with self.page("root") as (page, _):
            self.visit(page, "root")
            page.locator("#readerSearchToggle").click()
            page.locator("#readerSearchInput").fill("history")
            expect(page.locator("#readerSearchResults a[data-reader-target]")).to_have_count(20)
            page.locator("#readerSearchMore").click()
            expect(page.locator("#readerSearchResults a[data-reader-target]")).to_have_count(40)
            unique_targets = page.locator("#readerSearchResults a[data-reader-target]").evaluate_all(
                "links => links.map(a => a.dataset.readerTarget)"
            )
            self.assertEqual(len(unique_targets), len(set(unique_targets)))
            page.keyboard.press("Escape")
            self.visit(page, "root", document="summary")
            # A real source paragraph contains formatted text between ordinary prose.
            sample = page.locator("#reader p").evaluate_all("""paragraphs => {
                for (const p of paragraphs) {
                    const em = p.querySelector('em, strong');
                    if (!em || em.textContent.length < 3) continue;
                    const before = em.previousSibling?.textContent || '';
                    if (!before.trim()) continue;
                    const prefix = before.trim().split(/\\s+/).slice(-2).join(' ');
                    return { id: p.id, phrase: (prefix + ' ' + em.textContent).replace(/\\s+/g, ' ').trim() };
                }
                return null;
            }""")
            self.assertIsNotNone(sample)
            page.locator("#readerSearchToggle").click()
            page.locator("#readerSearchInput").fill(sample["phrase"])
            expect(page.locator(f'#readerSearchResults a[data-reader-target="{sample["id"]}"]')).to_be_visible()

    def test_reading_place_survives_toolbar_only_visit(self):
        with self.page("root") as (page, _):
            self.visit(page, "root", fragment="#the-sense-of-responsibility")
            page.mouse.wheel(0, 600)
            page.wait_for_function("localStorage.getItem('reader:position:thesis') !== null")
            self.visit(page, "root")
            saved = page.evaluate("localStorage.getItem('reader:position:thesis')")
            expect(page.locator("#readerResume")).to_be_visible()
            page.locator("#readerSettingsToggle").click()
            page.keyboard.press("Escape")
            self.visit(page, "root", document="outline")
            self.assertEqual(page.evaluate("localStorage.getItem('reader:position:thesis')"), saved)

    def test_light_theme_overrides_dark_system_preference(self):
        with self.page("root", color_scheme="dark") as (page, _):
            self.visit(page, "root")
            page.wait_for_function("document.documentElement.classList.contains('dark')")
            before = page.evaluate("getComputedStyle(document.body).backgroundColor")
            page.locator("#readerThemeToggle").click()
            page.wait_for_function("document.documentElement.classList.contains('light')")
            self.assertNotEqual(page.evaluate("getComputedStyle(document.body).backgroundColor"), before)
            page.reload(wait_until="networkidle")
            self.assertTrue(page.evaluate("document.documentElement.classList.contains('light')"))

    def test_edition_search_groups_results_and_links_to_static_passages(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode])
                phrase = page.locator("#edition-phrase")
                phrase.fill("Spengler")
                phrase.press("Enter")
                groups = page.locator(".edition-results section")
                expect(groups).to_have_count(3)
                thesis = groups.first
                expect(thesis.get_by_role("heading")).to_contain_text("Thesis")
                expect(thesis.get_by_role("link")).to_have_count(8)
                thesis.get_by_role("button").click()
                expect(thesis.get_by_role("link")).to_have_count(16)
                phrase.fill("[]*")
                phrase.press("Enter")
                expect(page.locator("#edition-search [role=status]")).to_contain_text("0 matching passages")
                phrase.fill("in the life of every person")
                phrase.press("Enter")
                result = groups.first.get_by_role("link").first
                expect(result.locator("mark")).to_have_text("In the life of every person")
                result.click()
                expect(page.locator(":target")).to_contain_text("In the life of every person")
                self.assertTrue(urlsplit(page.url).path.endswith("/kissinger_thesis.html"))
                self.assertTrue(urlsplit(page.url).fragment)
                self.assertIn("q=", urlsplit(page.url).query)

    def test_landing_remains_usable_without_scripts_or_external_services(self):
        for mode in self.urls:
            for mobile in [False, True]:
                with self.subTest(mode=mode, mobile=mobile), self.page(mode, javascript=False, mobile=mobile) as (page, _):
                    page.goto(self.urls[mode] + "index.html", wait_until="networkidle")
                    expect(page.locator('a[href="kissinger_thesis.html"]')).to_be_visible()
                    for extension in ["epub", "azw3", "mobi"]:
                        expect(page.locator(f'a[href="kissinger_thesis.{extension}"]')).to_be_visible()
                    hidden = page.locator(".reveal").evaluate_all(
                        "cards => cards.filter(card => getComputedStyle(card).opacity === '0' || getComputedStyle(card).visibility === 'hidden').length"
                    )
                    self.assertEqual(hidden, 0)
                    self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 1)

    def test_outline_and_map_round_trip_to_same_study_note(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                self.visit(page, mode, "outline")
                link = page.locator(".outline-map-link").last
                note_id = link.get_attribute("aria-describedby")
                node_id = link.get_attribute("href").split("#")[1]
                link.click()
                card = page.locator("#" + node_id)
                expect(card).to_be_in_viewport()
                expect(card).to_be_focused()
                card.get_by_role("link", name="Read in outline").click()
                self.assertTrue(page.url.endswith(READERS["outline"] + "#" + note_id))
                expect(page.locator("#" + note_id)).to_be_in_viewport()
                page.go_back()
                expect(card).to_be_in_viewport()
                page.locator("#reset-map").click()
                expect(card).to_be_hidden()
                page.go_back()
                expect(card).to_be_in_viewport()
                page.go_forward()
                expect(card).to_be_hidden()

    def test_mindmap_search_reveals_hidden_nodes_and_restores_overview(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + PREFIX + "mindmap.html", wait_until="networkidle")
                expect(page.locator(".node-card")).to_have_count(126)
                visible = lambda: page.locator(".node-card").evaluate_all("cards => cards.filter(card => card.getClientRects().length).length")
                self.assertEqual(visible(), 6)
                page.locator("#map-query").fill("Damasio")
                expect(page.locator(".node-card.is-current-match")).to_be_visible()
                self.assertIn("Damasio", page.locator(".node-card.is-current-match").inner_text())
                self.assertGreater(visible(), 6)
                self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth - innerWidth"), 1)
                page.locator("#clear-search").click()
                self.assertEqual(visible(), 6)
                page.locator("#expand-map").click()
                self.assertEqual(visible(), 126)
                page.locator("#reset-map").click()
                self.assertEqual(visible(), 6)
            with self.subTest(mode=mode, javascript=False), self.page(mode, javascript=False) as (page, _):
                page.goto(self.urls[mode] + PREFIX + "mindmap.html", wait_until="networkidle")
                self.assertEqual(page.locator(".node-card").evaluate_all("cards => cards.filter(card => card.getClientRects().length).length"), 126)

    def test_denied_storage_keeps_reader_tools_working(self):
        deny = """Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });"""
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True, init=deny) as (page, _):
                self.visit(page, mode)
                page.locator("#readerThemeToggle").click()
                page.locator("#readerSettingsToggle").click()
                expect(page.locator("#readerSettingsDialog")).to_be_visible()
                page.keyboard.press("Escape")
                page.locator("#readerSearchToggle").click()
                page.locator("#readerSearchInput").fill("history")
                expect(page.locator("#readerSearchResults a[data-reader-target]").first).to_be_visible()


class CompactResult(unittest.TextTestResult):
    def _exc_info_to_string(self, err, test):
        # Playwright can include the entire 100,000-word book in an assertion error.
        # Keep the actual traceback and call log; omit that redundant page snapshot.
        return super()._exc_info_to_string(err, test).split("\nAria snapshot:", 1)[0]


if __name__ == "__main__":
    unittest.main(verbosity=2, testRunner=unittest.TextTestRunner(resultclass=CompactResult, verbosity=2))
