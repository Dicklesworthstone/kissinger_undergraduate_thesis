"""Search integration checks for both static publishing roots.

Run: CHROMIUM_EXECUTABLE=/path/to/chromium python3 tests/search_browser.py
Uses the same local-only browser fixture as browser_smoke.py.
"""

from urllib.parse import parse_qs, urlencode, urlsplit
import unittest

from playwright.sync_api import expect
import browser_smoke


class EditionSearchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        browser_smoke.BrowserRegressionTests.setUpClass.__func__(cls)

    @classmethod
    def tearDownClass(cls):
        browser_smoke.BrowserRegressionTests.tearDownClass.__func__(cls)

    page = browser_smoke.BrowserRegressionTests.page

    def submit(self, page, query):
        field = page.locator("#edition-phrase")
        field.fill(query)
        field.press("Enter")

    def test_typed_quotes_reach_the_original_passage_and_survive_reload(self):
        query = "Kant's philosophy"
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + "index.html?" + urlencode({"q": query}))
                expect(page.locator("#edition-phrase")).to_have_value(query)
                first = page.locator(".edition-results section").first.get_by_role("link").first
                expect(first.locator("mark")).to_have_text("Kant’s philosophy")
                page.reload()
                expect(first.locator("mark")).to_have_text("Kant’s philosophy")
                destination = urlsplit(first.get_attribute("href"))
                self.assertEqual(parse_qs(destination.query)["q"], [query])
                first.click()
                expect(page.locator(":target")).to_contain_text("Kant’s philosophy")
                expect(page.locator("#readerSearchDialog")).not_to_be_visible()
                page.locator("#readerIncomingSearch").click()
                expect(page.locator("#readerSearchInput")).to_have_value(query)
                expect(page.locator("#readerSearchResults mark").first).to_have_text("Kant’s philosophy")
                page.keyboard.press("Escape")
                page.go_back()
                expect(page.locator("#edition-phrase")).to_have_value(query)
                expect(first.locator("mark")).to_have_text("Kant’s philosophy")

    def test_search_history_and_clear_restore_the_correct_query(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode])
                self.submit(page, "Kant")
                expect(page.locator(".edition-results section").first.get_by_role("link").first).to_be_visible()
                self.submit(page, "Spengler")
                expect(page.locator(".edition-results mark").first).to_have_text("Spengler")
                page.go_back()
                expect(page.locator("#edition-phrase")).to_have_value("Kant")
                expect(page.locator(".edition-results mark").first).to_have_text("Kant")
                page.go_forward()
                expect(page.locator("#edition-phrase")).to_have_value("Spengler")
                page.locator("[data-search-clear]").click()
                expect(page.locator("#edition-phrase")).to_have_value("")
                expect(page.locator(".edition-results section")).to_have_count(0)
                self.assertNotIn("q", parse_qs(urlsplit(page.url).query))
                page.go_back()
                expect(page.locator("#edition-phrase")).to_have_value("Spengler")
                expect(page.locator(".edition-results mark").first).to_have_text("Spengler")

    def test_completed_sources_remain_usable_while_another_source_is_pending(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                pending = []
                page.route("**/" + browser_smoke.READERS["summary"], lambda route: pending.append(route))
                page.goto(self.urls[mode])
                self.submit(page, "Spengler")
                expect(page.locator(".edition-results section").first.get_by_role("link").first).to_be_visible()
                expect(page.locator("#edition-search [role=status]")).to_contain_text("Still searching")
                self.assertEqual(len(pending), 1)
                # Changing the input invalidates all callbacks from the old search.
                page.locator("#edition-phrase").fill("Toynbee")
                with page.expect_response("**/" + browser_smoke.READERS["summary"]):
                    pending[0].continue_()
                page.wait_for_function("!document.querySelector('.edition-results').children.length")
                page.locator("#edition-phrase").press("Enter")
                expect(page.locator(".edition-results section").last.get_by_role("link").first).to_be_visible()
                expect(page.locator("#edition-search [role=status]")).not_to_contain_text("Still searching")
                expect(page.locator("#edition-search [role=status]")).to_contain_text("Toynbee")

    def test_failed_source_can_be_retried_without_discarding_other_results(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                attempts = []

                def source_request(route):
                    attempts.append(route.request.url)
                    route.abort() if len(attempts) == 1 else route.continue_()

                page.route("**/" + browser_smoke.READERS["summary"], source_request)
                page.goto(self.urls[mode])
                self.submit(page, "Spengler")
                thesis = page.locator(".edition-results section").first
                expect(thesis.get_by_role("link")).to_have_count(8)
                retry = page.get_by_role("button", name="Retry Generated summary and questions")
                expect(retry).to_be_visible()
                retry.click()
                expect(page.locator(".edition-results section").last.get_by_role("link")).to_have_count(8)
                expect(thesis.get_by_role("link")).to_have_count(8)
                expect(page.locator("#edition-search [role=status]")).not_to_contain_text("Could not load")
                self.assertEqual(len(attempts), 2)

    def test_map_uses_the_same_quote_normalization(self):
        filename = browser_smoke.PREFIX + "mindmap.html"
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + filename)
                page.locator("#map-query").fill("Spengler’s")
                expect(page.locator(".node-card.is-current-match")).to_be_visible()
                expect(page.locator(".node-card.is-current-match mark").first).to_have_text("Spengler's")


if __name__ == "__main__":
    unittest.main()
