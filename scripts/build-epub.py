"""Package the reader's source-preserving transcription as a chaptered EPUB 3."""

import argparse
from io import BytesIO
import json
from pathlib import Path
import subprocess
from urllib.parse import quote, unquote
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
FILENAME = "kissinger_thesis_complete.epub"
TITLE = "The Meaning of History"
XHTML = "http://www.w3.org/1999/xhtml"
EPUB = "http://www.idpf.org/2007/ops"
# Edition revision date. Keep the package metadata independent of the build clock.
REVISED = "2026-12-01T00:00:00Z"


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


def heading_text(node):
    """Use the section title without its printed footnote marker in navigation."""
    text = node.text or ""
    for child in node:
        if "footnote-ref" not in child.get("class", "").split():
            text += heading_text(child)
        text += child.tail or ""
    return text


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
            title = heading_text(heading).strip()
            document, body = page(title)
            chapters.append((document, body, f"chapter-{len(chapters) + 1:02}.xhtml", title))
        if not chapters:
            raise ValueError("Thesis transcription must start with its title")
        chapters[-1][1].append(block)
    return chapters, selections[0]["source"], data["noteScanMatches"], data["citationScans"]


def link_source_note_scans(chapters, matches):
    """Connect each note to its exact witness in the index, outside the note text."""
    by_leaf = {}
    remaining = set(matches)
    for _, chapter, _, _ in chapters:
        for parent in chapter.iter():
            for index, note in enumerate(parent):
                label = note.get("data-source-note")
                if label is None:
                    continue
                unlinked = note.tag == "dt"
                target = note if unlinked else note.find("span[@class='source-note-meta']")
                anchor = target.attrib["id"]
                if anchor not in matches:
                    continue
                remaining.remove(anchor)
                # Unlinked notes use a definition list. Put their navigation at
                # the end of the definition, keeping each original label intact.
                container = parent[index + 1] if unlinked else note
                nav = ET.SubElement(container, "nav", {"class": "source-scan-links",
                                                       "aria-label": "Scan matches for " + label})
                nav.text = "Matching text in the original typescript: "
                for match in matches[anchor]:
                    leaf = match["leaf"]
                    occurrence = f"scan-n{leaf}-{anchor}"
                    if len(nav):
                        nav[-1].tail = " · "
                    ET.SubElement(nav, "a", href="#" + quote(occurrence, safe="")).text = (
                        f"{match['label']} · n{leaf}")
                    by_leaf.setdefault(leaf, []).append((occurrence, anchor, label, unlinked, match["witness"]))
    if remaining:
        raise ValueError(f"EPUB is missing scan-matched notes: {sorted(remaining)}")
    return by_leaf


def link_printed_citations(chapters, scans):
    """Put verified print positions beside their passages; keep each noteref intact."""
    by_leaf = {}
    remaining = scans.copy()
    for _, chapter, _, _ in chapters:
        for parent in chapter.iter():
            # Insert from the end so original sibling positions remain valid.
            for i, passage in reversed(list(enumerate(parent))):
                if passage.get("data-passage") is None and passage.tag not in ("h1", "h2", "h3", "h4", "h5", "h6"):
                    continue
                nav = ET.Element("nav", {"class": "citation-scans", "aria-label": "Printed citations"})
                for marker in passage.findall(".//sup[@class='footnote-ref']/a"):
                    ref_id = marker.get("id")
                    scan = remaining.pop(ref_id, None)
                    if scan is None:
                        continue
                    page_no, number = scan["page"], scan["number"]
                    anchor = f"printed-page-{page_no}-note-{number}"
                    location = f"Printed page {page_no}, note {number}"
                    marker.set("title", location)
                    if len(nav):
                        nav[-1].tail = " · "
                    ET.SubElement(nav, "a", href="#" + anchor).text = f"{marker.text} {location}"
                    by_leaf.setdefault(scan["leaf"], []).append((number, anchor, ref_id, marker.text))
                if len(nav):
                    # Keep the existing scan and reading-route controls next to their source.
                    i += 1
                    while i < len(parent) and {"scan-passage", "selected-reading"}.intersection(
                            parent[i].get("class", "").split()):
                        i += 1
                    parent.insert(i, nav)
    if remaining:
        raise ValueError(f"EPUB is missing verified citation markers: {sorted(remaining)}")
    return by_leaf


