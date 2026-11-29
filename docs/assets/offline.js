/* Explicit, local offline saving shared by the home page, readers and mindmap. */
(() => {
  'use strict';
  const panels = [...document.querySelectorAll('[data-offline-panel]')];
  if (!panels.length) return;
  const scope = new URL('./', document.baseURI).href;
  const workerURL = new URL('sw.js', scope).href;
  let registration;
  let lastInfo;
  let busy = false;
  let contentKey;
  let refreshPending = false;
  let refreshTask = null;
  let changeGeneration = 0;
  const receivedChanges = new Set();
  const views = panels.map((panel) => {
    const heading = document.createElement('h2');
    heading.textContent = 'Read offline';
    const description = document.createElement('p');
    description.textContent = 'Save the thesis, study aids, mindmap, and downloads on this device. External source websites still need an internet connection.';
    const controls = document.createElement('div');
    controls.className = 'offline-actions';
    const makeButton = (label, data) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute(data, '');
      controls.append(button);
      return button;
    };
    const save = makeButton('Save for offline', 'data-offline-save');
    const check = makeButton('Check for updates', 'data-offline-check');
    const remove = makeButton('Remove offline copy', 'data-offline-remove');
    remove.hidden = true;
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('data-offline-status', '');
    panel.append(heading, description, controls, status);
    panel.hidden = false;
    return { panel, status, save, check, remove };
  });

  function display(state, message) {
    for (const view of views) {
      view.panel.dataset.offlineState = state;
      view.status.dataset.state = state;
      view.status.textContent = message;
      view.save.disabled = view.check.disabled = busy || !registration;
      view.remove.disabled = busy;
      view.remove.hidden = !lastInfo?.removable;
      view.save.textContent = lastInfo?.saved ? 'Update offline copy' : 'Save for offline';
    }
  }

  function notifyContentChange(nextKey) {
    contentKey = nextKey;
    window.dispatchEvent(new CustomEvent('offline-edition-change', { detail: { scope } }));
  }

  function receiveChange(change) {
    if (change?.type !== 'OFFLINE_EDITION_CHANGED' || change.scope !== scope ||
        !['SAVE', 'REMOVE'].includes(change.operation) || typeof change.id !== 'string' ||
        typeof change.contentKey !== 'string' || receivedChanges.has(change.id)) return false;
    receivedChanges.add(change.id);
    if (receivedChanges.size > 20) receivedChanges.delete(receivedChanges.values().next().value);
    changeGeneration++;
    notifyContentChange(change.contentKey);
    return true;
  }

  function renderInfo(info, message) {
    receiveChange(info.change);
    const nextKey = info.saved ? `saved:${info.saved.cache}` : `network:${info.version}`;
    if (contentKey !== undefined && contentKey !== nextKey) notifyContentChange(nextKey);
    contentKey = nextKey;
    lastInfo = info;
    const size = (info.bytes / (1024 * 1024)).toFixed(1);
    display(info.saved ? 'saved' : 'unsaved', message || (info.saved
      ? info.saved.version === info.version
        ? 'Saved for offline reading on this device. Your browser may remove saved files if storage runs low.'
        : 'A newer edition is available. Choose Update offline copy to save it.'
      : info.removable ? 'An incomplete offline copy is on this device. Save again to replace it, or remove it to free space.'
      : `The complete offline edition is about ${size} MB. It has not been saved yet.`));
  }

  function workerMessage(type, onProgress) {
    return new Promise((resolve, reject) => {
      const worker = registration?.active;
      if (!worker) { reject(new Error('Offline reading is still starting. Try again.')); return; }
      const channel = new MessageChannel();
      let timer;
      const resetTimer = () => {
        clearTimeout(timer);
        timer = setTimeout(() => finish(new Error('The offline operation timed out. Please try again.')), 45000);
      };
      const finish = (error, result) => {
        clearTimeout(timer);
        channel.port1.close();
        if (error) reject(error); else resolve(result);
      };
      channel.port1.onmessage = ({ data }) => {
        if (data.type === 'progress') { resetTimer(); onProgress?.(data); }
        else if (data.type === 'result') finish(null, data.result);
        else if (data.type === 'error') finish(new Error(data.message));
      };
      resetTimer();
      worker.postMessage({ type }, [channel.port2]);
    });
  }

  function refreshInformation() {
    refreshPending = true;
    if (busy || !registration || refreshTask) return;
    refreshTask = (async () => {
      while (refreshPending && !busy && registration) {
        refreshPending = false;
        const generation = changeGeneration;
        try {
          const info = await workerMessage('INFO');
          if (busy || generation !== changeGeneration) {
            refreshPending = true;
            continue;
          }
          if (!lastInfo || info.saved?.cache !== lastInfo.saved?.cache ||
              info.version !== lastInfo.version || info.removable !== lastInfo.removable) renderInfo(info);
        } catch (_) { /* A background refresh must not replace a useful page. */ }
      }
    })().finally(() => {
      refreshTask = null;
      if (refreshPending && !busy && registration) refreshInformation();
    });
  }

  async function waitForWorker() {
    if (registration.installing || registration.waiting || !registration.active) {
      const worker = registration.installing || registration.waiting;
      if (!worker) throw new Error('Offline reading could not start. Please try again.');
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { cleanup(); reject(new Error('Offline reading could not start. Please try again.')); }, 15000);
        const cleanup = () => { clearTimeout(timer); worker.removeEventListener('statechange', changed); };
        const changed = () => {
          if (worker.state === 'activated') { cleanup(); resolve(); }
          else if (worker.state === 'redundant') { cleanup(); reject(new Error('The edition update could not be installed. Please retry.')); }
        };
        worker.addEventListener('statechange', changed);
        changed();
      });
    }
  }

  async function operate(type) {
    if (busy || !registration) return;
    busy = true;
    display(type === 'SAVE' ? 'saving' : lastInfo?.saved ? 'saved' : 'unsaved',
      type === 'SAVE' ? 'Saving the complete edition…' : type === 'REMOVE' ? 'Removing the offline copy…' : 'Checking for an updated edition…');
    try {
      if (type === 'CHECK') {
        await registration.update();
        await waitForWorker();
        const info = await workerMessage('INFO');
        busy = false;
        renderInfo(info, info.saved?.version === info.version ? 'Your offline copy is up to date.' : undefined);
      } else {
        const info = await workerMessage(type, ({ completed, total }) => display('saving', `Saving for offline reading: ${completed} of ${total} files…`));
        busy = false;
        renderInfo(info, type === 'REMOVE' ? 'Offline copy removed. Your bookmarks, notes, and reading settings are unchanged.' : undefined);
      }
    } catch (error) {
      busy = false;
      try { lastInfo = await workerMessage('INFO'); } catch (_) { /* Keep the last known saved state. */ }
      display('error', (type === 'SAVE' ? 'Could not save the offline edition. ' : type === 'CHECK' ? 'Could not check for updates. ' : 'Could not remove the offline copy. ') +
        error.message + (lastInfo?.saved ? ' Your previous offline copy is still available.' : ''));
    } finally {
      if (refreshPending) refreshInformation();
    }
  }

  for (const view of views) {
    view.save.addEventListener('click', () => operate('SAVE'));
    view.check.addEventListener('click', () => operate('CHECK'));
    view.remove.addEventListener('click', () => operate('REMOVE'));
  }
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !('caches' in window)) {
    display('unavailable', 'Offline saving is unavailable in this browser. You can still download the EPUB for offline reading.');
    return;
  }
  navigator.serviceWorker.addEventListener('message', event => {
    if (event.source?.scriptURL === workerURL && receiveChange(event.data)) refreshInformation();
  });
  navigator.serviceWorker.addEventListener('controllerchange', refreshInformation);
  window.addEventListener('pageshow', refreshInformation);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshInformation(); });
  display('unsaved', 'Checking this device for a saved edition…');
  (async () => {
    try {
      registration = await navigator.serviceWorker.register(workerURL, { scope, updateViaCache: 'none' });
      await waitForWorker();
      renderInfo(await workerMessage('INFO'));
      if (refreshPending) refreshInformation();
    } catch (_) {
      registration = null;
      display('unavailable', 'Offline saving could not start. Reload to retry, or download the EPUB for offline reading.');
    }
  })();
})();
