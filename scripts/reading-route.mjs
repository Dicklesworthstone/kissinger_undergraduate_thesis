const escape = value => String(value).replace(/[&<>"']/gu, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));
const routeLink = id => 'kissinger_thesis.html?' + new URLSearchParams({ route: 'honors', step: id }) + '#' + encodeURIComponent(id);

export function validateAuthorRoute(steps, tokens) {
  const ids = new Set(tokens.map(token => token.attrGet('id')).filter(Boolean));
  if (steps.length !== 11 || new Set(steps.map(step => step.id)).size !== 11 ||
      steps.some(step => !ids.has(step.id) || !ids.has(step.source))) {
    throw new Error('The author’s reading route must resolve all 11 original selections to distinct existing destinations.');
  }
}

export function renderReadingRouteOverview(steps) {
  return `<section id="author-reading-route" class="reading-route-overview" aria-labelledby="reading-route-title" data-reader-exclude="">
    <h2 id="reading-route-title">Follow Kissinger’s suggested selections</h2>
    <p>In the <a href="#introductory-note">Introductory Note</a>, Kissinger identifies the portions he considers the nucleus of his honors thesis. Follow these 11 destinations in their printed order, within the complete text.</p>
    <p><a class="reading-route-button" data-reading-route-go="${escape(steps[0].id)}" href="${escape(routeLink(steps[0].id))}">Start with ${escape(steps[0].label)}</a></p>
    <p id="reading-route-notice" role="status" hidden></p>
    <details id="reading-route-list"><summary>All 11 destinations in the author’s order</summary><ol>${steps.map(step => `<li><a data-reading-route-step="${escape(step.id)}" data-reading-route-go="${escape(step.id)}" data-route-label="${escape(step.label)}" data-route-chapter="${escape(step.chapter)}" href="${escape(routeLink(step.id))}">${escape(step.label)}<small>${escape(step.chapter)}</small></a></li>`).join('')}</ol></details>
  </section>`;
}

export function addReadingRouteStart(tokens, steps) {
  const result = [];
  for (const token of tokens) {
    if (token.type === 'paragraph_open' && token.attrGet('id') === steps[0].source) {
      const block = new token.constructor('html_block', '', 0);
      block.content = `<div class="related-reading reading-route-start" data-reader-exclude=""><p>Follow the author’s selections as an ordered reading route.</p><a data-reading-route-go="${escape(steps[0].id)}" href="${escape(routeLink(steps[0].id))}">Start with ${escape(steps[0].label)}</a> · <a class="reading-route-overview-link" href="#author-reading-route">See all 11 destinations</a></div>\n`;
      result.push(block);
    }
    result.push(token);
  }
  return result;
}
