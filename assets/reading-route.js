/* Navigation through the author's explicit selections; the complete text stays in place. */
(() => {
  'use strict';

  function routeURL(href, id) {
    const url = new URL(href);
    url.searchParams.set('route', 'honors');
    url.searchParams.set('step', id);
    // Moving to a selected section leaves a previously saved quotation behind.
    url.searchParams.delete('quote');
    url.hash = encodeURIComponent(id);
    return url.href;
  }

  function exitURL(href) {
    const url = new URL(href);
    url.searchParams.delete('route'); url.searchParams.delete('step');
    return url.href;
  }

  function selectedStep(href, ids) {
    const url = new URL(href);
    if (url.searchParams.get('route') !== 'honors') return { active: false };
    let hash = '';
    try { hash = decodeURIComponent(url.hash.slice(1)); } catch { /* Malformed fragments do not name a step. */ }
    const requested = url.searchParams.get('step');
    const id = requested || (ids.includes(hash) ? hash : ids[0]);
    const index = ids.indexOf(id);
    return index < 0 ? { active: false, invalid: true } : { active: true, id, index, explicit: Boolean(requested) };
  }

  function resumeStep(ids, last, completed) {
    if (!ids.includes(last) && !completed.size) return null;
    const start = Math.max(ids.indexOf(last), 0);
    for (let offset = 0; offset < ids.length; offset++) {
      const id = ids[(start + offset) % ids.length];
      if (!completed.has(id)) return id;
    }
    return null;
  }

  function initialize(document) {
    const view = document.defaultView;
    const reader = document.querySelector('#reader');
    const overview = document.querySelector('#author-reading-route');
    if (!reader || !overview) return;
    const links = [...overview.querySelectorAll('[data-reading-route-step]')];
    const steps = links.map(link => ({ id: link.dataset.readingRouteStep,
      label: link.dataset.routeLabel, chapter: link.dataset.routeChapter }));
    if (steps.length !== 11 || steps.some(step => !reader.contains(document.getElementById(step.id)))) return;
    const ids = steps.map(step => step.id);
    const notice = document.querySelector('#reading-route-notice');
    const controls = document.createElement('section');
    controls.id = 'reading-route-controls';
    controls.className = 'reading-route-controls related-reading';
    controls.setAttribute('data-reader-exclude', '');
    controls.setAttribute('aria-label', 'Author-selected reading route');
    controls.innerHTML = '<p id="reading-route-status" role="status" aria-live="polite"></p><nav aria-label="Previous and next selected destinations"></nav><div class="reading-route-secondary"><a href="#author-reading-route">All 11 destinations</a><a data-reading-route-exit>Leave reading route</a></div>';
    const status = controls.querySelector('p');
    const navigation = controls.querySelector('nav');
    const exit = controls.querySelector('[data-reading-route-exit]');
    const headerLink = document.createElement('a');
    headerLink.className = 'reading-route-header';
    headerLink.hidden = true;
    document.querySelector('.header-actions')?.append(headerLink);

    // Each selection has its own key so marks from two tabs cannot overwrite
    // one another. Keep a local snapshot for readers whose storage is blocked.
    const prefix = 'kissinger:honors-route:v1:';
    let storage;
    try { storage = view.localStorage; } catch { /* Session-only progress. */ }
    const snapshot = new Map();
    const unsaved = new Set();
    function read(key) {
      if (storage && !unsaved.has(key)) {
        try { snapshot.set(key, storage.getItem(prefix + key)); } catch { storage = null; }
      }
      return snapshot.get(key);
    }
    function write(key, value) {
      snapshot.set(key, value);
      if (storage) {
        try {
          if (value === null) storage.removeItem(prefix + key);
          else storage.setItem(prefix + key, value);
          unsaved.delete(key);
        } catch { unsaved.add(key); }
      }
    }

    const progress = document.createElement('div');
    const summary = document.createElement('p');
    const resume = document.createElement('a');
    resume.className = 'reading-route-button';
    progress.append(summary, resume);
    overview.querySelector('details').before(progress);
    const marks = links.map(link => {
      const mark = document.createElement('span');
      mark.className = 'reading-route-mark';
      mark.textContent = ' · Read';
      link.querySelector('small').append(mark);
      return mark;
    });
    const actions = document.createElement('div');
    actions.className = 'reading-route-progress';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'reading-route-button';
    const count = document.createElement('span');
    count.setAttribute('role', 'status');
    actions.append(toggle, count);
    navigation.after(actions);
    let activeId = null;

    function renderProgress() {
      const completed = new Set(ids.filter(id => read('read:' + id) === '1'));
      const last = read('last');
      const message = `${completed.size} of ${ids.length} selections marked as read.` +
        (storage && !unsaved.size ? '' : ' Progress is available for this visit only.');
      if (count.textContent !== message) count.textContent = message;
      summary.textContent = message;
      progress.hidden = !ids.includes(last) && !completed.size;
      for (const [index, mark] of marks.entries()) mark.hidden = !completed.has(ids[index]);
      toggle.dataset.action = completed.has(activeId) ? 'unread' : 'read';
      toggle.textContent = completed.has(activeId) ? 'Mark selection as unread' : 'Mark selection as read';
      const nextId = resumeStep(ids, last, completed);
      resume.hidden = !nextId;
      if (nextId) {
        resume.dataset.readingRouteGo = nextId;
        resume.href = routeURL(view.location.href, nextId);
        const next = steps[ids.indexOf(nextId)];
        resume.textContent = 'Resume reading route: ' + next.label + ' — ' + next.chapter;
      } else {
        delete resume.dataset.readingRouteGo;
        resume.removeAttribute('href');
      }
    }
    toggle.addEventListener('click', () => {
      if (!activeId) return;
      const key = 'read:' + activeId;
      // Follow the action displayed when clicked even if another tab just
      // changed this selection and its storage event has yet to arrive.
      write(key, toggle.dataset.action === 'read' ? '1' : null);
      renderProgress();
    });
    view.addEventListener('storage', event => {
      if (storage && event.storageArea === storage && (event.key === null || event.key.startsWith(prefix))) renderProgress();
    });
    view.addEventListener('pageshow', renderProgress);

    function focusDestination(id) {
      const target = document.getElementById(id);
      if (!target || !reader.contains(target)) return;
      if (!target.hasAttribute('tabindex')) {
        target.setAttribute('tabindex', '-1');
        target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
      }
      target.focus({ preventScroll: true });
    }

    // pushState changes the URL without moving the browser's CSS :target.
    // Paint the actual fragment until native navigation catches up. Other
    // reader tools also move to passages with pushState and then focus them.
    let paintedFragment = null;
    let staleFragment = null;
    function syncFragment() {
      if (!activeId && !paintedFragment && !staleFragment) return;
      let id = '';
      try { id = decodeURIComponent(view.location.hash.slice(1)); } catch { /* No matching fragment. */ }
      const node = id ? document.getElementById(id) : null;
      const target = node && reader.contains(node) ? node : null;
      const native = reader.querySelector(':target');
      const paint = native === target ? null : target;
      const stale = native === target ? null : native;
      if (paint !== paintedFragment) {
        paintedFragment?.classList.remove('reading-route-fragment');
        paint?.classList.add('reading-route-fragment');
        paintedFragment = paint;
      }
      if (stale !== staleFragment) {
        staleFragment?.classList.remove('reading-route-stale-fragment');
        stale?.classList.add('reading-route-stale-fragment');
        staleFragment = stale;
      }
    }
    view.navigation?.addEventListener('currententrychange', syncFragment);
    document.addEventListener('focusin', syncFragment);

    function render() {
      const href = view.location.href;
      const state = selectedStep(href, ids);
      if (state.active && state.id !== activeId) write('last', state.id);
      activeId = state.active ? state.id : null;
      renderProgress();
      syncFragment();
      for (const link of document.querySelectorAll('[data-reading-route-go]')) link.href = routeURL(href, link.dataset.readingRouteGo);
      for (const link of links) {
        if (state.active && link.dataset.readingRouteStep === state.id) link.setAttribute('aria-current', 'step');
        else link.removeAttribute('aria-current');
      }
      notice.hidden = !state.invalid;
      notice.textContent = state.invalid ? 'That reading step is unavailable. Choose a destination from the author’s list.' : '';
      headerLink.hidden = !state.active;
      if (!state.active) { controls.remove(); return; }
      if (!state.explicit) {
        const canonical = new URL(href); canonical.searchParams.set('step', state.id);
        try { view.history.replaceState(null, '', canonical); } catch { /* Native destination links remain usable from local files. */ }
      }
      const selected = steps[state.index];
      status.textContent = `Selected reading step ${state.index + 1} of ${steps.length}: ${selected.label} — ${selected.chapter}.`;
      headerLink.textContent = `Reading route · ${state.index + 1}/${steps.length}`;
      headerLink.setAttribute('aria-label', 'Return to selected reading step: ' + selected.label + ' — ' + selected.chapter);
      headerLink.href = routeURL(view.location.href, state.id);
      exit.href = exitURL(view.location.href);
      navigation.replaceChildren();
      for (const [index, label] of [[state.index - 1, 'Previous selection'], [state.index + 1, 'Next selection']]) {
        const step = steps[index];
        if (!step) continue;
        const link = document.createElement('a');
        link.className = 'reading-route-button';
        link.dataset.readingRouteDirection = index < state.index ? 'previous' : 'next';
        link.href = routeURL(view.location.href, step.id);
        const direction = document.createElement('strong'); direction.textContent = label;
        link.append(direction, document.createTextNode(step.label + ' — ' + step.chapter));
        navigation.append(link);
      }
      if (state.index === steps.length - 1) {
        const finish = document.createElement('a'); finish.className = 'reading-route-button';
        finish.setAttribute('data-reading-route-exit', '');
        finish.href = exitURL(view.location.href); finish.textContent = 'Finish reading route'; navigation.append(finish);
      }
      document.getElementById(state.id).after(controls);
      if (view.location.hash === '#' + encodeURIComponent(state.id)) focusDestination(state.id);
    }

    // Keep session-only notes and unsaved notebook drafts alive while moving
    // between steps. The reader already restores find/quotation state on history
    // events and records explicit passage navigation on hashchange.
    view.addEventListener('popstate', render);
    view.addEventListener('hashchange', render);
    document.addEventListener('click', event => {
      // Other reader tools can update the query without a history event. Refresh
      // route destinations just before following them, preserving that context.
      const link = event.target.closest?.('[data-reading-route-go], [data-reading-route-direction], .reading-route-header, [data-reading-route-exit]');
      if (!link) return;
      if (link.matches('[data-reading-route-exit]')) link.href = exitURL(view.location.href);
      else {
        const destination = new URL(link.href);
        const id = link.dataset.readingRouteGo || destination.searchParams.get('step');
        if (ids.includes(id)) link.href = routeURL(view.location.href, id);
      }
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
          link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
      const destination = new URL(link.href);
      if (destination.origin !== view.location.origin || destination.pathname !== view.location.pathname) return;
      const leaving = link.matches('[data-reading-route-exit]');
      const previousURL = view.location.href;
      event.preventDefault();
      try {
        if (destination.href !== previousURL) view.history.pushState(null, '', destination);
      } catch {
        view.location.assign(destination.href);
        return;
      }
      if (leaving) {
        // Find, quote, and passage state did not change. Replaying quote restore
        // here would unnecessarily scroll a reader who has moved beyond it.
        render();
      } else {
        view.CSS?.highlights?.delete('reader-saved-quote');
        if (new URL(previousURL).searchParams.has('quote')) view.getSelection()?.removeAllRanges();
        view.dispatchEvent(new view.PopStateEvent('popstate', { state: view.history.state }));
        view.dispatchEvent(new view.HashChangeEvent('hashchange', { oldURL: previousURL, newURL: destination.href }));
      }
      if (leaving) {
        // Removing the controls must not jump back to a chapter start or erase
        // the current footnote/quotation destination.
        let id;
        try { id = decodeURIComponent(destination.hash.slice(1)); } catch { return; }
        focusDestination(id);
      } else {
        const id = destination.searchParams.get('step');
        view.requestAnimationFrame(() => {
          if (view.location.href !== destination.href) return;
          const target = document.getElementById(id);
          if (!target) return;
          focusDestination(id);
          target.scrollIntoView({ block: 'start', behavior: 'instant' });
        });
      }
    }, true);
    render();
  }

  const api = { routeURL, exitURL, selectedStep, resumeStep };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => initialize(document), { once: true });
  else initialize(document);
})();
