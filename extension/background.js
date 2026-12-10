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
async function submitPromptInTabScript(promptText, provider) {
  function normalizeCompare(str) {
    return (str || '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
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
          '[data-message-author-role="assistant"] .markdown',
          '[data-message-author-role="assistant"]',
          '[data-turn="assistant"] .markdown',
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
          'model-response message-content',
          'model-response .markdown',
          'model-response',
        ];
      case 'perplexity':
        return ['.prose'];
      case 'deepseek':
        return ['.ds-markdown'];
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

  function filterResponseNodes(sel, rawNodes) {
    return Array.from(rawNodes).filter((node) => {
      if (isNonMessageContainer(node)) return false;
      if (
        node.getAttribute('data-turn') === 'user' ||
        node.getAttribute('data-message-author-role') === 'user'
      ) {
        return false;
      }
      if (node.closest('[data-message-author-role="user"], user-query, [data-turn="user"]')) {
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
      return true;
    });
  }

  function expandMetaTurnContainer(node, sel, cleanPrompt) {
    if (sel !== 'main div[dir="auto"]') return node;
    let cur = node;
    for (let depth = 0; depth < 3; depth += 1) {
      const parent = cur.parentElement;
      if (!parent || parent.tagName === 'MAIN' || parent.tagName === 'BODY') break;
      if (parent.querySelector('form, textarea, [contenteditable="true"], [data-message-author-role="user"]')) {
        break;
      }
      const directChildMatchesPrompt = Array.from(parent.children).some(
        (child) => (child.innerText || child.textContent || '').trim() === cleanPrompt,
      );
      if (directChildMatchesPrompt) break;
      const hasRichChild = Boolean(parent.querySelector('pre, img, video, audio, code-block, .cm-editor'));
      if (hasRichChild) {
        cur = parent;
        break;
      }
      cur = parent;
    }
    return cur;
  }

  function computeNodeSignature(node, cleanPrompt) {
    if (!node) return '';
    const txt = (node.innerText || node.textContent || '').trim();
    if (txt === cleanPrompt && !node.querySelector('pre, img, video, audio, canvas, a[download]')) {
      return '';
    }
    const mediaCount = node.querySelectorAll('pre, code-block, .cm-editor, img, video, audio, canvas, a[download]').length;
    return `${txt.slice(0, 120)}::${txt.length}::${mediaCount}`;
  }

  function getTurnIdentitySnapshot(prov, sentPrompt) {
    const cleanPrompt = sentPrompt.trim();
    const selectors = getResponseSelectors(prov);
    let firstEmptyFallback = null;
    for (const sel of selectors) {
      const nodes = filterResponseNodes(sel, document.querySelectorAll(sel));
      if (nodes.length === 0) continue;
      const last = expandMetaTurnContainer(nodes[nodes.length - 1], sel, cleanPrompt);
      const sig = computeNodeSignature(last, cleanPrompt);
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

  async function setInputValue(el, text) {
    const targetNorm = normalizeCompare(text);
    if (normalizeCompare(getBoxText(el)) === targetNorm) {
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
      await new Promise((r) => setTimeout(r, 60));
      return {
        typed: normalizeCompare(getBoxText(el)) === targetNorm,
        needsFocus: false,
      };
    }

    // Strategy 1: Paste event (works cleanly with ProseMirror/Lexical/React)
    if (normalizeCompare(getBoxText(el)).length > 0) {
      clearContentEditable(el);
      await new Promise((r) => setTimeout(r, 30));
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

    await new Promise((r) => setTimeout(r, 110));
    if (normalizeCompare(getBoxText(el)) === targetNorm) {
      return { typed: true, needsFocus: false };
    }

    // Strategy 2: execCommand insertText (only if Strategy 1 did not populate text)
    if (normalizeCompare(getBoxText(el)).length > 0) {
      clearContentEditable(el);
      await new Promise((r) => setTimeout(r, 30));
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

    await new Promise((r) => setTimeout(r, 110));
    if (normalizeCompare(getBoxText(el)) === targetNorm) {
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

    await new Promise((r) => setTimeout(r, 90));
    const finalNorm = normalizeCompare(getBoxText(el));
    return {
      typed: finalNorm === targetNorm || finalNorm.includes(targetNorm),
      needsFocus: false,
    };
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

  const typeResult = await setInputValue(inputEl, promptText);
  if (!typeResult.typed) {
    return {
      ok: false,
      needsFocus: typeResult.needsFocus || !document.hasFocus(),
      error: 'Could not type into prompt box while tab was in background.',
    };
  }

  const sendSelectors = [
    'button#composer-submit-button:not([disabled]):not([aria-disabled="true"])',
    'button[data-testid="send-button"]:not([disabled]):not([aria-disabled="true"])',
    'button.send-button:not([disabled]):not([aria-disabled="true"])',
    'button[aria-label*="Send" i]:not([disabled]):not([aria-disabled="true"])',
    '[role="button"][aria-label*="Send" i]:not([disabled]):not([aria-disabled="true"])',
    'button[mattooltip*="Send" i]:not([disabled]):not([aria-disabled="true"])',
    'button[aria-label*="Submit" i]:not([disabled]):not([aria-disabled="true"])',
    'button[aria-label*="Ask" i]:not([disabled]):not([aria-disabled="true"])',
    'button[type="submit"]:not([disabled]):not([aria-disabled="true"])',
  ];

  let submitted = false;
  for (const delay of [200, 300, 450]) {
    await new Promise((r) => setTimeout(r, delay));
    const formScope = inputEl.closest('form');
    const sendBtn =
      (formScope && findVisible(sendSelectors, formScope)) ||
      findVisible(sendSelectors);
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

  await new Promise((r) => setTimeout(r, 650));
  const targetNorm = normalizeCompare(promptText);
  const remainingNorm = normalizeCompare(getBoxText(inputEl));
  const after = getTurnIdentitySnapshot(provider, promptText);
  const stopVisible = Boolean(
    findVisible([
      'button[data-testid="stop-button"]',
      'button[aria-label*="Stop" i]',
      '.result-streaming',
      '[data-is-streaming="true"]',
    ]),
  );

  if (
    remainingNorm.includes(targetNorm) &&
    !stopVisible &&
    after.count <= before.count &&
    after.sig === before.sig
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
    const txt = (rawCode || codeEl?.textContent || preEl?.textContent || '').trim().toLowerCase();
    if (txt.includes('<!doctype html') || txt.includes('<html') || (txt.includes('<body') && txt.includes('</body>'))) {
      return 'html';
    }
    if (txt.startsWith('<svg') && txt.includes('</svg>')) {
      return 'svg';
    }
    return '';
  }

  function readCodeElementText(preOrEditor) {
    const cmLines = preOrEditor.querySelectorAll('.cm-line');
    if (cmLines.length > 0) {
      return Array.from(cmLines)
        .map((line) => line.textContent || '')
        .join('\n')
        .replace(/^\n+|\n+$/g, '');
    }
    const codeEl = preOrEditor.querySelector('code');
    const source = codeEl || preOrEditor;
    const clone = source.cloneNode(true);
    for (const junk of clone.querySelectorAll('button, [role="button"], .sr-only')) {
      junk.remove();
    }
    return (clone.textContent || '').replace(/^\n+|\n+$/g, '');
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

  function isJunkUiNode(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript') return true;
    if (tag === 'bard-avatar' || tag === 'mat-icon') return true;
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
      return true;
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
      return `\n\n\`\`\`${lang}\n${rawCode}\n\`\`\`\n\n`;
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

  function extractFallbackVisibleText(rootEl) {
    try {
      const clone = rootEl.cloneNode(true);
      for (const junk of clone.querySelectorAll(
        'script, style, noscript, button, [role="button"], nav, header, footer, bard-avatar, mat-icon, .sr-only, .cdk-visually-hidden, .visually-hidden, .response-container-header, .model-thoughts, .ds-think-content, [data-testid*="thought" i], [data-testid*="thinking" i], [data-testid*="reasoning" i], [data-message-author-role="user"], user-query',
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

    let text = serializeNodeToMarkdown(rootEl)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (!text) {
      text = extractFallbackVisibleText(rootEl);
    }

    // Capture code blocks inside open Shadow DOMs (e.g. Gemini <code-block>) missed by childNodes walk
    const deepBlocks = queryAllDeep(rootEl, 'pre, code-block, .cm-editor');
    for (const block of deepBlocks) {
      if (block.closest('[data-message-author-role="user"], user-query')) continue;
      const rawCode = readCodeElementText(block);
      if (rawCode.length < 12) continue;
      const probe = rawCode.slice(0, 64);
      if (text.includes(probe)) continue;
      const lang = inferCodeLanguage(block.querySelector('code'), block, rawCode);
      text = text
        ? `${text}\n\n\`\`\`${lang}\n${rawCode}\n\`\`\``
        : `\`\`\`${lang}\n${rawCode}\n\`\`\``;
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

  async function blobUrlToDataUrl(url, expectedPrefix = '', maxBytes = 2_500_000) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(url, { credentials: 'include', signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return '';
      const blob = await res.blob();
      if (blob.size === 0 || blob.size > maxBytes) return '';
      if (expectedPrefix && blob.type && !blob.type.startsWith(expectedPrefix)) {
        return '';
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
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(url, { credentials: 'include', signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return '';
      const blob = await res.blob();
      if (!blob.type.startsWith('image/') || blob.size > 5_000_000) return '';
      if (typeof createImageBitmap === 'function') {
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
      }
    } catch {
      // Ignore fetch/decode failure
    }
    return '';
  }

  const BRAND_OR_UI_IMAGE_REGEX =
    /\b(avatar|profile|logo|icon|favicon|emoji|spinner|loader|loading|brand|badge|sticker|meta\s*ai|chatgpt|openai|claude|anthropic|gemini|bard|perplexity|deepseek|grok|assistant)\b/i;

  function isContentImage(img) {
    if (
      img.closest(
        'button, [role="button"], nav, header, footer, [data-message-author-role="user"], user-query, bard-avatar, .model-thoughts, [class*="avatar" i], [class*="logo" i], [class*="icon" i], [class*="spinner" i], [class*="loader" i], [data-testid*="avatar" i], [data-testid*="logo" i]',
      )
    ) {
      return false;
    }
    const metaStr = [
      img.className || '',
      img.getAttribute('alt') || '',
      img.getAttribute('aria-label') || '',
      img.getAttribute('data-testid') || '',
    ]
      .join(' ')
      .toLowerCase();
    if (BRAND_OR_UI_IMAGE_REGEX.test(metaStr)) return false;

    const src = (img.currentSrc || img.getAttribute('src') || '').toLowerCase();
    if (!src) return false;
    if (
      /(\/logo|\/avatar|\/icon|\/spinner|\/loader|emoji|favicon|\.svg(?:$|\?))/i.test(src) &&
      !src.startsWith('data:image/')
    ) {
      return false;
    }

    const rect = img.getBoundingClientRect();
    const nw = img.naturalWidth || 0;
    const nh = img.naturalHeight || 0;
    if (!img.complete) return false;
    if (rect.width < 96 || rect.height < 96) return false;
    if (nw > 0 && nh > 0 && (nw < 110 || nh < 110)) return false;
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

  async function extractResponseMediaAndFiles(rootEl) {
    if (!rootEl) return [];
    const lines = [];
    const seenSrc = new Set();

    // 1. Images
    const imgCandidates = [...queryAllDeep(rootEl, 'img')];
    if (rootEl.parentElement && rootEl.parentElement.tagName !== 'MAIN') {
      for (const extra of queryAllDeep(
        rootEl.parentElement,
        'generated-image img, single-image img, [data-testid*="image" i] img',
      )) {
        if (!imgCandidates.includes(extra)) imgCandidates.push(extra);
      }
    }

    for (const img of imgCandidates) {
      if (lines.length >= 6) break;
      if (!isContentImage(img)) continue;
      const rawSrc = (img.currentSrc || img.getAttribute('src') || '').trim();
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
        const inlineData = imgElementToDataUrl(img);
        lines.push(`![${cleanAlt}](${inlineData || rawSrc})`);
      }
    }

    // 2. Generated <canvas> (skip small UI/logo/spinner canvases such as Meta AI's animated ring)
    for (const cvs of queryAllDeep(rootEl, 'canvas')) {
      if (lines.length >= 6) break;
      if (
        cvs.closest(
          'button, [role="button"], nav, header, footer, bard-avatar, .model-thoughts, [class*="avatar" i], [class*="logo" i], [class*="spinner" i], [class*="loader" i]',
        )
      ) {
        continue;
      }
      const cvsMeta = `${cvs.className || ''} ${cvs.getAttribute('aria-label') || ''} ${cvs.getAttribute('data-testid') || ''}`.toLowerCase();
      if (BRAND_OR_UI_IMAGE_REGEX.test(cvsMeta)) continue;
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
    const videoNodes = [...queryAllDeep(rootEl, 'video')];
    if (rootEl.parentElement && rootEl.parentElement.tagName !== 'MAIN') {
      for (const extra of queryAllDeep(rootEl.parentElement, 'video')) {
        if (!videoNodes.includes(extra)) videoNodes.push(extra);
      }
    }
    for (const vid of videoNodes) {
      if (lines.length >= 8) break;
      if (vid.closest('nav, button, [data-message-author-role="user"], user-query')) continue;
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
    for (const aud of queryAllDeep(rootEl, 'audio')) {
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

    // 5. Downloadable files & attachments
    const fileAnchors = [...queryAllDeep(rootEl, 'a[href]')];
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
        const dataUri = await blobUrlToDataUrl(absHref, '', 2_000_000);
        if (dataUri) resolvedHref = dataUri;
      }

      if (/^(https?:\/\/|data:)/i.test(resolvedHref)) {
        lines.push(`::file[${filename}](${resolvedHref})`);
      }
    }

    return lines;
  }

  function getResponseSelectors(prov) {
    switch (prov) {
      case 'chatgpt':
        return [
          '[data-message-author-role="assistant"] .markdown',
          '[data-message-author-role="assistant"]',
          '[data-turn="assistant"] .markdown',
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
          'model-response message-content',
          'model-response .markdown',
          'model-response',
        ];
      case 'perplexity':
        return ['.prose'];
      case 'deepseek':
        return ['.ds-markdown'];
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

  function filterResponseNodes(sel, rawNodes) {
    return Array.from(rawNodes).filter((node) => {
      if (isNonMessageContainer(node)) return false;
      if (
        node.getAttribute('data-turn') === 'user' ||
        node.getAttribute('data-message-author-role') === 'user'
      ) {
        return false;
      }
      if (node.closest('[data-message-author-role="user"], user-query, [data-turn="user"]')) {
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
      return true;
    });
  }

  function expandMetaTurnContainer(node, sel, cleanPrompt) {
    if (sel !== 'main div[dir="auto"]') return node;
    let cur = node;
    for (let depth = 0; depth < 3; depth += 1) {
      const parent = cur.parentElement;
      if (!parent || parent.tagName === 'MAIN' || parent.tagName === 'BODY') break;
      if (parent.querySelector('form, textarea, [contenteditable="true"], [data-message-author-role="user"]')) {
        break;
      }
      const directChildMatchesPrompt = Array.from(parent.children).some(
        (child) => (child.innerText || child.textContent || '').trim() === cleanPrompt,
      );
      if (directChildMatchesPrompt) break;
      const hasRichChild = Boolean(parent.querySelector('pre, img, video, audio, code-block, .cm-editor'));
      if (hasRichChild) {
        cur = parent;
        break;
      }
      cur = parent;
    }
    return cur;
  }

  function computeNodeSignature(node, cleanPrompt) {
    if (!node) return '';
    const txt = (node.innerText || node.textContent || '').trim();
    if (txt === cleanPrompt && !node.querySelector('pre, img, video, audio, canvas, a[download]')) {
      return '';
    }
    const mediaCount = node.querySelectorAll('pre, code-block, .cm-editor, img, video, audio, canvas, a[download]').length;
    return `${txt.slice(0, 120)}::${txt.length}::${mediaCount}`;
  }

  const cleanPrompt = promptText.trim();
  const selectors = getResponseSelectors(provider);
  let latest = { count: 0, sig: '', text: '' };
  let fallbackCandidate = null;
  let newestNode = null;

  for (const sel of selectors) {
    const nodes = filterResponseNodes(sel, document.querySelectorAll(sel));
    if (nodes.length === 0) continue;

    // Inspect newest turn node; only break immediately if it actually holds text/media
    const candidateNode = expandMetaTurnContainer(nodes[nodes.length - 1], sel, cleanPrompt);
    const sig = computeNodeSignature(candidateNode, cleanPrompt);
    let txt = extractFormattedMessage(candidateNode);
    if (txt === cleanPrompt) {
      txt = '';
    }
    const mediaLines = await extractResponseMediaAndFiles(candidateNode);
    if (mediaLines.length > 0) {
      const mediaBlock = mediaLines.join('\n\n');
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

  const streaming = Boolean(
    document.querySelector('[data-is-streaming="true"], .result-streaming') ||
      findVisible([
        'button[data-testid="stop-button"]',
        'button[aria-label*="Stop" i]',
        'button[aria-label*="Cancel" i]',
      ]),
  );

  const thinkingNodeVisible = Boolean(
    findVisible([
      '.model-thoughts',
      '.ds-think-content',
      '[data-testid*="thought" i]',
      '[data-testid*="thinking" i]',
      '[data-testid*="reasoning" i]',
    ]),
  );

  const isThinking = Boolean(
    !latest.text && (streaming || thinkingNodeVisible),
  );

  return {
    count: latest.count,
    sig: latest.sig,
    text: latest.text,
    streaming,
    isThinking,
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

async function execSubmitScript(tabId, prompt, provider) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const mainRes = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: submitPromptInTabScript,
        args: [prompt, provider],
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
      args: [prompt, provider],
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

async function fetchImageAsCompactDataUrl(url) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(url, { credentials: 'include', signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return url;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('image/')) return url;
    const blob = await res.blob();
    if (blob.size > 8_000_000) return url;

    if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function') {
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
    }

    if (blob.size <= 270000) {
      const mime = contentType.split(';')[0] || 'image/png';
      const b64 = arrayBufferToBase64(await blob.arrayBuffer());
      return `data:${mime};base64,${b64}`;
    }
  } catch {
    // Keep original URL fallback if fetch/decode fails
  }
  return url;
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
    const maxWaitMs = 35000;

    while (Date.now() - startedAt < maxWaitMs) {
      if (cancelledRuns.has(runId)) return;

      const pollRes = (
        await chrome.scripting
          .executeScript({
            target: { tabId },
            func: pollResponseInTabScript,
            args: [prompt || '', channel.provider, []],
          })
          .catch(() => null)
      )?.[0]?.result;

      if (pollRes?.text) {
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

        if (!pollRes.streaming && !pollRes.isThinking && stableTicks >= 2) {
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
        sendUpdate(
          `${channel.name} is thinking — waiting for final answer...`,
          '',
          'thinking',
        );
      } else {
        break;
      }

      await sleep(1100);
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

async function runSingleChannel(channel, runId, prompt, sourceTabId, emit) {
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

    sendUpdate(`Typing prompt into ${channel.name}...`, '', 'queued');
    let submitRes = await execSubmitScript(tabId, prompt, channel.provider);

    if (submitRes && !submitRes.ok && submitRes.needsFocus && !cancelledRuns.has(runId)) {
      submitRes = await enqueueFocus(async () => {
        if (cancelledRuns.has(runId)) return { ok: false, error: 'Cancelled' };
        sendUpdate(`Focusing ${channel.name} tab briefly to submit prompt...`, '', 'queued');
        await chrome.tabs.update(tabId, { active: true });
        await sleep(500);
        const focusedRes = await execSubmitScript(tabId, prompt, channel.provider);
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
      await sleep(1200);
      if (cancelledRuns.has(runId)) return;

      let pollRes = null;
      try {
        const execOut = await chrome.scripting.executeScript({
          target: { tabId },
          func: pollResponseInTabScript,
          args: [prompt, channel.provider, submitRes.beforeArtifactProbes || []],
        });
        pollRes = execOut?.[0]?.result || null;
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

      if (pollRes.isThinking && !pollRes.text && hasTurnChanged) {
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
          if (!pollRes.streaming && !pollRes.isThinking && lastStatusStage !== 'confirming') {
            lastStatusStage = 'confirming';
            sendUpdate(`Confirming ${channel.name} finished replying...`, lastText, 'streaming');
          }
        } else {
          lastText = pollRes.text;
          stableTicks = 0;
          lastStatusStage = 'streaming';
          sendUpdate(`Receiving reply from ${channel.name}...`, lastText, 'streaming');
        }

        if ((!pollRes.streaming && !pollRes.isThinking && stableTicks >= 3) || stableTicks >= 16) {
          const finalText = await hydrateExternalImagesInText(lastText);
          sendSuccess(finalText);
          return;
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
      void runSingleChannel(channel, runId, prompt, sourceTabId, emit);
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
