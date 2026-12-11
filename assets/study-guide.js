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
  const progressCore = globalThis.StudyProgress;
  const progressPanel = document.querySelector('#study-progress-panel');
  const progressFilter = document.querySelector('#study-progress-filter');
  const reviewModes = new Set(['all', 'due', 'unfinished', 'unreviewed', 'review', 'understood']);
  const dueStart = document.querySelector('#study-due-start');
  const reviewDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  let reviewTimer;
  const progressPrefix = 'kissinger:study-progress:v1:' + location.pathname + ':';
  const questionEntries = entries.filter(entry => entry.type === 'question');
  for (const entry of questionEntries) entry.question = questionDetails(entry);
  const progress = progressCore?.createStore({ prefix: progressPrefix, storage: () => localStorage,
    questions: questionEntries.map(entry => entry.question) });
  let reviewMode = 'all';
  let progressNotice = '';
  const PAGE = 30;
  let visibleLimit = PAGE;
  let matching = [];
  let active = { q: '', section: 'all', type: 'all' };
  let practice = [];
  let practiceIndex = 0;
  let practiceReviewMode = 'all';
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
    <section id="study-practice-review" class="study-practice-review" aria-labelledby="study-practice-review-title" hidden>
      <h3 id="study-practice-review-title">Your assessment</h3>
      <p>Choose how you want to revisit this question. This is a personal assessment, not an automatic grade.</p>
      <div class="study-review-choices" role="group" aria-label="Review this question"><button type="button" data-review-state="unreviewed" aria-pressed="false">Unreviewed</button><button type="button" data-review-state="review" aria-pressed="false">Review again</button><button type="button" data-review-state="understood" aria-pressed="false">Understood</button></div>
      <p id="study-practice-review-state" role="status"></p><p id="study-practice-due" role="status"></p>
      <p id="study-practice-set-progress"></p>
      <p id="study-practice-progress-saving" role="status"></p><button id="study-practice-progress-retry" type="button" hidden>Retry saving my choices</button>
    </section>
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
  const responses = globalThis.StudyResponses?.initialize({
    document, questions: questionEntries.map(entry => entry.question), practice: practicePane,
    panel: document.querySelector('#study-responses-panel'),
    openQuestion(question) {
      const entry = questionEntries.find(candidate => candidate.question.questionId === question.questionId &&
        candidate.question.prompt === question.prompt);
      if (!entry) return;
      // A saved response can be reopened even when the current filters exclude
      // its question. Keep the resulting practice place resumable on reload.
      active = { q: '', section: 'all', type: 'question' };
      reviewMode = 'all'; visibleLimit = PAGE;
      showControls(); applyFilters(); writeLocation('pushState');
      openPractice([entry]);
    },
  });

  if (progress) {
    document.querySelector('#study-progress-field').hidden = false;
    progressPanel.hidden = false;
    for (const entry of questionEntries) {
      const row = document.createElement('div');
      row.className = 'study-card-review';
      const badge = document.createElement('p');
      badge.className = 'study-review-badge';
      badge.id = entry.element.id + '-review';
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Practice from this question';
      button.setAttribute('aria-describedby', badge.id);
      button.addEventListener('click', () => {
        const questions = practiceOrder(matching.filter(candidate => candidate.type === 'question'), reviewMode);
        openPractice(questions, questions.indexOf(entry));
      });
      row.append(badge, button);
      entry.element.querySelector('.study-actions').before(row);
      entry.reviewBadge = badge;
    }
  }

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
      const { version, filters, id, prompt, queue, review = 'all' } = JSON.parse(savedPlace);
      if (version !== 1 || typeof filters.q !== 'string' || filters.q.length > 200 ||
          !sections.has(filters.section) || !types.has(filters.type) || !reviewModes.has(review)) return null;
      let questions = matchingEntries(filters).filter(entry => entry.type === 'question');
      if (queue !== undefined) {
        if (!Array.isArray(queue) || !queue.length || queue.length > questionEntries.length) return null;
        const candidates = new Map(questions.map(entry => [entry.element.id, entry]));
        const seen = new Set();
        questions = queue.map(item => {
          const entry = candidates.get(item?.id);
          if (!entry || seen.has(item.id) || entry.question.prompt !== item.prompt) throw new Error('Changed practice queue');
          seen.add(item.id);
          return entry;
        });
      }
      const index = questions.findIndex(entry => entry.element.id === id);
      if (index < 0 || questionDetails(questions[index]).prompt !== prompt) return null;
      return { filters, questions, index, review };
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
    savedLabel.textContent = `${sessionOnly ? 'Place in this tab' : 'Saved place'}: ${title} (${saved.index + 1} of ${saved.questions.length}). Starting a new set replaces this place; your question review is kept.`;
  }

  function rememberQuestion(entry, prompt) {
    activePlace = JSON.stringify({ version: 1, filters: active, id: entry.element.id, prompt,
      review: practiceReviewMode, queue: practice.map(question => ({ id: question.element.id, prompt: question.question.prompt })) });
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
    if (progressPanel) progressPanel.hidden = open || !progress;
  }

  function closePractice({ focus = false } = {}) {
    if (!practice.length) return;
    responses?.close();
    practiceVersion++;
    practice = [];
    practiceAnswer.hidden = true;
    practicePane.querySelector('#study-practice-answer-text').replaceChildren();
    practiceVisibility(false);
    render();
    if (focus) (startPractice.disabled ? progressFilter || query : startPractice).focus();
  }

  function renderPracticeQuestion() {
    practiceVersion++;
    const entry = practice[practiceIndex];
    const details = questionDetails(entry);
    responses?.open(details);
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
    renderProgress();
  }

  function openPractice(questions, index = 0, mode = reviewMode) {
    if (!questions.length || index < 0 || index >= questions.length) return;
    // Freeze the set. A mark, import, or another tab must not advance a question
    // or remove its revealed answer while the reader is considering it.
    practice = [...questions];
    practiceIndex = index;
    practiceReviewMode = mode;
    notice.hidden = true;
    practiceVisibility(true);
    renderPracticeQuestion();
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
    if (reviewMode === 'due') {
      applyFilters();
      render();
    }
    openPractice(practiceOrder(matching.filter(entry => entry.type === 'question'), reviewMode));
  });
  resume.addEventListener('click', () => {
    if (!sessionOnly) readSavedPlace();
    const saved = savedSession();
    if (!saved) { showSavedPlace(); return; }
    active = saved.filters;
    reviewMode = progress ? saved.review : 'all';
    showControls(); applyFilters(); writeLocation('pushState');
    visibleLimit = Math.max(PAGE, Math.ceil((matching.indexOf(saved.questions[saved.index]) + 1) / PAGE) * PAGE);
    openPractice(saved.questions, saved.index, saved.review);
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
    if (progressFilter) progressFilter.value = reviewMode;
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

  function matchingEntries(filters, review = 'all', time = Date.now()) {
    const expression = search.prepareQuery(filters.q, 'all');
    return entries.filter(entry =>
      (filters.type === 'all' || entry.type === filters.type) &&
      (review === 'all' || (entry.type === 'question' && (review === 'due'
        ? (progress.dueAt(entry.question) ?? Infinity) <= time
        : progressCore.matches(progress.state(entry.question), review)))) &&
      (filters.section === 'all' || (filters.section === 'unassigned' ? !entry.sections.length : entry.sections.includes(filters.section))) &&
      expression.terms.every(term => entry.text.includes(term)));
  }

  // Result cards stay in publication order. Only the due practice queue is
  // ordered by date, with publication order breaking ties.
  function practiceOrder(questions, mode) {
    if (mode !== 'due') return questions;
    const dates = new Map(questions.map(entry => [entry, progress.dueAt(entry.question)]));
    return questions.slice().sort((a, b) => dates.get(a) - dates.get(b));
  }

  function applyFilters() { matching = matchingEntries(active, reviewMode); }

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
    empty.textContent = reviewMode === 'due' ? 'No questions are due in this selection. Choose another review filter to study early.'
      : 'No materials match these filters. Try fewer search terms, choose another section, or clear the filters.';
    more.hidden = practice.length > 0 || count >= matching.length;
    more.textContent = `Show next ${Math.min(PAGE, matching.length - count)} materials`;
    for (const link of document.querySelectorAll('[data-study-section]')) {
      if (link.dataset.studySection === active.section) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    for (const link of document.querySelectorAll('[data-study-kind]')) {
      if (link.dataset.studyKind === active.type) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    renderProgress();
  }

  function countDescription(count) {
    return `${count.understood} understood · ${count.review} review again · ${count.unreviewed} unreviewed`;
  }

  function progressStorageMessage(info) {
    let message = info.pending
      ? `${info.pending} ${info.pending === 1 ? 'choice is' : 'choices are'} only in this tab. Export a backup or retry saving.`
      : info.readable ? 'Your review choices are saved on this device.'
        : 'Browser storage is unavailable. Review choices made here stay in this tab; export a backup before leaving.';
    if (info.conflicts) message += ` Saved progress changed elsewhere for ${info.conflicts} ${info.conflicts === 1 ? 'question' : 'questions'}. Choose Save my current choices to replace those saved assessments with the choices held in this tab.`;
    if (info.unreadable) message += ` ${info.unreadable} unreadable saved ${info.unreadable === 1 ? 'record was' : 'records were'} left untouched and cannot be included in a backup.`;
    if (info.unavailable) message += ` ${info.unavailable} saved question ${info.unavailable === 1 ? 'version does' : 'versions do'} not match the current prompts; those records are retained in backups but do not mark current questions.`;
    return message;
  }

  function renderProgress() {
    if (!progress) return;
    const total = progress.counts();
    const candidates = matchingEntries(active).filter(entry => entry.type === 'question');
    const filtered = progress.counts(candidates.map(entry => entry.question));
    document.querySelector('#study-progress-total').textContent = `All ${total.total} questions: ${countDescription(total)}.`;
    document.querySelector('#study-progress-matching').textContent = `In your search and section filters: ${filtered.total} questions — ${countDescription(filtered)}.`;
    const time = Date.now();
    const selected = new Set(candidates);
    let due = 0, matchingDue = 0, nextDue = Infinity, nextMatching = Infinity;
    for (const entry of questionEntries) {
      const state = progress.state(entry.question);
      const date = progress.dueAt(entry.question);
      let schedule = '';
      if (date !== null && date <= time) {
        due++;
        if (selected.has(entry)) matchingDue++;
        schedule = ' · Due now';
      } else if (date !== null) {
        nextDue = Math.min(nextDue, date);
        if (selected.has(entry)) nextMatching = Math.min(nextMatching, date);
        schedule = ' · Next review ' + reviewDate.format(date);
      }
      entry.reviewBadge.textContent = 'Your review: ' + progressCore.LABELS[state] + schedule;
      entry.reviewBadge.dataset.reviewState = state;
    }
    dueStart.disabled = matchingDue === 0;
    const upcoming = Number.isFinite(nextMatching) ? ' Next review in this selection on ' + reviewDate.format(nextMatching) + '.' : '';
    document.querySelector('#study-due-summary').textContent = matchingDue + ' due in this selection · ' + due + ' due overall.' + upcoming;
    // Wake up at the next boundary, including when a page stays open during
    // a short repeat. Long gaps need more than one browser timer.
    clearTimeout(reviewTimer);
    if (Number.isFinite(nextDue)) {
      reviewTimer = setTimeout(() => updateProgress(progressNotice), Math.min(2147483647, Math.max(1, nextDue - Date.now())));
    }
    const info = progress.information();
    const message = progressStorageMessage(info);
    document.querySelector('#study-progress-message').textContent = [progressNotice, message].filter(Boolean).join(' ');
    const retry = document.querySelector('#study-progress-retry');
    retry.hidden = !info.pending && info.readable;
    retry.textContent = info.conflicts ? 'Save my current choices' : 'Retry saving my choices';
    const review = practicePane.querySelector('#study-practice-review');
    review.hidden = !practice.length;
    if (!practice.length) return;
    const state = progress.state(practice[practiceIndex].question);
    for (const button of review.querySelectorAll('[data-review-state]')) {
      button.setAttribute('aria-pressed', String(button.dataset.reviewState === state));
    }
    practicePane.querySelector('#study-practice-review-state').textContent = 'Your assessment: ' + progressCore.LABELS[state] + '.';
    const date = progress.dueAt(practice[practiceIndex].question);
    practicePane.querySelector('#study-practice-due').textContent = date === null
      ? 'Review again schedules a repeat in 10 minutes. Understood starts with a one-day interval.'
      : date <= time ? 'Due now. Choose an assessment again to schedule your next review.'
        : 'Next review on ' + reviewDate.format(date) + '. Repeating the same choice early keeps this date.';
    const set = progress.counts(practice.map(entry => entry.question));
    practicePane.querySelector('#study-practice-set-progress').textContent = `This practice set: ${countDescription(set)}. Its question order stays fixed until you return to materials.`;
    practicePane.querySelector('#study-practice-progress-saving').textContent = [progressNotice, message].filter(Boolean).join(' ');
    const practiceRetry = practicePane.querySelector('#study-practice-progress-retry');
    practiceRetry.hidden = !info.pending && info.readable;
    practiceRetry.textContent = retry.textContent;
  }

  function updateProgress(message = '') {
    progressNotice = message;
    applyFilters();
    render();
  }

  if (progress) {
    for (const button of practicePane.querySelectorAll('[data-review-state]')) {
      button.addEventListener('click', () => {
        if (!practice.length) return;
        try {
          progress.mark(practice[practiceIndex].question, button.dataset.reviewState);
          updateProgress();
        } catch (error) { updateProgress(error.message); }
      });
    }
    function retryProgress() {
      progress.retry({ keepLocal: progress.information().conflicts > 0 });
      updateProgress();
    }
    document.querySelector('#study-progress-retry').addEventListener('click', retryProgress);
    practicePane.querySelector('#study-practice-progress-retry').addEventListener('click', retryProgress);
    document.querySelector('#study-progress-export').addEventListener('click', () => {
      try {
        progress.refresh();
        const backup = progress.exportBackup();
        const blob = new Blob([progressCore.serializeBackup(backup)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = 'kissinger-study-progress.json';
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        updateProgress(`Exported ${backup.records.length} question ${backup.records.length === 1 ? 'record' : 'records'}, including any choices held only in this tab.`);
      } catch (error) { updateProgress('Export failed. ' + error.message); }
    });
    const file = document.querySelector('#study-progress-file');
    const importButton = document.querySelector('#study-progress-import');
    importButton.addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const selected = file.files[0];
      if (!selected) return;
      importButton.disabled = true;
      try {
        if (selected.size > progressCore.MAX_FILE_SIZE) throw new Error('The progress file exceeds the 2 MB limit. No progress was imported.');
        const result = progress.importBackup(await selected.text());
        updateProgress(`Imported ${result.imported} newer question ${result.imported === 1 ? 'record' : 'records'}; kept ${result.kept} newer, equal, or unsaved local ${result.kept === 1 ? 'choice' : 'choices'}.`);
      } catch (error) { updateProgress(error.message); }
      finally { importButton.disabled = false; file.value = ''; }
    });
    dueStart.addEventListener('click', () => {
      progress.refresh();
      const questions = matchingEntries(active, 'due');
      if (!questions.length) { updateProgress(); return; }
      reviewMode = 'due';
      active.type = 'question';
      showControls(); applyFilters(); writeLocation('pushState');
      visibleLimit = PAGE;
      openPractice(practiceOrder(questions, reviewMode));
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { progress.refresh(); updateProgress(progressNotice); }
    });
    progressFilter.addEventListener('change', () => {
      reviewMode = reviewModes.has(progressFilter.value) ? progressFilter.value : 'all';
      if (reviewMode !== 'all') type.value = 'question';
      commit();
    });
    addEventListener('storage', event => {
      if (event.key !== null && !event.key?.startsWith(progressPrefix)) return;
      progress.refresh();
      updateProgress('Review progress refreshed from this browser.');
    });
    addEventListener('pageshow', () => { progress.refresh(); updateProgress(); });
  }

  function revealHash({ focus = false } = {}) {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    const collection = collections.find(item => item.id === id);
    if (collection) {
      active.type = collection.dataset.studyCollection;
      reviewMode = 'all';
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
      reviewMode = 'all';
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
    if (!['all', 'question'].includes(active.type)) reviewMode = 'all';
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
    reviewMode = 'all';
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
    reviewMode = 'all';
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
