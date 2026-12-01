// These files were checked against the Gutenberg edition and the mirror's actual formats.
const xmissionHtml = new Set([
  '59', '61', '100', '131', '228', '1232', '1497', '1727', '2638', '2680',
  '2707', '4363', '6130', '6762', '7142', '9662', '14591', '27458', '28054',
  '43572', '44125', '44908', '45304', '46333', '47880', '48433', '52814',
]);
const xmissionFiles = new Map([
  ['2600', '2600-0.txt'],
  ['25717', '25717-0.txt'],
  ['37157', '37157-pdf.pdf'],
]);

export function gutenbergMirror(href) {
  const id = /^https?:\/\/(?:www\.)?gutenberg\.org\/ebooks\/([1-9]\d*)\/?$/iu.exec(href)?.[1];
  if (id === '25447') return 'https://gutenberg.pglaf.org/2/5/4/4/25447/25447-h/25447-h.htm';
  const file = xmissionHtml.has(id) ? `${id}-h/${id}-h.htm` : xmissionFiles.get(id);
  if (!file) return null;
  const directory = id.slice(0, -1).split('').join('/');
  return `https://mirrors.xmission.com/gutenberg/${directory}/${id}/${file}`;
}

// Render beside the supplied link. The source tokens (and the passage IDs,
// catalog text and source-note relationships derived from them) stay intact.
export function addGutenbergMirrors(md) {
  const renderClose = md.renderer.rules.link_close ||
    ((tokens, index, options, env, renderer) => renderer.renderToken(tokens, index, options));
  md.renderer.rules.link_close = (tokens, index, options, env, renderer) => {
    const close = renderClose(tokens, index, options, env, renderer);
    for (let i = index - 1; i >= 0; i--) {
      if (tokens[i].type !== 'link_open') continue;
      const mirror = gutenbergMirror(tokens[i].attrGet('href'));
      return mirror ? close + `<span class="source-mirror" data-reader-exclude=""> (<a data-source-mirror="" href="${mirror}">Full text on mirror</a>)</span>` : close;
    }
    return close;
  };
}
