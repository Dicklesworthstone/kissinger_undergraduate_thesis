"""Check that every ebook scan lookup stays tied to its verified text and image."""
import json
from pathlib import Path
from urllib.parse import urljoin
from xml.etree import ElementTree as ET
from zipfile import ZipFile
import unittest

ROOT = Path(__file__).resolve().parents[1]
BOOK = ROOT / 'kissinger_thesis_complete.epub'
H = '{http://www.w3.org/1999/xhtml}'
SCAN = 'https://archive.org/details/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant'


class ScanIndex(unittest.TestCase):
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
                            self.assertNotIn(a.text, backlinks)
                            backlinks[a.text] = (parent[i - 1].get('id'), urljoin(path, a.get('href')))
        for pid, evidence in extra.items():
            for match in evidence['pages']:
                n = match['leaf']
                if rows[n].get('passage') == pid:
                    continue
                item = entries[f'scan-leaf-n{n}']
                self.assertIn((passages[pid] + '#' + pid, match['witness']),
                              [(urljoin(index, a.get('href')), a.text) for a in item.iter(H + 'a')])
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
                self.assertEqual(backlinks[f'Index n{n}'], (pid, index + '#' + anchor))
                self.assertIn(row['witness'], ''.join(item.itertext()))
            else:
                self.assertNotIn('Read passage', links)
                self.assertNotIn(f'Index n{n}', backlinks)


if __name__ == '__main__':
    unittest.main()
