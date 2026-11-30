"""Package the reader's source-preserving transcription as a chaptered EPUB 3."""

import argparse
from io import BytesIO
import json
from pathlib import Path
import subprocess
from urllib.parse import unquote
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
FILENAME = "kissinger_thesis_complete.epub"
TITLE = "The Meaning of History"
XHTML = "http://www.w3.org/1999/xhtml"
EPUB = "http://www.idpf.org/2007/ops"
# Edition revision date. Keep the package metadata independent of the build clock.
REVISED = "2026-11-30T00:00:00Z"


def xml(element):
    return ET.tostring(element, encoding="utf-8", xml_declaration=True)


def page(title):
    html = ET.Element("html", {"xmlns": XHTML, "xmlns:epub": EPUB, "lang": "en", "xml:lang": "en"})
    head = ET.SubElement(html, "head")
    ET.SubElement(head, "title").text = title
    ET.SubElement(head, "link", rel="stylesheet", href="book.css", type="text/css")
    return html, ET.SubElement(html, "body")


def add_selected_readings(article, selections):
    """Place edition navigation immediately after each selected thesis heading or passage."""
    selected_ids = {step["id"] for step in selections}
    blocks = {node.get("id"): (parent, node) for parent in article.iter()
              for node in parent if node.get("id") in selected_ids}
    for index, step in enumerate(selections):
        parent, block = blocks[step["id"]]
        position = f"Reading guide · Selection {index + 1} of {len(selections)}"
        nav = ET.Element("nav", {"class": "selected-reading", "aria-label": position})
        ET.SubElement(nav, "strong").text = position
        links = [(selections[0]["source"], "Author’s list")]
        if index:
            previous = selections[index - 1]
            links.append((previous["id"], "Previous — " + previous["label"]))
        if index + 1 < len(selections):
            following = selections[index + 1]
            links.append((following["id"], "Next — " + following["label"]))
        for anchor, label in links:
            nav[-1].tail = " · "
            ET.SubElement(nav, "a", href="#" + anchor).text = label
        parent.insert(list(parent).index(block) + 1, nav)


def chapters_from_reader():
    data = json.loads(subprocess.check_output(["node", ROOT / "scripts/build-readers.mjs", "--epub-data"]))
    article = ET.fromstring("<article>" + data["html"] + "</article>")
    selections = data["authorSelections"]
    add_selected_readings(article, selections)
    chapters = []
    for block in article:
        classes = block.get("class", "").split()
        if "footnotes-sep" in classes:
            continue
        if "footnotes" in classes:
            heading = ET.Element("h2", id="referenced-source-notes")
            heading.text = "Referenced source notes"
            block.insert(0, heading)
        else:
            heading = block if block.tag in ("h1", "h2") else block.find("h2")
        if heading is not None:
            title = "".join(heading.itertext()).strip()
            document, body = page(title)
            chapters.append((document, body, f"chapter-{len(chapters) + 1:02}.xhtml", title))
        if not chapters:
            raise ValueError("Thesis transcription must start with its title")
        chapters[-1][1].append(block)
    return chapters, selections[0]["source"]


def connect_chapters(chapters):
    targets = {}
    for _, body, filename, _ in chapters:
        for node in body.iter():
            if "id" in node.attrib:
                anchor = node.attrib["id"]
                if anchor in targets:
                    raise ValueError(f"Duplicate thesis anchor {anchor}")
                targets[anchor] = filename
    for _, body, filename, _ in chapters:
        for node in body.iter():
            if node.get("class") == "footnote-item":
                node.set("epub:type", "endnote")
            if node.get("class") == "footnote-ref":
                node.find("a").set("epub:type", "noteref")
            href = node.get("href", "")
            if href.startswith("#"):
                dest = targets[unquote(href[1:])]
                if dest != filename:
                    node.set("href", dest + href)


