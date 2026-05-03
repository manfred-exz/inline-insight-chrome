(function initInlineInsightContent() {
  const BLOCK_TAGS = new Set([
    "P",
    "DIV",
    "SECTION",
    "ARTICLE",
    "BLOCKQUOTE",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "LI",
    "TD",
    "TH",
    "FIGCAPTION",
    "CAPTION"
  ]);
  const ROOT_TAGS = new Set(["ARTICLE", "MAIN", "BODY"]);
  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "SVG",
    "CANVAS",
    "IFRAME",
    "NAV",
    "HEADER",
    "FOOTER",
    "ASIDE",
    "FORM",
    "BUTTON"
  ]);

  let askButton;
  let popup;
  let lastSelection = null;
  let activePort = null;
  let activeAnswer = "";
  let followUpAnswer = "";
  const expandedDetails = new Set();
  let followUpOpen = false;
  let currentSettings = {};
  let activeSelectionSnapshot = null;
  let markCounter = 0;
  let ctrlPressed = false;
  const queriedMarks = new Map();

  document.addEventListener("mouseup", handleSelectionChange, true);
  document.addEventListener("keyup", handleNonControlKeyUp, true);
  document.addEventListener("keydown", handleKeyDown, true);
  document.addEventListener("keyup", handleKeyUp, true);
  document.addEventListener("mousedown", handleOutsideMouseDown, true);
  document.addEventListener("scroll", hideAskButton, true);
  window.addEventListener("resize", hideAskButton);

  function ensureAskButton() {
    if (askButton) return askButton;
    askButton = document.createElement("button");
    askButton.className = "ii-button";
    askButton.type = "button";
    askButton.textContent = "Ask AI";
    askButton.addEventListener("mousedown", (event) => event.preventDefault());
    askButton.addEventListener("click", startInitialInsight);
    document.documentElement.appendChild(askButton);
    return askButton;
  }

  function ensurePopup() {
    if (popup) return popup;
    popup = document.createElement("section");
    popup.className = "ii-popup";
    popup.innerHTML = `
      <div class="ii-header">
        <button class="ii-follow-toggle" type="button">追问</button>
        <button class="ii-close" type="button" title="Close">×</button>
      </div>
      <div class="ii-body">
        <div class="ii-status">Waiting...</div>
      </div>
      <div class="ii-follow">
        <div class="ii-follow-row">
          <input class="ii-input" type="text" placeholder="继续追问..." />
          <button class="ii-submit" type="button">Ask</button>
        </div>
      </div>
    `;
    popup.querySelector(".ii-close").addEventListener("click", closePopup);
    popup.querySelector(".ii-follow-toggle").addEventListener("click", toggleFollowUp);
    popup.querySelector(".ii-submit").addEventListener("click", startFollowUp);
    popup.querySelector(".ii-input").addEventListener("keydown", (event) => {
      if (event.key === "Enter") startFollowUp();
      event.stopPropagation();
    });
    popup.addEventListener("mousedown", (event) => event.stopPropagation());
    document.documentElement.appendChild(popup);
    return popup;
  }

  function handleSelectionChange() {
    window.setTimeout(() => {
      const selection = window.getSelection();
      if (!ctrlPressed) {
        captureSelection(selection);
        hideAskButton();
        return;
      }
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        hideAskButton();
        return;
      }

      const text = normalizeText(selection.toString());
      if (!text || text.length < 2 || isInsideEditable(selection.anchorNode)) {
        hideAskButton();
        return;
      }

      const range = selection.getRangeAt(0).cloneRange();
      const rect = getRangeRect(range);
      if (!rect) {
        hideAskButton();
        return;
      }

      lastSelection = { text, range };
      positionAskButton(rect);
    }, 0);
  }

  function captureSelection(selection) {
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
    const text = normalizeText(selection.toString());
    if (!text || text.length < 2 || isInsideEditable(selection.anchorNode)) return;
    lastSelection = { text, range: selection.getRangeAt(0).cloneRange() };
  }

  function handleKeyDown(event) {
    if (event.key !== "Control") return;
    ctrlPressed = true;
    handleSelectionChange();
  }

  function handleKeyUp(event) {
    if (event.key !== "Control") return;
    ctrlPressed = false;
    hideAskButton();
  }

  function handleNonControlKeyUp(event) {
    if (event.key === "Control") return;
    handleSelectionChange();
  }

  async function startInitialInsight(event) {
    if (event) event.preventDefault();
    if (!lastSelection) return;

    hideAskButton();
    closeActivePort();
    activeAnswer = "";
    followUpAnswer = "";
    expandedDetails.clear();
    followUpOpen = false;

    const settings = await readSettings();
    currentSettings = settings;
    const context = extractContext(lastSelection, Number(settings.maxContextChars || 3000));
    lastSelection.context = context;
    activeSelectionSnapshot = {
      text: lastSelection.text,
      context,
      range: lastSelection.range.cloneRange()
    };
    openPopupAtSelection(lastSelection.range);
    renderSkeleton("正在读取上下文并请求模型...");

    activePort = chrome.runtime.connect({ name: "inline-insight" });
    activePort.onMessage.addListener((message) => handleStreamMessage(message, "initial"));
    activePort.postMessage({
      type: "initial",
      payload: {
        selectedText: lastSelection.text,
        context
      }
    });
  }

  function startFollowUp() {
    if (!lastSelection || !lastSelection.context) return;
    const input = ensurePopup().querySelector(".ii-input");
    const question = input.value.trim();
    if (!question) return;

    closeActivePort();
    followUpAnswer = "";
    input.value = "";
    setFollowUpDisabled(true);
    followUpOpen = true;
    updateFollowUpVisibility();
    renderAnswer();

    activePort = chrome.runtime.connect({ name: "inline-insight" });
    activePort.onMessage.addListener((message) => handleStreamMessage(message, "follow-up"));
    activePort.postMessage({
      type: "follow-up",
      payload: {
        question,
        selectedText: lastSelection.text,
        context: lastSelection.context,
        previousAnswer: activeAnswer
      }
    });
  }

  function handleStreamMessage(message, mode) {
    if (!message) return;

    if (message.type === "content") {
      if (mode === "follow-up") {
        followUpAnswer += message.text;
      } else {
        activeAnswer += message.text;
      }
      renderAnswer();
    } else if (message.type === "reasoning" && !activeAnswer && mode !== "follow-up") {
      renderSkeleton("模型正在思考...");
    } else if (message.type === "error") {
      renderError(message.error);
      setFollowUpDisabled(false);
    } else if (message.type === "done") {
      if (mode === "initial" && activeAnswer.trim() && activeSelectionSnapshot) {
        try {
          markQueriedSelection(activeSelectionSnapshot, activeAnswer);
        } catch {
          // Marking is a convenience feature; answer delivery should not depend on it.
        }
      }
      setFollowUpDisabled(false);
      closeActivePort(false);
    }
  }

  function renderAnswer() {
    const body = ensurePopup().querySelector(".ii-body");
    const parsed = InlineInsightParser.parseInlineInsightSections(activeAnswer);
    const parts = [];

    if (parsed.briefItems.length) {
      for (const item of parsed.briefItems) {
        const detail = parsed.detailMap.get(item.label);
        parts.push(renderCard(item.label, item.content, detail));
      }
    } else if (activeAnswer.trim()) {
      parts.push(`
        <div class="ii-card">
          <div class="ii-label">Answer</div>
          <div class="ii-raw">${escapeHtml(activeAnswer)}</div>
        </div>
      `);
    } else {
      parts.push(renderSkeletonHtml("正在等待模型返回..."));
    }

    if (currentSettings.debugContextPreview && lastSelection?.context) {
      parts.push(`
        <details class="ii-context">
          <summary>上下文预览</summary>
          <pre>${escapeHtml(lastSelection.context)}</pre>
        </details>
      `);
    }

    if (followUpAnswer.trim()) {
      parts.push(`
        <div class="ii-card">
          <div class="ii-label">Follow-up</div>
          <div class="ii-follow-answer">${escapeHtml(followUpAnswer)}</div>
        </div>
      `);
    }

    body.innerHTML = parts.join("");
    updateFollowUpVisibility();
    for (const more of body.querySelectorAll(".ii-more")) {
      more.addEventListener("click", () => {
        const label = more.dataset.label;
        if (expandedDetails.has(label)) {
          expandedDetails.delete(label);
        } else {
          expandedDetails.add(label);
        }
        renderAnswer();
      });
    }
  }

  function renderCard(label, content, detail = "") {
    const expanded = expandedDetails.has(label);
    const visibleContent = detail && expanded ? detail : content;
    return `
      <div class="ii-card">
        <div class="ii-label-row">
          <div class="ii-label">${escapeHtml(label)}</div>
          ${detail ? `<button class="ii-more" type="button" data-label="${escapeHtml(label)}">${expanded ? "Less" : "More"}</button>` : ""}
        </div>
        <div class="${expanded ? "ii-detail" : "ii-content"}">${escapeHtml(visibleContent)}</div>
      </div>
    `;
  }

  function renderStatus(text) {
    ensurePopup().querySelector(".ii-body").innerHTML = `<div class="ii-status">${escapeHtml(text)}</div>`;
  }

  function renderSkeleton(text) {
    ensurePopup().querySelector(".ii-body").innerHTML = renderSkeletonHtml(text);
  }

  function renderSkeletonHtml(text) {
    return `
      <div class="ii-skeleton-wrap">
        <div class="ii-status">${escapeHtml(text)}</div>
        <div class="ii-skeleton ii-skeleton-wide"></div>
        <div class="ii-skeleton"></div>
        <div class="ii-skeleton ii-skeleton-short"></div>
      </div>
    `;
  }

  function renderError(error) {
    const payload = typeof error === "string" ? { message: error } : error || {};
    const rows = [
      payload.message,
      payload.hint,
      payload.status ? `HTTP ${payload.status}` : "",
      payload.provider || payload.model ? `Provider: ${payload.provider || "-"} / Model: ${payload.model || "-"}` : "",
      payload.endpoint ? `Endpoint: ${payload.endpoint}` : ""
    ].filter(Boolean);
    ensurePopup().querySelector(".ii-body").innerHTML = `
      <div class="ii-status ii-error">${rows.map(escapeHtml).join("<br>")}</div>
      ${currentSettings.debugContextPreview && lastSelection?.context ? `
        <details class="ii-context" open>
          <summary>上下文预览</summary>
          <pre>${escapeHtml(lastSelection.context)}</pre>
        </details>
      ` : ""}
    `;
  }

  function setFollowUpDisabled(disabled) {
    const submit = ensurePopup().querySelector(".ii-submit");
    submit.disabled = disabled;
    submit.textContent = disabled ? "..." : "Ask";
  }

  function toggleFollowUp() {
    followUpOpen = !followUpOpen;
    updateFollowUpVisibility();
    if (followUpOpen) {
      ensurePopup().querySelector(".ii-input").focus();
    }
  }

  function updateFollowUpVisibility() {
    const el = ensurePopup();
    const follow = el.querySelector(".ii-follow");
    const toggle = el.querySelector(".ii-follow-toggle");
    follow.classList.toggle("ii-follow-open", followUpOpen);
    toggle.textContent = followUpOpen ? "收起追问" : "追问";
  }

  function positionAskButton(rect) {
    const button = ensureAskButton();
    const top = Math.max(8, rect.top - 38);
    const left = Math.min(window.innerWidth - 90, Math.max(8, rect.left + rect.width / 2 - 36));
    button.style.top = `${top}px`;
    button.style.left = `${left}px`;
    button.style.display = "block";
  }

  function openPopupAtSelection(range) {
    const rect = getRangeRect(range) || { left: 12, top: 12, bottom: 48, width: 0 };
    openPopupAtRect(rect);
  }

  function openPopupAtRect(rect) {
    const el = ensurePopup();
    el.style.display = "block";

    const width = Math.min(420, window.innerWidth - 24);
    const left = Math.min(window.innerWidth - width - 12, Math.max(12, rect.left + rect.width / 2 - width / 2));
    const below = rect.bottom + 10;
    const top = below + 360 < window.innerHeight ? below : Math.max(12, rect.top - 420);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }

  function closePopup() {
    closeActivePort();
    if (popup) popup.style.display = "none";
  }

  function handleOutsideMouseDown(event) {
    if (!popup || popup.style.display !== "block") return;
    if (currentSettings.closeOnOutsideClick === false) return;
    if (popup.contains(event.target) || askButton?.contains(event.target)) return;
    if (event.target.closest?.(".ii-mark")) return;
    closePopup();
  }

  function closeActivePort(sendAbort = true) {
    if (!activePort) return;
    try {
      if (sendAbort) activePort.postMessage({ type: "abort" });
      activePort.disconnect();
    } catch {
      // Ignore closed ports.
    } finally {
      activePort = null;
    }
  }

  function hideAskButton() {
    if (askButton) askButton.style.display = "none";
  }

  function markQueriedSelection(snapshot, answer) {
    const range = snapshot.range;
    if (!range || range.collapsed) return;

    const markId = `ii-${Date.now()}-${(markCounter += 1)}`;
    const textNodes = getTextNodesInRange(range);
    if (!textNodes.length) return;

    queriedMarks.set(markId, {
      text: snapshot.text,
      context: snapshot.context,
      answer
    });

    for (const node of textNodes) {
      wrapTextNodeRange(node, range, markId);
    }
  }

  function getTextNodesInRange(range) {
    const root = range.commonAncestorContainer;
    const walkerRoot = root.nodeType === Node.TEXT_NODE ? root.parentNode : root;
    if (!walkerRoot) return [];

    if (root.nodeType === Node.TEXT_NODE) {
      return rangeIntersectsTextNode(range, root) ? [root] : [];
    }

    const nodes = [];
    const walker = document.createTreeWalker(walkerRoot, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!normalizeText(node.nodeValue || "")) return NodeFilter.FILTER_REJECT;
        if (node.parentElement?.closest(".ii-popup,.ii-button,.ii-mark")) {
          return NodeFilter.FILTER_REJECT;
        }
        return rangeIntersectsTextNode(range, node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });

    let current = walker.nextNode();
    while (current) {
      nodes.push(current);
      current = walker.nextNode();
    }
    return nodes;
  }

  function rangeIntersectsTextNode(range, node) {
    if (typeof range.intersectsNode === "function") {
      try {
        return range.intersectsNode(node);
      } catch {
        // Fall back to boundary comparison below.
      }
    }

    const nodeRange = document.createRange();
    nodeRange.selectNodeContents(node);
    return (
      range.compareBoundaryPoints(Range.START_TO_END, nodeRange) > 0 &&
      range.compareBoundaryPoints(Range.END_TO_START, nodeRange) < 0
    );
  }

  function wrapTextNodeRange(node, range, markId) {
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.nodeValue.length;
    if (end <= start) return;

    let target = node;
    if (end < target.nodeValue.length) {
      target.splitText(end);
    }
    if (start > 0) {
      target = target.splitText(start);
    }
    if (!normalizeText(target.nodeValue || "")) return;

    const span = document.createElement("span");
    span.className = "ii-mark";
    span.dataset.iiMarkId = markId;
    span.title = "Inline Insight: click to reopen";
    target.parentNode.insertBefore(span, target);
    span.appendChild(target);
    span.addEventListener("click", reopenMarkedInsight);
  }

  async function reopenMarkedInsight(event) {
    event.preventDefault();
    event.stopPropagation();

    const mark = event.currentTarget;
    const data = queriedMarks.get(mark.dataset.iiMarkId);
    if (!data) return;

    currentSettings = await readSettings();
    closeActivePort();
    activeAnswer = data.answer;
    followUpAnswer = "";
    expandedDetails.clear();
    followUpOpen = false;
    lastSelection = { text: data.text, context: data.context, range: null };
    activeSelectionSnapshot = null;
    openPopupAtRect(mark.getBoundingClientRect());
    renderAnswer();
  }

  async function readSettings() {
    const data = await chrome.storage.local.get("inlineInsightSettings");
    return data.inlineInsightSettings || {};
  }

  function extractContext(selection, maxChars) {
    const selectedText = normalizeText(selection.text);
    const range = selection.range;
    if (!range) return selectedText;

    try {
      const startBlock = findBlockAncestor(range.startContainer);
      const endBlock = findBlockAncestor(range.endContainer) || startBlock;
      if (!startBlock) return selectedText;

      const budget = Math.max(0, maxChars - selectedText.length);
      const beforeBudget = Math.floor(budget / 2);
      const afterBudget = budget - beforeBudget;
      const blocks = collectReadableBlocks(findContextRoot(startBlock));
      const startIndex = findBlockIndex(blocks, startBlock);
      const endIndex = endBlock ? findBlockIndex(blocks, endBlock) : startIndex;

      const before = collectBefore(
        blocks,
        startIndex,
        getTextBeforeSelection(startBlock.ownerDocument, startBlock, range),
        beforeBudget
      );
      const after = collectAfter(
        blocks,
        endIndex,
        getTextAfterSelection(endBlock.ownerDocument, endBlock, range),
        afterBudget
      );

      const parts = [];
      if (before) parts.push(`Before:\n${before}`);
      parts.push(`Selected:\n${selectedText}`);
      if (after) parts.push(`After:\n${after}`);
      return parts.join("\n");
    } catch {
      return selectedText;
    }
  }

  function findBlockAncestor(node) {
    let current = node;
    while (current && current.nodeType !== Node.DOCUMENT_NODE) {
      if (current.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(current.tagName)) {
        return current;
      }
      current = current.parentNode;
    }
    return null;
  }

  function findContextRoot(startEl) {
    let current = startEl;
    let fallback = startEl.ownerDocument.body || startEl;
    while (current) {
      if (ROOT_TAGS.has(current.tagName)) return current;
      if (current.tagName === "SECTION") fallback = current;
      current = current.parentElement;
    }
    return fallback;
  }

  function collectReadableBlocks(root) {
    const blocks = [];
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        const el = node;
        if (SKIP_TAGS.has(el.tagName)) return NodeFilter.FILTER_REJECT;
        if (!BLOCK_TAGS.has(el.tagName)) return NodeFilter.FILTER_SKIP;
        if (!normalizeText(el.textContent || "")) return NodeFilter.FILTER_SKIP;
        return hasChildBlock(el) ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_ACCEPT;
      }
    });

    let current = walker.nextNode();
    while (current) {
      blocks.push(current);
      current = walker.nextNode();
    }

    if (!blocks.length && normalizeText(root.textContent || "")) blocks.push(root);
    return blocks;
  }

  function hasChildBlock(el) {
    for (const child of Array.from(el.children)) {
      if (SKIP_TAGS.has(child.tagName)) continue;
      if (BLOCK_TAGS.has(child.tagName) || hasChildBlock(child)) return true;
    }
    return false;
  }

  function findBlockIndex(blocks, block) {
    const exact = blocks.findIndex((candidate) => candidate === block || candidate.contains(block));
    if (exact >= 0) return exact;
    return blocks.findIndex((candidate) => block.contains(candidate));
  }

  function getTextBeforeSelection(doc, startBlock, range) {
    const beforeRange = doc.createRange();
    beforeRange.selectNodeContents(startBlock);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    return normalizeText(beforeRange.toString());
  }

  function getTextAfterSelection(doc, endBlock, range) {
    const afterRange = doc.createRange();
    afterRange.selectNodeContents(endBlock);
    afterRange.setStart(range.endContainer, range.endOffset);
    return normalizeText(afterRange.toString());
  }

  function collectBefore(blocks, startIndex, currentBefore, maxChars) {
    if (maxChars <= 0) return "";
    const chunks = [];
    if (currentBefore) chunks.unshift(currentBefore);
    for (let i = startIndex - 1; i >= 0; i -= 1) {
      chunks.unshift(normalizeText(blocks[i]?.textContent || ""));
      if (chunks.join("\n").length >= maxChars) break;
    }
    return takeLastChars(chunks.filter(Boolean).join("\n"), maxChars);
  }

  function collectAfter(blocks, endIndex, currentAfter, maxChars) {
    if (maxChars <= 0) return "";
    const chunks = [];
    if (currentAfter) chunks.push(currentAfter);
    for (let i = endIndex + 1; i < blocks.length; i += 1) {
      chunks.push(normalizeText(blocks[i]?.textContent || ""));
      if (chunks.join("\n").length >= maxChars) break;
    }
    return takeFirstChars(chunks.filter(Boolean).join("\n"), maxChars);
  }

  function getRangeRect(range) {
    const rects = Array.from(range.getClientRects()).filter((rect) => rect.width && rect.height);
    return rects[0] || range.getBoundingClientRect();
  }

  function isInsideEditable(node) {
    let current = node && node.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    while (current) {
      if (current.isContentEditable) return true;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(current.tagName)) return true;
      current = current.parentElement;
    }
    return false;
  }

  function normalizeText(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  function takeLastChars(text, maxChars) {
    return text.length > maxChars ? text.slice(text.length - maxChars).trimStart() : text;
  }

  function takeFirstChars(text, maxChars) {
    return text.length > maxChars ? text.slice(0, maxChars).trimEnd() : text;
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }
})();
