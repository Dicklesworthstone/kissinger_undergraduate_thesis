"""Refresh facsimile witnesses from the local Archive DjVu XML. No network at build time."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
WIDTH = 10
OCR_URL = 'https://archive.org/download/HenryAKissingerTheMeaningOfHistoryReflectionsOnSpenglerToynbeeAndKant/Henry%20A%20Kissinger%20-%20The%20Meaning%20of%20History_%20Reflections%20on%20Spengler%2C%20Toynbee%2C%20and%20Kant_djvu.xml'
OCR_SHA = '3719684e6578031b91993d0024ac3859c7812e88796d7b9f7cd5c948b29b7124'
# Transcribed from the image headers, in zero-based scan order. A dash is
# unnumbered or unconfirmed. Keep the repeated and reversed labels as printed.
PAGE_LABELS = """
title contents I II III - 1 2 3 4
5 6 7 8 9 10 11 12 13 14
15 16 17 18 19 20 21 22 23 24
25 26 27 28 - 31 32 33 34 35
36 37 38 39 40 41 42 43 44 45
46 47 48 49 50 51 52 53 54 55
56 57 58 59 60 61 62 63 64 65
66 67 68 69 70 71 72 73 74 75
76 77 78 79 80 81 82 83 84 85
86 87 88 89 90 91 92 93 94 95
96 97 98 99 100 101 102 103 104 105
106 107 108 109 110 111 112 113 114 115
116 117 118 119 120 121 122 123 124 125
126 127 128 129 130 131 132 - 133 134
135 136 137 138 139 140 141 142 143 144
145 146 147 148 149 150 151 152 153 154
155 156 157 158 159 160 161 162 163 164
165 166 167 168 169 170 171 172 173 174
175 176 177 178 179 180 181 182 183 184
185 186 187 188 189 190 191 192 193 194
195 196 197 198 199 200 201 202 203 204
205 206 207 208 209 210 211 212 213 214
215 216 217 218 219 220 221 222 223 224
225 226 227 228 228 229 230 231 232 233
234 235 236 237 238 239 240 241 242 243
244 245 246 247 248 249 250 251 252 253
254 255 256 257 258 259 - 260 261 262
263 264 265 266 267 268 269 270 271 272
273 274 275 276 277 278 279 280 281 282
283 284 285 286 287 288 290 289 291 292
293 294 295 296 297 298 299 300 301 302
303 304 305 306 307 308 309 310 311 312
313 314 315 316 317 318 319 320 321 322
- 323 324 325 326 327 328 329 330 331
332 333 334 335 336 337 338 339 340 341
342 343 344 345 346 347 348 349 - 350
351 352 353 354 355 356 357 358 359 360
361 362 363 363 364 365 366 367 368 369
370 371 372 373 374 375 376 377 378 379
380 381 382 383 - 384 385 386 387 388
""".split()


def words(text):
    return [word.lower() for word in re.findall(r'[A-Za-z0-9]+', text)]


def runs(sequence):
    return (tuple(sequence[i:i + WIDTH]) for i in range(len(sequence) - WIDTH + 1))


def aligned_passages(sequences, paragraphs, *, distinct_passages=True):
    # A witness occurs once in the scan and at precisely one transcription
    # position. Coordinates in the original OCR make each span reproducible.
    scan_positions = {}
    for leaf, sequence in enumerate(sequences):
        for start, run in enumerate(runs(sequence)):
            scan_positions[run] = (leaf, start) if run not in scan_positions else None
    counts = Counter(run for sequence in paragraphs.values() for run in runs(sequence))
    evidence = {}
    for passage, sequence in paragraphs.items():
        local_counts = counts if distinct_passages else Counter(runs(sequence))
        pages = {}
        previous = None
        for start, run in enumerate(runs(sequence)):
            position = scan_positions.get(run)
            if position is None or local_counts[run] != 1 or sum(len(w) for w in run if w.isalpha()) < 38:
                continue
            leaf, scan_start = position
            page = pages.setdefault(leaf, {'leaf': leaf, 'witness': ' '.join(run), 'runs': []})
            # Join only overlapping or touching words with the same offset on
            # the same leaf. A single OCR mismatch creates a gap in coverage.
            if (previous is not None and previous[0] == leaf and start <= previous[1][1]
                    and scan_start - start == previous[1][2] - previous[1][0]):
                previous[1][1] = start + WIDTH
            else:
                span = [start, start + WIDTH, scan_start]
                page['runs'].append(span)
                previous = (leaf, span)
        if pages:
            digest = sha256(' '.join(sequence).encode()).hexdigest()
            evidence[passage] = {'sha256': digest, 'pages': list(pages.values())}
    return evidence


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('djvu', type=Path, help='Downloaded original _djvu.xml')
    args = parser.parse_args()
    data = args.djvu.read_bytes()
    if sha256(data).hexdigest() != OCR_SHA:
        parser.error('OCR digest differs; review the new scan before refreshing')
    leaves = ET.fromstring(data).findall('.//OBJECT')
    if len(leaves) != 400 or len(PAGE_LABELS) != len(leaves):
        raise ValueError('Unexpected leaf count')
    sequences = [words(' '.join(w.text or '' for w in leaf.iter('WORD'))) for leaf in leaves]
    frequency = Counter(run for sequence in sequences for run in runs(sequence))
    # Exclude source notes, editorial additions and the separately preserved alternate
    # text. Only direct prose paragraphs in the main reading sequence are eligible.
    body = subprocess.check_output(['node', ROOT / 'scripts/build-readers.mjs', '--facsimile-source'], cwd=ROOT)
    article = ET.fromstring(b'<article>' + body + b'</article>')
    matches = defaultdict(list)
    paragraphs = {}
    for p in article:
        if p.tag != 'p' or 'data-passage' not in p.attrib or 'data-reader-exclude' in p.attrib:
            continue
        for node in p.iter():
            if 'data-reader-exclude' in node.attrib or 'footnote-ref' in node.get('class', '').split():
                tail = node.tail
                node.clear()
                node.tail = tail
        sequence = words(''.join(p.itertext()))
        paragraphs[p.attrib['id']] = sequence
        for run in set(runs(sequence)):
            if frequency[run] == 1:
                matches[run].append(p.attrib['id'])
    entries = []
    for leaf, sequence in enumerate(sequences):
        entry = {'leaf': leaf}
        label = PAGE_LABELS[leaf]
        if label != '-':
            entry['label'] = {'title': 'Title page', 'contents': 'Table of contents'}.get(label, label)
        for run in runs(sequence):
            # The phrase occurs once across the scan and within just one eligible
            # passage. A short run of numbers or prepositions is not sufficient.
            if len(matches.get(run, ())) == 1 and sum(len(w) for w in run if w.isalpha()) >= 38:
                entry.update(passage=matches[run][0], witness=' '.join(run))
                break
        entries.append(entry)
    result = {'source': OCR_URL, 'sha256': OCR_SHA, 'leaves': entries}
    (ROOT / 'content/facsimile-index.json').write_text(json.dumps(result, indent=2) + '\n')
    evidence = aligned_passages(sequences, paragraphs)
    # One record per line keeps the word coordinates reviewable in version control.
    records = [json.dumps(key) + ': ' + json.dumps(value, separators=(',', ':')) for key, value in evidence.items()]
    (ROOT / 'content/facsimile-passages.json').write_text('{\n' + ',\n'.join(records) + '\n}\n')
    notes = json.loads(subprocess.check_output(['node', ROOT / 'scripts/build-readers.mjs', '--source-notes'], cwd=ROOT))
    # Repeated note definitions retain their separate identities. A matching
    # phrase must be unique within each note and across the original scan.
    note_words = {note['id']: words(note['text']) for note in notes}
    note_evidence = aligned_passages(sequences, note_words, distinct_passages=False)
    records = [json.dumps(key) + ': ' + json.dumps(value, separators=(',', ':')) for key, value in note_evidence.items()]
    (ROOT / 'content/facsimile-notes.json').write_text('{\n' + ',\n'.join(records) + '\n}\n')
    print(f"{len(note_evidence)} source notes have matching text in the scan")
    print(f"{len(evidence)} of {len(paragraphs)} eligible passages have aligned text")
    print(f"{sum('witness' in r for r in entries)} text matches across {len(leaves)} leaves")


if __name__ == '__main__':
    main()
