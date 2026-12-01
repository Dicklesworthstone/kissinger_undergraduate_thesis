(() => {
  'use strict';
  const form = document.getElementById('page-lookup');
  const results = document.getElementById('page-lookup-results');
  if (!form || !results) return;
  const rows = [...document.querySelectorAll('tr[data-printed]')];
  const normalize = text => text.trim().replace(/\s+/gu, ' ').toLowerCase();
  form.hidden = false;
  form.addEventListener('submit', event => {
    event.preventDefault();
    const input = normalize(form.elements.page.value);
    const leaf = /^(?:scan\s+leaf\s+|leaf\s+)?n\s*(\d+)$/u.exec(input);
    const printed = input.replace(/^(?:printed\s+page|page|p\.)\s*/u, '');
    const matches = leaf ? rows.filter(row => row.id === 'scan-n' + Number(leaf[1]))
      : rows.filter(row => printed && normalize(row.dataset.printed) === printed);
    results.replaceChildren();
    if (matches.length === 1) {
      const row = matches[0];
      location.hash = row.id;
      row.tabIndex = -1;
      row.focus();
    } else if (matches.length) {
      results.append('This number appears on more than one scan leaf. ');
      for (const row of matches) {
        const link = document.createElement('a');
        link.href = '#' + row.id;
        link.textContent = row.id.slice(5);
        results.append(link, ' ');
      }
    } else {
      results.textContent = 'No matching page. Enter a listed printed page or a scan leaf from n0 to n399.';
    }
  });
})();
