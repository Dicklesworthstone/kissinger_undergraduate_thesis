(() => {
  'use strict';
  const compact = value => String(value ?? '').replace(/\s+/gu, ' ').trim();

  // Verify the exact question-to-answer association before displaying fetched
  // text. Stable question IDs alone cannot detect an older, renumbered edition.
  function verifiedPracticeAnswer(expected, supplied) {
    if (!supplied || supplied.questionId !== expected.questionId ||
        compact(supplied.title) !== compact(expected.title) ||
        compact(supplied.prompt) !== compact(expected.prompt) ||
        supplied.nextHeadingId !== expected.answerId || supplied.answerId !== expected.answerId ||
        !/^Answer\s*:?$/iu.test(compact(supplied.answerTitle)) ||
        !Number.isInteger(supplied.questionLevel) || !Number.isInteger(supplied.answerLevel) ||
        supplied.questionLevel < 1 || supplied.answerLevel > 6 ||
        supplied.answerLevel <= supplied.questionLevel) {
      throw new Error('The summary does not match this question. Reload the guide or retry to check the current edition.');
    }
    if (!Array.isArray(supplied.blocks) || !supplied.blocks.length ||
        supplied.blocks.some(block => typeof block !== 'string') || !supplied.blocks.some(block => block.trim())) {
      throw new Error('The generated answer is unavailable in this summary. Open the answer in context or retry.');
    }
    return supplied.blocks;
  }
  if (typeof module === 'object' && module.exports) module.exports = { verifiedPracticeAnswer };
  const search = globalThis.ReaderSearch;
  if (!search || typeof document === 'undefined') return;
  const form = document.querySelector('#study-filters');
  if (!form) return;
  const query = document.querySelector('#study-query');
  const section = document.querySelector('#study-section');
  const type = document.querySelector('#study-type');
  const status = document.querySelector('#study-status');
  const notice = document.querySelector('#study-location-notice');
  const more = document.querySelector('#study-more');
  const empty = document.querySelector('#study-empty');
  const collections = [...document.querySelectorAll('[data-study-collection]')];
  const entries = [...document.querySelectorAll('.study-card')].map(element => ({
    element,
    type: element.dataset.studyType,
    sections: element.dataset.studySections.split(' ').filter(Boolean),
    text: search.prepareText([...element.querySelectorAll('[data-study-text]')].map(node => node.textContent).join(' ')).folded,
  }));
  const sections = new Set([...section.options].map(option => option.value));
  const types = new Set([...type.options].map(option => option.value));
  const PAGE = 30;
  let visibleLimit = PAGE;
  let matching = [];
  let active = { q: '', section: 'all', type: 'all' };
  let practice = [];
  let practiceIndex = 0;
  let practiceVersion = 0;
  const summaries = new Map();
  const placeKey = 'kissinger:study-practice:v1:' + location.pathname;
  let savedPlace = '';
  let activePlace = '';
  let sessionOnly = false;

  const launch = document.createElement('div');
  launch.className = 'study-practice-launch';
  launch.innerHTML = `<button id="study-practice-start" type="button">Practice matching questions</button>
    <p id="study-practice-ready"></p>
    <div id="study-saved" hidden><p id="study-saved-place"></p>
      <button id="study-practice-resume" type="button" aria-describedby="study-saved-place">Resume saved practice</button>
      <button id="study-practice-forget" type="button">Forget saved place</button>
    </div>`;
  form.after(launch);
  const practicePane = document.createElement('section');
  practicePane.id = 'study-practice';
  practicePane.className = 'study-practice';
  practicePane.hidden = true;
  practicePane.setAttribute('aria-labelledby', 'study-practice-title');
  practicePane.innerHTML = `<header><p class="eyebrow">Practice the matching questions</p><p id="study-practice-position" role="status"></p><h2 id="study-practice-title" tabindex="-1"></h2></header>
    <p id="study-practice-prompt" class="study-practice-prompt"></p>
    <p class="study-explanation">Think through your response, then reveal the existing generated answer. This study aid may contain interpretations beyond the thesis; return to the original text to check its claims.</p>
    <p id="study-practice-links" class="study-actions"></p><div id="study-practice-routes" class="study-routes"></div>
    <button id="study-practice-reveal" type="button" aria-controls="study-practice-answer" aria-expanded="false">Reveal generated answer</button>
    <p id="study-practice-status" role="status" aria-live="polite"></p>
    <section id="study-practice-answer" hidden aria-labelledby="study-practice-answer-title"><h3 id="study-practice-answer-title" tabindex="-1">Generated answer</h3><div id="study-practice-answer-text"></div></section>
    <p id="study-practice-saving" role="status"></p>
    <nav class="study-practice-controls" aria-label="Practice questions"><button id="study-practice-previous" type="button">← Previous question</button><button id="study-practice-next" type="button">Next question →</button><button id="study-practice-close" type="button">Return to materials</button></nav>`;
  launch.after(practicePane);
  const startPractice = launch.querySelector('button');
  const practiceReady = launch.querySelector('#study-practice-ready');
  const savedPanel = launch.querySelector('#study-saved');
  const savedLabel = launch.querySelector('#study-saved-place');
  const resume = launch.querySelector('#study-practice-resume');
  const forget = launch.querySelector('#study-practice-forget');
  const practiceTitle = practicePane.querySelector('#study-practice-title');
  const practicePrompt = practicePane.querySelector('#study-practice-prompt');
  const practicePosition = practicePane.querySelector('#study-practice-position');
  const practiceStatus = practicePane.querySelector('#study-practice-status');
  const practiceAnswer = practicePane.querySelector('#study-practice-answer');
  const reveal = practicePane.querySelector('#study-practice-reveal');
  const previous = practicePane.querySelector('#study-practice-previous');
  const next = practicePane.querySelector('#study-practice-next');

  addEventListener('offline-edition-change', event => {
    if (event.detail?.scope !== new URL('./', document.baseURI).href) return;
    for (const request of summaries.values()) request.controller.abort();
    summaries.clear();
    // Neither a revealed answer nor a response already in flight belongs to
    // the newly selected offline edition. Keep the current question and place.
    if (!practice.length) return;
    practiceVersion++;
    practiceAnswer.hidden = true;
    practicePane.querySelector('#study-practice-answer-text').replaceChildren();
    reveal.disabled = false;
    reveal.textContent = 'Reveal generated answer';
    reveal.setAttribute('aria-expanded', 'false');
    practiceStatus.textContent = 'The offline edition changed. Reveal the answer again to check the current text.';
  });

  function questionDetails(entry) {
    const links = entry.element.querySelectorAll('.study-actions a');
    const source = new URL(links[0].getAttribute('href'), location.href);
    const answer = new URL(links[1].getAttribute('href'), location.href);
    return {
      title: entry.element.querySelector('h3').textContent,
      prompt: entry.element.querySelector('.study-prompt').textContent,
      questionId: decodeURIComponent(source.hash.slice(1)),
      answerId: decodeURIComponent(answer.hash.slice(1)),
      source, answer,
    };
  }

  function readSavedPlace() {
    try { savedPlace = localStorage.getItem(placeKey) || ''; }
    catch { sessionOnly = true; }
  }

  // IDs are assigned by the edition. Verify the prompt as well as the saved
  // filters so a renumbered or removed question never resumes a different card.
  function savedSession() {
    try {
      const { version, filters, id, prompt } = JSON.parse(savedPlace);
      if (version !== 1 || typeof filters.q !== 'string' || filters.q.length > 200 ||
          !sections.has(filters.section) || !types.has(filters.type)) return null;
      const questions = matchingEntries(filters).filter(entry => entry.type === 'question');
      const index = questions.findIndex(entry => entry.element.id === id);
      if (index < 0 || questionDetails(questions[index]).prompt !== prompt) return null;
      return { filters, questions, index };
    } catch { return null; }
  }

  function showSavedPlace() {
    savedPanel.hidden = !savedPlace;
    if (!savedPlace) return;
    const saved = savedSession();
    resume.hidden = !saved;
    if (!saved) {
      savedLabel.textContent = 'The saved practice question or filters are unavailable in this edition.';
      return;
    }
    const title = questionDetails(saved.questions[saved.index]).title;
    savedLabel.textContent = `${sessionOnly ? 'Place in this tab' : 'Saved place'}: ${title} (${saved.index + 1} of ${saved.questions.length}). Starting a new set replaces this place.`;
  }

  function rememberQuestion(entry, prompt) {
    activePlace = JSON.stringify({ version: 1, filters: active, id: entry.element.id, prompt });
    savedPlace = activePlace;
    try { localStorage.setItem(placeKey, activePlace); sessionOnly = false; }
    catch { sessionOnly = true; }
    practicePane.querySelector('#study-practice-saving').textContent = sessionOnly
      ? 'Your place is available in this tab only. Browser storage is unavailable.'
      : 'Your place is saved on this device.';
  }

  function clearPlace(expected) {
    try {
      // Another tab may have started a different practice set in the meantime.
      const current = localStorage.getItem(placeKey);
      if (current === expected) localStorage.removeItem(placeKey);
      savedPlace = current === expected ? '' : current || '';
      sessionOnly = false;
    } catch {
      if (sessionOnly) savedPlace = '';
      else return false;
    }
    return true;
  }

  function practiceVisibility(open) {
    practicePane.hidden = !open;
    for (const element of [form, launch, status, document.querySelector('.study-section-links'), document.querySelector('#study-results')]) element.hidden = open;
    if (open) more.hidden = true;
  }

  function closePractice({ focus = false } = {}) {
    if (!practice.length) return;
    practiceVersion++;
    practice = [];
    practiceAnswer.hidden = true;
    practicePane.querySelector('#study-practice-answer-text').replaceChildren();
    practiceVisibility(false);
    render();
    if (focus) startPractice.focus();
  }

  function renderPracticeQuestion() {
    practiceVersion++;
    const entry = practice[practiceIndex];
    const details = questionDetails(entry);
    practiceTitle.textContent = details.title;
    practicePrompt.textContent = details.prompt;
    rememberQuestion(entry, details.prompt);
    practicePosition.textContent = `Question ${practiceIndex + 1} of ${practice.length} in this practice set.`;
    practiceStatus.textContent = '';
    practiceAnswer.hidden = true;
    practicePane.querySelector('#study-practice-answer-text').replaceChildren();
    reveal.disabled = false;
    reveal.textContent = 'Reveal generated answer';
    reveal.setAttribute('aria-expanded', 'false');
    previous.disabled = practiceIndex === 0;
    next.textContent = practiceIndex === practice.length - 1 ? 'Finish practice' : 'Next question →';
    const links = practicePane.querySelector('#study-practice-links');
    links.replaceChildren();
    for (const [label, url] of [['Read question in context', details.source], ['Read generated answer in context', details.answer]]) {
      const link = document.createElement('a'); link.textContent = label; link.href = url; links.append(link);
    }
    const routes = practicePane.querySelector('#study-practice-routes');
    routes.replaceChildren();
    const label = document.createElement('p');
    const originals = entry.element.querySelectorAll('.study-routes a');
    label.textContent = originals.length ? 'Topical reading in the thesis' : 'No topical thesis route supplied for this question.';
    routes.append(label);
    if (originals.length) {
      const list = document.createElement('ul');
      for (const original of originals) {
        const item = document.createElement('li'); const link = document.createElement('a');
        link.href = original.href; link.textContent = original.textContent; item.append(link); list.append(item);
      }
      routes.append(list);
    }
    practiceTitle.focus();
  }

  async function sourceAnswer(expected) {
    const url = new URL(expected.source); url.hash = '';
    if (url.origin !== location.origin || expected.answer.origin !== url.origin || expected.answer.pathname !== url.pathname) throw new Error('The question and answer do not belong to the same local summary.');
    let request = summaries.get(url.href);
    if (!request) {
      const controller = new AbortController();
      request = { controller, promise: (async () => {
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
          const response = await fetch(url.href, { credentials: 'same-origin', signal: controller.signal });
          if (!response.ok) throw new Error('The summary could not be loaded. If you are offline, save the edition when connected, then retry.');
          return new DOMParser().parseFromString(await response.text(), 'text/html');
        } finally {
          clearTimeout(timeout);
        }
      })() };
      summaries.set(url.href, request);
    }
    try {
      const summary = await request.promise;
      const reader = summary.querySelector('#reader');
      const question = summary.getElementById(expected.questionId);
      const answer = summary.getElementById(expected.answerId);
      if (!reader || !question || !answer || question.parentElement !== reader || answer.parentElement !== reader || !/^H[1-6]$/u.test(question.tagName) || !/^H[1-6]$/u.test(answer.tagName)) return verifiedPracticeAnswer(expected, null);
      let prompt = '';
      let nextHeading;
      for (let node = question.nextElementSibling; node; node = node.nextElementSibling) {
        if (/^H[1-6]$/u.test(node.tagName)) { nextHeading = node; break; }
        if (!prompt && node.tagName === 'P' && !node.matches('.related-reading,[data-reader-exclude]')) prompt = node.textContent;
      }
      const blocks = [];
      for (let node = answer.nextElementSibling; node; node = node.nextElementSibling) {
        if (/^H[1-6]$/u.test(node.tagName) && Number(node.tagName[1]) <= Number(answer.tagName[1])) break;
        if (node.matches('.related-reading,[data-reader-exclude],script,style,template')) continue;
        const copy = node.cloneNode(true);
        for (const excluded of copy.querySelectorAll('.related-reading,[data-reader-exclude],.footnote-backref,script,style,template')) excluded.remove();
        for (const br of copy.querySelectorAll('br')) br.replaceWith(summary.createTextNode('\n'));
        if (copy.textContent.trim()) blocks.push(copy.textContent);
      }
      return verifiedPracticeAnswer(expected, {
        questionId: question.id, title: question.textContent, prompt,
        questionLevel: Number(question.tagName[1]), nextHeadingId: nextHeading?.id,
        answerId: answer.id, answerTitle: answer.textContent, answerLevel: Number(answer.tagName[1]), blocks,
      });
    } catch (error) {
      // A late failure from an older edition cannot evict a replacement load.
      if (summaries.get(url.href) === request) summaries.delete(url.href);
      throw error;
    }
  }

  startPractice.addEventListener('click', () => {
    practice = matching.filter(entry => entry.type === 'question');
    if (!practice.length) return;
    practiceIndex = 0; notice.hidden = true;
    practiceVisibility(true); renderPracticeQuestion();
  });
  resume.addEventListener('click', () => {
    if (!sessionOnly) readSavedPlace();
    const saved = savedSession();
    if (!saved) { showSavedPlace(); return; }
    active = saved.filters;
    showControls(); applyFilters(); writeLocation('pushState');
    visibleLimit = Math.max(PAGE, Math.ceil((matching.indexOf(saved.questions[saved.index]) + 1) / PAGE) * PAGE);
    practice = saved.questions; practiceIndex = saved.index; notice.hidden = true;
    practiceVisibility(true); renderPracticeQuestion();
  });
  forget.addEventListener('click', () => {
    if (!clearPlace(savedPlace)) {
      savedLabel.textContent = 'Browser storage could not clear this saved place. Try again.';
      return;
    }
    showSavedPlace();
    if (startPractice.disabled) query.focus();
    else startPractice.focus();
  });
  addEventListener('storage', event => {
    if (event.key !== placeKey && event.key !== null) return;
    if (!sessionOnly) { readSavedPlace(); showSavedPlace(); }
  });
  addEventListener('pageshow', () => {
    if (!sessionOnly) { readSavedPlace(); showSavedPlace(); }
  });
  previous.addEventListener('click', () => { if (practiceIndex > 0) { practiceIndex--; renderPracticeQuestion(); } });
  next.addEventListener('click', () => {
    if (practiceIndex < practice.length - 1) { practiceIndex++; renderPracticeQuestion(); }
    else {
      const cleared = clearPlace(activePlace);
      const count = practice.length;
      closePractice({ focus: true });
      notice.textContent = `Finished this set of ${count} ${count === 1 ? 'question' : 'questions'}.`;
      if (!cleared) notice.textContent += ' Browser storage could not clear your saved place.';
      notice.hidden = false;
    }
  });
  practicePane.querySelector('#study-practice-close').addEventListener('click', () => closePractice({ focus: true }));
  reveal.addEventListener('click', async () => {
    const expected = questionDetails(practice[practiceIndex]);
    const version = practiceVersion;
    reveal.disabled = true; practiceStatus.textContent = 'Loading the existing generated answer…';
    try {
      const blocks = await sourceAnswer(expected);
      if (!practice.length || version !== practiceVersion) return;
      const content = practicePane.querySelector('#study-practice-answer-text');
      content.replaceChildren(...blocks.map(text => { const paragraph = document.createElement('p'); paragraph.textContent = text; return paragraph; }));
      practiceAnswer.hidden = false; reveal.textContent = 'Answer revealed'; reveal.setAttribute('aria-expanded', 'true');
      practiceStatus.textContent = 'Generated answer loaded. Use the thesis links to check its interpretation.';
      practicePane.querySelector('#study-practice-answer-title').focus();
    } catch (error) {
      if (!practice.length || version !== practiceVersion) return;
      practiceStatus.textContent = error?.name === 'AbortError'
        ? 'Loading the generated answer timed out. Try again when the edition is available.'
        : error instanceof TypeError ? 'The summary is unavailable. Reconnect or use a saved offline edition, then retry.' : error.message;
      reveal.disabled = false; reveal.textContent = 'Retry generated answer';
    }
  });

  function readLocation() {
    const params = new URL(location.href).searchParams;
    return {
      q: (params.get('q') || '').slice(0, 200).trim(),
      section: sections.has(params.get('section')) ? params.get('section') : 'all',
      type: types.has(params.get('type')) ? params.get('type') : 'all',
    };
  }

  function showControls() {
    query.value = active.q;
    section.value = active.section;
    type.value = active.type;
  }

  function writeLocation(method, keepHash = false) {
    const url = new URL(location.href);
    for (const key of ['q', 'section', 'type']) {
      if (active[key] && (key === 'q' || active[key] !== 'all')) url.searchParams.set(key, active[key]);
      else url.searchParams.delete(key);
    }
    if (!keepHash) url.hash = '';
    if (url.href !== location.href) {
      try { history[method](null, '', url); } catch { /* Reading from a local file can disable history updates. */ }
    }
  }

  function matchingEntries(filters) {
    const expression = search.prepareQuery(filters.q, 'all');
    return entries.filter(entry =>
      (filters.type === 'all' || entry.type === filters.type) &&
      (filters.section === 'all' || (filters.section === 'unassigned' ? !entry.sections.length : entry.sections.includes(filters.section))) &&
      expression.terms.every(term => entry.text.includes(term)));
  }

  function applyFilters() { matching = matchingEntries(active); }

  function render() {
    showSavedPlace();
    const visible = new Set(matching.slice(0, visibleLimit));
    for (const entry of entries) entry.element.hidden = !visible.has(entry);
    for (const collection of collections) {
      collection.hidden = !matching.slice(0, visibleLimit).some(entry => entry.type === collection.dataset.studyCollection);
    }
    const count = Math.min(visibleLimit, matching.length);
    const questionCount = matching.filter(entry => entry.type === 'question').length;
    startPractice.disabled = questionCount === 0;
    practiceReady.textContent = questionCount ? `${questionCount} ${questionCount === 1 ? 'question' : 'questions'} in the full filtered set. Reveal each generated answer when ready.` : 'Choose filters that include questions to practice.';
    status.textContent = `Showing ${count} of ${matching.length} matching materials (${questionCount} ${questionCount === 1 ? 'question' : 'questions'}).`;
    if (active.section !== 'all') status.textContent += ' Section: ' + section.selectedOptions[0].textContent + '.';
    if (active.q) status.textContent += ` Search: “${active.q}”.`;
    empty.hidden = matching.length > 0;
    more.hidden = count >= matching.length;
    more.textContent = `Show next ${Math.min(PAGE, matching.length - count)} materials`;
    for (const link of document.querySelectorAll('[data-study-section]')) {
      if (link.dataset.studySection === active.section) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    for (const link of document.querySelectorAll('[data-study-kind]')) {
      if (link.dataset.studyKind === active.type) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  }

  function revealHash({ focus = false } = {}) {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    const collection = collections.find(item => item.id === id);
    if (collection) {
      active.type = collection.dataset.studyCollection;
      showControls(); applyFilters();
      if (!matching.length) {
        active.q = ''; active.section = 'all';
        showControls(); applyFilters();
      }
      visibleLimit = PAGE;
      writeLocation('replaceState', true);
      render();
      if (focus) collection.scrollIntoView({ block: 'start' });
      return;
    }
    const entry = entries.find(item => item.element.id === id);
    if (!entry) return;
    let index = matching.indexOf(entry);
    if (index < 0) {
      active = { q: '', section: 'all', type: 'all' };
      showControls();
      applyFilters();
      index = matching.indexOf(entry);
      writeLocation('replaceState', true);
      notice.textContent = 'Filters were cleared to show the linked study material.';
      notice.hidden = false;
    }
    visibleLimit = Math.max(visibleLimit, Math.ceil((index + 1) / PAGE) * PAGE);
    render();
    if (focus) {
      entry.element.focus({ preventScroll: true });
      entry.element.scrollIntoView({ block: 'start' });
    }
  }

  function commit() {
    closePractice();
    active = { q: query.value.slice(0, 200).trim(), section: section.value, type: type.value };
    visibleLimit = PAGE;
    notice.hidden = true;
    showControls();
    writeLocation('pushState');
    applyFilters();
    render();
  }

  form.addEventListener('submit', event => { event.preventDefault(); commit(); });
  section.addEventListener('change', commit);
  type.addEventListener('change', commit);
  document.querySelector('#study-clear').addEventListener('click', () => {
    query.value = ''; section.value = 'all'; type.value = 'all'; commit(); query.focus();
  });
  more.addEventListener('click', () => {
    const first = matching[visibleLimit];
    visibleLimit += PAGE;
    render();
    first?.element.focus();
  });
  for (const link of document.querySelectorAll('[data-study-section], [data-study-kind]')) {
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (link.dataset.studySection) section.value = link.dataset.studySection;
      if (link.dataset.studyKind) type.value = link.dataset.studyKind;
      commit();
      document.querySelector('#study-results').focus();
    });
  }
  addEventListener('popstate', () => {
    closePractice({ focus: true });
    active = readLocation(); visibleLimit = PAGE; notice.hidden = true;
    showControls(); applyFilters(); render(); revealHash({ focus: Boolean(location.hash) });
  });
  addEventListener('hashchange', () => { closePractice({ focus: true }); revealHash({ focus: true }); });
  readSavedPlace();
  active = readLocation();
  showControls(); applyFilters(); render(); revealHash({ focus: Boolean(location.hash) });
  form.hidden = false;
  document.querySelector('.study-section-links').hidden = false;
})();
