"""Check that every ebook scan lookup stays tied to its verified text and image."""
import json
from pathlib import Path
from urllib.parse import unquote, urljoin
from xml.etree import ElementTree as ET
from zipfile import ZipFile
import unittest

ROOT = Path(__file__).resolve().parents[1]
BOOK = ROOT / 'kissinger_thesis_complete.epub'
H = '{http://www.w3.org/1999/xhtml}'
SCAN = 'https://archive.org/details/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant'


class ScanIndex(unittest.TestCase):
    def test_printed_citations_link_the_page_to_the_exact_reference(self):
        catalog = json.loads((ROOT / 'sources.json').read_text())
        scans = catalog['citationScans']
        with ZipFile(BOOK) as archive:
            pages = {name: ET.fromstring(archive.read(name)) for name in archive.namelist()
                     if name.endswith('.xhtml')}
        index = 'EPUB/scanned-pages.xhtml'
        markers = {}
        returns = {}
        for path, document in pages.items():
            for parent in document.iter():
                passage = None
                for block in parent:
                    if block.get('data-passage') is not None or block.tag in {H + tag for tag in ('h1', 'h2', 'h3', 'h4', 'h5', 'h6')}:
                        passage = block.get('id')
                        for marker in block.findall(".//" + H + "sup[@class='footnote-ref']/" + H + 'a'):
                            markers[marker.attrib['id']] = (path, passage, marker)
                    if block.get('class') == 'citation-scans':
                        for link in block.findall(H + 'a'):
                            position = urljoin(path, link.attrib['href'])
                            self.assertNotIn(position, returns)
                            returns[position] = (passage, link.text)
        seen = set()
        for row in pages[index].iter(H + 'li'):
            leaf = int(row[0].get('id').split('scan-leaf-n')[1])
            numbers = []
            for link in row.findall(H + "p[@class='printed-citation']/" + H + 'a'):
                path, ref_id = urljoin(index, link.attrib['href']).split('#')
                scan = scans[ref_id]
                numbers.append(scan['number'])
                self.assertNotIn(ref_id, seen)
                seen.add(ref_id)
                marker_path, passage, marker = markers[ref_id]
                self.assertEqual(marker_path, path)
                self.assertEqual(leaf, scan['leaf'])
                self.assertEqual(row.find(H + "a[.='Original image']").get('href'), scan['url'])
                location = f"Printed page {scan['page']}, note {scan['number']}"
                self.assertEqual(marker.get('title'), location)
                self.assertEqual(link.text, f"Printed note {scan['number']} · Open citation {marker.text}")
                self.assertEqual(returns.pop(index + '#' + link.attrib['id']), (passage, f"{marker.text} {location}"))
            self.assertEqual(numbers, sorted(numbers))
        self.assertEqual(seen, set(scans))
        self.assertFalse(returns)
        for ref_id, (_, _, marker) in markers.items():
            if ref_id not in scans:
                self.assertIsNone(marker.get('title'))

    def test_source_notes_and_their_exact_witnesses_link_both_ways(self):
        catalog = json.loads((ROOT / 'sources.json').read_text())
        with ZipFile(BOOK) as archive:
            pages = {name: ET.fromstring(archive.read(name)) for name in archive.namelist()
                     if name.endswith('.xhtml')}
        index = 'EPUB/scanned-pages.xhtml'
        # Preserve distinct notes even where they share the same matching words.
        index_matches = {}
        for row in pages[index].iter(H + 'li'):
            leaf = int(row[0].get('id').split('scan-leaf-n')[1])
            for match in row.findall(H + "p[@class='matched-source-note']"):
                link = match.find(H + 'a')
                target = unquote(urljoin(index, link.attrib['href']))
                self.assertNotIn((target, leaf), index_matches)
                index_matches[target, leaf] = (link, match.findtext(H + 'q'))
        notes = {}
        for path, doc in pages.items():
            for parent in doc.iter():
                for i, note in enumerate(parent):
                    if note.get('data-source-note') is None:
                        continue
                    if note.tag == H + 'dt':
                        anchor, container = note.attrib['id'], parent[i + 1]
                    else:
                        anchor = note.find(H + "span[@class='source-note-meta']").attrib['id']
                        container = note
                    notes[anchor] = (path, container)
        for record in catalog['notes']:
            anchor = record['id']
            path, container = notes[anchor]
            links = container.findall(H + "nav[@class='source-scan-links']/" + H + 'a')
            matches = catalog['scanMatches'].get(anchor, [])
            self.assertEqual(len(links), len(matches), anchor)
            for backlink, match in zip(links, matches):
                leaf = match['leaf']
                link, witness = index_matches.pop((path + '#' + anchor, leaf))
                self.assertEqual(witness, match['witness'])
                self.assertEqual(link.text, f"Source note [^{record['label']}]")
                self.assertEqual('Unlinked in the transcription' in link.tail, not record['linked'])
                self.assertEqual(backlink.text, f"{match['label']} · n{leaf}")
                self.assertEqual(unquote(urljoin(path, backlink.attrib['href'])), index + '#' + link.attrib['id'])
        self.assertFalse(index_matches)

    def test_all_verified_passages_work_offline_in_both_directions(self):
        rows = json.loads((ROOT / 'content/facsimile-index.json').read_text())['leaves']
        extra = json.loads((ROOT / 'content/facsimile-passages.json').read_text())
        with ZipFile(BOOK) as archive:
            pages = {name: ET.fromstring(archive.read(name)) for name in archive.namelist()
                     if name.endswith('.xhtml')}
        index = 'EPUB/scanned-pages.xhtml'
        contents = 'EPUB/contents.xhtml'
        self.assertIn(index, [urljoin(contents, a.attrib['href'])
                              for a in pages[contents].iter(H + 'a') if a.text == 'Scanned page index'])
        entries = {node[0].get('id'): node for node in pages[index].iter(H + 'li')}
        self.assertEqual(len(entries), len(rows))
        passages = {n.get('id'): path for path, doc in pages.items() for n in doc.iter(H + 'p')
                    if n.get('data-passage') is not None}
        backlinks = {}
        for path, doc in pages.items():
            for parent in doc.iter():
                for i, node in enumerate(parent):
                    if 'scan-passage' not in node.get('class', '').split():
                        continue
                    self.assertGreater(i, 0)
                    for a in node.iter(H + 'a'):
                        if (a.text or '').startswith('Index n'):
                            key = (parent[i - 1].get('id'), a.text)
                            self.assertNotIn(key, backlinks)
                            backlinks[key] = urljoin(path, a.get('href'))
        for pid, evidence in extra.items():
            for match in evidence['pages']:
                n = match['leaf']
                if rows[n].get('passage') == pid:
                    continue
                item = entries[f'scan-leaf-n{n}']
                self.assertIn((passages[pid] + '#' + pid, match['witness']),
                              [(urljoin(index, a.get('href')), a.text) for a in item.iter(H + 'a')])
                self.assertEqual(backlinks[(pid, f'Index n{n}')], index + f'#scan-leaf-n{n}')
        for row in rows:
            n = row['leaf']
            anchor = f'scan-leaf-n{n}'
            item = entries[anchor]
            self.assertIn(f'n{n}', item[0].text)
            if row.get('label'):
                self.assertIn(row['label'], item[0].text)
            links = {a.text: a.get('href') for a in item.iter(H + 'a')}
            self.assertEqual(links['Original image'], f'{SCAN}/page/n{n}/mode/1up')
            if 'passage' in row:
                pid = row['passage']
                self.assertEqual(urljoin(index, links['Read passage']), passages[pid] + '#' + pid)
                self.assertEqual(backlinks[(pid, f'Index n{n}')], index + '#' + anchor)
                self.assertIn(row['witness'], ''.join(item.itertext()))
            else:
                self.assertNotIn('Read passage', links)
                self.assertEqual({pid for pid, text in backlinks if text == f'Index n{n}'},
                                 {pid for pid, record in extra.items()
                                  if any(page['leaf'] == n for page in record['pages'])})


if __name__ == '__main__':
    unittest.main()
