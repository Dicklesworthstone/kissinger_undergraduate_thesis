"""Exercise live edition transitions without reloading open search pages.

Run: CHROMIUM_EXECUTABLE=/path/to/chromium python3 tests/offline_transitions_browser.py
The HTTP fixture serves three self-consistent publication versions entirely from
memory. Each thesis has a different passage ID, exposing stale search indexes.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
import hashlib
import json
import mimetypes
import os
import re
import threading
import unittest

from playwright.sync_api import sync_playwright, expect


ROOT = Path(__file__).resolve().parents[1]
THESIS = "kissinger_thesis.html"
QUERY = "Offline transition sentinel"


def publication_versions():
    built = (ROOT / "sw.js").read_text(encoding="utf-8")
    manifest = json.loads(re.search(r"const EDITION = (.+);", built).group(1))
    resources = {entry["path"]: (ROOT / entry["path"]).read_bytes()
                 for entry in manifest["files"]}
    template = (ROOT / "templates/offline-worker.js").read_text(encoding="utf-8")
    versions = {}
    for version in (1, 2, 3):
        files = dict(resources)
        paragraph = f'<p id="offline-version-{version}" data-passage="">{QUERY} version {version}.</p>'
        thesis, count = re.subn(
            r'<p\b(?=[^>]*\sdata-passage(?:=|\s|>))[^>]*\bid="[^"]+"[^>]*>.*?</p>',
            lambda _match: paragraph,
            resources[THESIS].decode("utf-8"),
            count=1,
            flags=re.S,
        )
        if count != 1:
            raise AssertionError("The fixture needs one addressable thesis paragraph")
        files[THESIS] = thesis.encode("utf-8")
        edition = json.loads(json.dumps(manifest))
        edition["version"] = f"transition-fixture-{version}"
        for entry in edition["files"]:
            payload = files[entry["path"]]
            entry["bytes"] = len(payload)
            entry["sha256"] = hashlib.sha256(payload).hexdigest()
        files["sw.js"] = template.replace(
            "/* OFFLINE_EDITION */", json.dumps(edition, separators=(",", ":"))
        ).encode("utf-8")
        versions[version] = files
    return versions


class EditionHandler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path
        parts = path.lstrip("/").split("/", 1)
        scope = parts[0]
        if scope not in self.server.active:
            self.send_error(404)
            return
        relative = parts[1] if len(parts) > 1 and parts[1] else "index.html"
        if path in self.server.failures:
            self.send_error(503, "Deliberate edition-download failure")
            return
        files = self.server.versions[self.server.active[scope]]
        payload = files.get(relative)
        if payload is None:
            self.send_error(404)
            return
        content_type = ("application/javascript" if relative.endswith(".js")
                        else mimetypes.guess_type(relative)[0] or "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        try:
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            pass


class OfflineTransitionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), EditionHandler)
        cls.server.versions = publication_versions()
        cls.server.active = {"edition": 1, "other": 1}
        cls.server.failures = set()
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.origin = f"http://127.0.0.1:{cls.server.server_port}"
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
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        self.server.active = {"edition": 1, "other": 1}
        self.server.failures.clear()
        self.context = self.browser.new_context(
            service_workers="allow",
            viewport={"width": 1280, "height": 900},
            reduced_motion="reduce",
        )
        self.context.add_init_script("""
            window.editionChanges = 0;
            window.addEventListener('offline-edition-change', () => window.editionChanges++);
        """)

    def tearDown(self):
        self.context.close()

    def page(self, scope="edition"):
        page = self.context.new_page()
        page.goto(f"{self.origin}/{scope}/", wait_until="domcontentloaded")
        expect(page.locator("[data-offline-save]")).to_be_enabled(timeout=30_000)
        return page

    def save(self, page):
        page.locator("[data-offline-save]").click()
        expect(page.locator("[data-offline-status]")).to_have_attribute(
            "data-state", "saved", timeout=30_000
        )
        page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=30_000)

    def search(self, page, query=QUERY):
        phrase = page.locator("#edition-phrase")
        phrase.fill(query)
        phrase.press("Enter")

    def expect_result(self, page, version):
        link = page.locator('.edition-results a[href*="#offline-version-"]').first
        expect(link).to_have_attribute("href", re.compile(f"#offline-version-{version}$"),
                                       timeout=30_000)
        return link

    def check_update(self, page, version):
        self.server.active["edition"] = version
        page.locator("[data-offline-check]").click()
        expect(page.locator("[data-offline-status]")).to_contain_text(
            "A newer edition is available", timeout=30_000
        )
        expect(page.locator("[data-offline-save]")).to_be_enabled()

    def test_update_refreshes_both_tabs_and_remove_preserves_unsubmitted_draft(self):
        home = self.page()
        other_tab = self.page()
        other_publication = self.page("other")
        self.save(home)
        for page in (home, other_tab, other_publication):
            self.search(page)
            self.expect_result(page, 1)
        unrelated_changes = other_publication.evaluate("window.editionChanges")

        self.check_update(home, 2)
        self.save(home)
        self.expect_result(home, 2)
        result = self.expect_result(other_tab, 2)
        self.expect_result(other_publication, 1)
        self.assertEqual(other_publication.evaluate("window.editionChanges"), unrelated_changes,
                         "One publication must not invalidate another publication's search")

        destination = self.context.new_page()
        destination.goto(result.evaluate("link => link.href"), wait_until="domcontentloaded")
        expect(destination.locator(":target")).to_have_attribute("id", "offline-version-2")
        destination.close()

        draft = QUERY + " version 3"
        other_tab.locator("#edition-phrase").fill(draft)
        self.server.active["edition"] = 3
        home.locator("[data-offline-remove]").click()
        expect(home.locator("[data-offline-status]")).to_have_attribute("data-state", "unsaved")
        self.expect_result(home, 3)
        expect(other_tab.locator("#edition-phrase")).to_have_value(draft)
        expect(other_tab.locator(".edition-results a")).to_have_count(0)
        other_tab.locator("#edition-phrase").press("Enter")
        self.expect_result(other_tab, 3)

    def test_failed_update_keeps_existing_indexes_and_does_not_announce_a_change(self):
        home = self.page()
        other_tab = self.page()
        self.save(home)
        for page in (home, other_tab):
            self.search(page)
            self.expect_result(page, 1)
        changes = [page.evaluate("window.editionChanges") for page in (home, other_tab)]

        self.check_update(home, 2)
        self.server.failures.add("/edition/assets/reader.css")
        home.locator("[data-offline-save]").click()
        expect(home.locator("[data-offline-status]")).to_have_attribute(
            "data-state", "error", timeout=30_000
        )
        expect(home.locator("[data-offline-status]")).to_contain_text(
            "Your previous offline copy is still available"
        )
        for page, count in zip((home, other_tab), changes):
            self.expect_result(page, 1)
            self.assertEqual(page.evaluate("window.editionChanges"), count,
                             "A failed update must not invalidate a usable index")

    def test_late_old_fetch_failure_cannot_evict_the_replacement_index(self):
        home = self.page()
        self.save(home)
        home.evaluate("""
            () => {
                const nativeFetch = window.fetch.bind(window);
                let hold = true;
                let release;
                const gate = new Promise(resolve => { release = resolve; });
                window.releaseOldSource = release;
                window.sourceFetches = 0;
                window.oldSourceStarted = false;
                window.oldSourceDone = false;
                window.fetch = async (input, options) => {
                    const url = new URL(typeof input === 'string' ? input : input.url, document.baseURI);
                    if (!url.pathname.endsWith('/kissinger_thesis.html')) return nativeFetch(input, options);
                    window.sourceFetches++;
                    const response = await nativeFetch(input, options);
                    if (hold) {
                        hold = false;
                        window.oldSourceStarted = true;
                        await gate;
                        window.oldSourceDone = true;
                        throw new Error('Deliberate late old-source failure');
                    }
                    return response;
                };
            }
        """)
        self.search(home)
        home.wait_for_function("window.oldSourceStarted")
        self.check_update(home, 2)
        self.save(home)
        self.expect_result(home, 2)
        self.assertEqual(home.evaluate("window.sourceFetches"), 2)
        home.evaluate("window.releaseOldSource()")
        home.wait_for_function("window.oldSourceDone")
        home.locator("#edition-phrase").press("Enter")
        self.expect_result(home, 2)
        self.assertEqual(home.evaluate("window.sourceFetches"), 2,
                         "A late rejected promise must not delete the replacement index")


if __name__ == "__main__":
    unittest.main(verbosity=2)
