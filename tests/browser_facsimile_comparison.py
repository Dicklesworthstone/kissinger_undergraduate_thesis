"""Page comparison, verified evidence, and explicitly requested image loading."""
import base64
import json
import re
import unittest
from urllib.parse import parse_qs, unquote, urlsplit
from playwright.sync_api import expect
import browser_smoke as smoke


PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8"
    "/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
)
DATA = re.compile(
    r'(<script id="facsimile-comparison-data" type="application/json">)([\s\S]*?)(</script>)'
)


class FacsimileComparisonTests(unittest.TestCase):
    setUpClass = classmethod(smoke.BrowserRegressionTests.setUpClass.__func__)
    tearDownClass = classmethod(smoke.BrowserRegressionTests.tearDownClass.__func__)
    page = smoke.BrowserRegressionTests.page

    def catalog(self):
        html = (smoke.ROOT / "facsimile.html").read_text()
        return json.loads(DATA.search(html).group(2))

    def test_full_paragraphs_exact_witnesses_and_distinct_note_evidence(self):
        data = self.catalog()
        selected = next(item for item in data["pages"]
                        if len(item["passages"]) > 1 and item["notes"])
        short = next(item for item in data["pages"]
                     if any(note["witness"] is None and note["citations"] for note in item["notes"]))
        unlinked = next(item for item in data["pages"]
                        if any(not data["notes"][note["id"]]["linked"] for note in item["notes"]))
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                page.goto(self.urls[mode] + "facsimile.html?leaf=" + str(selected["leaf"]) + "#comparison")
                expect(page.locator("#comparison-page")).to_have_value(str(selected["leaf"]))
                expect(page.locator("#comparison-passages article")).to_have_count(len(selected["passages"]))
                for match in selected["passages"]:
                    card = page.locator('[data-comparison-passage="' + match["id"] + '"]')
                    self.assertEqual(card.locator(".comparison-original-text").text_content(),
                                     data["passages"][match["id"]]["text"])
                    expect(card.locator("mark")).to_have_text(match["witness"])
                    href = card.get_by_role("link").get_attribute("href")
                    self.assertEqual(urlsplit(href).fragment, match["id"])
                    self.assertEqual(parse_qs(urlsplit(href).query)["q"], [match["witness"]])
                expect(page.locator("#comparison-image-frame img")).to_have_count(0)
                expect(page.locator("#comparison-notes article")).to_have_count(len(selected["notes"]))

                page.locator("#comparison-page").select_option(str(short["leaf"]))
                for match in short["notes"]:
                    card = page.locator('[data-comparison-note="' + match["id"] + '"]')
                    self.assertEqual(card.locator(".comparison-original-text").text_content(),
                                     data["notes"][match["id"]]["text"])
                    if match["witness"] is None:
                        expect(card.locator("mark")).to_have_count(0)
                        expect(card).to_contain_text("No ten-word match has been established")
                    for citation in match["citations"]:
                        href = card.get_by_role("link", name="Printed note " + str(citation["number"]) + " in the thesis").get_attribute("href")
                        self.assertEqual(unquote(urlsplit(href).fragment), citation["referenceId"])
                page.locator("#comparison-page").select_option(str(unlinked["leaf"]))
                for match in unlinked["notes"]:
                    if not data["notes"][match["id"]]["linked"]:
                        expect(page.locator('[data-comparison-note="' + match["id"] + '"]')).to_contain_text(
                            "No matching in-text reference exists")
                self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 391)

    def test_navigation_history_reload_lookup_and_repeated_page_numbers(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.goto(self.urls[mode] + "facsimile.html?leaf=0#comparison")
                expect(page.locator("#comparison-previous")).to_be_disabled()
                expect(page.locator("#comparison-page option")).to_have_count(400)
                page.locator("#comparison-page").select_option("233")
                expect(page.locator("#comparison-title")).to_contain_text("Printed page 228")
                page.locator("#comparison-next").click()
                expect(page.locator("#comparison-page")).to_have_value("234")
                expect(page.locator("#comparison-title")).to_contain_text("Printed page 228")
                self.assertEqual(parse_qs(urlsplit(page.url).query)["leaf"], ["234"])
                page.reload()
                expect(page.locator("#comparison-page")).to_have_value("234")
                page.go_back()
                expect(page.locator("#comparison-page")).to_have_value("233")
                page.go_forward()
                expect(page.locator("#comparison-page")).to_have_value("234")

                page.locator("#page-number").fill("p. 96, note 2")
                page.locator("#page-number").press("Enter")
                expect(page.locator("li:target")).to_have_attribute("id", "scan-n100-note-2")
                expect(page.locator("#comparison-page")).to_have_value("100")
                page.locator('#scan-n100 [data-compare-leaf]').click()
                expect(page.locator("#comparison-title")).to_be_focused()
                self.assertEqual(urlsplit(page.url).fragment, "comparison")
                self.assertEqual(parse_qs(urlsplit(page.url).query)["leaf"], ["100"])
                page.locator("#comparison-page").select_option("399")
                expect(page.locator("#comparison-next")).to_be_disabled()
                page.goto(self.urls[mode] + "facsimile.html?leaf=9999#comparison")
                expect(page.locator("#comparison-location")).to_be_visible()
                self.assertNotEqual(page.locator("#comparison-page").input_value(), "9999")
                page.locator("#comparison-next").click()
                expect(page.locator("#comparison-location")).not_to_be_visible()

    def test_original_image_loads_only_on_request_and_can_be_enlarged_or_hidden(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, context):
                requested = []

                def image(route):
                    requested.append(route.request.url)
                    route.fulfill(status=200, content_type="image/png", body=PNG)

                context.route("https://archive.org/**", image)
                page.goto(self.urls[mode] + "facsimile.html?leaf=162#comparison")
                expect(page.locator("#comparison-title")).to_contain_text("scan leaf n162")
                self.assertEqual(requested, [])
                expect(page.locator("#comparison-original")).to_have_attribute(
                    "href", re.compile(r"/page/n162/mode/1up$"))
                page.locator("#comparison-image-load").click()
                expect(page.locator("#comparison-image-status")).to_contain_text("Original image loaded")
                self.assertEqual(len(requested), 1)
                self.assertTrue(requested[0].endswith("/page/n162_w1200.jpg"))
                expect(page.locator("#comparison-image-frame img")).to_be_visible()
                expect(page.locator("#comparison-image-frame img")).to_have_attribute("referrerpolicy", "no-referrer")
                page.locator("#comparison-image-enlarge").click()
                expect(page.locator("#comparison-image-enlarge")).to_have_attribute("aria-pressed", "true")
                expect(page.locator("#comparison-image-frame")).to_be_focused()
                self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 391)
                page.locator("#comparison-image-hide").click()
                expect(page.locator("#comparison-image-frame img")).to_have_count(0)
                expect(page.locator("#comparison-image-load")).to_be_focused()
                page.locator("#comparison-next").click()
                self.assertEqual(len(requested), 1, "Changing the page must not request another image")
                expect(page.locator("#comparison-image-status")).to_contain_text("has not been requested")

    def test_failed_image_retry_and_offline_navigation_keep_the_transcription(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, context):
                attempts = []

                def image(route):
                    attempts.append(route.request.url)
                    if len(attempts) == 1:
                        route.abort()
                    else:
                        route.fulfill(status=200, content_type="image/png", body=PNG)

                context.route("https://archive.org/**", image)
                page.goto(self.urls[mode] + "facsimile.html?leaf=162#comparison")
                before = page.locator("#comparison-passages").text_content()
                page.locator("#comparison-image-load").click()
                expect(page.locator("#comparison-image-status")).to_contain_text("could not be loaded")
                expect(page.locator("#comparison-image-load")).to_have_text("Retry original image")
                self.assertEqual(page.locator("#comparison-passages").text_content(), before)
                expect(page.locator("#comparison-original")).to_be_visible()
                page.locator("#comparison-image-load").click()
                expect(page.locator("#comparison-image-status")).to_contain_text("Original image loaded")
                self.assertEqual(len(attempts), 2)
                context.set_offline(True)
                page.locator("#comparison-next").click()
                expect(page.locator("#comparison-page")).to_have_value("163")
                page.locator("#comparison-image-load").click()
                expect(page.locator("#comparison-image-status")).to_contain_text("You are offline")
                self.assertEqual(len(attempts), 2)
                page.locator("#comparison-previous").click()
                self.assertEqual(page.locator("#comparison-passages").text_content(), before)
                context.set_offline(False)
                self.assertEqual(len(attempts), 2, "Reconnecting must not load an original image automatically")

    def test_late_image_events_cannot_replace_the_new_page(self):
        with self.page("root") as (page, context):
            held = []
            context.route("https://archive.org/**", lambda route: held.append(route))
            page.goto(self.urls["root"] + "facsimile.html?leaf=162#comparison")
            with page.expect_request("https://archive.org/**"):
                page.locator("#comparison-image-load").click()
            page.evaluate("window.oldImageLoaded = document.querySelector('#comparison-image-frame img').onload")
            page.locator("#comparison-next").click()
            page.evaluate("window.oldImageLoaded()")
            expect(page.locator("#comparison-title")).to_contain_text("scan leaf n163")
            expect(page.locator("#comparison-image-frame img")).to_have_count(0)
            expect(page.locator("#comparison-image-status")).to_contain_text("has not been requested")

    def test_unavailable_comparison_and_no_javascript_preserve_the_static_index(self):
        html = (smoke.ROOT / "facsimile.html").read_text()
        broken = DATA.sub(lambda match: match.group(1) + '{"version":0}' + match.group(3), html)
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode) as (page, _):
                page.route("**/facsimile.html", lambda route: route.fulfill(
                    status=200, content_type="text/html", body=broken))
                page.goto(self.urls[mode] + "facsimile.html")
                expect(page.locator("#comparison-unavailable")).to_be_visible()
                expect(page.locator("#comparison")).not_to_be_visible()
                expect(page.locator("tr[data-printed]")).to_have_count(400)
                page.locator("#page-number").fill("260")
                page.locator("#page-number").press("Enter")
                expect(page.locator("tr:target")).to_have_attribute("id", "scan-n267")
            with self.page(mode, javascript=False) as (page, _):
                page.goto(self.urls[mode] + "facsimile.html?leaf=162#scan-n162")
                expect(page.locator("#comparison")).not_to_be_visible()
                expect(page.locator("tr[data-printed]")).to_have_count(400)
                expect(page.locator("#scan-n162")).to_be_visible()
                expect(page.locator('#scan-n162 a[aria-label="Open scan leaf n162"]')).to_have_attribute(
                    "href", re.compile(r"/page/n162/mode/1up$"))

    def test_contextual_passage_and_printed_note_links_keep_exact_selection(self):
        from urllib.parse import urlencode

        data = self.catalog()
        selected = next(item for item in data["pages"] if len(item["passages"]) > 1)
        # Choosing a non-primary match catches silently defaulting to Passage 1.
        match = selected["passages"][-1]
        short_page, short_note = next(
            (item, note) for item in data["pages"] for note in item["notes"]
            if note["witness"] is None and note["citations"]
        )
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, _):
                base = self.urls[mode] + "facsimile.html"
                leaf = selected["leaf"]
                address = base + "?" + urlencode({
                    "compare": "n" + str(leaf), "passage": match["id"]
                }) + "#scan-n" + str(leaf)
                page.goto(address)
                chosen = page.locator('[data-comparison-passage="' + match["id"] + '"]')
                expect(page.locator("#comparison-page")).to_have_value(str(leaf))
                expect(chosen).to_have_class(re.compile(r"\bcomparison-selected\b"))
                expect(chosen).to_be_focused()
                expect(page.locator(".comparison-selected")).to_have_count(1)
                self.assertEqual(chosen.locator(".comparison-original-text").text_content(),
                                 data["passages"][match["id"]]["text"])
                expect(chosen.locator("mark")).to_have_text(match["witness"])
                expect(page.locator("#comparison-image-frame img")).to_have_count(0)
                self.assertEqual(urlsplit(page.url).fragment, "scan-n" + str(leaf))
                page.reload()
                expect(chosen).to_have_class(re.compile(r"\bcomparison-selected\b"))
                expect(chosen).to_be_focused()

                # A leaf without this paragraph cannot inherit its selection;
                # Back must restore both the leaf and the contextual target.
                page.locator("#comparison-page").select_option("0")
                expect(page.locator("#comparison-page")).to_have_value("0")
                expect(page.locator(".comparison-selected")).to_have_count(0)
                self.assertNotIn("passage", parse_qs(urlsplit(page.url).query))
                page.go_back()
                expect(page.locator("#comparison-page")).to_have_value(str(leaf))
                expect(chosen).to_have_class(re.compile(r"\bcomparison-selected\b"))
                expect(chosen).to_be_focused()

                # A printed citation can identify a short note without a
                # ten-word text witness on the same leaf.
                note_leaf = short_page["leaf"]
                number = short_note["citations"][0]["number"]
                fragment = "scan-n" + str(note_leaf) + "-note-" + str(number)
                page.goto(base + "?" + urlencode({
                    "compare": "n" + str(note_leaf), "passage": short_note["id"]
                }) + "#" + fragment)
                note = page.locator('[data-comparison-note="' + short_note["id"] + '"]')
                expect(note).to_have_class(re.compile(r"\bcomparison-selected\b"))
                expect(note).to_be_focused()
                expect(note.locator("mark")).to_have_count(0)
                expect(note).to_contain_text("No ten-word match has been established")
                self.assertEqual(note.locator(".comparison-original-text").text_content(),
                                 data["notes"][short_note["id"]]["text"])
                self.assertEqual(urlsplit(page.url).fragment, fragment)
                expect(page.locator("#comparison-image-frame img")).to_have_count(0)

                # Static lookup retains index focus even when a contextual
                # query from the previous comparison remains in the URL.
                page.locator("#page-number").fill("n0")
                page.locator("#page-number").press("Enter")
                expect(page.locator("#scan-n0")).to_be_focused()
                expect(page.locator("#comparison-page")).to_have_value("0")
                expect(page.locator(".comparison-selected")).to_have_count(0)

                page.goto(base + "?" + urlencode({
                    "compare": "n" + str(leaf), "passage": "source-note-not-in-this-edition"
                }) + "#scan-n" + str(leaf))
                expect(page.locator("#comparison-page")).to_have_value(str(leaf))
                expect(page.locator("#comparison-target-status")).to_be_visible()
                expect(page.locator(".comparison-selected")).to_have_count(0)
                expect(page.locator("#comparison-passages article")).to_have_count(len(selected["passages"]))
                self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 391)

    def test_fine_zoom_keeps_loaded_image_and_supports_keyboard_and_enlarge(self):
        for mode in self.urls:
            with self.subTest(mode=mode), self.page(mode, mobile=True) as (page, context):
                requested = []

                def image(route):
                    requested.append(route.request.url)
                    route.fulfill(status=200, content_type="image/png", body=PNG)

                context.route("https://archive.org/**", image)
                page.goto(self.urls[mode] + "facsimile.html?leaf=162#comparison")
                expect(page.locator("#comparison-image-zoom-controls")).to_be_hidden()
                page.locator("#comparison-image-load").click()
                expect(page.locator("#comparison-image-status")).to_contain_text("Original image loaded")
                expect(page.locator("#comparison-image-zoom-controls")).to_be_visible()
                expect(page.locator("#comparison-image-zoom-level")).to_have_text("100%")
                frame = page.locator("#comparison-image-frame")
                fitted_width = frame.evaluate("element => element.scrollWidth")

                page.locator("#comparison-image-zoom-in").focus()
                page.keyboard.press("Enter")
                expect(page.locator("#comparison-image-zoom-level")).to_have_text("125%")
                self.assertGreater(frame.evaluate("element => element.scrollWidth"), fitted_width)
                frame.focus()
                page.keyboard.press("ArrowRight")
                page.wait_for_function("document.querySelector('#comparison-image-frame').scrollLeft > 0")
                expect(page.locator("#comparison-page")).to_have_value("162")
                page.locator("#comparison-image-zoom-out").focus()
                page.keyboard.press("Space")
                expect(page.locator("#comparison-image-zoom-level")).to_have_text("100%")

                page.locator("#comparison-image-enlarge").click()
                expect(page.locator("#comparison-image-enlarge")).to_have_attribute("aria-pressed", "true")
                expect(page.locator("#comparison-image-zoom-level")).to_have_text("200%")
                expect(frame).to_be_focused()
                page.locator("#comparison-image-zoom-out").click()
                expect(page.locator("#comparison-image-zoom-level")).to_have_text("175%")
                page.locator("#comparison-image-zoom-fit").focus()
                page.keyboard.press("Enter")
                expect(page.locator("#comparison-image-zoom-level")).to_have_text("100%")
                self.assertLessEqual(frame.evaluate("element => element.scrollWidth - element.clientWidth"), 1)
                self.assertEqual(frame.evaluate("element => element.scrollLeft"), 0)
                self.assertEqual(len(requested), 1, "Zoom and pan must reuse the loaded image")
                self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 391)

                page.locator("#comparison-image-hide").click()
                expect(page.locator("#comparison-image-frame img")).to_have_count(0)
                expect(page.locator("#comparison-image-zoom-controls")).to_be_hidden()
                expect(page.locator("#comparison-image-load")).to_be_focused()
                page.locator("#comparison-next").click()
                expect(page.locator("#comparison-page")).to_have_value("163")
                self.assertEqual(len(requested), 1, "The next page still requires an explicit image request")

    def test_source_text_is_displayed_as_text_and_never_injected_as_markup(self):
        html = (smoke.ROOT / "facsimile.html").read_text()
        data = self.catalog()
        selected = next(item for item in data["pages"] if item["passages"])
        anchor = selected["passages"][0]["id"]
        payload = '</script><script>window.comparisonInjected=true</script><img src="https://invalid.test/image">'
        data["passages"][anchor]["text"] += payload
        safe = json.dumps(data).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
        changed = DATA.sub(lambda match: match.group(1) + safe + match.group(3), html)
        with self.page("root") as (page, _):
            page.route("**/facsimile.html*", lambda route: route.fulfill(
                status=200, content_type="text/html", body=changed))
            page.goto(self.urls["root"] + "facsimile.html?leaf=" + str(selected["leaf"]) + "#comparison")
            card = page.locator('[data-comparison-passage="' + anchor + '"]')
            self.assertIn(payload, card.locator(".comparison-original-text").text_content())
            expect(card.locator("script,img")).to_have_count(0)
            self.assertFalse(page.evaluate("Boolean(window.comparisonInjected)"))


if __name__ == "__main__":
    unittest.main()