def navigation(chapters, selection_list_id):
    html, body = page("Contents")
    nav = ET.SubElement(body, "nav", {"epub:type": "toc", "id": "toc"})
    ET.SubElement(nav, "h1").text = "Contents"
    contents = ET.SubElement(nav, "ol")
    for _, chapter, filename, title in chapters:
        item = ET.SubElement(contents, "li")
        ET.SubElement(item, "a", href=filename).text = title
        # Nest subsection links to preserve their relationship to their chapter.
        stack = [(2, item)]
        for heading in chapter.iter():
            if heading.get("id") == selection_list_id:
                level, label = 3, "Kissinger’s selected readings"
            elif heading.tag in ("h3", "h4", "h5", "h6"):
                level, label = int(heading.tag[1]), "".join(heading.itertext())
            else:
                continue
            while stack[-1][0] >= level:
                stack.pop()
            parent = stack[-1][1]
            group = parent.find("ol")
            if group is None:
                group = ET.SubElement(parent, "ol")
            child = ET.SubElement(group, "li")
            ET.SubElement(child, "a", href=filename + "#" + heading.attrib["id"]).text = label
            stack.append((level, child))
    return xml(html)


def package_document(chapters):
    package = ET.Element("package", {
        "xmlns": "http://www.idpf.org/2007/opf", "version": "3.0", "unique-identifier": "publication-id",
    })
    metadata = ET.SubElement(package, "metadata", {"xmlns:dc": "http://purl.org/dc/elements/1.1/"})
    ET.SubElement(metadata, "dc:identifier", id="publication-id").text = (
        "https://dicklesworthstone.github.io/kissinger_undergraduate_thesis/" + FILENAME)
    ET.SubElement(metadata, "dc:title").text = TITLE + ": Reflections on Spengler, Toynbee and Kant"
    ET.SubElement(metadata, "dc:creator").text = "Henry A. Kissinger"
    ET.SubElement(metadata, "dc:language").text = "en"
    ET.SubElement(metadata, "meta", property="dcterms:modified").text = REVISED
    manifest = ET.SubElement(package, "manifest")
    def resource(name, href, media_type, **attributes):
        ET.SubElement(manifest, "item", {"id": name, "href": href, "media-type": media_type, **attributes})
    resource("nav", "contents.xhtml", "application/xhtml+xml", properties="nav")
    resource("style", "book.css", "text/css")
    resource("cover", "cover.jpg", "image/jpeg", properties="cover-image")
    spine = ET.SubElement(package, "spine")
    for _, _, filename, _ in chapters:
        name = filename.split(".")[0]
        resource(name, filename, "application/xhtml+xml")
        ET.SubElement(spine, "itemref", idref=name)
    return xml(package)


def build():
    chapters, selection_list_id = chapters_from_reader()
    connect_chapters(chapters)
    files = {
        "mimetype": b"application/epub+zip",
        "META-INF/container.xml": b'<?xml version="1.0" encoding="utf-8"?>\n'
            b'<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
            b'<rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/>'
            b'</rootfiles></container>',
        "EPUB/package.opf": package_document(chapters),
        "EPUB/contents.xhtml": navigation(chapters, selection_list_id),
        "EPUB/book.css": b'body { line-height: 1.5; } p { margin: .7em 0; } pre { white-space: pre-wrap; } '
                         b'.footnote-ref { font-size: .75em; } dt { font-weight: bold; } dd { margin-left: 1em; } '
                         b'.selected-reading { border-left: .15em solid; padding: .25em .6em; margin: .75em 0; '
                         b'font-family: sans-serif; font-size: .85em; }',
        "EPUB/cover.jpg": (ROOT / "assets/og.jpg").read_bytes(),
    }
    for document, _, filename, _ in chapters:
        files["EPUB/" + filename] = xml(document)
    buffer = BytesIO()
    with ZipFile(buffer, "w") as book:
        for name, contents in files.items():
            entry = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            method = ZIP_STORED if name == "mimetype" else ZIP_DEFLATED
            book.writestr(entry, contents, compress_type=method)
    return buffer.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    edition = build()
    for directory in (ROOT, ROOT / "docs"):
        path = directory / FILENAME
        if path.exists() and path.read_bytes() == edition:
            continue
        if args.check:
            raise SystemExit(f"Stale or missing {path}. Run npm run build.")
        path.write_bytes(edition)
    print(f"{FILENAME} ({len(edition):,} bytes)")
