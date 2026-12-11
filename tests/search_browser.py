"""Search integration checks for both static publishing roots.

Run: CHROMIUM_EXECUTABLE=/path/to/chromium python3 tests/search_browser.py
Uses the same local-only browser fixture as browser_smoke.py. Tests with
page routes block service workers so every mocked request reaches the fixture.
"""

import json
from pathlib import Path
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
            with self.subTest(mode=mode), self.page(mode, service_workers='block') as (page, _):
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
            with self.subTest(mode=mode), self.page(mode, service_workers='block') as (page, _):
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
                expect(page.locator("[data-search-download]")).to_be_hidden()
                retry.click()
                expect(page.locator(".edition-results section").last.get_by_role("link")).to_have_count(8)
                expect(thesis.get_by_role("link")).to_have_count(8)
                expect(page.locator("#edition-search [role=status]")).not_to_contain_text("Could not load")
                expect(page.locator("[data-search-download]")).to_be_visible()
                self.assertEqual(len(attempts), 2)

    def test_download_full_matching_passages_for_the_active_search(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + "index.html?q=Kant&private=omitted")
                offers = page.locator("[data-search-download]")
                expect(offers).to_be_visible()
                expect(page.locator(".edition-results section").first.get_by_role("link")).to_have_count(8)

                def download(label):
                    with page.expect_download() as pending:
                        offers.get_by_role("button", name="Download " + label).click()
                    return Path(pending.value.path()).read_text()

                packet = json.loads(download("JSON"))
                self.assertEqual(packet["query"], "Kant")
                self.assertEqual(packet["mode"], "phrase")
                groups = packet["documents"]
                self.assertEqual([group["documentId"] for group in groups], ["thesis", "outline", "summary"])
                self.assertEqual([group["generated"] for group in groups], [False, True, True])
                self.assertEqual(sum(len(group["passages"]) for group in groups), packet["passageCount"])
                expect(page.locator("#edition-search [role=status]")).to_contain_text(str(packet["passageCount"]) + " matching passages")
                self.assertGreater(len(groups[0]["passages"]), 8)
                markdown = download("Markdown")
                for group in groups:
                    self.assertIn(group["title"], markdown)
                    passage = group["passages"][-1]
                    url = urlsplit(passage["url"])
                    self.assertEqual(url.hostname, "dicklesworthstone.github.io")
                    self.assertEqual(parse_qs(url.query), {"q": ["Kant"]})
                    self.assertIn(passage["url"], markdown)
                    # The outline uses astral bullets. Check the exact DOM offsets
                    # as UTF-16 code units, including the extra unit in each bullet.
                    self.assertIn("UTF-16", packet["offsets"])
                    encoded = passage["text"].encode("utf-16-le")
                    for position in passage["ranges"]:
                        match = encoded[2 * position["start"]:2 * position["end"]].decode("utf-16-le")
                        self.assertEqual(match, position["match"])
                        self.assertEqual(match.lower(), "kant")
                page.locator("#edition-phrase").fill("freedom necessity")
                expect(offers).to_be_hidden()
                page.locator("#edition-mode").select_option("all")
                page.locator("select[name=document]").select_option("thesis")
                expect(offers).to_be_visible()
                filtered = json.loads(download("JSON"))
                self.assertEqual(filtered["query"], "freedom necessity")
                self.assertEqual(filtered["mode"], "all")
                self.assertEqual([group["documentId"] for group in filtered["documents"]], ["thesis"])
                page.locator("[data-search-clear]").click()
                expect(offers).to_be_hidden()

    def test_map_uses_the_same_quote_normalization(self):
        filename = browser_smoke.PREFIX + "mindmap.html"
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + filename)
                page.locator("#map-query").fill("Spengler’s")
                expect(page.locator(".node-card.is-current-match")).to_be_visible()
                expect(page.locator(".node-card.is-current-match mark").first).to_have_text("Spengler's")


    def test_compound_search_reaches_a_reader_with_its_mode_and_passage(self):
        query = "freedom necessity"
        params = urlencode({"q": query, "mode": "all", "doc": "thesis"})
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + "index.html?" + params)
                expect(page.locator("#edition-mode")).to_have_value("all")
                expect(page.locator("#edition-document")).to_have_value("thesis")
                expect(page.locator(".edition-results section")).to_have_count(1)
                first = page.locator(".edition-results a").first
                expect(first).to_be_visible()
                destination = urlsplit(first.get_attribute("href"))
                self.assertEqual(parse_qs(destination.query)["mode"], ["all"])
                self.assertEqual(parse_qs(destination.query)["q"], [query])
                first.click()
                expect(page.locator("#readerSearchDialog")).not_to_be_visible()
                target_text = page.locator(":target").text_content().lower()
                self.assertIn("freedom", target_text)
                self.assertIn("necessity", target_text)
                page.locator("#readerIncomingSearch").click()
                expect(page.locator("#readerSearchMode")).to_have_value("all")
                expect(page.locator("#readerSearchInput")).to_have_value(query)
                expect(page.locator("#readerSearchResults a").first).to_be_visible()
                edition = parse_qs(urlsplit(page.locator("#readerSearchEdition").get_attribute("href")).query)
                self.assertEqual(edition["mode"], ["all"])
                self.assertEqual(edition["q"], [query])

    def test_modes_and_document_filters_restore_with_history_and_reload(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode])
                self.submit(page, "freedom necessity")
                page.locator("#edition-mode").select_option("all")
                page.locator("#edition-document").select_option("thesis")
                expect(page.locator(".edition-results a").first).to_be_visible()
                page.locator("#edition-document").select_option("outline")
                expect(page.locator(".edition-results a").first).to_be_visible()
                expect(page.locator(".edition-results section")).to_have_count(1)
                expect(page.locator(".edition-results h3")).to_contain_text("Generated outline")
                page.go_back()
                expect(page.locator("#edition-document")).to_have_value("thesis")
                expect(page.locator("#edition-mode")).to_have_value("all")
                expect(page.locator(".edition-results h3")).to_contain_text("Thesis")
                page.go_forward()
                expect(page.locator("#edition-document")).to_have_value("outline")
                page.reload()
                expect(page.locator("#edition-document")).to_have_value("outline")
                expect(page.locator("#edition-mode")).to_have_value("all")
                expect(page.locator("#edition-phrase")).to_have_value("freedom necessity")
                page.locator("#edition-mode").select_option("phrase")
                self.assertNotIn("mode", parse_qs(urlsplit(page.url).query))
                page.go_back()
                expect(page.locator("#edition-mode")).to_have_value("all")
                expect(page.locator(".edition-results a").first).to_be_visible()

    def test_reader_source_note_scope_is_shareable_and_restored(self):
        query = "Kant Spengler"
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + browser_smoke.READERS["thesis"] + "?" +
                          urlencode({"q": query, "mode": "any"}) + "#the-argument")
                page.locator("#readerIncomingSearch").click()
                page.locator("#readerSearchScope").select_option("notes")
                expect(page.locator("#readerSearchResults a").first).to_be_visible()
                self.assertEqual(parse_qs(urlsplit(page.url).query)["scope"], ["notes"])
                self.assertTrue(page.locator("#readerSearchResults a").evaluate_all(
                    "links => links.every(link => !!document.getElementById(link.dataset.readerTarget).closest('.footnotes,.unlinked-notes'))"
                ))
                page.locator("#readerSearchScope").select_option("text")
                expect(page.locator("#readerSearchResults a").first).to_be_visible()
                self.assertTrue(page.locator("#readerSearchResults a").evaluate_all(
                    "links => links.every(link => !document.getElementById(link.dataset.readerTarget).closest('.footnotes,.unlinked-notes'))"
                ))
                page.go_back()
                expect(page.locator("#readerSearchScope")).to_have_value("notes")
                expect(page.locator("#readerSearchMode")).to_have_value("any")
                expect(page.locator("#readerSearchResults a").first).to_be_visible()
                page.reload()
                page.locator("#readerIncomingSearch").click()
                expect(page.locator("#readerSearchScope")).to_have_value("notes")
                expect(page.locator("#readerSearchMode")).to_have_value("any")
                expect(page.locator("#readerSearchInput")).to_have_value(query)
                expanded = parse_qs(urlsplit(page.locator("#readerSearchEdition").get_attribute("href")).query)
                self.assertEqual(expanded["mode"], ["any"])
                self.assertNotIn("scope", expanded)

    def test_compound_document_search_can_retry_without_losing_filters(self):
        query = "Kant freedom"
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, service_workers='block') as (page, _):
                attempts = []

                def source_request(route):
                    attempts.append(route.request.url)
                    route.abort() if len(attempts) == 1 else route.continue_()

                page.route("**/" + browser_smoke.READERS["summary"], source_request)
                page.goto(self.urls[mode] + "index.html?" +
                          urlencode({"q": query, "mode": "all", "doc": "summary"}))
                retry = page.get_by_role("button", name="Retry Generated summary and questions")
                expect(retry).to_be_visible()
                expect(page.locator(".edition-results section")).to_have_count(1)
                retry.click()
                expect(page.locator(".edition-results a").first).to_be_visible()
                expect(page.locator("#edition-search [role=status]")).not_to_contain_text("Could not load")
                expect(page.locator("#edition-mode")).to_have_value("all")
                expect(page.locator("#edition-document")).to_have_value("summary")
                self.assertEqual(len(attempts), 2)
                destination = parse_qs(urlsplit(page.locator(".edition-results a").first.get_attribute("href")).query)
                self.assertEqual(destination["mode"], ["all"])
                self.assertEqual(destination["q"], [query])

    def test_offline_refresh_keeps_modes_and_filters_without_submitting_drafts(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, service_workers='block') as (page, _):
                requests = []
                fixture = ["Freedom depends on necessity."]

                def source_request(route):
                    requests.append(route.request.url)
                    route.fulfill(status=200, content_type="text/html", body=(
                        '<article id="reader"><p id="research-passage">' + fixture[0] + '</p></article>'
                    ))

                page.route("**/" + browser_smoke.READERS["thesis"], source_request)
                page.goto(self.urls[mode] + "index.html?" +
                          urlencode({"q": "freedom necessity", "mode": "all", "doc": "thesis"}))
                expect(page.locator(".edition-results a")).to_have_count(1)
                fixture[0] = "Freedom alone."
                page.evaluate("""() => dispatchEvent(new CustomEvent('offline-edition-change', {
                    detail: { scope: new URL('./', document.baseURI).href }
                }))""")
                expect(page.locator("#edition-search [role=status]")).to_contain_text("0 matching passages")
                expect(page.locator("#edition-search [role=status]")).not_to_contain_text("Still searching")
                expect(page.locator(".edition-results a")).to_have_count(0)
                expect(page.locator("#edition-mode")).to_have_value("all")
                expect(page.locator("#edition-document")).to_have_value("thesis")
                self.assertEqual(len(requests), 2)
                page.locator("#edition-phrase").fill("unsubmitted draft")
                page.evaluate("""() => dispatchEvent(new CustomEvent('offline-edition-change', {
                    detail: { scope: new URL('./', document.baseURI).href }
                }))""")
                expect(page.locator("#edition-phrase")).to_have_value("unsubmitted draft")
                expect(page.locator(".edition-results section")).to_have_count(0)
                self.assertEqual(len(requests), 2)

    def test_changing_scope_ignores_late_results_from_a_pending_document(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, service_workers='block') as (page, _):
                pending = []
                page.route("**/" + browser_smoke.READERS["summary"], lambda route: pending.append(route))
                page.goto(self.urls[mode] + "index.html?" +
                          urlencode({"q": "freedom necessity", "mode": "all"}))
                expect(page.locator(".edition-results section").first.get_by_role("link").first).to_be_visible()
                expect(page.locator("#edition-search [role=status]")).to_contain_text("Still searching")
                page.locator("#edition-document").select_option("thesis")
                expect(page.locator(".edition-results section")).to_have_count(1)
                expect(page.locator(".edition-results a").first).to_be_visible()
                with page.expect_response("**/" + browser_smoke.READERS["summary"]):
                    pending[0].continue_()
                expect(page.locator(".edition-results section")).to_have_count(1)
                expect(page.locator(".edition-results h3")).to_contain_text("Thesis")
                expect(page.locator("#edition-search [role=status]")).not_to_contain_text("Still searching")
                expect(page.locator("#edition-mode")).to_have_value("all")



if __name__ == "__main__":
    unittest.main()
