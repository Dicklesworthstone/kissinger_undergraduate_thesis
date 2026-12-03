"""Exercise offline publication in Chromium, including real network failures.

Run: CHROMIUM_EXECUTABLE=/path/to/chromium python3 tests/offline_browser.py
The fixture serves the committed publication at /, /docs as its own root, and
/edition/. Failures come from the HTTP server because service-worker requests
are not reliably intercepted by Playwright's page routing.
"""

from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlencode, urlsplit
import json
import os
import re
import threading
import unittest

from playwright.sync_api import sync_playwright, expect


ROOT = Path(__file__).resolve().parents[1]
PREFIX = "henry_a_kissinger_the_meaning_of_history_reflections_on_spengler_toynbee_and_kant_0aa02530_pdf_"
THESIS = "kissinger_thesis.html"
OUTLINE = PREFIX + "mindmap_outline.html"
SUMMARY = PREFIX + "summary.html"
MINDMAP = PREFIX + "mindmap.html"
UNRELATED_CACHE = "another-publication-offline-cache"


class PublicationHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def translate_path(self, path):
        prefix = self.server.mount
        if prefix != "/":
            if not urlsplit(path).path.startswith(prefix):
                return str(Path(self.directory) / "__not_in_this_publication__")
            path = "/" + path[len(prefix):]
        return super().translate_path(path)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in self.server.failures:
            self.send_error(503, "Deliberate offline-download fixture failure")
            return
        super().do_GET()


class OfflinePublicationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.servers = {}
        cls.urls = {}
        for mode, directory, mount in [
            ("root", ROOT, "/"),
            ("docs", ROOT / "docs", "/"),
            ("subpath", ROOT, "/edition/"),
        ]:
            server = ThreadingHTTPServer(
                ("127.0.0.1", 0), partial(PublicationHandler, directory=str(directory))
            )
            server.mount = mount
            server.failures = set()
            threading.Thread(target=server.serve_forever, daemon=True).start()
            cls.servers[mode] = server
            cls.urls[mode] = f"http://127.0.0.1:{server.server_port}{mount}"
        cls.playwright = sync_playwright().start()
        launch = {
            "headless": True,
            "args": ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
        }
        executable = os.environ.get("CHROMIUM_EXECUTABLE")
        if executable:
            launch["executable_path"] = executable
        cls.browser = cls.playwright.chromium.launch(**launch)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        for server in cls.servers.values():
            server.shutdown()
            server.server_close()

    @contextmanager
    def page(self, mode):
        context = self.browser.new_context(
            service_workers="allow",
            viewport={"width": 1280, "height": 900},
            reduced_motion="reduce",
        )
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        try:
            yield page, context
            self.assertEqual(errors, [], "Unexpected browser errors")
        finally:
            self.servers[mode].failures.clear()
            context.close()

    def visit(self, page, mode, document=""):
        page.goto(self.urls[mode] + document, wait_until="domcontentloaded")
        expect(page.locator("[data-offline-panel]")).to_be_visible()
        expect(page.locator("[data-offline-save]")).to_be_enabled(timeout=30_000)

    def save(self, page):
        page.locator("[data-offline-save]").click()
        expect(page.locator("[data-offline-status]")).to_have_attribute("data-state", "saved", timeout=30_000)
        expect(page.locator("[data-offline-remove]")).to_be_visible()
        page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=30_000)

    def seed_unrelated_cache(self, page):
        page.evaluate("""async name => {
            const cache = await caches.open(name);
            await cache.put(new URL('unrelated-document.txt', location.href), new Response('unrelated data'));
        }""", UNRELATED_CACHE)

    def cache_names(self, page):
        return set(page.evaluate("caches.keys()"))

    def test_entire_edition_works_offline_at_every_publishing_root(self):
        leaves = json.loads((ROOT / "content/facsimile-index.json").read_text())["leaves"]
        comparison_page = next(leaf for leaf in leaves if leaf.get("passage"))
        comparison_leaf = comparison_page["leaf"]
        comparison_anchor = comparison_page["passage"]
        comparison_path = "facsimile.html?" + urlencode({
            "compare": "n" + str(comparison_leaf), "passage": comparison_anchor
        }) + "#scan-n" + str(comparison_leaf)
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, context):
                self.visit(page, mode)
                self.seed_unrelated_cache(page)
                self.save(page)
                scope = page.evaluate("navigator.serviceWorker.getRegistration(location.href).then(r => r.scope)")
                self.assertEqual(scope, self.urls[mode], "The worker must stay within this publication")

                context.set_offline(True)
                page.reload(wait_until="domcontentloaded")
                expect(page.locator("[data-offline-status]")).to_have_attribute("data-state", "saved")
                phrase = page.locator("#edition-phrase")
                phrase.fill("Spengler")
                phrase.press("Enter")
                expect(page.locator(".edition-results section")).to_have_count(3)
                page.locator(".edition-results section").first.get_by_role("link").first.click()
                expect(page.locator("#reader")).to_be_visible()
                self.assertTrue(urlsplit(page.url).path.endswith("/" + THESIS))
                self.assertTrue(urlsplit(page.url).fragment, "Search results must open a specific passage")
                self.assertGreater(len(page.locator("#reader").inner_text()), 500_000)

                page.locator("#readerSearchToggle").click()
                page.locator("#readerSearchInput").fill("necessity and freedom")
                hit = page.locator("#readerSearchResults a[data-reader-target]").first
                expect(hit).to_be_visible()
                target = hit.get_attribute("data-reader-target")
                hit.click()
                self.assertEqual(page.evaluate("decodeURIComponent(location.hash.slice(1))"), target)

                page.locator("#readerBookmarksToggle").click()
                page.get_by_label("Bookmark name (optional)").fill("Offline study passage")
                page.locator("#readerBookmarkSave").click()
                page.keyboard.press("Escape")

                for document, minimum in [(OUTLINE, 25_000), (SUMMARY, 300_000)]:
                    self.visit(page, mode, document)
                    self.assertGreater(len(page.locator("#reader").inner_text()), minimum)
                    self.assertTrue(page.locator('link[rel="stylesheet"]').evaluate_all(
                        "links => links.every(link => link.sheet !== null)"
                    ), "Offline readers must retain their styles")

                self.visit(page, mode, MINDMAP)
                expect(page.locator(".node-card")).to_have_count(126)
                page.locator("#map-query").fill("Damasio")
                expect(page.locator(".node-card.is-current-match")).to_be_visible()

                # The comparison, its contextual target and its local styles
                # must survive a real saved-edition reload without a network.
                # Original scan images remain explicitly online-only.
                page.goto(self.urls[mode] + comparison_path, wait_until="domcontentloaded")
                chosen = page.locator('[data-comparison-passage="' + comparison_anchor + '"]')
                expect(page.locator("#comparison-page")).to_have_value(str(comparison_leaf))
                expect(chosen).to_have_class(re.compile(r"\bcomparison-selected\b"))
                expect(chosen).to_be_focused()
                original_text = chosen.locator(".comparison-original-text").text_content()
                self.assertGreater(len(original_text), 20)
                expect(page.locator("#comparison-image-frame img")).to_have_count(0)
                page.reload(wait_until="domcontentloaded")
                expect(chosen).to_have_class(re.compile(r"\bcomparison-selected\b"))
                expect(chosen).to_be_focused()
                self.assertEqual(chosen.locator(".comparison-original-text").text_content(), original_text)
                self.assertTrue(page.locator('link[rel="stylesheet"]').evaluate_all(
                    "links => links.every(link => link.sheet !== null)"
                ), "The offline comparison must retain its local stylesheet")
                page.locator("#comparison-image-load").click()
                expect(page.locator("#comparison-image-status")).to_contain_text("You are offline")
                expect(page.locator("#comparison-image-frame img")).to_have_count(0)
                self.assertEqual(chosen.locator(".comparison-original-text").text_content(), original_text)
                page.locator("#comparison-next").click()
                expect(page.locator("#comparison-page")).to_have_value(str(comparison_leaf + 1))
                page.go_back()
                expect(page.locator("#comparison-page")).to_have_value(str(comparison_leaf))
                expect(chosen).to_have_class(re.compile(r"\bcomparison-selected\b"))
                expect(chosen).to_be_focused()
                self.assertEqual(chosen.locator(".comparison-original-text").text_content(), original_text)

                # Fetch the actual downloadable bytes through the browser's worker.
                # The complete EPUB is independent of the older ebook edition.
                for relative, signature in [("kissinger_thesis_complete.epub", [80, 75, 3, 4])]:
                    actual = page.evaluate("""async relative => {
                        const response = await fetch(new URL(relative, location.href));
                        const bytes = new Uint8Array(await response.arrayBuffer());
                        return {status: response.status, size: bytes.length, signature: Array.from(bytes.slice(0, 4))};
                    }""", relative)
                    self.assertEqual(actual["status"], 200)
                    self.assertEqual(actual["size"], (ROOT / relative).stat().st_size)
                    self.assertEqual(actual["signature"], signature)

                markdown = "kissinger_thesis.md" if mode == "docs" else "docs/kissinger_thesis.md"
                source = page.evaluate("""async relative => {
                    const response = await fetch(new URL(relative, location.href));
                    return {status: response.status, size: (await response.arrayBuffer()).byteLength};
                }""", markdown)
                self.assertEqual(source, {"status": 200, "size": (ROOT / "docs/kissinger_thesis.md").stat().st_size})

                self.visit(page, mode)
                storage_before = page.evaluate("JSON.stringify({...localStorage})")
                page.locator("[data-offline-remove]").click()
                expect(page.locator("[data-offline-status]")).to_have_attribute("data-state", "unsaved")
                self.assertEqual(self.cache_names(page), {UNRELATED_CACHE})
                self.assertEqual(page.evaluate("JSON.stringify({...localStorage})"), storage_before,
                                 "Removing publication files must retain bookmarks and reader preferences")
                unrelated = page.evaluate("""async name => {
                    const cache = await caches.open(name);
                    const response = await cache.match(new URL('unrelated-document.txt', location.href));
                    return response && response.text();
                }""", UNRELATED_CACHE)
                self.assertEqual(unrelated, "unrelated data")

    def test_failed_first_save_is_not_published_and_can_be_retried(self):
        with self.page("root") as (page, _):
            self.visit(page, "root")
            self.seed_unrelated_cache(page)
            before = self.cache_names(page)
            self.servers["root"].failures.add("/assets/reader.css")
            page.locator("[data-offline-save]").click()
            expect(page.locator("[data-offline-status]")).to_have_attribute("data-state", "error", timeout=30_000)
            expect(page.locator("[data-offline-status]")).to_contain_text("Could not save the offline edition")
            expect(page.locator("[data-offline-remove]")).to_be_hidden()
            self.assertEqual(self.cache_names(page), before, "A failed download must not leave a partial edition")

            self.servers["root"].failures.clear()
            self.save(page)
            self.assertIn(UNRELATED_CACHE, self.cache_names(page))

    def test_failed_update_preserves_the_previous_complete_copy(self):
        with self.page("subpath") as (page, context):
            self.visit(page, "subpath")
            self.seed_unrelated_cache(page)
            self.save(page)
            before = self.cache_names(page)
            self.servers["subpath"].failures.add("/edition/assets/reader.css")
            page.locator("[data-offline-save]").click()
            expect(page.locator("[data-offline-status]")).to_have_attribute("data-state", "error", timeout=30_000)
            expect(page.locator("[data-offline-status]")).to_contain_text("Your previous offline copy is still available")
            self.assertEqual(self.cache_names(page), before,
                             "A failed update must retain the committed edition and clean its staging cache")

            context.set_offline(True)
            self.visit(page, "subpath", THESIS + "#the-sense-of-responsibility")
            expect(page.locator("#the-sense-of-responsibility")).to_be_in_viewport()
            self.assertGreater(len(page.locator("#reader").inner_text()), 500_000)
            self.visit(page, "subpath")
            expect(page.locator("[data-offline-status]")).to_have_attribute("data-state", "saved")


class CompactResult(unittest.TextTestResult):
    def _exc_info_to_string(self, err, test):
        return super()._exc_info_to_string(err, test).split("\nAria snapshot:", 1)[0]


if __name__ == "__main__":
    unittest.main(verbosity=2, testRunner=unittest.TextTestRunner(resultclass=CompactResult, verbosity=2))
