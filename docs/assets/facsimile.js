(() => {
  'use strict';
  const form = document.getElementById('page-lookup');
  const results = document.getElementById('page-lookup-results');
  if (!form || !results) return;
  const rows = [...document.querySelectorAll('tr[data-printed]')];
  const noteMatches = [...document.querySelectorAll('li[data-note-label]')];
  const normalize = text => text.trim().replace(/\s+/gu, ' ').toLowerCase();

  function reveal(target) {
    const details = target.closest('details');
    if (details) details.open = true;
    target.tabIndex = -1;
    target.focus();
  }
  function revealLinkedNote() {
    const target = document.getElementById(location.hash.slice(1));
    if (target?.matches('[data-note-label], [data-printed-note]')) reveal(target);
  }
  window.addEventListener('hashchange', revealLinkedNote);
  revealLinkedNote();

  form.hidden = false;
  form.addEventListener('submit', event => {
    event.preventDefault();
    const input = normalize(form.elements.page.value);
    const note = /^\[\^([^\]]+)\]$/u.exec(input);
    const leaf = /^(?:scan\s+leaf\s+|leaf\s+)?n\s*(\d+)$/u.exec(input);
    const printed = input.replace(/^(?:printed\s+page|page|p\.)\s*/u, '');
    const citation = /^(\d+)\s*,?\s*(?:note|footnote|n\.)\s*(\d+)$/u.exec(printed);
    let matches;
    if (note) matches = noteMatches.filter(item => normalize(item.dataset.noteLabel) === note[1]);
    else if (citation) {
      matches = rows.filter(row => row.dataset.printed === String(Number(citation[1])))
        .flatMap(row => [...row.querySelectorAll('[data-printed-note]')])
        .filter(item => item.dataset.printedNote === String(Number(citation[2])));
    } else if (leaf) matches = rows.filter(row => row.id === 'scan-n' + Number(leaf[1]));
    else matches = rows.filter(row => printed && normalize(row.dataset.printed) === printed);
    results.replaceChildren();
    if (matches.length === 1) {
      const target = matches[0];
      reveal(target);
      location.hash = target.id;
    } else if (matches.length) {
      results.append(note ? 'This note has matching words on several pages. ' : 'This number appears on more than one scan leaf. ');
      for (const target of matches) {
        const row = target.closest('tr');
        const link = document.createElement('a');
        link.href = '#' + target.id;
        link.textContent = row.dataset.printed ? row.cells[1].textContent + ' · ' + row.id.slice(5) : row.id.slice(5);
        results.append(link, ' ');
      }
    } else if (citation) {
      results.textContent = 'No verified footnote with that number on this printed page. Search for the page alone to open its scan.';
    } else {
      results.textContent = note
        ? 'No verified scan match for this source-note label.'
        : 'No matching page. Enter a listed printed page, a scan leaf from n0 to n399, or a source-note label such as [^arg-7].';
    }
  });
})();
