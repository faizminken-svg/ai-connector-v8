function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForTabComplete(tabId, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeoutMs);

    function finish() {
      setTimeout(resolve, 1200);
    }

    function listener(updatedId, info, updatedTab) {
      if (
        updatedId === tabId &&
        info.status === 'complete' &&
        updatedTab?.url &&
        !updatedTab.url.startsWith('about:')
      ) {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        finish();
      }
    }

    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError) {
        clearTimeout(timer);
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (
        tab &&
        tab.status === 'complete' &&
        tab.url &&
        !tab.url.startsWith('about:')
      ) {
        clearTimeout(timer);
        resolve();
      } else {
        chrome.tabs.onUpdated.addListener(listener);
      }
    });
  });
}

function normalizeHost(hostname) {
  const clean = hostname.replace(/^www\./, '').toLowerCase();
  if (clean === 'chat.openai.com') return 'chatgpt.com';
  return clean;
}

async function findOrCreateTabForUrl(targetUrl, onStatus) {
  let targetHost = '';
  try {
    targetHost = normalizeHost(new URL(targetUrl).hostname);
  } catch {
    throw new Error('Invalid URL: ' + targetUrl);
  }

  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((t) => {
    if (!t.url) return false;
    try {
      const parsed = new URL(t.url);
      const h = normalizeHost(parsed.hostname);
      if (h !== targetHost) return false;
      const p = parsed.pathname.toLowerCase();
      if (p.startsWith('/auth') || p.startsWith('/login') && targetHost !== 'chatgpt.com') {
        return true;
      }
      return true;
    } catch {
      return false;
    }
  });

  if (existing && existing.id) {
    onStatus('Found open browser tab, checking readiness...');
    if (existing.discarded) {
      onStatus('Waking up sleeping browser tab...');
      await chrome.tabs.reload(existing.id);
    }
    await waitForTabComplete(existing.id);
    return { tabId: existing.id, created: false };
  }

  onStatus('Opening AI website tab...');
  const created = await chrome.tabs.create({ url: targetUrl, active: false });
  if (!created || !created.id) {
    throw new Error('Could not open tab for ' + targetUrl);
  }
  await waitForTabComplete(created.id);
  return { tabId: created.id, created: true };
}

/**
 * Phase 1: Runs in page MAIN world so React, ProseMirror, Lexical, and Quill
 * see genuine events. Prevents duplicate 3-4x typing, captures a consistent turn
 * identity snapshot before submitting, and verifies submission cleanly.
 */