def add_scan_index(chapters, note_matches, citation_scans):
    """Link scan leaves to verified passages without inventing pagination."""
    title = "Scanned page index"
    document, body = page(title)
    ET.SubElement(body, "h1").text = title
    ET.SubElement(body, "p").text = (
        "Find a printed page or scan leaf. Read passage opens a paragraph in this ebook "
        "containing a verified ten-word match to the scan. A paragraph can cross a page boundary. "
        "Source note links open notes containing the words shown on that leaf. "
        "A match identifies the note’s wording, including when its in-text reference is unresolved. "
        "Printed note links take you to the individual citation mark verified on that page. "
        "Original image opens the Internet Archive online.")
    notes_by_leaf = link_source_note_scans(chapters, note_matches)
    citations_by_leaf = link_printed_citations(chapters, citation_scans)
    jumps = ET.SubElement(body, "nav", {"aria-label": "Jump to scan leaves"})
    leaves = json.loads((ROOT / "content/facsimile-index.json").read_text())["leaves"]
    passages = json.loads((ROOT / "content/facsimile-passages.json").read_text())
    by_leaf = {}
    for passage, evidence in passages.items():
        for match in evidence["pages"]:
            by_leaf.setdefault(match["leaf"], []).append((passage, match["witness"]))
    markers = {}
    for _, chapter, _, _ in chapters:
        for node in chapter.iter():
            if "scan-passage" not in node.get("class", "").split():
                continue
            for link in node.findall("a"):
                markers.setdefault(link.get("href"), []).append((node, link))
    # The source scan URL is already verified in each matched paragraph. Use
    # the Archive item's stable viewer path for all leaves, including dividers.
    scan = "https://archive.org/details/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant"
    for start in range(0, len(leaves), 25):
        group = leaves[start:start + 25]
        name = f"n{group[0]['leaf']}–n{group[-1]['leaf']}"
        section = ET.SubElement(body, "section", id=f"scan-group-{start}")
        if len(jumps):
            jumps[-1].tail = " · "
        ET.SubElement(jumps, "a", href=f"#scan-group-{start}").text = name
        ET.SubElement(section, "h2").text = "Scan leaves " + name
        listing = ET.SubElement(section, "ul")
        for entry in group:
            leaf = entry["leaf"]
            anchor = f"scan-leaf-n{leaf}"
            url = f"{scan}/page/n{leaf}/mode/1up"
            item = ET.SubElement(listing, "li")
            label = entry.get("label")
            label = f"Printed page {label}" if label and (label.isdecimal() or label in ("I", "II", "III")) else label
            ET.SubElement(item, "strong", id=anchor).text = f"{label} · n{leaf}" if label else f"Scan leaf n{leaf}"
            item[-1].tail = " · "
            if "passage" in entry:
                ET.SubElement(item, "a", href="#" + entry["passage"]).text = "Read passage"
                item[-1].tail = " · "
            linked_passages = {passage for passage, _ in by_leaf.get(leaf, [])}
            if "passage" in entry:
                linked_passages.add(entry["passage"])
            passage_markers = markers.pop(url, [])
            if len(passage_markers) != len(linked_passages):
                raise ValueError(f"EPUB scan markers disagree with the passages for n{leaf}")
            for marker, image_link in passage_markers:
                # Insert immediately after this image when several leaves share a paragraph.
                back = ET.Element("a", href="#" + anchor)
                back.text = f"Index n{leaf}"
                back.tail = image_link.tail
                image_link.tail = " · "
                marker.insert(list(marker).index(image_link) + 1, back)
            ET.SubElement(item, "a", href=url).text = "Original image"
            if "witness" in entry:
                item[-1].tail = " — " + entry["witness"]
            for passage, witness in by_leaf.get(leaf, []):
                if passage != entry.get("passage"):
                    related = ET.SubElement(item, "p")
                    related.text = "Also on this leaf: "
                    ET.SubElement(related, "a", href="#" + passage).text = witness
            for number, position, ref_id, marker in sorted(citations_by_leaf.get(leaf, [])):
                related = ET.SubElement(item, "p", {"class": "printed-citation"})
                ET.SubElement(related, "a", id=position, href="#" + ref_id).text = (
                    f"Printed note {number} · Open citation {marker}")
            for occurrence, anchor, label, unlinked, witness in notes_by_leaf.get(leaf, []):
                related = ET.SubElement(item, "p", {"class": "matched-source-note"})
                link = ET.SubElement(related, "a", id=occurrence, href="#" + quote(anchor, safe=""))
                link.text = f"Source note [^{label}]"
                link.tail = " · Unlinked in the transcription — " if unlinked else " — "
                ET.SubElement(related, "q").text = witness
    if markers:
        raise ValueError("EPUB scan markers disagree with the page index")
    chapters.append((document, body, "scanned-pages.xhtml", title))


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
                level, label = int(heading.tag[1]), heading_text(heading)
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
    chapters, selection_list_id, note_matches, citation_scans = chapters_from_reader()
    add_scan_index(chapters, note_matches, citation_scans)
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
