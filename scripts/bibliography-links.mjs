const escapeHtml = (value) => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

// A shared URL is the only evidence used here. In particular, author names,
// similar titles, URL hosts, and adjacent paragraphs do not establish a match.
export function matchBibliographyLinks(notes, bibliography) {
  const byUrl = new Map();
  for (const entry of bibliography) {
    for (const url of new Set(entry.links)) {
      if (!/^https?:\/\//u.test(url)) continue;
      if (!byUrl.has(url)) byUrl.set(url, []);
      byUrl.get(url).push(entry);
    }
  }
  const matches = new Map();
  for (const note of notes) {
    const found = new Map();
    for (const url of new Set(note.links.map(link => link.href))) {
      for (const entry of byUrl.get(url) || []) {
        if (!found.has(entry.id)) found.set(entry.id, {
          id: entry.id, title: entry.title, categoryLabel: entry.categoryLabel, urls: [],
        });
        found.get(entry.id).urls.push(url);
      }
    }
    if (found.size) matches.set(note.id, [...found.values()]);
  }
  return matches;
}

export function renderBibliographyLinks(matches = []) {
  if (!matches.length) return '';
  return `\n  <details class="source-bibliography"><summary>Bibliography entries with the same supplied URL (${matches.length})</summary>
    <p>These bibliography paragraphs contain an identical URL. The shared link does not identify which work or edition within a paragraph is intended.</p>
    <ul>${matches.map(entry => `<li><a href="bibliography.html#${escapeHtml(encodeURIComponent(entry.id))}" data-source-bibliography>${escapeHtml(entry.title)}</a><span class="source-bibliography-category">${escapeHtml(entry.categoryLabel)}</span>
      <ul>${entry.urls.map(url => `<li><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></li>`).join('')}</ul></li>`).join('')}</ul>
  </details>`;
}