async function submitPromptInTabScript(promptText, provider, attachments = []) {
  function normalizeCompare(str) {
    return (str || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  function isNonMessageContainer(el) {
    return Boolean(
      el.closest('form, textarea, [contenteditable="true"], nav, header, aside, footer'),
    );
  }

  function findVisible(selectors, root = document) {
    for (const sel of selectors) {
      let nodes;
      try {
        nodes = root.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of nodes) {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        const disabledAttr =
          el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
        if (
          !disabledAttr &&
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== 'hidden' &&
          style.display !== 'none'
        ) {
          return el;
        }
      }
    }
    return null;
  }

  async function waitForPromptBox(selectors, maxWaitMs = 9000) {
    const started = Date.now();
    while (Date.now() - started < maxWaitMs) {
      for (const sel of selectors) {
        const nodes = document.querySelectorAll(sel);
        for (const el of nodes) {
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          if (
            rect.width > 0 &&
            rect.height > 0 &&
            style.visibility !== 'hidden' &&
            style.display !== 'none'
          ) {
            return el;
          }
        }
      }
      await new Promise((r) => setTimeout(r, 350));
    }
    return null;
  }

  function getResponseSelectors(prov) {
    switch (prov) {
      case 'chatgpt':
        return [
          '[data-message-author-role="assistant"]',
          '[data-message-author-role="assistant"] .markdown',
          '[data-turn="assistant"]',
          'article[data-testid^="conversation-turn"]',
          'section[data-testid^="conversation-turn"]',
          'main [class*="markdown" i]',
        ];
      case 'claude':
        return [
          '.font-claude-response',
          '[data-testid="chat-message-content"]',
          '.font-claude-message',
          '.standard-markdown',
        ];
      case 'meta':
        return [
          '[data-testid*="assistant" i]',
          '[data-message-author-role="assistant"]',
          'main [role="article"]',
          'main [class*="markdown" i]',
          'main div[dir="auto"]',
        ];
      case 'gemini':
        return [
          'model-response',
          'model-response message-content',
          'model-response .markdown',
        ];
      case 'perplexity':
        return ['.prose'];
      case 'deepseek':
        return [
          '.ds-message',
          '.ds-markdown',
        ];
      case 'grok':
        return [
          '.response-content-markdown',
          '.message-bubble .markdown',
          '.markdown',
        ];
      default:
        return [
          '[data-message-author-role="assistant"]',
          '.prose',
          '.markdown',
          'main article',
        ];
    }
  }

  function filterResponseNodes(sel, rawNodes, cleanPromptNorm = '') {
    return Array.from(rawNodes).filter((node) => {
      if (isNonMessageContainer(node)) return false;
      if (
        node.getAttribute('data-turn') === 'user' ||
        node.getAttribute('data-message-author-role') === 'user'
      ) {
        return false;
      }
      if (
        node.closest(
          '[data-message-author-role="user"], user-query, [data-turn="user"], .ds-think-content, .model-thoughts, [data-testid*="thought" i], [data-testid*="thinking" i], [data-testid*="reasoning" i]',
        )
      ) {
        return false;
      }
      if (
        sel.includes('conversation-turn') &&
        (node.querySelector('[data-message-author-role="user"]') ||
          node.getAttribute('data-turn') === 'user') &&
        !node.querySelector('[data-message-author-role="assistant"]')
      ) {
        return false;
      }
      const rawTxt = normalizeCompare(node.innerText || node.textContent || '');
      if (
        cleanPromptNorm &&
        !node.querySelector('pre, img, video, audio, canvas, a[download], generated-image') &&
        (rawTxt === cleanPromptNorm ||
          (sel === '.ds-message' &&
            cleanPromptNorm.length >= 4 &&
            rawTxt.startsWith(cleanPromptNorm) &&
            rawTxt.length <= cleanPromptNorm.length + 40))
      ) {
        return false;
      }
      return true;
    });
  }

  function expandTurnContainer(node, prov, cleanPromptNorm) {
    if (!node) return node;
    if (prov === 'gemini') {
      return node.closest('model-response') || node;
    }
    if (prov === 'chatgpt') {
      const turnArt = node.closest('article[data-testid^="conversation-turn"], section[data-testid^="conversation-turn"]');
      if (turnArt && !turnArt.querySelector('[data-message-author-role="user"]')) {
        return turnArt;
      }
      return node.closest('[data-message-author-role="assistant"]') || node;
    }
    if (prov === 'deepseek') {
      const dsMsg = node.closest('.ds-message');
      if (dsMsg) {
        const msgNorm = normalizeCompare(dsMsg.innerText || dsMsg.textContent || '');
        if (!cleanPromptNorm || msgNorm !== cleanPromptNorm) {
          return dsMsg;
        }
      }
      return node;
    }
    if (prov !== 'meta') return node;
    let cur = node;
    let best = node;
    for (let depth = 0; depth < 7; depth += 1) {
      const parent = cur.parentElement;
      if (!parent || parent.tagName === 'MAIN' || parent.tagName === 'BODY') break;
      if (
        parent.querySelector(
          'form, textarea, [contenteditable="true"], [data-message-author-role="user"], nav, header, footer',
        )
      ) {
        break;
      }
      const hasSeparatePromptBranch = Array.from(parent.children).some((child) => {
        if (child.contains(cur)) return false;
        const cTxt = normalizeCompare(child.innerText || child.textContent || '');
        if (!cTxt || !cleanPromptNorm) return false;
        return (
          cTxt === cleanPromptNorm ||
          (cleanPromptNorm.length >= 10 && cTxt.includes(cleanPromptNorm))
        );
      });
      if (hasSeparatePromptBranch) break;

      const curCopyCount = cur.querySelectorAll(
        'button[aria-label*="Copy" i], button[aria-label*="Like" i], button[aria-label*="Thumb" i]',
      ).length;
      const parentCopyCount = parent.querySelectorAll(
        'button[aria-label*="Copy" i], button[aria-label*="Like" i], button[aria-label*="Thumb" i]',
      ).length;
      if (curCopyCount >= 1 && parentCopyCount > curCopyCount + 1) {
        break;
      }

      const hasRichMedia = Array.from(
        parent.querySelectorAll('pre, img, video, audio, code-block, .cm-editor'),
      ).some((el) => {
        if (el.tagName !== 'IMG') return true;
        const r = el.getBoundingClientRect();
        return r.width >= 80 && r.height >= 80;
      });
      if (hasRichMedia) {
        best = parent;
      }
      cur = parent;
    }
    return best;
  }

  function computeNodeSignature(node, cleanPrompt) {
    if (!node) return '';
    const txt = normalizeCompare(node.innerText || node.textContent || '');
    const normPrompt = normalizeCompare(cleanPrompt);
    if (
      normPrompt &&
      txt === normPrompt &&
      !node.querySelector('pre, img, video, audio, canvas, a[download]')
    ) {
      return '';
    }
    const mediaCount = node.querySelectorAll(
      'pre, code-block, .cm-editor, img, video, audio, canvas, a[download]',
    ).length;
    return `${txt.slice(0, 120)}::${txt.length}::${mediaCount}`;
  }

  function getTurnIdentitySnapshot(prov, sentPrompt) {
    const cleanPromptNorm = normalizeCompare(sentPrompt);
    const selectors = getResponseSelectors(prov);
    let firstEmptyFallback = null;
    for (const sel of selectors) {
      const nodes = filterResponseNodes(
        sel,
        document.querySelectorAll(sel),
        cleanPromptNorm,
      );
      if (nodes.length === 0) continue;
      const last = expandTurnContainer(
        nodes[nodes.length - 1],
        prov,
        cleanPromptNorm,
      );
      const sig = computeNodeSignature(last, sentPrompt);
      const text = (last.innerText || last.textContent || '').trim();
      const snap = { count: nodes.length, sig, text };
      if (sig) {
        return snap;
      }
      if (!firstEmptyFallback) {
        firstEmptyFallback = snap;
      }
    }
    return firstEmptyFallback || { count: 0, sig: '', text: '' };
  }

  function collectExistingArtifactProbes() {
    const probes = [];
    const canvasSelectors = [
      '[data-testid="canvas-editor"] .cm-content',
      'section [data-testid*="artifact"] pre code',
      '[data-testid*="artifact"] .cm-content',
      '[data-testid*="artifact"] .code-block__code',
      '[class*="artifact" i] pre code',
      '[class*="artifact" i] .cm-content',
      'immersive-editor .cm-content',
      'code-editor .cm-content',
    ];
    for (const sel of canvasSelectors) {
      try {
        for (const el of document.querySelectorAll(sel)) {
          const txt = (el.textContent || '').trim().slice(0, 80);
          if (txt && !probes.includes(txt)) probes.push(txt);
        }
      } catch {
        // Ignore
      }
    }
    try {
      for (const frame of document.querySelectorAll('iframe[srcdoc]')) {
        const txt = (frame.getAttribute('srcdoc') || '').trim().slice(0, 80);
        if (txt && !probes.includes(txt)) probes.push(txt);
      }
    } catch {
      // Ignore
    }
    return probes;
  }

  function getBoxText(el) {
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      return el.value || '';
    }
    return el.innerText || el.textContent || '';
  }

  function clearContentEditable(el) {
    el.focus();
    try {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      document.execCommand('selectAll', false);
      document.execCommand('delete', false);
    } catch {
      // Ignore
    }
  }

  function matchesTypedTarget(boxEl, targetNorm) {
    const current = normalizeCompare(getBoxText(boxEl));
    if (!targetNorm) return current.length === 0;
    if (current === targetNorm) return true;
    return targetNorm.length >= 6 && current.includes(targetNorm);
  }

  async function setInputValue(el, text) {
    const targetNorm = normalizeCompare(text);
    if (matchesTypedTarget(el, targetNorm)) {
      return { typed: true, needsFocus: false };
    }

    el.focus();

    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const proto = Object.getPrototypeOf(el);
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) {
        setter.call(el, text);
      } else {
        el.value = text;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 90));
      return {
        typed: matchesTypedTarget(el, targetNorm),
        needsFocus: false,
      };
    }

    // Strategy 1: Paste event (works cleanly with ProseMirror/Lexical/React/Quill)
    if (normalizeCompare(getBoxText(el)).length > 0) {
      clearContentEditable(el);
      await new Promise((r) => setTimeout(r, 50));
    }

    try {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      el.dispatchEvent(pasteEvent);
    } catch {
      // ClipboardEvent blocked or failed
    }

    await new Promise((r) => setTimeout(r, 220));
    if (matchesTypedTarget(el, targetNorm)) {
      return { typed: true, needsFocus: false };
    }

    // Strategy 2: execCommand insertText (only if Strategy 1 left box empty or mismatched)
    if (normalizeCompare(getBoxText(el)).length > 0) {
      clearContentEditable(el);
      await new Promise((r) => setTimeout(r, 50));
    }

    try {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(el);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      document.execCommand('insertText', false, text);
    } catch {
      // Fallback
    }

    await new Promise((r) => setTimeout(r, 220));
    if (matchesTypedTarget(el, targetNorm)) {
      return { typed: true, needsFocus: false };
    }

    // If tab is in background, request brief active tab focus instead of mutating ProseMirror/Lexical DOM directly
    if (!document.hasFocus()) {
      return { typed: false, needsFocus: true };
    }

    // Strategy 3 (only when focused and Strategies 1 & 2 failed): paragraph DOM + single InputEvent
    el.replaceChildren();
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
      const p = document.createElement('p');
      if (line.length > 0) {
        p.textContent = line;
      } else {
        p.appendChild(document.createElement('br'));
      }
      el.appendChild(p);
    }
    el.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: text,
      }),
    );

    await new Promise((r) => setTimeout(r, 120));
    return {
      typed: matchesTypedTarget(el, targetNorm),
      needsFocus: false,
    };
  }

  async function buildAttachmentDataTransfer(attList) {
    const dt = new DataTransfer();
    for (const att of attList) {
      if (!att || !att.dataUrl) continue;
      try {
        const res = await fetch(att.dataUrl);
        const blob = await res.blob();
        const file = new File(
          [blob],
          att.name || 'attachment',
          { type: att.mimeType || blob.type || 'application/octet-stream' },
        );
        dt.items.add(file);
      } catch {
        // Skip unreadable attachment
      }
    }
    return dt;
  }

  function findBestFileInput(inputEl, attList) {
    const scope =
      inputEl.closest('form') ||
      inputEl.parentElement?.parentElement?.parentElement ||
      document;
    const scopedInputs = Array.from(scope.querySelectorAll('input[type="file"]'));
    const allInputs =
      scopedInputs.length > 0
        ? scopedInputs
        : Array.from(document.querySelectorAll('input[type="file"]'));
    if (allInputs.length === 0) return null;
    const hasVideoOrFile = attList.some((a) => a.kind !== 'image');
    const preferred = allInputs.find((inp) => {
      const acc = (inp.getAttribute('accept') || '').toLowerCase();
      if (!acc || acc === '*' || acc.includes('*/*')) return true;
      if (!hasVideoOrFile && acc.includes('image')) return true;
      return !acc.startsWith('image/');
    });
    return preferred || allInputs[0];
  }

  async function attachFilesToAiComposer(inputEl, attList) {
    if (!Array.isArray(attList) || attList.length === 0) return false;
    const dt = await buildAttachmentDataTransfer(attList);
    if (!dt.files || dt.files.length === 0) return false;

    const fileInput = findBestFileInput(inputEl, attList);
    if (fileInput) {
      try {
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('input', { bubbles: true }));
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 750));
        return true;
      } catch {
        // Fallback to paste/drop below
      }
    }

    // Fallback for editors without <input type="file"> (ProseMirror/Lexical/Quill)
    inputEl.focus();
    let handled = false;
    try {
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      inputEl.dispatchEvent(pasteEvent);
      handled = true;
    } catch {
      // Ignore paste restriction
    }

    if (!handled) {
      try {
        const dropTarget = inputEl.closest('form') || inputEl;
        for (const evtType of ['dragenter', 'dragover', 'drop']) {
          dropTarget.dispatchEvent(
            new DragEvent(evtType, {
              bubbles: true,
              cancelable: true,
              dataTransfer: dt,
            }),
          );
        }
      } catch {
        // Ignore DragEvent error
      }
    }

    await new Promise((r) => setTimeout(r, 700));
    return true;
  }

  const inputSelectors = [
    '#prompt-textarea',
    'div.ProseMirror[contenteditable="true"]',
    'div[data-lexical-editor="true"]',
    'rich-textarea .ql-editor',
    'div.ql-editor[contenteditable="true"]',
    'textarea[placeholder]',
    'textarea',
    '[contenteditable="true"][role="textbox"]',
    '[contenteditable="true"]',
  ];

  const inputEl = await waitForPromptBox(inputSelectors, 9000);
  if (!inputEl) {
    const title = (document.title || '').toLowerCase();
    const bodySample = (document.body?.innerText || '').slice(0, 700).toLowerCase();
    const needsCheck =
      title.includes('just a moment') ||
      title.includes('security') ||
      bodySample.includes('verify you are human') ||
      bodySample.includes('cloudflare');
    const needsLogin =
      bodySample.includes('log in') ||
      bodySample.includes('sign in') ||
      bodySample.includes('sign up');

    return {
      ok: false,
      needsFocus: false,
      error: needsCheck
        ? 'Site is showing a human verification check. Open the tab once, complete it, and click Retry.'
        : needsLogin
          ? 'Please sign in on this AI website tab once, then click Retry.'
          : 'Could not find the prompt box on this page. Open the tab to check it, then click Retry.',
    };
  }

  const before = getTurnIdentitySnapshot(provider, promptText);
  const beforeArtifactProbes = collectExistingArtifactProbes();

  const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
  if (hasAttachments) {
    await attachFilesToAiComposer(inputEl, attachments);
  }

  if (promptText && promptText.trim()) {
    const typeResult = await setInputValue(inputEl, promptText);
    if (!typeResult.typed) {
      return {
        ok: false,
        needsFocus: typeResult.needsFocus || !document.hasFocus(),
        error: 'Could not type into prompt box while tab was in background.',
      };
    }
  }

  const sendSelectors = [
    'button#composer-submit-button:not([disabled]):not([aria-disabled="true"])',
    'button[data-testid="send-button"]:not([disabled]):not([aria-disabled="true"])',
    '[data-testid="send-button"]:not([disabled]):not([aria-disabled="true"])',
    'button.send-button:not([disabled]):not([aria-disabled="true"])',
    'button[aria-label*="Send" i]:not([disabled]):not([aria-disabled="true"])',
    '[role="button"][aria-label*="Send" i]:not([disabled]):not([aria-disabled="true"])',
    'button[mattooltip*="Send" i]:not([disabled]):not([aria-disabled="true"])',
    'button[aria-label*="Submit" i]:not([disabled]):not([aria-disabled="true"])',
    'button[aria-label*="Ask" i]:not([disabled]):not([aria-disabled="true"])',
    'button[type="submit"]:not([disabled]):not([aria-disabled="true"])',
  ];

  function isRealSendButton(btn) {
    if (!btn) return false;
    const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''} ${btn.getAttribute('data-testid') || ''} ${btn.textContent || ''}`.toLowerCase();
    if (/voice|dictat|mic|record|speech|attach|upload|search|think|stop|cancel|plus|add/.test(label)) {
      return false;
    }
    return true;
  }

  function findSendButton() {
    const formScope =
      inputEl.closest('form') ||
      inputEl.closest('[class*="composer" i], [class*="input" i]') ||
      inputEl.parentElement?.parentElement;
    if (formScope) {
      for (const sel of sendSelectors) {
        const nodes = formScope.querySelectorAll(sel);
        for (const el of nodes) {
          const rect = el.getBoundingClientRect();
          const st = window.getComputedStyle(el);
          if (rect.width > 0 && rect.height > 0 && st.display !== 'none' && st.visibility !== 'hidden' && isRealSendButton(el)) {
            return el;
          }
        }
      }
      // DeepSeek / icon-only send button fallback inside composer container
      const iconBtns = Array.from(formScope.querySelectorAll('.ds-icon-button, div[role="button"], button'));
      for (let idx = iconBtns.length - 1; idx >= 0; idx -= 1) {
        const el = iconBtns[idx];
        const disabled =
          el.hasAttribute('disabled') ||
          el.getAttribute('aria-disabled') === 'true' ||
          el.classList.contains('ds-icon-button--disabled');
        if (disabled) continue;
        const rect = el.getBoundingClientRect();
        const st = window.getComputedStyle(el);
        if (rect.width <= 0 || rect.height <= 0 || st.display === 'none' || st.visibility === 'hidden') continue;
        if (!isRealSendButton(el)) continue;
        const hasSvgArrow = Boolean(el.querySelector('svg path, svg polygon'));
        if (hasSvgArrow && (el.classList.contains('ds-icon-button') || provider === 'deepseek')) {
          return el;
        }
      }
    }
    const globalBtn = findVisible(sendSelectors);
    return isRealSendButton(globalBtn) ? globalBtn : null;
  }

  let submitted = false;
  const retryDelays = hasAttachments
    ? [450, 550, 700, 850, 1000]
    : [180, 280, 420];
  for (const delay of retryDelays) {
    await new Promise((r) => setTimeout(r, delay));
    const sendBtn = findSendButton();
    if (sendBtn) {
      sendBtn.click();
      submitted = true;
      break;
    }
  }

  if (!submitted) {
    inputEl.focus();
    const enterInit = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    };
    inputEl.dispatchEvent(new KeyboardEvent('keydown', enterInit));
    inputEl.dispatchEvent(new KeyboardEvent('keypress', enterInit));
    inputEl.dispatchEvent(new KeyboardEvent('keyup', enterInit));
  }

  await new Promise((r) => setTimeout(r, 700));
  const targetNorm = normalizeCompare(promptText);
  const remainingNorm = normalizeCompare(getBoxText(inputEl));
  const after = getTurnIdentitySnapshot(provider, promptText);
  const stopVisible = Boolean(
    findVisible([
      'button[data-testid="stop-button"]',
      'button[aria-label*="Stop" i]',
      '[role="button"][aria-label*="Stop" i]',
      '.result-streaming',
      '[data-is-streaming="true"]',
    ]),
  );

  const textStillInBox = Boolean(targetNorm && remainingNorm.includes(targetNorm));
  if (
    (textStillInBox || !targetNorm) &&
    !stopVisible &&
    after.count <= before.count &&
    after.sig === before.sig &&
    !submitted
  ) {
    return {
      ok: false,
      needsFocus: true,
      error: 'Prompt box did not accept background submit — needs brief active tab focus.',
    };
  }

  return {
    ok: true,
    beforeCount: before.count,
    beforeSig: before.sig,
    beforeText: before.text,
    beforeArtifactProbes,
  };
}

/**
 * Phase 2: Extracts clean Markdown (headings, paragraphs, lists, tables, links,
 * fenced code blocks) + images + videos + audio + downloadable files + new Canvas/Artifacts.
 */
async function pollResponseInTabScript(promptText, provider, beforeArtifactProbes = []) {
  function isNonMessageContainer(el) {
    return Boolean(
      el.closest('form, textarea, [contenteditable="true"], nav, header, aside, footer'),
    );
  }

  function findVisible(selectors) {
    for (const sel of selectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of nodes) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return el;
      }
    }
    return null;
  }

  function queryAllDeep(root, selector) {
    const out = [];
    const seen = new Set();
    function walk(scope) {
      if (!scope || typeof scope.querySelectorAll !== 'function') return;
      try {
        for (const el of scope.querySelectorAll(selector)) {
          if (!seen.has(el)) {
            seen.add(el);
            out.push(el);
          }
        }
        for (const host of scope.querySelectorAll('*')) {
          if (host.shadowRoot) {
            walk(host.shadowRoot);
          }
        }
      } catch {
        // Ignore invalid selectors or inaccessible roots
      }
    }
    walk(root);
    return out;
  }

  function inferCodeLanguage(codeEl, preEl, rawCode) {
    const cls = `${codeEl?.className || ''} ${preEl?.className || ''}`;
    const langMatch = /language-([a-z0-9_-]+)/i.exec(cls);
    if (langMatch) return langMatch[1].toLowerCase();
    const bannerEl = preEl
      ?.closest('.md-code-block, code-block, [class*="code-block" i]')
      ?.querySelector('.md-code-block-infostring, [class*="infostring" i], [class*="code-lang" i], [class*="language" i]');
    const bannerLang = (bannerEl?.textContent || '').trim().toLowerCase().split(/\s+/)[0];
    if (bannerLang && /^[a-z0-9_-]{1,16}$/.test(bannerLang)) {
      return bannerLang;
    }
    const txt = (rawCode || codeEl?.textContent || preEl?.textContent || '').trim();
    const lower = txt.toLowerCase();
    if (lower.includes('<!doctype html') || lower.includes('<html') || (lower.includes('<body') && lower.includes('</body>'))) {
      return 'html';
    }
    if (lower.startsWith('<svg') && lower.includes('</svg>')) {
      return 'svg';
    }
    if (/(?:import\s+.*from\s+['"]react['"]|export\s+default\s+function)/.test(txt) && /<[A-Za-z][^>]*>/.test(txt)) {
      return /:\s*(?:string|number|boolean|React\.)|interface\s+\w+/.test(txt) ? 'tsx' : 'jsx';
    }
    return '';
  }

  function extractTextPreservingLines(node) {
    if (!node) return '';
    if (node.nodeType === 3) {
      return node.nodeValue || '';
    }
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    if (tag === 'br') return '\n';
    let inner = '';
    for (const child of node.childNodes) {
      inner += extractTextPreservingLines(child);
    }
    if (tag === 'div' || tag === 'p' || tag === 'li' || tag === 'tr') {
      if (inner && !inner.endsWith('\n')) {
        return `${inner}\n`;
      }
    }
    return inner;
  }

  function readCodeElementText(preOrEditor) {
    // Prefer full CodeMirror 6 document state when running in MAIN world (captures off-screen virtualized lines)
    try {
      const cmContent = preOrEditor.classList?.contains('cm-content')
        ? preOrEditor
        : preOrEditor.querySelector('.cm-content');
      const cmDoc = cmContent?.cmView?.view?.state?.doc?.toString?.();
      if (typeof cmDoc === 'string' && cmDoc.trim().length > 0) {
        return cmDoc.replace(/^\n+|\n+$/g, '');
      }
    } catch {
      // Ignore isolated-world or missing cmView
    }

    const cmLines = preOrEditor.querySelectorAll('.cm-line');
    if (cmLines.length > 0) {
      return Array.from(cmLines)
        .map((line) => line.textContent || '')
        .join('\n')
        .replace(/^\n+|\n+$/g, '');
    }

    const codeEls = preOrEditor.querySelectorAll('code');
    let source = preOrEditor;
    if (codeEls.length === 1) {
      const directTextLen = Array.from(preOrEditor.childNodes)
        .filter((n) => n !== codeEls[0] && !codeEls[0].contains(n))
        .map((n) => (n.textContent || '').trim())
        .join('').length;
      if (directTextLen === 0) {
        source = codeEls[0];
      }
    }

    const clone = source.cloneNode(true);
    for (const junk of clone.querySelectorAll(
      'button, .sr-only, .visually-hidden, .line-numbers-rows, [class*="copy-button" i], [class*="code-toolbar" i], [class*="code-block-banner" i], [class*="code-header" i], [aria-label*="Copy" i], [aria-label*="Download" i]',
    )) {
      junk.remove();
    }
    const textWithLines = extractTextPreservingLines(clone);
    const cleaned = (textWithLines || clone.textContent || '').replace(/^\n+|\n+$/g, '');
    return cleaned;
  }

  function tableElementToMarkdown(tableEl) {
    const rows = Array.from(tableEl.querySelectorAll('tr'));
    if (rows.length === 0) return '';
    const matrix = rows
      .map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((cell) =>
          (cell.textContent || '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim(),
        ),
      )
      .filter((cells) => cells.length > 0);
    if (matrix.length === 0) return '';
    const colCount = Math.max(...matrix.map((r) => r.length));
    const padRow = (r) => {
      const copy = [...r];
      while (copy.length < colCount) copy.push('');
      return `| ${copy.join(' | ')} |`;
    };
    const header = padRow(matrix[0]);
    const sep = `| ${new Array(colCount).fill('---').join(' | ')} |`;
    const body = matrix.slice(1).map(padRow);
    return `\n\n${[header, sep, ...body].join('\n')}\n\n`;
  }

  const FILE_EXT_REGEX =
    /\.(pdf|csv|xlsx?|docx?|pptx?|zip|rar|tar|gz|json|txt|md|py|js|ts|tsx|jsx|html|css|sql|xml|ya?ml|mp3|wav|mp4|webm|mov|png|jpe?g|webp|svg)(?:$|[?#])/i;

  function isDownloadableFileAnchor(anchor) {
    if (!anchor) return false;
    const href = (anchor.getAttribute('href') || '').trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return false;
    if (anchor.hasAttribute('download')) return true;
    if (href.startsWith('blob:') || href.startsWith('data:')) return true;
    if (/(\/mnt\/data\/|\/files\/|download=|attachment)/i.test(href)) return true;
    const label = (anchor.textContent || '').trim();
    return FILE_EXT_REGEX.test(href) || FILE_EXT_REGEX.test(label);
  }

  function isCodeBlockBannerNode(el) {
    if (!el || el.nodeType !== 1) return false;
    const cls = typeof el.className === 'string' ? el.className : '';
    if (/\b(md-code-block-banner|md-code-block-banner-wrap|code-block-decoration|code-header|code-block-header|ds-markdown-code-copy)\b/i.test(cls)) {
      return true;
    }
    const next = el.nextElementSibling;
    if (next && (next.tagName?.toLowerCase() === 'pre' || next.querySelector?.(':scope > pre'))) {
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (txt.length > 0 && txt.length <= 45 && /^[a-z0-9_+#.-]+(?:\s+(?:copy|download|run|preview|wrap|code))*$/i.test(txt)) {
        return true;
      }
    }
    return false;
  }

  function isJunkUiNode(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript') return true;
    if (tag === 'bard-avatar' || tag === 'mat-icon') return true;
    if (isCodeBlockBannerNode(el)) return true;
    if (
      el.matches(
        '.sr-only, .cdk-visually-hidden, .visually-hidden, .response-container-header, .model-thoughts, .ds-think-content, [data-testid*="thought" i], [data-testid*="thinking" i], [data-testid*="reasoning" i], [aria-label*="Thought" i], [aria-label*="Thinking" i], [data-message-author-role="user"], user-query',
      )
    ) {
      return true;
    }
    if (tag === 'details') {
      const summary = (el.querySelector('summary')?.textContent || '').trim().toLowerCase();
      if (/^(thought|thinking|reasoning|show thinking)/i.test(summary)) {
        return true;
      }
    }
    const cls = typeof el.className === 'string' ? el.className : '';
    if (/\b(model-thoughts|thinking-block|thought-container|ds-think)\b/i.test(cls)) {
      return true;
    }
    if (tag === 'button' || el.getAttribute('role') === 'button') {
      if (!el.closest('pre, code-block') && !el.querySelector('pre, code-block, table')) {
        return true;
      }
    }
    return false;
  }

  function serializeNodeToMarkdown(node, listCtx = null) {
    if (!node) return '';
    if (node.nodeType === 3) {
      return (node.nodeValue || '').replace(/[ \t\r\n]+/g, ' ');
    }
    if (node.nodeType !== 1) return '';

    const el = node;
    const tag = el.tagName.toLowerCase();

    if (isJunkUiNode(el)) return '';

    // Code containers
    if (tag === 'pre' || tag === 'code-block' || el.classList.contains('cm-editor')) {
      const rawCode = readCodeElementText(el);
      if (!rawCode) return '';
      const lang = inferCodeLanguage(el.querySelector('code'), el, rawCode);
      const maxRun = (rawCode.match(/`{3,}/g) || []).reduce((m, s) => Math.max(m, s.length), 2);
      const fence = '`'.repeat(Math.max(3, maxRun + 1));
      return `\n\n${fence}${lang}\n${rawCode}\n${fence}\n\n`;
    }

    if (tag === 'table') {
      return tableElementToMarkdown(el);
    }

    if (tag === 'br') {
      return '\n';
    }

    if (tag === 'hr') {
      return '\n\n---\n\n';
    }

    if (tag === 'code') {
      const txt = (el.textContent || '').trim();
      if (!txt) return '';
      if (txt.includes('\n')) {
        return `\n\n\`\`\`\n${txt}\n\`\`\`\n\n`;
      }
      return `\`${txt.replace(/`/g, "'")}\``;
    }

    if (tag === 'strong' || tag === 'b') {
      const inner = serializeChildren(el, listCtx).trim();
      return inner ? `**${inner}**` : '';
    }

    if (tag === 'em' || tag === 'i') {
      const inner = serializeChildren(el, listCtx).trim();
      return inner ? `*${inner}*` : '';
    }

    if (tag === 'a') {
      if (isDownloadableFileAnchor(el)) {
        // Rendered cleanly via file attachment extraction
        return '';
      }
      const href = (el.getAttribute('href') || '').trim();
      const label = serializeChildren(el, listCtx).replace(/\s+/g, ' ').trim();
      if (!label) return '';
      if (/^https?:\/\//i.test(href)) {
        const safeLabel = label.replace(/[[\]]/g, '');
        return `[${safeLabel || href}](${href})`;
      }
      return label;
    }

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
      const level = Math.min(4, Number(tag.slice(1)));
      const inner = serializeChildren(el, listCtx).replace(/\s+/g, ' ').trim();
      return inner ? `\n\n${'#'.repeat(level)} ${inner}\n\n` : '';
    }

    if (tag === 'blockquote') {
      const inner = serializeChildren(el, listCtx).trim();
      if (!inner) return '';
      const quoted = inner
        .split('\n')
        .map((line) => (line.trim() ? `> ${line.trim()}` : '>'))
        .join('\n');
      return `\n\n${quoted}\n\n`;
    }

    if (tag === 'ul' || tag === 'ol') {
      let idx = 0;
      const items = [];
      for (const child of el.children) {
        if (child.tagName.toLowerCase() === 'li') {
          idx += 1;
          const prefix = tag === 'ol' ? `${idx}. ` : '- ';
          const itemBody = serializeChildren(child, { type: tag, index: idx })
            .replace(/\n{2,}/g, '\n')
            .trim();
          if (itemBody) {
            items.push(`${prefix}${itemBody}`);
          }
        }
      }
      return items.length > 0 ? `\n\n${items.join('\n')}\n\n` : '';
    }

    if (tag === 'li') {
      const inner = serializeChildren(el, listCtx).trim();
      return inner ? `- ${inner}\n` : '';
    }

    if (tag === 'p') {
      const inner = serializeChildren(el, listCtx).trim();
      return inner ? `\n\n${inner}\n\n` : '';
    }

    if (tag === 'img' || tag === 'video' || tag === 'audio' || tag === 'canvas' || tag === 'svg') {
      // Handled via dedicated media/SVG extractors
      return '';
    }

    const blockTags = new Set(['div', 'section', 'article', 'main', 'figure', 'figcaption']);
    const inner = serializeChildren(el, listCtx);
    if (blockTags.has(tag)) {
      const trimmed = inner.trim();
      return trimmed ? `\n\n${trimmed}\n\n` : '';
    }
    return inner;
  }

  function serializeChildren(el, listCtx = null) {
    let out = '';
    for (const child of el.childNodes) {
      out += serializeNodeToMarkdown(child, listCtx);
    }
    return out;
  }

  function cleanProseSpacingOutsideFences(rawMarkdown) {
    const lines = rawMarkdown.split('\n');
    const out = [];
    let inFence = false;
    let fenceCloseRegex = null;
    for (const line of lines) {
      const trimmed = line.trim();
      if (!inFence) {
        const m = /^(`{3,})/.exec(trimmed);
        if (m) {
          inFence = true;
          fenceCloseRegex = new RegExp(`^\`{${m[1].length},}\\s*$`);
          out.push(trimmed);
          continue;
        }
        out.push(line.replace(/^[ \t]+|[ \t]+$/g, ''));
      } else {
        out.push(line);
        if (fenceCloseRegex && fenceCloseRegex.test(trimmed)) {
          inFence = false;
          fenceCloseRegex = null;
        }
      }
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function extractFallbackVisibleText(rootEl) {
    try {
      const clone = rootEl.cloneNode(true);
      for (const junk of clone.querySelectorAll(
        'script, style, noscript, button, nav, header, footer, bard-avatar, mat-icon, .sr-only, .cdk-visually-hidden, .visually-hidden, .response-container-header, .model-thoughts, .ds-think-content, .md-code-block-banner, .md-code-block-banner-wrap, [data-testid*="thought" i], [data-testid*="thinking" i], [data-testid*="reasoning" i], [data-message-author-role="user"], user-query',
      )) {
        junk.remove();
      }
      return (clone.textContent || '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    } catch {
      return (rootEl.innerText || rootEl.textContent || '').trim();
    }
  }

  function extractFormattedMessage(rootEl) {
    if (!rootEl) return '';

    let text = cleanProseSpacingOutsideFences(serializeNodeToMarkdown(rootEl));

    if (!text) {
      text = extractFallbackVisibleText(rootEl);
    }

    // Capture code blocks inside open Shadow DOMs (e.g. Gemini <code-block>) missed by childNodes walk
    const normalizedText = text.replace(/\s+/g, ' ');
    const deepBlocks = queryAllDeep(rootEl, 'pre, code-block, .cm-editor');
    for (const block of deepBlocks) {
      if (block.closest('[data-message-author-role="user"], user-query, .ds-think-content, .model-thoughts')) continue;
      if (block.parentElement?.closest('pre, code-block, .cm-editor')) continue;
      const rawCode = readCodeElementText(block);
      if (rawCode.length < 12) continue;
      const compactProbe = rawCode.replace(/\s+/g, ' ').trim().slice(0, 80);
      if (compactProbe && normalizedText.includes(compactProbe)) continue;
      const lang = inferCodeLanguage(block.querySelector('code'), block, rawCode);
      const maxRun = (rawCode.match(/`{3,}/g) || []).reduce((m, s) => Math.max(m, s.length), 2);
      const fence = '`'.repeat(Math.max(3, maxRun + 1));
      text = text
        ? `${text}\n\n${fence}${lang}\n${rawCode}\n${fence}`
        : `${fence}${lang}\n${rawCode}\n${fence}`;
    }

    return text;
  }

  function extractOpenCanvasOrArtifactCode(rootEl, priorProbes) {
    const found = [];
    const seenProbes = new Set(Array.isArray(priorProbes) ? priorProbes : []);

    function pushCode(lang, code, bypassPriorCheck = false) {
      const cleaned = (code || '').trim();
      if (cleaned.length < 25) return;
      const probe = cleaned.slice(0, 80);
      if (!bypassPriorCheck && seenProbes.has(probe)) return;
      seenProbes.add(probe);
      let resolvedLang = lang;
      const lower = cleaned.toLowerCase();
      if (!resolvedLang) {
        if (lower.includes('<!doctype html') || lower.includes('<html') || (lower.includes('<body') && lower.includes('</body>'))) {
          resolvedLang = 'html';
        } else if (lower.startsWith('<svg') && lower.includes('</svg>')) {
          resolvedLang = 'svg';
        }
      }
      found.push({ lang: resolvedLang, code: cleaned });
    }

    const canvasSelectors = [
      '[data-testid="canvas-editor"] .cm-content',
      'section [data-testid*="artifact"] pre code',
      '[data-testid*="artifact"] .cm-content',
      '[data-testid*="artifact"] .code-block__code',
      '[class*="artifact" i] pre code',
      '[class*="artifact" i] .cm-content',
      'immersive-editor .cm-content',
      'code-editor .cm-content',
    ];

    for (const sel of canvasSelectors) {
      const els = queryAllDeep(document, sel);
      if (els.length === 0) continue;
      const last = els[els.length - 1];
      const insideCurrentTurn = Boolean(rootEl && rootEl.contains(last));
      const code = readCodeElementText(last);
      if (code.includes('<') || code.includes('function') || code.includes('{')) {
        pushCode('', code, insideCurrentTurn);
      }
    }

    // Check rendered HTML/SVG artifact preview iframes (Claude Artifacts, Canvas, etc.)
    const iframes = queryAllDeep(document, 'iframe[srcdoc]');
    for (const frame of iframes) {
      if (frame.closest('nav, header, aside, footer')) continue;
      const rect = frame.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 80) continue;
      const insideCurrentTurn = Boolean(rootEl && rootEl.contains(frame));
      const srcdoc = (frame.getAttribute('srcdoc') || '').trim();
      if (srcdoc.length > 40 && srcdoc.includes('<')) {
        pushCode('', srcdoc, insideCurrentTurn);
      }
    }

    // Check standalone large SVG diagrams inside current response or newly opened artifact panels
    const svgScopes = [rootEl, ...queryAllDeep(document, '[data-testid*="artifact"], [class*="artifact" i]')].filter(Boolean);
    for (const scope of svgScopes) {
      const insideCurrentTurn = Boolean(rootEl && (scope === rootEl || rootEl.contains(scope)));
      for (const svg of queryAllDeep(scope, 'svg')) {
        if (svg.closest('button, [role="button"], nav, pre, code-block')) continue;
        const rect = svg.getBoundingClientRect();
        if (rect.width < 120 || rect.height < 120) continue;
        pushCode('svg', svg.outerHTML, insideCurrentTurn);
      }
    }

    return found;
  }

  function compressCanvasToDataUrl(canvas) {
    try {
      for (const q of [0.82, 0.62, 0.45]) {
        const webp = canvas.toDataURL('image/webp', q);
        if (webp && webp.startsWith('data:image/webp') && webp.length <= 360000) {
          return webp;
        }
      }
      for (const q of [0.8, 0.58]) {
        const jpeg = canvas.toDataURL('image/jpeg', q);
        if (jpeg && jpeg.startsWith('data:image/jpeg') && jpeg.length <= 360000) {
          return jpeg;
        }
      }
    } catch {
      // SecurityError when tainted by cross-origin image without CORS
    }
    return '';
  }

  function imgElementToDataUrl(img) {
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    if (w < 48 || h < 48) return '';
    for (const maxDim of [860, 600]) {
      const scale = Math.min(1, maxDim / Math.max(w, h));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      try {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const uri = compressCanvasToDataUrl(canvas);
        if (uri) return uri;
      } catch {
        return '';
      }
    }
    return '';
  }

  async function blobUrlToDataUrl(url, expectedPrefix = '', maxBytes = 2_500_000, forcedMime = '') {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(url, { credentials: 'include', signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return '';
      let blob = await res.blob();
      if (blob.size === 0 || blob.size > maxBytes) return '';
      if (expectedPrefix && blob.type && !blob.type.startsWith(expectedPrefix) && blob.type !== 'application/octet-stream') {
        return '';
      }
      if (forcedMime && (!blob.type || blob.type === 'application/octet-stream' || blob.type === 'text/html' || blob.type === 'image/svg+xml')) {
        blob = new Blob([blob], { type: forcedMime });
      }
      return await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => resolve('');
        reader.readAsDataURL(blob);
      });
    } catch {
      return '';
    }
  }

  async function blobUrlOrSameOriginImageToDataUrl(url) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(url, { credentials: 'include', signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return '';
      const blob = await res.blob();
      if (blob.size === 0 || blob.size > 6_000_000) return '';
      const isImageType =
        !blob.type ||
        blob.type.startsWith('image/') ||
        blob.type === 'application/octet-stream';
      if (!isImageType) return '';
      if (typeof createImageBitmap === 'function') {
        try {
          const bmp = await createImageBitmap(blob);
          for (const maxDim of [860, 600]) {
            const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bmp.width * scale));
            canvas.height = Math.max(1, Math.round(bmp.height * scale));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
              const uri = compressCanvasToDataUrl(canvas);
              if (uri) {
                bmp.close?.();
                return uri;
              }
            }
          }
          bmp.close?.();
        } catch {
          // Fall through to FileReader below if createImageBitmap fails (e.g. SVG)
        }
      }
      if (blob.size <= 360_000 && blob.type.startsWith('image/')) {
        return await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => resolve('');
          reader.readAsDataURL(blob);
        });
      }
    } catch {
      // Ignore fetch/decode failure
    }
    return '';
  }

  const UI_CHROME_IMAGE_REGEX =
    /\b(avatar|profile|logo|icon|favicon|emoji|spinner|loader|loading|brand|badge|sticker)\b/i;
  const PROVIDER_NAME_REGEX =
    /\b(meta\s*ai|chatgpt|openai|claude|anthropic|gemini|bard|perplexity|deepseek|grok|assistant)\b/i;
  const GENERATED_HINT_REGEX =
    /\b(generated|created|artwork|illustration|photo|image|imagine|render)\b/i;

  function isUiChromeImage(img) {
    if (
      img.closest(
        'nav, header, footer, [data-message-author-role="user"], user-query, bard-avatar, .model-thoughts, .ds-think-content, [class*="avatar" i], [class*="logo" i], [class*="icon" i], [class*="spinner" i], [class*="loader" i], [data-testid*="avatar" i], [data-testid*="logo" i]',
      )
    ) {
      return true;
    }

    const rect = img.getBoundingClientRect();
    const nw = img.naturalWidth || 0;
    const nh = img.naturalHeight || 0;
    const isLarge =
      (rect.width >= 110 && rect.height >= 110) ||
      (nw >= 140 && nh >= 140);

    // Allow large generated images wrapped in <button> / [role="button"] lightbox controls (Gemini, ChatGPT, Meta AI)
    if (img.closest('button, [role="button"]')) {
      if (!isLarge) return true;
    }

    const classAndId = `${img.className || ''} ${img.getAttribute('data-testid') || ''}`.toLowerCase();
    if (UI_CHROME_IMAGE_REGEX.test(classAndId) && !isLarge) return true;

    const altAndLabel = `${img.getAttribute('alt') || ''} ${img.getAttribute('aria-label') || ''}`.toLowerCase();

    if (UI_CHROME_IMAGE_REGEX.test(altAndLabel)) {
      if (!(isLarge && GENERATED_HINT_REGEX.test(altAndLabel)) && !isLarge) {
        return true;
      }
    }
    if (PROVIDER_NAME_REGEX.test(altAndLabel) && !isLarge && !GENERATED_HINT_REGEX.test(altAndLabel)) {
      return true;
    }

    const src = (img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src') || '').toLowerCase();
    if (!src) return true;
    if (
      /(\/logo|\/avatar|\/icon|\/spinner|\/loader|emoji|favicon|\.svg(?:$|\?))/i.test(src) &&
      !src.startsWith('data:image/')
    ) {
      return true;
    }

    if (rect.width < 96 || rect.height < 96) {
      if (nw >= 140 && nh >= 140 && /^(https?:\/\/|blob:|data:image\/)/i.test(src)) {
        return false;
      }
      if (!img.complete && rect.width === 0 && rect.height === 0 && /^(https?:\/\/|blob:|data:image\/)/i.test(src)) {
        return false;
      }
      return true;
    }
    return false;
  }

  function isContentImage(img) {
    if (isUiChromeImage(img)) return false;
    const rect = img.getBoundingClientRect();
    const nw = img.naturalWidth || 0;
    const nh = img.naturalHeight || 0;
    if ((rect.width < 96 || rect.height < 96) && !(nw >= 140 && nh >= 140)) {
      return false;
    }
    if (!img.complete) {
      const rawSrc = (img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src') || '').trim();
      return Boolean(rect.width >= 110 && rect.height >= 110 && /^(https?:\/\/|blob:|data:image\/)/i.test(rawSrc));
    }
    if (nw > 0 && nh > 0 && (nw < 100 || nh < 100)) return false;
    return true;
  }

  function cleanBracketLabel(raw, fallback) {
    const cleaned = (raw || '')
      .replace(/[\r\n[\]()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90);
    return cleaned || fallback;
  }

  async function extractResponseMediaAndFiles(rootEl, prov, cleanPromptNorm = '') {
    if (!rootEl) return { lines: [], hasPendingMedia: false };
    const lines = [];
    const seenSrc = new Set();

    const candidateScopes = [rootEl];
    if (prov === 'gemini') {
      const mr = rootEl.closest('model-response');
      if (mr && !candidateScopes.includes(mr)) candidateScopes.push(mr);
    }
    if (prov === 'deepseek') {
      const dm = rootEl.closest('.ds-message');
      if (dm && !candidateScopes.includes(dm)) candidateScopes.push(dm);
    }
    if (prov === 'chatgpt') {
      const turnArt = rootEl.closest('article[data-testid^="conversation-turn"], section[data-testid^="conversation-turn"]');
      if (turnArt && !turnArt.querySelector('[data-message-author-role="user"]') && !candidateScopes.includes(turnArt)) {
        candidateScopes.push(turnArt);
      }
    }
    if (rootEl.parentElement && rootEl.parentElement.tagName !== 'MAIN' && !candidateScopes.includes(rootEl.parentElement)) {
      const p1 = rootEl.parentElement;
      if (!p1.querySelector('form, textarea, [data-message-author-role="user"], user-query')) {
        candidateScopes.push(p1);
      }
    }
    if (
      prov === 'meta' &&
      rootEl.parentElement?.parentElement &&
      rootEl.parentElement.parentElement.tagName !== 'MAIN'
    ) {
      const p2 = rootEl.parentElement.parentElement;
      const hasPromptOrForm =
        p2.querySelector('form, textarea, [contenteditable="true"], [data-message-author-role="user"]') ||
        Array.from(p2.children).some((c) => {
          if (c.contains(rootEl)) return false;
          const txt = (c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim();
          return Boolean(cleanPromptNorm && txt === cleanPromptNorm);
        });
      if (!hasPromptOrForm) {
        candidateScopes.push(p2);
      }
    }

    // 1. Images
    const imgCandidates = [];
    for (const scope of candidateScopes) {
      const sel =
        scope === rootEl || prov === 'meta' || prov === 'gemini' || prov === 'chatgpt' || prov === 'claude'
          ? 'img'
          : 'generated-image img, single-image img, [data-testid*="image" i] img';
      for (const img of queryAllDeep(scope, sel)) {
        if (!imgCandidates.includes(img)) imgCandidates.push(img);
      }
    }

    // Briefly wait up to 1200ms if a content image is actively downloading
    let hasPendingMedia = false;
    const loadingContentImgs = imgCandidates.filter((img) => !isUiChromeImage(img) && !img.complete);
    if (loadingContentImgs.length > 0) {
      await Promise.race([
        Promise.all(
          loadingContentImgs.map(
            (img) =>
              new Promise((resolve) => {
                img.addEventListener('load', resolve, { once: true });
                img.addEventListener('error', resolve, { once: true });
              }),
          ),
        ),
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
      hasPendingMedia = loadingContentImgs.some((img) => !img.complete);
    }

    for (const img of imgCandidates) {
      if (lines.length >= 6) break;
      if (!isContentImage(img)) continue;
      const rawSrc = (img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src') || '').trim();
      if (!rawSrc || seenSrc.has(rawSrc)) continue;
      seenSrc.add(rawSrc);

      const cleanAlt = cleanBracketLabel(img.getAttribute('alt'), 'AI Generated Image');

      if (rawSrc.startsWith('data:image/')) {
        if (rawSrc.length <= 360000) {
          lines.push(`![${cleanAlt}](${rawSrc})`);
        } else {
          const shrunk = imgElementToDataUrl(img);
          if (shrunk) lines.push(`![${cleanAlt}](${shrunk})`);
        }
        continue;
      }

      let isSameOrigin = false;
      try {
        isSameOrigin = new URL(rawSrc, window.location.href).origin === window.location.origin;
      } catch {
        isSameOrigin = false;
      }

      if (rawSrc.startsWith('blob:') || isSameOrigin) {
        let dataUri = imgElementToDataUrl(img);
        if (!dataUri) {
          dataUri = await blobUrlOrSameOriginImageToDataUrl(rawSrc);
        }
        if (dataUri) {
          lines.push(`![${cleanAlt}](${dataUri})`);
          continue;
        }
      }

      if (/^https?:\/\//i.test(rawSrc)) {
        let inlineData = imgElementToDataUrl(img);
        if (!inlineData) {
          inlineData = await blobUrlOrSameOriginImageToDataUrl(rawSrc);
        }
        lines.push(`![${cleanAlt}](${inlineData || rawSrc})`);
      }
    }

    // Check large background-image containers if no <img> was found yet
    if (lines.length === 0) {
      for (const scope of candidateScopes) {
        for (const el of queryAllDeep(scope, '[style*="background-image"]')) {
          if (lines.length >= 4) break;
          if (el.closest('nav, header, footer, [data-message-author-role="user"], user-query, bard-avatar')) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width < 120 || rect.height < 120) continue;
          const bg = el.style?.backgroundImage || window.getComputedStyle(el).backgroundImage || '';
          const m = /url\(["']?(https?:\/\/[^"')]+|data:image\/[^"')]+)["']?\)/i.exec(bg);
          if (m && m[1] && !seenSrc.has(m[1])) {
            seenSrc.add(m[1]);
            lines.push(`![AI Generated Image](${m[1]})`);
          }
        }
      }
    }

    // 2. Generated <canvas> (skip small UI/logo/spinner canvases such as Meta AI's animated ring)
    for (const cvs of queryAllDeep(rootEl, 'canvas')) {
      if (lines.length >= 6) break;
      if (
        cvs.closest(
          'nav, header, footer, bard-avatar, .model-thoughts, [class*="avatar" i], [class*="logo" i], [class*="spinner" i], [class*="loader" i]',
        )
      ) {
        continue;
      }
      const cvsMeta = `${cvs.className || ''} ${cvs.getAttribute('aria-label') || ''} ${cvs.getAttribute('data-testid') || ''}`.toLowerCase();
      if (UI_CHROME_IMAGE_REGEX.test(cvsMeta) || PROVIDER_NAME_REGEX.test(cvsMeta)) continue;
      const rect = cvs.getBoundingClientRect();
      if (rect.width < 110 || rect.height < 110 || cvs.width < 110 || cvs.height < 110) {
        continue;
      }
      const dataUri = compressCanvasToDataUrl(cvs);
      if (dataUri) {
        lines.push(`![Generated Canvas](${dataUri})`);
      }
    }

    // 3. Videos (<video> and <video><source>)
    const videoNodes = [];
    for (const scope of candidateScopes) {
      for (const extra of queryAllDeep(scope, 'video')) {
        if (!videoNodes.includes(extra)) videoNodes.push(extra);
      }
    }
    for (const vid of videoNodes) {
      if (lines.length >= 8) break;
      if (vid.closest('nav, [data-message-author-role="user"], user-query')) continue;
      const sourceEl = vid.querySelector('source[src]');
      const rawSrc = (vid.currentSrc || vid.getAttribute('src') || sourceEl?.getAttribute('src') || '').trim();
      if (!rawSrc || seenSrc.has(rawSrc)) continue;
      seenSrc.add(rawSrc);

      const label = cleanBracketLabel(vid.getAttribute('aria-label') || vid.getAttribute('title'), 'AI Generated Video');
      let resolvedUrl = rawSrc;
      if (rawSrc.startsWith('blob:')) {
        const dataUri = await blobUrlToDataUrl(rawSrc, 'video/', 2_500_000);
        if (dataUri) resolvedUrl = dataUri;
      }
      if (/^(https?:\/\/|data:video\/)/i.test(resolvedUrl)) {
        lines.push(`::video[${label}](${resolvedUrl})`);
      }
    }

    // 4. Audio (<audio> and <audio><source>)
    for (const scope of candidateScopes) {
      for (const aud of queryAllDeep(scope, 'audio')) {
        if (lines.length >= 10) break;
        if (aud.closest('nav, [data-message-author-role="user"], user-query')) continue;
        const sourceEl = aud.querySelector('source[src]');
        const rawSrc = (aud.currentSrc || aud.getAttribute('src') || sourceEl?.getAttribute('src') || '').trim();
        if (!rawSrc || seenSrc.has(rawSrc)) continue;
        seenSrc.add(rawSrc);

        const label = cleanBracketLabel(aud.getAttribute('aria-label') || aud.getAttribute('title'), 'AI Audio Clip');
        let resolvedUrl = rawSrc;
        if (rawSrc.startsWith('blob:')) {
          const dataUri = await blobUrlToDataUrl(rawSrc, 'audio/', 2_500_000);
          if (dataUri) resolvedUrl = dataUri;
        }
        if (/^(https?:\/\/|data:audio\/)/i.test(resolvedUrl)) {
          lines.push(`::audio[${label}](${resolvedUrl})`);
        }
      }
    }

    // 5. Downloadable files & attachments across turn scopes
    const fileAnchors = [];
    for (const scope of candidateScopes) {
      for (const anchor of queryAllDeep(scope, 'a[href]')) {
        if (!fileAnchors.includes(anchor)) fileAnchors.push(anchor);
      }
    }
    for (const anchor of fileAnchors) {
      if (lines.length >= 12) break;
      if (anchor.closest('nav, [data-message-author-role="user"], user-query')) continue;
      if (!isDownloadableFileAnchor(anchor)) continue;
      const rawHref = (anchor.getAttribute('href') || '').trim();
      if (!rawHref || seenSrc.has(rawHref)) continue;
      seenSrc.add(rawHref);

      let absHref = rawHref;
      try {
        absHref = new URL(rawHref, window.location.href).toString();
      } catch {
        absHref = rawHref;
      }

      const rawFilename =
        anchor.getAttribute('download') ||
        (anchor.textContent || '').trim() ||
        absHref.split('/').pop()?.split('?')[0] ||
        'ai-file';
      const filename = cleanBracketLabel(rawFilename, 'ai-file');

      let resolvedHref = absHref;
      if (rawHref.startsWith('blob:') || absHref.startsWith(window.location.origin)) {
        const isHtmlOrSvgFile = /\.(html?|xhtml|svg)$/i.test(filename);
        const dataUri = await blobUrlToDataUrl(
          absHref,
          '',
          2_000_000,
          isHtmlOrSvgFile ? 'application/octet-stream' : '',
        );
        if (dataUri) resolvedHref = dataUri;
      }

      if (/^(https?:\/\/|data:)/i.test(resolvedHref)) {
        lines.push(`::file[${filename}](${resolvedHref})`);
      }
    }

    return { lines, hasPendingMedia };
  }

  function getResponseSelectors(prov) {
    switch (prov) {
      case 'chatgpt':
        return [
          '[data-message-author-role="assistant"]',
          '[data-message-author-role="assistant"] .markdown',
          '[data-turn="assistant"]',
          'article[data-testid^="conversation-turn"]',
          'section[data-testid^="conversation-turn"]',
          'main [class*="markdown" i]',
        ];
      case 'claude':
        return [
          '.font-claude-response',
          '[data-testid="chat-message-content"]',
          '.font-claude-message',
          '.standard-markdown',
        ];
      case 'meta':
        return [
          '[data-testid*="assistant" i]',
          '[data-message-author-role="assistant"]',
          'main [role="article"]',
          'main [class*="markdown" i]',
          'main div[dir="auto"]',
        ];
      case 'gemini':
        return [
          'model-response',
          'model-response message-content',
          'model-response .markdown',
        ];
      case 'perplexity':
        return ['.prose'];
      case 'deepseek':
        return [
          '.ds-message',
          '.ds-markdown',
        ];
      case 'grok':
        return [
          '.response-content-markdown',
          '.message-bubble .markdown',
          '.markdown',
        ];
      default:
        return [
          '[data-message-author-role="assistant"]',
          '.prose',
          '.markdown',
          'main article',
        ];
    }
  }

  function normalizeCompare(str) {
    return (str || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  function filterResponseNodes(sel, rawNodes, cleanPromptNorm = '') {
    return Array.from(rawNodes).filter((node) => {
      if (isNonMessageContainer(node)) return false;
      if (
        node.getAttribute('data-turn') === 'user' ||
        node.getAttribute('data-message-author-role') === 'user'
      ) {
        return false;
      }
      if (
        node.closest(
          '[data-message-author-role="user"], user-query, [data-turn="user"], .ds-think-content, .model-thoughts, [data-testid*="thought" i], [data-testid*="thinking" i], [data-testid*="reasoning" i]',
        )
      ) {
        return false;
      }
      if (
        sel.includes('conversation-turn') &&
        (node.querySelector('[data-message-author-role="user"]') ||
          node.getAttribute('data-turn') === 'user') &&
        !node.querySelector('[data-message-author-role="assistant"]')
      ) {
        return false;
      }
      const rawTxt = normalizeCompare(node.innerText || node.textContent || '');
      if (
        cleanPromptNorm &&
        !node.querySelector('pre, img, video, audio, canvas, a[download], generated-image') &&
        (rawTxt === cleanPromptNorm ||
          (sel === '.ds-message' &&
            cleanPromptNorm.length >= 4 &&
            rawTxt.startsWith(cleanPromptNorm) &&
            rawTxt.length <= cleanPromptNorm.length + 40))
      ) {
        return false;
      }
      return true;
    });
  }

  function expandTurnContainer(node, prov, cleanPromptNorm) {
    if (!node) return node;
    if (prov === 'gemini') {
      return node.closest('model-response') || node;
    }
    if (prov === 'chatgpt') {
      const turnArt = node.closest('article[data-testid^="conversation-turn"], section[data-testid^="conversation-turn"]');
      if (turnArt && !turnArt.querySelector('[data-message-author-role="user"]')) {
        return turnArt;
      }
      return node.closest('[data-message-author-role="assistant"]') || node;
    }
    if (prov === 'deepseek') {
      const dsMsg = node.closest('.ds-message');
      if (dsMsg) {
        const msgNorm = normalizeCompare(dsMsg.innerText || dsMsg.textContent || '');
        if (!cleanPromptNorm || msgNorm !== cleanPromptNorm) {
          return dsMsg;
        }
      }
      return node;
    }
    if (prov !== 'meta') return node;
    let cur = node;
    let best = node;
    for (let depth = 0; depth < 7; depth += 1) {
      const parent = cur.parentElement;
      if (!parent || parent.tagName === 'MAIN' || parent.tagName === 'BODY') break;
      if (
        parent.querySelector(
          'form, textarea, [contenteditable="true"], [data-message-author-role="user"], nav, header, footer',
        )
      ) {
        break;
      }
      const hasSeparatePromptBranch = Array.from(parent.children).some((child) => {
        if (child.contains(cur)) return false;
        const cTxt = normalizeCompare(child.innerText || child.textContent || '');
        if (!cTxt || !cleanPromptNorm) return false;
        return (
          cTxt === cleanPromptNorm ||
          (cleanPromptNorm.length >= 10 && cTxt.includes(cleanPromptNorm))
        );
      });
      if (hasSeparatePromptBranch) break;

      const curCopyCount = cur.querySelectorAll(
        'button[aria-label*="Copy" i], button[aria-label*="Like" i], button[aria-label*="Thumb" i]',
      ).length;
      const parentCopyCount = parent.querySelectorAll(
        'button[aria-label*="Copy" i], button[aria-label*="Like" i], button[aria-label*="Thumb" i]',
      ).length;
      if (curCopyCount >= 1 && parentCopyCount > curCopyCount + 1) {
        break;
      }

      const hasRichMedia = Array.from(
        parent.querySelectorAll('pre, img, video, audio, code-block, .cm-editor'),
      ).some((el) => {
        if (el.tagName !== 'IMG') return true;
        const r = el.getBoundingClientRect();
        return r.width >= 80 && r.height >= 80;
      });
      if (hasRichMedia) {
        best = parent;
      }
      cur = parent;
    }
    return best;
  }

  function computeNodeSignature(node, cleanPromptNorm) {
    if (!node) return '';
    const txt = normalizeCompare(node.innerText || node.textContent || '');
    if (
      cleanPromptNorm &&
      txt === cleanPromptNorm &&
      !node.querySelector('pre, img, video, audio, canvas, a[download]')
    ) {
      return '';
    }
    const mediaCount = node.querySelectorAll(
      'pre, code-block, .cm-editor, img, video, audio, canvas, a[download]',
    ).length;
    return `${txt.slice(0, 120)}::${txt.length}::${mediaCount}`;
  }

  function isStopGeneratingButtonVisible() {
    if (
      document.querySelector('[data-is-streaming="true"], .result-streaming') ||
      findVisible([
        'button[data-testid="stop-button"]',
        'button[aria-label="Stop generating" i]',
        'button[aria-label="Stop response" i]',
        'button[aria-label="Stop streaming" i]',
      ])
    ) {
      return true;
    }

    const strictStopRegex =
      /^(stop|cancel)(\s+(generating|streaming|responding|response|generation|request))?$/i;
    for (const btn of document.querySelectorAll('button, [role="button"]')) {
      if (btn.closest('nav, header, aside')) continue;
      const rect = btn.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const label = (
        btn.getAttribute('aria-label') ||
        btn.getAttribute('title') ||
        btn.getAttribute('mattooltip') ||
        btn.textContent ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim();
      if (
        label &&
        strictStopRegex.test(label) &&
        !/voice|audio|dictat|mic|record|desktop/i.test(label)
      ) {
        return true;
      }
      // Icon-only Stop button (square <rect> in composer area, or Gemini mat-icon stop)
      if (!label || /stop/i.test(label)) {
        const nearComposer = Boolean(
          btn.closest('form') ||
            rect.top > window.innerHeight * 0.55,
        );
        if (nearComposer) {
          const mat = btn.querySelector('mat-icon');
          const matName = (mat?.textContent || '').trim().toLowerCase();
          if (matName === 'stop' || matName === 'stop_circle') return true;
          const svgRect = btn.querySelector('svg rect');
          if (svgRect && btn.closest('form, [class*="composer" i], [class*="input" i], .ds-icon-button')) {
            const rBox = svgRect.getBoundingClientRect();
            if (rBox.width >= 6 && rBox.height >= 6 && Math.abs(rBox.width - rBox.height) <= 3) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  function hasCompletedActionBar(node) {
    if (!node) return false;
    const scope =
      node.closest('model-response, .ds-message, article[data-testid^="conversation-turn"], section[data-testid^="conversation-turn"]') ||
      (node.parentElement && node.parentElement.tagName !== 'MAIN' ? node.parentElement : node);
    const candidates = scope.querySelectorAll(
      'button[data-testid="copy-turn-action-button"], button[aria-label*="Copy" i], button[aria-label*="Good response" i], button[aria-label*="Like" i], button[aria-label*="Thumbs up" i], button[aria-label*="Regenerate" i]',
    );
    for (const btn of candidates) {
      // Ignore code block banner Copy buttons inside streaming responses
      if (btn.closest('pre, code, code-block, .md-code-block, .md-code-block-banner, .cm-editor, .ds-think-content, .model-thoughts')) {
        continue;
      }
      const rect = btn.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return true;
      }
    }
    return false;
  }

  const cleanPromptNorm = normalizeCompare(promptText);
  const selectors = getResponseSelectors(provider);
  let latest = { count: 0, sig: '', text: '' };
  let fallbackCandidate = null;
  let newestNode = null;
  let hasPendingMedia = false;

  for (const sel of selectors) {
    const nodes = filterResponseNodes(
      sel,
      document.querySelectorAll(sel),
      cleanPromptNorm,
    );
    if (nodes.length === 0) continue;

    // Inspect newest turn node; only break immediately if it actually holds text/media
    const candidateNode = expandTurnContainer(
      nodes[nodes.length - 1],
      provider,
      cleanPromptNorm,
    );
    const sig = computeNodeSignature(candidateNode, cleanPromptNorm);
    let txt = extractFormattedMessage(candidateNode);
    if (cleanPromptNorm && normalizeCompare(txt) === cleanPromptNorm) {
      txt = '';
    }
    const mediaOut = await extractResponseMediaAndFiles(
      candidateNode,
      provider,
      cleanPromptNorm,
    );
    if (mediaOut.hasPendingMedia) {
      hasPendingMedia = true;
    }
    if (mediaOut.lines.length > 0) {
      const mediaBlock = mediaOut.lines.join('\n\n');
      txt = txt ? `${txt}\n\n${mediaBlock}` : mediaBlock;
    }

    if (txt) {
      newestNode = candidateNode;
      latest = { count: nodes.length, sig, text: txt };
      break;
    }
    if (!fallbackCandidate) {
      fallbackCandidate = { node: candidateNode, count: nodes.length, sig };
    }
  }

  if (!latest.text && fallbackCandidate) {
    newestNode = fallbackCandidate.node;
    latest = { count: fallbackCandidate.count, sig: fallbackCandidate.sig, text: '' };
  }

  // Append newly opened Canvas / Artifact / iframe[srcdoc] / large SVG blocks
  const panelBlocks = extractOpenCanvasOrArtifactCode(newestNode, beforeArtifactProbes);
  for (const panelCode of panelBlocks) {
    if (!panelCode.code) continue;
    const probe = panelCode.code.slice(0, 60);
    if (latest.text.includes(probe)) continue;
    const fence = '```' + panelCode.lang + '\n' + panelCode.code + '\n```';
    latest.text = latest.text ? `${latest.text}\n\n${fence}` : fence;
  }

  const streaming = isStopGeneratingButtonVisible();

  let thinkingNodeVisible = Boolean(
    findVisible([
      '.model-thoughts',
      '.ds-think-content',
      '[data-testid*="thought" i]',
      '[data-testid*="thinking" i]',
      '[data-testid*="reasoning" i]',
      'image-loader',
      '[class*="image-loader" i]',
      '[data-testid*="image-loading" i]',
      '.lottie-animation',
      'main [role="progressbar"]',
      'main [aria-busy="true"]',
    ]),
  );

  if (!thinkingNodeVisible && provider === 'meta' && !latest.text) {
    const mainSample = (document.querySelector('main')?.innerText || '').slice(-400).toLowerCase();
    if (
      mainSample.includes('show thinking') ||
      mainSample.includes('thinking') ||
      mainSample.includes('generating')
    ) {
      thinkingNodeVisible = true;
    }
  }

  const isThinking = Boolean(
    !latest.text && (streaming || thinkingNodeVisible),
  );

  return {
    count: latest.count,
    sig: latest.sig,
    text: latest.text,
    streaming,
    isThinking,
    hasPendingMedia,
    hasActionBar: hasCompletedActionBar(newestNode),
  };
}

let activeJobsCount = 0;
let keepAliveInterval = null;
let focusQueue = Promise.resolve();
const cancelledRuns = new Set();

function markRunCancelled(runId) {
  if (!runId) return;
  cancelledRuns.add(runId);
  if (cancelledRuns.size > 100) {
    const first = cancelledRuns.values().next().value;
    if (first) cancelledRuns.delete(first);
  }
}

function enqueueFocus(task) {
  const next = focusQueue.then(task, task);
  focusQueue = next.catch(() => {});
  return next;
}

function retainServiceWorker() {
  activeJobsCount += 1;
  if (!keepAliveInterval) {
    keepAliveInterval = setInterval(() => {
      chrome.runtime.getPlatformInfo(() => {
        void chrome.runtime.lastError;
      });
    }, 15000);
  }
}

function releaseServiceWorker() {
  activeJobsCount = Math.max(0, activeJobsCount - 1);
  if (activeJobsCount === 0 && keepAliveInterval) {
    clearInterval(keepAliveInterval);
    keepAliveInterval = null;
  }
}

async function execSubmitScript(tabId, prompt, provider, attachments = []) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const mainRes = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: submitPromptInTabScript,
        args: [prompt, provider, attachments],
      });
      if (mainRes?.[0]?.result) {
        return mainRes[0].result;
      }
    } catch {
      // Tab may still be loading or mid-redirect; retry after waiting
    }

    if (attempt === 0) {
      await sleep(1400);
      await waitForTabComplete(tabId, 6000).catch(() => {});
    }
  }

  try {
    const isoRes = await chrome.scripting.executeScript({
      target: { tabId },
      func: submitPromptInTabScript,
      args: [prompt, provider, attachments],
    });
    if (isoRes?.[0]?.result) {
      return isoRes[0].result;
    }
  } catch {
    // Ignore
  }
  return null;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function detectImageMimeFromBytes(bytes, fallbackMime = 'image/png') {
  if (!bytes || bytes.length < 4) return '';
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return fallbackMime;
}

async function fetchImageAsCompactDataUrl(url) {
  async function tryFetchImage(credentialsMode) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url, { credentials: credentialsMode, signal: controller.signal });
      if (!res.ok) return null;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (
        contentType &&
        !contentType.startsWith('image/') &&
        !contentType.includes('octet-stream')
      ) {
        return null;
      }
      const blob = await res.blob();
      if (blob.size > 10_000_000) return null;
      return { blob, contentType };
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    let fetched = await tryFetchImage('include').catch(() => null);
    if (!fetched) {
      fetched = await tryFetchImage('omit').catch(() => null);
    }
    if (!fetched) return url;
    const { blob, contentType } = fetched;

    if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function') {
      try {
        const bmp = await createImageBitmap(blob);
        for (const [maxDim, quality] of [
          [860, 0.82],
          [680, 0.65],
          [520, 0.48],
        ]) {
          const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
          const canvas = new OffscreenCanvas(
            Math.max(1, Math.round(bmp.width * scale)),
            Math.max(1, Math.round(bmp.height * scale)),
          );
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
            const outBlob = await canvas.convertToBlob({ type: 'image/webp', quality });
            if (outBlob.size <= 270000) {
              bmp.close?.();
              const b64 = arrayBufferToBase64(await outBlob.arrayBuffer());
              return `data:image/webp;base64,${b64}`;
            }
          }
        }
        bmp.close?.();
      } catch {
        // Fallback to raw base64 check below
      }
    }

    if (blob.size <= 270000) {
      const buf = await blob.arrayBuffer();
      const head = new Uint8Array(buf.slice(0, 16));
      const cleanCt = contentType.split(';')[0].trim();
      const mime = cleanCt.startsWith('image/')
        ? cleanCt
        : detectImageMimeFromBytes(head, '');
      if (mime) {
        return `data:${mime};base64,${arrayBufferToBase64(buf)}`;
      }
    }
  } catch {
    // Keep original URL fallback if fetch/decode fails
  }
  return url;
}

async function execPollScript(tabId, prompt, provider, beforeArtifactProbes = []) {
  try {
    const mainRes = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: pollResponseInTabScript,
      args: [prompt || '', provider, beforeArtifactProbes],
    });
    if (mainRes?.[0]?.result) {
      return mainRes[0].result;
    }
  } catch {
    // Fallback to isolated world if MAIN world throws
  }
  const isoRes = await chrome.scripting.executeScript({
    target: { tabId },
    func: pollResponseInTabScript,
    args: [prompt || '', provider, beforeArtifactProbes],
  });
  return isoRes?.[0]?.result || null;
}

async function hydrateExternalImagesInText(markdownText) {
  if (!markdownText || !markdownText.includes('![')) return markdownText;
  const imgRegex = /!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;
  const matches = Array.from(markdownText.matchAll(imgRegex));
  if (matches.length === 0) return markdownText;

  let updated = markdownText;
  for (const m of matches.slice(0, 6)) {
    const fullMatch = m[0];
    const alt = m[1];
    const url = m[2];
    const resolved = await fetchImageAsCompactDataUrl(url);
    if (resolved && resolved !== url) {
      updated = updated.replace(fullMatch, () => `![${alt}](${resolved})`);
    }
  }
  return updated;
}

async function runPollOnlyChannel(channel, runId, prompt, emit) {
  const startedAt = Date.now();
  retainServiceWorker();

  const sendUpdate = (statusNote, answer = '', stage = 'streaming') => {
    emit({
      type: 'PROMPTBRIDGE_CHANNEL_UPDATE',
      runId,
      result: {
        channelId: channel.id,
        channelName: channel.name,
        url: channel.url,
        provider: channel.provider,
        mode: 'browser-bridge',
        status: 'streaming',
        stage,
        statusNote,
        answer,
        latencyMs: Date.now() - startedAt,
      },
    });
  };

  try {
    const { tabId } = await findOrCreateTabForUrl(channel.url, () => {});
    let lastText = '';
    let stableTicks = 0;
    let emptyTicks = 0;
    const maxWaitMs = 35000;

    while (Date.now() - startedAt < maxWaitMs) {
      if (cancelledRuns.has(runId)) return;

      const pollRes = await execPollScript(tabId, prompt || '', channel.provider, []).catch(
        () => null,
      );

      if (pollRes?.text) {
        emptyTicks = 0;
        if (pollRes.text === lastText) {
          stableTicks += 1;
        } else {
          lastText = pollRes.text;
          stableTicks = 0;
          sendUpdate(
            pollRes.streaming
              ? `Reading live reply from ${channel.name} (still generating)...`
              : `Confirming ${channel.name} finished replying...`,
            lastText,
            'streaming',
          );
        }

        if (
          !pollRes.streaming &&
          !pollRes.isThinking &&
          !pollRes.hasPendingMedia &&
          stableTicks >= (pollRes.hasActionBar ? 1 : 2)
        ) {
          const hydratedText = await hydrateExternalImagesInText(lastText);
          emit({
            type: 'PROMPTBRIDGE_CHANNEL_DONE',
            runId,
            result: {
              channelId: channel.id,
              channelName: channel.name,
              url: channel.url,
              provider: channel.provider,
              mode: 'browser-bridge',
              status: 'success',
              stage: 'confirmed',
              statusNote: 'Reply confirmed',
              answer: hydratedText,
              latencyMs: Date.now() - startedAt,
            },
          });
          return;
        }
      } else if (pollRes?.isThinking) {
        emptyTicks = 0;
        sendUpdate(
          `${channel.name} is thinking — waiting for final answer...`,
          '',
          'thinking',
        );
      } else {
        emptyTicks += 1;
        if (emptyTicks >= 4) {
          break;
        }
      }

      await sleep(850);
    }

    if (lastText) {
      const hydratedText = await hydrateExternalImagesInText(lastText);
      emit({
        type: 'PROMPTBRIDGE_CHANNEL_DONE',
        runId,
        result: {
          channelId: channel.id,
          channelName: channel.name,
          url: channel.url,
          provider: channel.provider,
          mode: 'browser-bridge',
          status: 'success',
          stage: 'confirmed',
          statusNote: 'Reply confirmed',
          answer: hydratedText,
          latencyMs: Date.now() - startedAt,
        },
      });
    } else {
      emit({
        type: 'PROMPTBRIDGE_CHANNEL_DONE',
        runId,
        result: {
          channelId: channel.id,
          channelName: channel.name,
          url: channel.url,
          provider: channel.provider,
          mode: 'browser-bridge',
          status: 'error',
          stage: 'error',
          answer: '',
          errorMessage: `No reply found yet on ${channel.name} tab. Open ${channel.name} tab to check if it finished generating.`,
          latencyMs: Date.now() - startedAt,
        },
      });
    }
  } catch (err) {
    emit({
      type: 'PROMPTBRIDGE_CHANNEL_DONE',
      runId,
      result: {
        channelId: channel.id,
        channelName: channel.name,
        url: channel.url,
        provider: channel.provider,
        mode: 'browser-bridge',
        status: 'error',
        stage: 'error',
        answer: '',
        errorMessage:
          err instanceof Error
            ? err.message
            : `Could not read ${channel.name} tab.`,
        latencyMs: Date.now() - startedAt,
      },
    });
  } finally {
    releaseServiceWorker();
  }
}

async function runSingleChannel(channel, runId, prompt, sourceTabId, emit, attachments = []) {
  const startedAt = Date.now();
  retainServiceWorker();

  const sendUpdate = (statusNote, answer = '', stage = 'streaming') => {
    if (cancelledRuns.has(runId)) return;
    emit({
      type: 'PROMPTBRIDGE_CHANNEL_UPDATE',
      runId,
      result: {
        channelId: channel.id,
        channelName: channel.name,
        url: channel.url,
        provider: channel.provider,
        mode: 'browser-bridge',
        status: 'streaming',
        stage,
        statusNote,
        answer,
        latencyMs: Date.now() - startedAt,
      },
    });
  };

  const sendError = (errorMessage) => {
    if (cancelledRuns.has(runId)) return;
    emit({
      type: 'PROMPTBRIDGE_CHANNEL_DONE',
      runId,
      result: {
        channelId: channel.id,
        channelName: channel.name,
        url: channel.url,
        provider: channel.provider,
        mode: 'browser-bridge',
        status: 'error',
        stage: 'error',
        answer: '',
        errorMessage,
        latencyMs: Date.now() - startedAt,
      },
    });
  };

  const sendSuccess = (answer) => {
    if (cancelledRuns.has(runId)) return;
    emit({
      type: 'PROMPTBRIDGE_CHANNEL_DONE',
      runId,
      result: {
        channelId: channel.id,
        channelName: channel.name,
        url: channel.url,
        provider: channel.provider,
        mode: 'browser-bridge',
        status: 'success',
        stage: 'confirmed',
        statusNote: 'Reply confirmed',
        answer,
        latencyMs: Date.now() - startedAt,
      },
    });
  };

  try {
    if (cancelledRuns.has(runId)) return;
    sendUpdate('Finding or opening browser tab...', '', 'queued');
    const { tabId } = await findOrCreateTabForUrl(channel.url, (msg) =>
      sendUpdate(msg, '', 'queued'),
    );
    if (cancelledRuns.has(runId)) return;

    const statusLabel =
      attachments.length > 0
        ? `Attaching files & typing prompt into ${channel.name}...`
        : `Typing prompt into ${channel.name}...`;
    sendUpdate(statusLabel, '', 'queued');
    let submitRes = await execSubmitScript(tabId, prompt, channel.provider, attachments);

    if (submitRes && !submitRes.ok && submitRes.needsFocus && !cancelledRuns.has(runId)) {
      submitRes = await enqueueFocus(async () => {
        if (cancelledRuns.has(runId)) return { ok: false, error: 'Cancelled' };
        sendUpdate(`Focusing ${channel.name} tab briefly to submit prompt...`, '', 'queued');
        await chrome.tabs.update(tabId, { active: true });
        await sleep(500);
        const focusedRes = await execSubmitScript(tabId, prompt, channel.provider, attachments);
        await chrome.tabs.update(sourceTabId, { active: true }).catch(() => {});
        return focusedRes;
      });
    }

    if (cancelledRuns.has(runId)) return;

    if (!submitRes || !submitRes.ok) {
      sendError(
        (submitRes && submitRes.error) ||
          `Could not submit prompt on ${channel.name}. Make sure you are signed in.`,
      );
      return;
    }

    sendUpdate(`Prompt sent to ${channel.name} — waiting for reply...`, '', 'streaming');

    const pollStarted = Date.now();
    const maxIdleWaitMs = 45000;
    const maxTotalWaitMs = 120000;
    let lastText = '';
    let stableTicks = 0;
    let sawThinking = false;
    let lastStatusStage = '';
    let lastScriptError = '';

    while (Date.now() - pollStarted < maxTotalWaitMs) {
      if (cancelledRuns.has(runId)) return;
      await sleep(850);
      if (cancelledRuns.has(runId)) return;

      let pollRes = null;
      try {
        pollRes = await execPollScript(
          tabId,
          prompt,
          channel.provider,
          submitRes.beforeArtifactProbes || [],
        );
        lastScriptError = '';
      } catch (execErr) {
        lastScriptError = execErr instanceof Error ? execErr.message : 'Tab script error';
      }

      if (!pollRes) {
        if (!lastText && !sawThinking && Date.now() - pollStarted > maxIdleWaitMs) {
          break;
        }
        continue;
      }

      const sameOldReply = Boolean(
        pollRes.text &&
          submitRes.beforeText &&
          pollRes.text.trim() === submitRes.beforeText.trim() &&
          pollRes.count <= submitRes.beforeCount,
      );

      const hasTurnChanged =
        pollRes.count > submitRes.beforeCount ||
        (pollRes.sig && pollRes.sig !== submitRes.beforeSig);

      if (pollRes.isThinking && !pollRes.text) {
        sawThinking = true;
        if (lastStatusStage !== 'thinking') {
          lastStatusStage = 'thinking';
          sendUpdate(`${channel.name} is thinking — waiting for final answer...`, '', 'thinking');
        }
        continue;
      }

      const isNewTurn = Boolean(pollRes.text && hasTurnChanged && !sameOldReply);

      if (isNewTurn) {
        if (pollRes.text === lastText) {
          stableTicks += 1;
          if (!pollRes.streaming && !pollRes.isThinking && !pollRes.hasPendingMedia && lastStatusStage !== 'confirming') {
            lastStatusStage = 'confirming';
            sendUpdate(`Confirming ${channel.name} finished replying...`, lastText, 'streaming');
          }
        } else {
          lastText = pollRes.text;
          stableTicks = 0;
          lastStatusStage = 'streaming';
          sendUpdate(`Receiving reply from ${channel.name}...`, lastText, 'streaming');
        }

        const readyToConfirm =
          !pollRes.streaming &&
          !pollRes.isThinking &&
          !pollRes.hasPendingMedia &&
          stableTicks >= (pollRes.hasActionBar ? 1 : 2);
        if (readyToConfirm || (!pollRes.hasPendingMedia && stableTicks >= 16)) {
          const finalText = await hydrateExternalImagesInText(lastText);
          sendSuccess(finalText);
          return;
        }
      } else if (pollRes.streaming || pollRes.isThinking) {
        sawThinking = true;
        if (lastStatusStage !== 'thinking') {
          lastStatusStage = 'thinking';
          sendUpdate(`${channel.name} is generating reply...`, '', 'thinking');
        }
      } else if (!lastText && !sawThinking && Date.now() - pollStarted > maxIdleWaitMs) {
        break;
      }
    }

    if (cancelledRuns.has(runId)) return;

    if (lastText) {
      const finalText = await hydrateExternalImagesInText(lastText);
      sendSuccess(finalText);
    } else {
      sendError(
        lastScriptError
          ? `Could not read ${channel.name} reply (${lastScriptError}). Click Check Reply or Retry Send.`
          : `Timed out waiting for ${channel.name} to answer. Open the ${channel.name} tab to check if sign-in or captcha is required, or click Check Reply.`,
      );
    }
  } catch (err) {
    sendError(
      err instanceof Error
        ? err.message
        : `Browser automation failed for ${channel.name}.`,
    );
  } finally {
    releaseServiceWorker();
  }
}

function handleMessage(msg, sourceTabId, emit) {
  if (!msg || typeof msg !== 'object') return;
  const { runId, prompt, channels } = msg;
  const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];

  if (msg.type === 'CANCEL_RUN') {
    markRunCancelled(runId);
    return;
  }

  if (!sourceTabId || !Array.isArray(channels)) {
    emit({
      type: 'PROMPTBRIDGE_DISPATCH_ERROR',
      runId,
      error: 'Invalid dispatch request.',
    });
    return;
  }

  if (msg.type === 'POLL_LATEST_REPLY') {
    for (const channel of channels) {
      void runPollOnlyChannel(channel, runId, prompt, emit);
    }
    return;
  }

  if (msg.type === 'DISPATCH_PROMPT') {
    for (const channel of channels) {
      void runSingleChannel(channel, runId, prompt || '', sourceTabId, emit, attachments);
    }
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'promptbridge') return;
  let disconnected = false;
  const sourceTabId = port.sender?.tab?.id;
  const sourceFrameId = port.sender?.frameId;

  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    disconnected = true;
  });

  const emit = (payload) => {
    if (!disconnected) {
      try {
        port.postMessage(payload);
        return;
      } catch {
        disconnected = true;
      }
    }
    if (sourceTabId) {
      const cb = () => {
        void chrome.runtime.lastError;
      };
      if (typeof sourceFrameId === 'number') {
        chrome.tabs.sendMessage(sourceTabId, payload, { frameId: sourceFrameId }, cb);
      } else {
        chrome.tabs.sendMessage(sourceTabId, payload, cb);
      }
    }
  };

  port.onMessage.addListener((msg) => {
    if (
      !msg ||
      (msg.type !== 'DISPATCH_PROMPT' &&
        msg.type !== 'POLL_LATEST_REPLY' &&
        msg.type !== 'CANCEL_RUN')
    ) {
      return;
    }
    handleMessage(msg, sourceTabId, emit);
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (
    !msg ||
    (msg.type !== 'DISPATCH_PROMPT' &&
      msg.type !== 'POLL_LATEST_REPLY' &&
      msg.type !== 'CANCEL_RUN')
  ) {
    return false;
  }
  const sourceTabId = sender.tab?.id;
  const sourceFrameId = sender.frameId;

  const emit = (payload) => {
    if (!sourceTabId) return;
    const cb = () => {
      void chrome.runtime.lastError;
    };
    if (typeof sourceFrameId === 'number') {
      chrome.tabs.sendMessage(sourceTabId, payload, { frameId: sourceFrameId }, cb);
    } else {
      chrome.tabs.sendMessage(sourceTabId, payload, cb);
    }
  };

  sendResponse({ started: true });
  handleMessage(msg, sourceTabId, emit);
  return false;
});
