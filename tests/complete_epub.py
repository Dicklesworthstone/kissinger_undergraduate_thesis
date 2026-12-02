"""Validate the downloadable EPUB's package, navigation, transcription and notes."""
from pathlib import Path
from urllib.parse import quote, unquote, urljoin, urlsplit
from xml.etree import ElementTree as ET
from zipfile import ZIP_STORED, ZipFile
import posixpath
import re
import runpy
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
FILENAME = "kissinger_thesis_complete.epub"
NS = {"h": "http://www.w3.org/1999/xhtml", "epub": "http://www.idpf.org/2007/ops",
      "opf": "http://www.idpf.org/2007/opf", "dc": "http://purl.org/dc/elements/1.1/"}


class CompleteEpub(unittest.TestCase):
    def test_package_links_and_full_transcription(self):
        book = ROOT / FILENAME
        self.assertEqual(book.read_bytes(), (ROOT / "docs" / FILENAME).read_bytes())
        with ZipFile(book) as archive:
            mime = archive.infolist()[0]
            self.assertEqual((mime.filename, mime.compress_type, mime.extra), ("mimetype", ZIP_STORED, b""))
            self.assertEqual(archive.read(mime), b"application/epub+zip")
            container = ET.fromstring(archive.read("META-INF/container.xml"))
            package_path = container.find(".//{*}rootfile").attrib["full-path"]
            package = ET.fromstring(archive.read(package_path))
            self.assertEqual(package.findtext(".//dc:language", namespaces=NS), "en")
            manifest = {item.get("id"): item for item in package.findall(".//opf:item", NS)}
            paths = {key: posixpath.join(posixpath.dirname(package_path), item.get("href"))
                     for key, item in manifest.items()}
            self.assertTrue(set(paths.values()).issubset(archive.namelist()))
            pages = {path: ET.fromstring(archive.read(path)) for path in paths.values() if path.endswith(".xhtml")}
            ids = {path: {node.get("id") for node in tree.iter() if "id" in node.attrib}
                   for path, tree in pages.items()}
            for path, tree in pages.items():
                self.assertEqual(tree.get("lang"), "en")
                for link in tree.findall(".//*[@href]"):
                    href = urlsplit(link.get("href"))
                    if href.scheme:
                        continue
                    dest = posixpath.normpath(posixpath.join(posixpath.dirname(path), href.path)) if href.path else path
                    self.assertIn(dest, paths.values())
                    if href.fragment:
                        self.assertIn(unquote(href.fragment), ids[dest])

            spine = [paths[ref.get("idref")] for ref in package.findall(".//opf:spine/opf:itemref", NS)]
            nav_path = next(paths[k] for k, item in manifest.items() if item.get("properties") == "nav")
            top_links = pages[nav_path].findall(".//h:nav/h:ol/h:li/h:a", NS)
            self.assertEqual([posixpath.join(posixpath.dirname(nav_path), a.get("href")) for a in top_links], spine)

            # Compare actual ordered paragraph/heading/note text against the same
            # source render as the web reader. Check all occurrences, including repeats.
            source = subprocess.check_output(["node", ROOT / "scripts/build-readers.mjs", "--epub-body"])
            original = ET.fromstring(b"<article>" + source + b"</article>")
            def numbered_text(tree):
                # Remove editorial scan controls before comparing the original endnote text.
                for parent in tree.iter():
                    for control in parent.findall("h:nav[@class='source-scan-links']", NS):
                        parent.remove(control)
                return [(el.get("id"), "".join(el.itertext())) for el in tree.iter()
                        if el.get("id") and el.tag.split("}")[-1] in ("p", "h1", "h2", "h3", "h4", "dt", "li")]
            published = [item for path in spine for item in numbered_text(pages[path]) if item[0] != "referenced-source-notes"]
            self.assertEqual(published, numbered_text(original))
            notes = [el for path in spine for el in pages[path].iter() if el.get("data-source-note")]
            self.assertEqual(len(notes), 537)
            self.assertEqual(sum(el.tag == "{" + NS["h"] + "}dt" for el in notes), 90)
            source_labels = re.findall(r"^\[\^([^\]]+)\]:", (ROOT / "docs/kissinger_thesis.md").read_text(), re.M)
            self.assertCountEqual([el.get("data-source-note") for el in notes], source_labels)
            stable_targets = {anchor for page_ids in ids.values() for anchor in page_ids if anchor.startswith("source-note-")}
            self.assertEqual(stable_targets, {"source-note-" + quote(label, safe="~()*!.'-") for label in source_labels})
            text = " ".join("".join(pages[path].itertext()) for path in spine)
            self.assertIn("the climb to the top of Mount Purgatory", text)
            self.assertIn("the modern precursor of a systematic cyclical theory", text)
            self.assertEqual(sum(len(pages[p].findall('.//h:li[@epub:type="endnote"]', NS)) for p in spine), 447)

    def test_encoded_note_aliases_keep_cross_chapter_links(self):
        builder = runpy.run_path(str(ROOT / "scripts/build-epub.py"))
        first, first_body = builder["page"]("Text")
        second, second_body = builder["page"]("Notes")
        anchor = "source-note-Kant%3A%C2%A7%25%2F%C3%A9"
        href = "#" + quote(anchor, safe="~()*!.'-")
        link = ET.SubElement(first_body, "a", href=href)
        note = ET.SubElement(second_body, "li", {"id": "fn1", "class": "footnote-item"})
        alias = ET.SubElement(note, "span", id=anchor)
        self_link = ET.SubElement(alias, "a", href=href)
        chapters = [(first, first_body, "chapter-01.xhtml", "Text"),
                    (second, second_body, "chapter-02.xhtml", "Notes")]
        builder["connect_chapters"](chapters)
        self.assertEqual(link.get("href"), "chapter-02.xhtml" + href)
        self.assertEqual(self_link.get("href"), href)
        self.assertEqual(note.get("id"), "fn1")
        self.assertEqual(note.get("epub:type"), "endnote")

    def test_selected_readings_follow_the_original_list_in_both_directions(self):
        with ZipFile(ROOT / FILENAME) as archive:
            pages = {path: ET.fromstring(archive.read(path)) for path in archive.namelist()
                     if path.endswith(".xhtml")}
        contents = "EPUB/contents.xhtml"
        link, = [a for a in pages[contents].findall(".//h:nav/h:ol//h:a", NS)
                 if a.text == "Kissinger’s selected readings"]
        listing = urljoin(contents, link.get("href"))
        intro, anchor = listing.split("#")
        blocks = list(pages[intro].find("h:body", NS))
        start = next(i for i, block in enumerate(blocks) if block.get("id") == anchor)
        printed = [(a.text, urljoin(intro, a.get("href"))) for block in blocks[start:]
                   for a in block.findall("h:a", NS)]
        self.assertEqual(len(printed), 11)
        self.assertEqual([target.split("#")[1] for label, target in printed if label == "Conclusions"],
                         ["conclusions", "conclusions-2"])

        controls = {}
        for path, page in pages.items():
            body = list(page.find("h:body", NS))
            for index, node in enumerate(body):
                if node.get("class") == "selected-reading":
                    self.assertGreater(index, 0)
                    controls[path + "#" + body[index - 1].attrib["id"]] = node
        self.assertCountEqual(controls.keys(), [target for _, target in printed])
        for index, (_, target) in enumerate(printed):
            nav = controls[target]
            self.assertEqual(nav.findtext("h:strong", namespaces=NS), f"Reading guide · Selection {index + 1} of 11")
            expected = [("Author’s list", listing)]
            if index:
                label, previous = printed[index - 1]
                expected.append(("Previous — " + label, previous))
            if index + 1 < len(printed):
                label, following = printed[index + 1]
                expected.append(("Next — " + label, following))
            self.assertEqual([(a.text, urljoin(target, a.attrib["href"])) for a in nav.findall("h:a", NS)], expected)


if __name__ == "__main__":
    unittest.main()
