// Runs on Gradescope grading pages. Shows the study bar (logging state, per-answer timer, Skip,
// Pause, End) and the AI feedback widget, and, while a session is active, records what the study's
// measures need (see README "Data collected"). An "answer" is one student's submission for one
// question; each has its own Gradescope URL and is the unit every measure is recorded for.
//
// AI use is not self-reported. Gradescope's own "Autograder Results" block is hidden (hide-ai.css)
// and a collapsed widget above the rubric shows only this question's AI section. Opening it is
// "seen"; time open, time on screen and scrolling inside it are dwell. The TF's rubric verdict
// (CONFIRMED / NOT CONFIRMED), the applied Final Grade band and the comment text are read from the
// page, and summary.js derives kept / edited / not_seen from them.
const EDITABLE = "textarea, [contenteditable=''], [contenteditable='true']";
const NAV_TEXT = /^(next|previous)( ungraded)?$/i;
const APPLIED_CLASS = /(--applied|is-applied|\bapplied\b|\bselected\b|\bchecked\b|is-active)/i;
const POINTS = /([+-]?\s?\d+(?:\.\d+)?)\s*(?:Points|pts)\b/i;
const ATTENTION_IDLE_MS = 120_000;
const RUBRIC_ITEM = ".rubricItem";
const RUBRIC_GROUP_ITEMS = ".rubricItemGroup--rubricItems";
const RUBRIC_GROUP_ROW = ".rubricItemGroup";
const RUBRIC_DESC = ".rubricField-description";
const RUBRIC_POINTS = ".rubricField-points";
const RUBRIC_KEY = ".rubricItem--key";
let status = { active: false, paused: false, graderId: "" };
let selectors = { ...DEFAULT_SELECTORS };
let ctx = parseContext();
let hover = { region: null, section: null };
let attention = freshAttention();
let lastTick = performance.now();
let lastFlush = performance.now();
let lastInput = performance.now();
let lastScrollY = scrollY;
let lastSnapshot = "";
let aiSeenKey = null;
let questionSentKey = null;
let cache = {};
let picking = null;
let toggles = {};        // answer key -> { category: on/off } replayed from clicks when the page state is unreadable
// Per-answer study state, shared across tabs and page loads through chrome.storage.local.
let answers = {};        // answer key -> { skipped }
let entryMs = {};        // answer key -> active ms on that answer (shown on the bar)
let lastEntry = null;    // the answer most recently open
let leaving = false;     // set when the bar itself sends the grader on

const inStudyCourse = () => Boolean(ctx.ids.course) && isStudyCourse(ctx.ids.course);
const logging = () => status.active && !status.paused && inStudyCourse();
function freshAttention() { return { aiVisibleMs: 0, aiOpenMs: 0, aiScrollPx: 0, commentFocusMs: 0, scrollPx: 0, hoverMs: {}, sectionHoverMs: {} }; }

function send(type, data = {}) {
  if (!logging()) return;
  try { chrome.runtime.sendMessage({ kind: "log", event: { type, key: ctx.key, ...data } }).catch(() => {}); }
  catch { /* extension was reloaded; this page needs a refresh */ }
}
// Keeps the last failure where the popup's "Check current page" can show it.
let lastErrorAt = 0;
function reportError(where, err) {
  console.error("[grading study]", where, err);
  if (Date.now() - lastErrorAt < 10_000) return;
  lastErrorAt = Date.now();
  chrome.storage.local.set({ contentError: {
    where, message: String(err?.message ?? err), stack: String(err?.stack ?? "").slice(0, 800),
    page: location.pathname, at: new Date().toISOString(), version: chrome.runtime.getManifest().version
  } }).catch(() => {});
}
function command(kind, data = {}) {
  try { return chrome.runtime.sendMessage({ kind, ...data }); }
  catch { showToast("The study extension was updated. Reload this page."); return Promise.resolve(null); }
}

function parseContext() {
  const ids = {};
  for (const [, name, id] of location.pathname.matchAll(/\/(courses|assignments|questions|submissions)\/(\d+)/g)) ids[name.slice(0, -1)] = id;
  const key = ids.submission ? `${ids.question ? `q${ids.question}` : `a${ids.assignment ?? "?"}`}-s${ids.submission}` : null;
  return { ids, key, path: location.pathname };
}

function query(selector) { try { return selector ? document.querySelector(selector) : null; } catch { return null; } }
function within(el, selector) { try { return Boolean(selector && el.closest(selector)); } catch { return false; } }
function inViewport(el) {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
}
// The real target of an event, also inside the bar's and the widget's shadow roots.
const targetOf = (e) => (e.composedPath ? e.composedPath()[0] : e.target);
// Re-computes a page reading at most every 2 s per page, so the 1 s loop stays cheap.
function cached(name, compute) {
  const now = performance.now(), hit = cache[name];
  if (hit && hit.path === location.pathname && now - hit.at < 2000) return hit.value;
  const value = compute();
  cache[name] = { at: now, path: location.pathname, value };
  return value;
}
function* textNodes() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (barHost.contains(n) || widgetHost.contains(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) yield node;
}

// ---- Question and AI feedback ----------------------------------------------------------------

function questionInfo() {
  return cached("question", () => {
    for (const node of textNodes()) {
      if (node.data.length > 110) continue;
      const m = node.data.match(QUESTION_TITLE_PATTERN);
      if (m) return { number: m[1], title: m[2].trim() };
    }
    return null;
  });
}
// The autograder's sections in Gradescope's (hidden) Autograder Results block. Each is one
// <li class="testCase"> whose header reads "<id> — <band> — <title> (<score>/<max>)".
function aiSections() {
  return cached("sections", () => {
    const found = [];
    for (const el of document.querySelectorAll("div, section, article, li, details, tr")) {
      const head = el.firstElementChild;
      if (!head || head.childElementCount > 10 || barHost.contains(el) || widgetHost.contains(el)) continue;
      const text = head.textContent;
      if (text.length > 200) continue;
      const m = text.match(AI_SECTION_PATTERN);
      if (!m) continue;
      const band = m[2].match(AI_BAND_PATTERN);
      found.push({
        el, id: m[1].trim(), mark: band ? band[1] : "", title: (band ? band[2] : m[2]).trim(),
        score: Number(m[3]), max: Number(m[4]), needsReview: AI_NEEDS_REVIEW_PATTERN.test(m[2])
      });
    }
    return found.filter((s) => !found.some((o) => o !== s && o.el.contains(s.el)));
  });
}
// The "Autograder Results" block (collapsed or expanded), used when sections aren't recognized.
function aiResultsBlock() {
  return cached("resultsBlock", () => {
    for (const node of textNodes()) {
      if (!AI_RESULTS_HEADING.test(node.data)) continue;
      let el = node.parentElement;
      for (let depth = 0; depth < 4 && el.parentElement && el.parentElement !== document.body; depth++) {
        el = el.parentElement;
        if (el.textContent.trim().length > node.data.trim().length + 5) break;
      }
      return el;
    }
    return null;
  });
}
// Where the AI feedback is on screen: the open widget, or (fallback / no widget) Gradescope's block.
function aiPanels() {
  const custom = query(selectors.ai_panel);
  if (custom) return [custom];
  if (widget.state === "ready") return widget.open && widget.body ? [widget.body] : [];
  const sections = aiSections();
  if (sections.length) return sections.map((s) => s.el);
  const block = aiResultsBlock();
  return block ? [block] : [];
}
// Inside the open widget's body (same shadow tree, so contains() works), or inside Gradescope's block.
function inAi(el) { return Boolean(widget.open && widget.body?.contains(el)) || aiPanels().some((panel) => panel.contains(el)); }
function sectionOf(el) {
  const own = el.closest?.("[data-section]");
  if (own) return own.dataset.section;
  return aiSections().find((s) => s.el.contains(el))?.id ?? null;
}
// The AI text the grader can see: the widget's sections, or the expanded Gradescope block.
function aiText() {
  if (widget.state === "ready") return widget.sections.map((s) => s.el.innerText.trim()).join("\n\n");
  return aiPanels().map((el) => el.innerText.trim()).join("\n\n");
}
const aiExpanded = () => (widget.state === "ready" ? widget.open : aiPanels().some((el) => el.innerText.trim().length > 60));

function regionOf(node) {
  const el = node instanceof Element ? node : node?.parentElement;
  if (!el) return null;
  if (inAi(el)) return "ai_panel";
  if (el.closest(EDITABLE)) return "comment";
  if (within(el, selectors.rubric)) return "rubric";
  if (within(el, selectors.submission)) return "submission";
  return "page";
}

// ---- Rubric ----------------------------------------------------------------------------------

const verdictCategory = (text) => RUBRIC_VERDICTS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
const cleanDesc = (text) => (text ?? "").replace(/^\s*Grading comment:\s*/i, "").replace(/\s+/g, " ").trim();
// true / false from aria state or an "applied" class on the element or its descendants; null if unreadable.
function appliedState(el) {
  const nodes = [el, ...el.querySelectorAll("[aria-pressed], [aria-checked], [aria-selected], [class]")];
  let sawAria = false;
  for (const node of nodes) {
    for (const attr of ["aria-pressed", "aria-checked", "aria-selected"]) {
      const v = node.getAttribute(attr);
      if (v === "true") return true;
      if (v !== null) sawAria = true;
    }
  }
  if (nodes.some((node) => APPLIED_CLASS.test(node.className?.baseVal ?? node.className ?? ""))) return true;
  return sawAria ? false : null;
}
// The title of the rubric group an item belongs to ("Final Grade"), or null for top-level items.
// Gradescope renders a group as a .rubricItemGroup row followed by a .rubricItemGroup--rubricItems list.
function groupOf(el) {
  const wrap = el.closest(RUBRIC_GROUP_ITEMS);
  if (!wrap) return null;
  let row = wrap.previousElementSibling;
  if (!row?.matches?.(RUBRIC_GROUP_ROW)) row = wrap.parentElement?.querySelector(RUBRIC_GROUP_ROW) ?? null;
  return row ? cleanDesc(row.querySelector(RUBRIC_DESC)?.innerText ?? row.innerText) : null;
}
// Every rubric item on the page (top-level and inside groups) with its text, points, key, group,
// verdict category, grade band and applied state.
function rubricItems() {
  return cached("rubric", () => {
    let items = [...document.querySelectorAll(RUBRIC_ITEM)];
    if (!items.length) {
      // Fallback: climb from each verdict-text node to a container that holds the item's points.
      for (const node of textNodes()) {
        if (!verdictCategory(node.data)) continue;
        let el = node.parentElement;
        for (let depth = 0; depth < 5 && el.parentElement && !POINTS.test(el.textContent); depth++) el = el.parentElement;
        if (!items.includes(el)) items.push(el);
      }
    }
    // A collapsed group lists only its applied items, as .rubricItemGroupSummary--item rows.
    const summaries = [];
    for (const group of document.querySelectorAll(RUBRIC_GROUP_ROW)) {
      if (group.querySelector(RUBRIC_ITEM) || group.parentElement?.querySelector(RUBRIC_GROUP_ITEMS)) continue; // expanded: real items are read
      const title = cleanDesc(group.querySelector(RUBRIC_DESC)?.innerText);
      const isBand = GRADE_GROUP_PATTERN.test(title);
      for (const el of group.querySelectorAll(".rubricItemGroupSummary--item")) {
        const desc = cleanDesc(el.querySelector("[class*='description']")?.innerText ?? el.innerText);
        const points = el.querySelector(".rubricItemGroupSummary--points")?.innerText.trim() || null;
        summaries.push({ el, text: el.innerText.trim().replace(/\s+/g, " ").slice(0, 200), desc, points, key: null, group: title, band: isBand ? desc : null, category: isBand ? null : verdictCategory(desc), applied: true });
      }
    }
    return items.map((el) => {
      const raw = el.innerText.trim().replace(/\s+/g, " ").slice(0, 200);
      const desc = cleanDesc(el.querySelector(RUBRIC_DESC)?.innerText) || raw;
      const points = el.querySelector(RUBRIC_POINTS)?.innerText.trim() || raw.match(POINTS)?.[1].replace(/\s/g, "") || null;
      const key = el.querySelector(RUBRIC_KEY)?.innerText.trim() || null;
      const group = groupOf(el);
      const isBand = Boolean(group && GRADE_GROUP_PATTERN.test(group));
      return { el, text: raw, desc, points, key, group, band: isBand ? desc : null, category: isBand ? null : verdictCategory(desc), applied: appliedState(el) };
    }).concat(summaries);
  });
}
// "one" (radio) or "many" (checkbox) selection on the Final Grade group, read from the group row.
// With "many" a grader can leave two bands applied; the group should be set to "Select one".
function gradeGroupMode() {
  for (const row of document.querySelectorAll(RUBRIC_GROUP_ROW)) {
    if (!GRADE_GROUP_PATTERN.test(cleanDesc(row.querySelector(RUBRIC_DESC)?.innerText ?? row.innerText))) continue;
    const m = row.innerText.match(/select\s+(one|many)/i);
    return m ? m[1].toLowerCase() : "unknown";
  }
  return "";
}
// The submission-specific Point Adjustment (0 when empty or unreadable).
function pointAdjustment() {
  const n = Number(document.getElementById("pointAdjustment")?.value?.trim() || 0);
  return Number.isFinite(n) ? n : 0;
}
function rubricState() {
  const items = rubricItems();
  const readable = items.some((i) => i.applied !== null);
  const applied = readable ? items.filter((i) => i.applied) : [];
  return { readable, gradeGroupMode: gradeGroupMode(), applied: applied.map(({ text, desc, points, key, group, band, category }) => ({ text, desc, points, key, group, band, category })) };
}
function currentVerdict() {
  const state = rubricState();
  const categories = state.readable
    ? state.applied.map((i) => i.category)
    : Object.entries(toggles[ctx.key] ?? {}).filter(([, on]) => on).map(([category]) => category);
  return RUBRIC_VERDICTS.map(([category]) => category).find((c) => categories.includes(c)) ?? "none";
}
// The rubric item an element belongs to, or null. Only real rubric items count (no climbing
// through the whole rubric panel, which contains the verdict texts too).
function rubricItemOf(el) {
  const item = el.closest?.(RUBRIC_ITEM);
  if (!item) return null;
  const info = rubricItems().find((i) => i.el === item);
  if (!info) return null;
  return { category: info.category, text: info.desc, band: info.band, group: info.group, itemKey: info.key };
}
function rubricItemForKey(pressed) {
  const k = pressed.toLowerCase();
  return rubricItems().find((i) => i.key && i.key.toLowerCase() === k) ?? null;
}
function afterRubricChange() {
  cache.rubric = null;
  setTimeout(() => { cache.rubric = null; snapshot("rubric"); renderBar(); }, 400);
}
// Optional (AI_WIDGET.expandGradeGroup, off by default): opens the collapsed Final Grade group once
// per page. Not needed for reading the band, which a collapsed group shows in its summary row, and
// it makes Gradescope scroll the verdict items and the widget out of view.
let gradeGroupExpandedFor = null;
function expandGradeGroup() {
  if (!AI_WIDGET.expandGradeGroup || gradeGroupExpandedFor === ctx.path) return;
  for (const row of document.querySelectorAll(RUBRIC_GROUP_ROW)) {
    if (!GRADE_GROUP_PATTERN.test(cleanDesc(row.querySelector(RUBRIC_DESC)?.innerText ?? row.innerText))) continue;
    // The button keeps the label "Expand rubric item group N" in both states; aria-expanded tells them apart.
    const button = row.querySelector('[aria-label^="Expand rubric item group"]');
    gradeGroupExpandedFor = ctx.path;
    if (button && button.getAttribute("aria-expanded") !== "true") {
      button.click(); cache.rubric = null;
      // The synthetic click leaves the group's button focused, and Gradescope / Chrome scroll the
      // focused element into view (again whenever the tab regains focus), which pushes the widget
      // and the verdict items above the fold. Drop the focus and put the column back at the top.
      const column = query(AI_WIDGET.mount);
      // Gradescope re-renders the row, so the focused button is a new element: blur by class.
      const clickedAt = performance.now();
      const settle = () => {
        if (lastInput > clickedAt) return; // the grader has started working; leave their scroll alone
        if (document.activeElement?.matches?.(".rubricItemGroup--key, [aria-label*='rubric item group']")) document.activeElement.blur();
        if (column) column.scrollTop = 0;
      };
      for (const ms of [50, 350, 1000, 2000, 3500]) setTimeout(settle, ms);
    }
    return;
  }
}

// ---- Comment snapshot ------------------------------------------------------------------------

function commentText() {
  return [...document.querySelectorAll(EDITABLE)]
    .filter((el) => !inAi(el) && !barHost.contains(el) && !widgetHost.contains(el))
    .map((el) => ("value" in el ? el.value : el.innerText).trim())
    .filter(Boolean).join("\n\n");
}
const normalize = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();
const words = (text) => text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
function grams(list, n) {
  const out = new Set();
  for (let i = 0; i + n <= list.length; i++) out.add(list.slice(i, i + n).join(" "));
  return out;
}
// Share of the grader's comment word-trigrams that also appear in the AI feedback (0–1).
function overlap(comment, ai) {
  const cw = words(comment), aw = words(ai);
  if (!cw.length || !aw.length) return null;
  const n = Math.min(3, cw.length);
  const c = grams(cw, n), a = grams(aw, n);
  let hits = 0;
  c.forEach((g) => { if (a.has(g)) hits++; });
  return Math.round((hits / c.size) * 1000) / 1000;
}
function snapshot(reason) {
  if (!ctx.key || !logging()) return;
  const comment = commentText(), ai = aiText(), rubric = rubricState(), adjustment = pointAdjustment();
  const signature = `${ctx.key}\u0000${comment}\u0000${ai.length}\u0000${adjustment}\u0000${JSON.stringify(rubric)}`;
  if (signature === lastSnapshot) return;
  lastSnapshot = signature;
  send("comment_snapshot", { reason, rubric, pointAdjustment: adjustment, commentChars: comment.length, aiChars: ai.length, aiOverlap: overlap(comment, ai), commentText: comment, aiText: ai });
}

// ---- Answers and Skip ------------------------------------------------------------------------

function saveAnswers() { chrome.storage.local.set({ studyAnswers: { answers, lastEntry } }).catch(() => {}); }
// Called whenever the open answer may have changed.
function enterEntry() {
  if (!logging() || lastEntry === ctx.key) return;
  if (ctx.key && answers[ctx.key]?.skipped) answers[ctx.key].skipped = false; // back to a skipped answer
  lastEntry = ctx.key;
  saveAnswers();
  renderBar();
}
function findNextControl() {
  const controls = [...document.querySelectorAll("button, a, [role='button']")].filter((el) => !barHost.contains(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true");
  return controls.find((el) => /^next ungraded$/i.test(controlText(el))) ?? controls.find((el) => /^next$/i.test(controlText(el)));
}
function skip() {
  if (!logging() || !ctx.key) return;
  answers[ctx.key] = { ...answers[ctx.key], skipped: true };
  saveAnswers();
  flushAttention(); snapshot("skip");
  send("skip");
  const next = findNextControl(), from = location.pathname;
  if (next) {
    leaving = true; next.click();
    setTimeout(() => {
      leaving = false;
      if (location.pathname === from) showMessage("Skipped, but Gradescope has no other ungraded answer for this question. Pick another question from the dropdown or the question list.");
    }, 3000);
  } else showMessage("Skipped. Open another student or question to continue; come back to this one later.");
  renderBar();
}

// ---- Attention and navigation ----------------------------------------------------------------

const round = (obj) => Object.fromEntries(Object.entries(obj).map(([k, ms]) => [k, Math.round(ms)]));
function flushAttention() {
  const { aiVisibleMs, aiOpenMs, aiScrollPx, commentFocusMs, scrollPx, hoverMs, sectionHoverMs } = attention;
  if (aiVisibleMs || aiOpenMs || aiScrollPx || commentFocusMs || scrollPx || Object.keys(hoverMs).length) {
    send("attention", {
      aiVisibleMs: Math.round(aiVisibleMs), aiOpenMs: Math.round(aiOpenMs), aiScrollPx: Math.round(aiScrollPx),
      commentFocusMs: Math.round(commentFocusMs), scrollPx: Math.round(scrollPx),
      hoverMs: round(hoverMs), sectionHoverMs: round(sectionHoverMs)
    });
  }
  attention = freshAttention();
  lastFlush = performance.now();
}
function announce() {
  if (document.visibilityState !== "visible") return;
  command("seenGradescope");
  send("visibility", { visible: true });
  send("page_context", { ids: ctx.ids, path: ctx.path });
  trace("page");
  enterEntry();
}
function checkUrl() {
  if (location.pathname === ctx.path) return;
  setHover({ region: null, section: null }); endTyping();
  closeWidget("navigate");
  flushAttention();
  const next = parseContext();
  // Leaving the study course within the page: close the open answer before logging goes quiet.
  if (logging() && !isStudyCourse(next.ids.course)) send("page_context", { key: null, ids: next.ids, path: next.path });
  ctx = next; lastSnapshot = ""; cache = {};
  trace("page");
  if (document.visibilityState === "visible") { send("page_context", { ids: ctx.ids, path: ctx.path }); enterEntry(); }
  renderBar();
  ensureWidget();
}

// Once a second: time the open answer, note the question and AI feedback, refresh the bar.
let entrySaveAt = 0;
setInterval(() => { try { tick(); } catch (err) { reportError("tick", err); } }, 1000);
function tick() {
  const now = performance.now(), dt = Math.min(now - lastTick, 2000);
  lastTick = now;
  if (document.visibilityState !== "visible") return;
  // Reading the student's PDF happens inside Chrome's PDF viewer, whose mouse and scroll events
  // never reach this page. While that viewer has focus, count the grader as active.
  if (document.hasFocus() && /^(EMBED|IFRAME|OBJECT)$/.test(document.activeElement?.tagName ?? "")) lastInput = now;
  if (logging() && ctx.key && now - lastInput <= ATTENTION_IDLE_MS) {
    entryMs[ctx.key] = (entryMs[ctx.key] ?? 0) + dt;
    if (now - entrySaveAt > 5000) { entrySaveAt = now; chrome.storage.local.set({ studyEntryMs: entryMs }).catch(() => {}); }
  }
  renderBar();
  if (ctx.key && onCoursePage()) { ensureWidget(); expandGradeGroup(); }
  if (!logging() || !ctx.key) return;
  const question = questionInfo();
  if (question && questionSentKey !== ctx.key) { questionSentKey = ctx.key; send("question_info", question); }
  const sections = aiSections();
  if (sections.length && aiSeenKey !== ctx.key) {
    aiSeenKey = ctx.key;
    send("ai_feedback_present", { aiChars: aiText().length, sections: sections.map(({ id, mark, title, score, max, needsReview }) => ({ id, mark, title, score, max, needsReview })) });
    snapshot("ai_loaded");
  }
  if (widget.open) attention.aiOpenMs += dt;
  if (now - lastInput > ATTENTION_IDLE_MS) return;
  if (aiExpanded() && aiPanels().some(inViewport)) attention.aiVisibleMs += dt;
  if (hover.region) attention.hoverMs[hover.region] = (attention.hoverMs[hover.region] ?? 0) + dt;
  if (hover.section) attention.sectionHoverMs[hover.section] = (attention.sectionHoverMs[hover.section] ?? 0) + dt;
  if (document.hasFocus() && document.activeElement?.closest?.(EDITABLE) && !barHost.contains(document.activeElement)) attention.commentFocusMs += dt;
  if (now - lastFlush > 15_000) flushAttention();
}
setInterval(checkUrl, 500);
addEventListener("popstate", checkUrl);

const markInput = () => {
  const now = performance.now();
  if (now - lastInput > ATTENTION_IDLE_MS) endPointer(); // back from idle: the idle stretch is not pointer time
  lastInput = now;
};
for (const type of ["mousemove", "keydown", "wheel", "pointerdown"]) addEventListener(type, markInput, { capture: true, passive: true });
addEventListener("scroll", () => { attention.scrollPx += Math.abs(scrollY - lastScrollY); lastScrollY = scrollY; markInput(); }, { passive: true });
document.addEventListener("scroll", (e) => { if (e.target !== document) markInput(); }, { capture: true, passive: true });

document.addEventListener("visibilitychange", () => {
  trace("visibility", null, { visible: document.visibilityState === "visible" });
  if (document.visibilityState === "hidden") {
    setHover({ region: null, section: null }); flushTrace();
    flushAttention(); snapshot("hidden"); send("visibility", { visible: false });
    chrome.storage.local.set({ studyEntryMs: entryMs }).catch(() => {});
  } else announce();
});
addEventListener("pagehide", () => {
  setHover({ region: null, section: null }); endTyping(); flushTrace();
  closeWidget("pagehide");
  flushAttention(); snapshot("pagehide"); send("visibility", { visible: false });
  chrome.storage.local.set({ studyEntryMs: entryMs }).catch(() => {});
});

document.addEventListener("mouseover", (e) => {
  const target = targetOf(e);
  const region = regionOf(target);
  setHover({ region: traceRegion(target), section: region === "ai_panel" ? sectionOf(target) : null });
}, true);
document.addEventListener("mouseout", (e) => { if (!e.relatedTarget) setHover({ region: null, section: null }); }, true);

const controlText = (el) => (el.getAttribute("aria-label") || el.innerText || el.getAttribute("title") || "").trim().replace(/\s+/g, " ");
// A link that would open a different answer or question (question dropdown, submission list, etc.).
function leadsElsewhere(el) {
  const link = el.closest?.("a[href]");
  if (!link) return false;
  const url = new URL(link.href, location.href);
  return url.origin === location.origin && url.pathname !== location.pathname && /\/(questions|submissions)\//.test(url.pathname);
}

// Registered on window (capture). Nothing is blocked any more; clicks are only logged.
addEventListener("click", (e) => {
  if (!e.isTrusted || !logging() || barHost.contains(e.target) || widgetHost.contains(e.target) || picking) return;
  const target = targetOf(e);
  const control = target.closest?.("button, a, [role='button'], [role='menuitem'], [role='option'], summary");
  const label = control ? controlText(control) : "";
  if (control && (NAV_TEXT.test(label) || leadsElsewhere(control))) {
    closeWidget("navigate");
    flushAttention(); snapshot("navigate");
    send("navigate", { control: label.slice(0, 60) });
    leaving = true; setTimeout(() => { leaving = false; }, 3000);
    return;
  }
  if (control && (AI_RESULTS_HEADING.test(label) || /autograder results/i.test(label))) {
    setTimeout(() => { cache = {}; send("ai_results_toggle", { expanded: aiExpanded() }); }, 300);
    return;
  }
  const region = regionOf(target);
  if (region === "ai_panel") { send("ai_interaction", { action: "click", section: sectionOf(target), control: label.slice(0, 60) || null }); return; }
  const item = rubricItemOf(target);
  if (item) {
    if (item.category) { const t = (toggles[ctx.key] ??= {}); t[item.category] = !t[item.category]; }
    send("rubric_action", { ...item, via: "click" });
    afterRubricChange();
  } else if (region === "rubric") afterRubricChange();
}, true);

document.addEventListener("keydown", (e) => {
  if (!e.isTrusted || e.target.closest?.(`${EDITABLE}, input, select`) || e.ctrlKey || e.metaKey || e.altKey) return;
  // Gradescope toggles a rubric item with the key shown on it (1, 2, Q, W, ...); the page state is read afterwards.
  if (e.key.length !== 1 || !/[0-9a-z]/i.test(e.key)) return;
  const pressed = e.key, key = ctx.key, at = Date.now();
  const log = (info) => {
    if (info.category) { const t = (toggles[key] ??= {}); t[info.category] = !t[info.category]; }
    send("rubric_action", { key, pressedKey: pressed, pressedAt: at, category: info.category, text: info.desc, band: info.band, group: info.group, itemKey: info.key, via: "key" });
    afterRubricChange();
  };
  const info = rubricItemForKey(pressed);
  if (info) return log(info);
  // Items of a collapsed group are not on the page until Gradescope expands it for this key press.
  setTimeout(() => { cache.rubric = null; const late = ctx.key === key && rubricItemForKey(pressed); if (late) log(late); }, 300);
}, true);
document.addEventListener("focusout", (e) => { if (e.target.closest?.(EDITABLE)) snapshot("blur"); }, true);
let commentTimer = null;
document.addEventListener("input", (e) => {
  if (!(e.target.closest?.(EDITABLE) || e.target.id === "pointAdjustment") || barHost.contains(e.target) || widgetHost.contains(e.target)) return;
  clearTimeout(commentTimer);
  commentTimer = setTimeout(() => snapshot("typing"), 2000);
}, true);

document.addEventListener("copy", () => {
  const sel = widget.root?.getSelection?.() ?? getSelection();
  const anchor = sel?.anchorNode;
  const el = anchor instanceof Element ? anchor : anchor?.parentElement;
  if (el && inAi(el)) send("ai_interaction", { action: "copy", section: sectionOf(el), chars: sel.toString().length });
}, true);
document.addEventListener("paste", (e) => {
  if (!e.target.closest?.(EDITABLE)) return;
  const text = e.clipboardData?.getData("text/plain") ?? "";
  const pasted = normalize(text);
  send("comment_paste", { chars: text.length, fromAi: pasted.length >= 8 && normalize(aiText()).includes(pasted) });
}, true);

// ---- Interaction trace -----------------------------------------------------------------------
// A detailed backup log, separate from the study events above: every click, key press, typing
// burst, scroll, focus and value change, and each stretch the pointer spent over one part of the
// page, each tagged with the page part (region) and the element. Saved as interactions.csv (with
// the study events merged in) and summarized per answer and region in regions.csv, so a grader's
// path through the page can be replayed later. Typed text and input values are not traced (the
// comment text is in the comment_snapshot events); text from the student's work is never logged.
let traceBuf = [];
function trace(type, node = null, data = {}) {
  if (!logging() || picking) return;
  traceBuf.push({ t: Date.now(), type, key: ctx.key, path: ctx.path, ...(node ? describe(node) : {}), ...data });
  if (traceBuf.length >= 100) flushTrace();
}
function flushTrace() {
  if (!traceBuf.length) return;
  const entries = traceBuf;
  traceBuf = [];
  try { chrome.runtime.sendMessage({ kind: "trace", entries }).catch(() => {}); } catch { /* extension reloaded */ }
}
setInterval(flushTrace, 5000);

const CONTROL = "button, a, [role='button'], [role='menuitem'], [role='option'], [role='tab'], [role='checkbox'], [role='radio'], summary, select, input, label";
// The part of the page an element is in: study_bar, ai_widget (the widget's header), ai_panel (its
// open body), navigation (Next / Previous / links to another answer or question), comment,
// rubric, submission (needs a calibrated selector) or page.
function traceRegion(node) {
  const el = node instanceof Element ? node : node?.parentElement;
  if (!el) return null;
  const root = el.getRootNode?.();
  if (root === bar) return "study_bar";
  if (root === widgetRoot) return widget.open && widget.body?.contains(el) ? "ai_panel" : "ai_widget";
  const control = el.closest?.(CONTROL);
  if (control && (NAV_TEXT.test(controlText(control)) || leadsElsewhere(control))) return "navigation";
  return regionOf(el);
}
// A short, mostly stable description of an element and its two nearest ancestors.
function shortPath(el) {
  const parts = [];
  for (let node = el, i = 0; node instanceof Element && i < 3; node = node.parentElement, i++) {
    let part = node.tagName.toLowerCase();
    if (stableId(node.id)) part += `#${node.id}`;
    part += [...node.classList].filter((c) => !/\d{3,}|^(is-|active|hover|focus|selected)/.test(c)).slice(0, 2).map((c) => `.${c}`).join("");
    const role = node.getAttribute("role");
    if (role) part += `[role=${role}]`;
    parts.unshift(part);
    if (stableId(node.id)) break;
  }
  return parts.join(" > ").slice(0, 200);
}
function describe(node) {
  const el = node instanceof Element ? node : node?.parentElement;
  if (!el) return {};
  const region = traceRegion(el);
  const control = el.closest?.(CONTROL) ?? el.closest?.(RUBRIC_ITEM); // a rubric item is labeled by its whole text
  const label = !control || region === "submission" ? null
    : (control.matches("input, select") ? control.getAttribute("aria-label") || control.getAttribute("placeholder") || control.name || control.type
      : control.matches(RUBRIC_ITEM) ? control.innerText.trim().replace(/\s+/g, " ") : controlText(control)).slice(0, 80) || null;
  return { region, section: region === "ai_panel" ? sectionOf(el) : null, target: shortPath(control ?? el), label };
}

// Pointer stretches: one "pointer" row each time the pointer moves to another region (or AI
// section), with the time it spent there. Idle time (no input for 2 minutes) is not counted.
let pointerStart = performance.now();
function endPointer() {
  const end = Math.min(performance.now(), lastInput + ATTENTION_IDLE_MS);
  const ms = end - pointerStart;
  if (hover.region && ms >= 100) trace("pointer", null, { region: hover.region, section: hover.section, ms: Math.round(ms) });
  pointerStart = performance.now();
}
function setHover(next) {
  if (next.region === hover.region && next.section === hover.section) return;
  endPointer();
  hover = next;
}

for (const type of ["click", "dblclick", "contextmenu"]) {
  addEventListener(type, (e) => {
    if (!e.isTrusted) return;
    endTyping();
    trace(type, targetOf(e), { x: Math.round(e.clientX), y: Math.round(e.clientY) });
    flushTrace(); // a click may leave the page
  }, true);
}

// Typing in a field is logged as bursts (characters and deletions), never the keys themselves.
let typing = null;
function endTyping() {
  if (!typing) return;
  clearTimeout(typing.timer);
  trace("typing", typing.el, { chars: typing.chars, deletes: typing.deletes });
  typing = null;
}
addEventListener("keydown", (e) => {
  if (!e.isTrusted || ["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(e.key)) return;
  const el = targetOf(e);
  const field = el.closest?.(`${EDITABLE}, input, select`);
  const combo = e.ctrlKey || e.metaKey || e.altKey;
  if (field && !combo && (e.key.length === 1 || e.key === "Backspace" || e.key === "Delete")) {
    if (typing && typing.el !== field) endTyping();
    typing ??= { el: field, chars: 0, deletes: 0 };
    if (e.key.length === 1) typing.chars++; else typing.deletes++;
    clearTimeout(typing.timer);
    typing.timer = setTimeout(endTyping, 2000);
    return;
  }
  endTyping();
  const name = `${e.ctrlKey ? "Ctrl+" : ""}${e.metaKey ? "Meta+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey && e.key.length > 1 ? "Shift+" : ""}${e.key === " " ? "Space" : e.key}`;
  trace("key", el, { pressed: name, inField: Boolean(field) });
}, true);

// Scrolls are logged once per burst (when scrolling stops), with start and end position.
// The window's start position is known; an element's is known from its second scroll event on
// (the first burst on an element may miss its first step, and then has no `from`).
const scrollPos = new WeakMap([[window, scrollY]]), scrollBursts = new Map();
function traceScroll(target, el, pos) {
  if (!logging()) return;
  const prev = scrollPos.get(target);
  scrollPos.set(target, pos);
  let burst = scrollBursts.get(target);
  if (!burst) { burst = { from: prev ?? null, to: pos, px: 0 }; scrollBursts.set(target, burst); }
  burst.px += Math.abs(pos - (prev ?? pos)); burst.to = pos;
  clearTimeout(burst.timer);
  burst.timer = setTimeout(() => {
    scrollBursts.delete(target);
    trace("scroll", el, { from: burst.from === null ? null : Math.round(burst.from), to: Math.round(burst.to), px: Math.round(burst.px) });
  }, 500);
}
addEventListener("scroll", () => traceScroll(window, document.documentElement, scrollY), { passive: true });
document.addEventListener("scroll", (e) => { if (e.target instanceof Element) traceScroll(e.target, e.target, e.target.scrollTop); }, { capture: true, passive: true });

document.addEventListener("focusin", (e) => {
  const el = targetOf(e);
  if (el.closest?.(`${EDITABLE}, input, select`)) trace("focus", el);
}, true);
// Value changes of choices (dropdowns, checkboxes, radios) and the point adjustment; other inputs
// are logged without their value.
document.addEventListener("change", (e) => {
  const el = targetOf(e);
  let value = null;
  if (el instanceof HTMLSelectElement) value = el.selectedOptions[0]?.textContent.trim().slice(0, 80) ?? null;
  else if (el.type === "checkbox" || el.type === "radio") value = el.checked;
  else if (el.id === "pointAdjustment") value = el.value;
  trace("change", el, { value });
}, true);
addEventListener("blur", (e) => { if (e.target === window) { endTyping(); trace("window_blur"); } });
addEventListener("focus", (e) => { if (e.target === window) trace("window_focus"); });

// ---- AI feedback widget ----------------------------------------------------------------------
// A collapsed card at the top of the rubric column. Closed, it shows only "AI feedback for Q3.1";
// open, it shows this question's section(s) from the autograder output. Gradescope's own block is
// hidden by hide-ai.css; if the widget cannot be built the block is restored (fallback).

const widgetHost = document.createElement("div");
widgetHost.className = "gs-study-ai-widget";
const widgetRoot = widgetHost.attachShadow({ mode: "open" });
widgetRoot.innerHTML = `
  <style>
    :host { all: initial; display: block; margin: 0 0 12px; font: 14px/1.45 system-ui, sans-serif; color: #202124; }
    .card { border: 1px solid #c3d4f0; border-radius: 10px; background: #f3f7ff; overflow: hidden; }
    .toggle { all: unset; box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%;
      padding: 10px 14px; cursor: pointer; font-weight: 600; color: #174ea6; }
    .toggle:hover { background: #e8f0fe; }
    .toggle:focus-visible { outline: 2px solid #1a73e8; outline-offset: -2px; }
    .toggle .chev { font-size: 12px; color: #5f6368; }
    .tag { font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: #5f6368; margin-left: auto; }
    .body { border-top: 1px solid #c3d4f0; background: #fff; max-height: 55vh; overflow: auto; padding: 4px 14px 12px; }
    .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; padding: 8px 0 6px; font-weight: 600; }
    .band { display: inline-block; padding: 1px 8px; border-radius: 999px; background: #174ea6; color: #fff; font-weight: 700; }
    .title { color: #3c4043; font-weight: 500; }
    section { margin: 0 0 10px; }
    section + section { border-top: 1px dashed #dadce0; padding-top: 8px; }
    .text { white-space: pre-wrap; }
    .text p { margin: 0 0 .6em; }
    .text pre { white-space: pre-wrap; font: inherit; margin: 0; }
    .text code { font: 500 .92em/1.3 ui-monospace, Menlo, monospace; background: #f1f3f4; padding: 0 3px; border-radius: 3px; }
    .text strong { font-weight: 600; }
    .note { color: #5f6368; font-size: 12.5px; margin: 6px 0 0; }
    .hide { all: unset; cursor: pointer; color: #174ea6; font-weight: 600; padding: 6px 0 0; display: inline-block; }
    .hide:focus-visible { outline: 2px solid #1a73e8; }
    [hidden] { display: none !important; }
  </style>
  <div class="card">
    <button class="toggle" type="button" aria-expanded="false"><span class="label">AI feedback</span><span class="tag">study</span><span class="chev">▸ Show</span></button>
    <div class="body" hidden></div>
  </div>`;
const $w = (sel) => widgetRoot.querySelector(sel);
let widget = { key: null, state: "none", open: false, openedAt: 0, opens: 0, sections: [], match: null, aiBand: "", body: null, root: widgetRoot };
let widgetBuild = null;

function setFallback(reason) {
  document.documentElement.classList.add("gs-study-ai-fallback");
  widget.state = "fallback"; widget.match = "fallback";
  widgetHost.remove();
  send("ai_widget_fallback", { reason });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForSections() {
  const until = performance.now() + AI_WIDGET.sectionWaitMs;
  while (performance.now() < until) {
    cache.sections = null;
    const sections = aiSections();
    if (sections.length) return sections;
    await sleep(250);
  }
  return [];
}
const titleWords = (text) => new Set(words(text).filter((w) => w.length > 3));
// This question's section(s): the configured map, else the section whose title shares the most
// words with the Gradescope question title, else every section.
function pickSections(sections) {
  const mapped = AI_SECTION_MAP[ctx.ids.question];
  if (mapped) {
    const list = sections.filter((s) => mapped.includes(s.id));
    if (list.length) return { list, match: "map" };
  }
  const q = questionInfo();
  if (q) {
    const qw = titleWords(q.title);
    let best = null, bestScore = 0, tie = false;
    for (const s of sections) {
      let score = 0;
      for (const w of titleWords(s.title)) if (qw.has(w)) score++;
      if (score > bestScore) { best = s; bestScore = score; tie = false; } else if (score === bestScore && score > 0) tie = true;
    }
    if (best && !tie) return { list: [best], match: "title" };
  }
  return { list: sections, match: "all" };
}
function ensureWidget() {
  if (!AI_WIDGET.enabled || !ctx.key || !onCoursePage()) return;
  if (widget.key === ctx.key && widget.state !== "none") return;
  if (widgetBuild) return;
  widgetBuild = buildWidget().catch((err) => { reportError("widget", err); setFallback("error"); }).finally(() => { widgetBuild = null; });
}
async function buildWidget() {
  const key = ctx.key;
  widget = { ...widget, key, state: "building", open: false, openedAt: 0, opens: 0, sections: [], match: null, aiBand: "", body: null };
  widgetHost.remove();
  let sections = aiSections();
  if (!sections.length) {
    const toggle = query(AI_WIDGET.toggleSelector);
    if (!toggle) return setFallback("no_toggle");
    if (toggle.getAttribute("aria-expanded") !== "true") toggle.click(); // synthetic: not logged as the grader's
    sections = await waitForSections();
    if (ctx.key !== key) return; // moved on meanwhile
    if (!sections.length) return setFallback("no_sections");
  }
  const mount = query(AI_WIDGET.mount) ?? query(".submissionGraderSidebar");
  if (!mount) return setFallback("no_mount");
  const { list, match } = pickSections(sections);
  const q = questionInfo();
  Object.assign(widget, { state: "ready", sections: list, match, aiBand: list.map((s) => s.mark).filter(Boolean).join("/") });
  $w(".label").textContent = `AI feedback${q ? ` for Q${q.number}` : ""}${match === "all" ? ` (${list.length} sections)` : ""}`;
  $w(".toggle").setAttribute("aria-expanded", "false");
  $w(".chev").textContent = "▸ Show";
  const body = $w(".body");
  body.hidden = true;
  body.replaceChildren(...list.map((s) => {
    const sec = document.createElement("section");
    sec.dataset.section = s.id;
    const head = document.createElement("div");
    head.className = "head";
    if (s.mark) { const band = document.createElement("span"); band.className = "band"; band.textContent = s.needsReview ? "needs review" : s.mark; head.append(band); }
    const title = document.createElement("span"); title.className = "title"; title.textContent = `${s.id} · ${s.title}`; head.append(title);
    const text = document.createElement("div"); text.className = "text";
    const src = s.el.querySelector(".testCase--body") ?? s.el;
    text.append(...[...src.childNodes].map((n) => n.cloneNode(true)));
    sec.append(head, text);
    return sec;
  }), Object.assign(document.createElement("button"), { className: "hide", type: "button", textContent: "▴ Hide" }));
  widget.body = body;
  mount.prepend(widgetHost);
  send("ai_widget_ready", { match, sectionIds: list.map((s) => s.id), aiBand: widget.aiBand, sectionCount: sections.length });
  snapshot("widget_ready");
}
function openWidget() {
  if (widget.state !== "ready" || widget.open) return;
  widget.open = true; widget.openedAt = performance.now(); widget.opens++;
  widget.body.hidden = false;
  $w(".toggle").setAttribute("aria-expanded", "true");
  $w(".chev").textContent = "▾ Shown";
  send("ai_widget_opened", { sectionIds: widget.sections.map((s) => s.id), aiBand: widget.aiBand, opens: widget.opens });
  lastInput = performance.now();
}
function closeWidget(reason) {
  if (!widget.open) return;
  widget.open = false;
  if (widget.body) widget.body.hidden = true;
  $w(".toggle").setAttribute("aria-expanded", "false");
  $w(".chev").textContent = "▸ Show";
  send("ai_widget_closed", { reason, openMs: Math.round(performance.now() - widget.openedAt) });
}
widgetRoot.addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (!button) return;
  if (button.classList.contains("toggle")) return widget.open ? closeWidget("toggle") : openWidget();
  if (button.classList.contains("hide")) return closeWidget("hide");
});
widgetRoot.addEventListener("scroll", (e) => {
  if (e.target !== widget.body) return;
  traceScroll(widget.body, widget.body, e.target.scrollTop);
  attention.aiScrollPx += Math.abs(e.target.scrollTop - (widget.lastScrollTop ?? 0));
  widget.lastScrollTop = e.target.scrollTop;
  markInput();
}, true);
widgetRoot.addEventListener("keydown", (e) => { if (e.key === "Escape" && widget.open) closeWidget("escape"); });
// Pointer position inside the widget, set here because the page-level listener only sees the host.
widgetRoot.addEventListener("mouseover", (e) => {
  const inBody = Boolean(widget.open && widget.body?.contains(e.target));
  setHover({ region: inBody ? "ai_panel" : "ai_widget", section: inBody ? e.target.closest?.("[data-section]")?.dataset.section ?? null : null });
});

// ---- Study bar -------------------------------------------------------------------------------
// A compact bar pinned to the top of every Gradescope grading page (draggable, like a screen-share
// bar). Before a session it offers Start; during one it shows logging state, the open answer
// and its timer, Skip, Pause and End. Pausing also covers the page.

const barHost = document.createElement("div");
const bar = barHost.attachShadow({ mode: "open" });
bar.innerHTML = `
  <style>
    :host { all: initial; }
    /* All bar sizes are in em, so A−/A+ (which change --scale) resize the bar and let it reflow to fit the window. */
    .wrap { position: fixed; top: 8px; left: 50%; transform: translateX(-50%); z-index: 2147483646; font: calc(12px * var(--scale, 1))/1.3 system-ui, sans-serif;
      display: grid; gap: .33em; justify-items: center; width: max-content; max-width: calc(100vw - 16px); }
    .wrap.moved { transform: none; }
    .bar { display: flex; align-items: center; gap: .5em; flex-wrap: wrap; justify-content: center; padding: .5em .66em; border-radius: .85em;
      background: #202124; color: #e8eaed; box-shadow: 0 4px 16px rgba(0,0,0,.35); }
    .grip { cursor: move; color: #9aa0a6; user-select: none; padding: 0 .15em; letter-spacing: -.15em; }
    .sep { width: 1px; align-self: stretch; background: #5f6368; }
    .overview { color: #bdc1c6; }
    .who { color: #9aa0a6; font-variant-numeric: tabular-nums; }
    .rec { display: flex; align-items: center; gap: .4em; white-space: nowrap; }
    .dot { width: .75em; height: .75em; border-radius: 50%; background: #9aa0a6; }
    .dot.on { background: #81c995; box-shadow: 0 0 0 .25em rgba(129,201,149,.25); }
    .entry { display: flex; align-items: baseline; gap: .5em; white-space: nowrap; }
    .q { font-weight: 600; max-width: 16em; overflow: hidden; text-overflow: ellipsis; }
    .clock { font-variant-numeric: tabular-nums; font-weight: 700; font-size: 1.17em; color: #fff; }
    .qtotal { color: #9aa0a6; font-variant-numeric: tabular-nums; }
    .tools { display: flex; gap: .25em; }
    button { font: inherit; cursor: pointer; border-radius: .5em; padding: .33em .75em; border: 1px solid #5f6368; background: #3c4043; color: #e8eaed; white-space: nowrap; }
    button:hover { background: #4a4e52; }
    button.primary { background: #8ab4f8; border-color: #8ab4f8; color: #202124; font-weight: 600; }
    button.end { background: #c5221f; border-color: #c5221f; color: #fff; }
    button.icon { padding: .33em .5em; }
    input { font: inherit; padding: .33em .5em; border-radius: .5em; border: 1px solid #5f6368; background: #303134; color: #e8eaed; width: 24em; max-width: 60vw; }
    .msg { padding: .5em .85em; border-radius: .66em; background: #fef7e0; color: #3c2a00; box-shadow: 0 2px 8px rgba(0,0,0,.2); display: flex; gap: .5em; align-items: center; flex-wrap: wrap; }
    .shake { animation: shake .35s ease-in-out 2; }
    @keyframes shake { 25% { transform: translateX(-4px); } 75% { transform: translateX(4px); } }
    .overlay { position: fixed; inset: 0; z-index: 2147483645; background: #202124; color: #e8eaed; display: grid; place-content: center;
      text-align: center; gap: 12px; font: 15px/1.5 system-ui, sans-serif; }
    .overlay b { font-size: 22px; }
    .overlay button { justify-self: center; font-size: 15px; padding: 8px 18px; }
    .paused .full { display: none !important; }
    /* Minimized: only the logging state and Pause. */
    .min > :not(.keep), .min .rec-text { display: none !important; }
    [hidden] { display: none !important; }
  </style>
  <div class="overlay" hidden><b>Paused</b><div>Grading time and logging are paused,<br>and this page is hidden while you're away.</div><button class="primary resume">Resume grading</button></div>
  <div class="wrap">
    <div class="bar" role="toolbar" aria-label="Grading study">
      <span class="grip keep" title="Drag to move">⋮⋮</span>
      <span data-view="idle"><b>Grading study</b></span>
      <input data-view="idle" class="code" placeholder="Paste your grader ID" maxlength="64" spellcheck="false" aria-label="Grader ID">
      <button data-view="idle" class="primary go">Start session</button>
      <span data-view="live" class="who full" title=""></span>
      <span data-view="live" class="rec keep"><span class="dot"></span><span class="rec-text"></span></span>
      <span data-view="live" class="sep full"></span>
      <span data-view="live" class="overview">Not grading right now. Open a question to grade; timing starts automatically.</span>
      <span data-view="live" data-answer class="entry"><span class="q"></span><span class="clock" title="Time on this answer">00:00</span><span class="qtotal full" title="Total time on this question"></span></span>
      <span data-view="live" data-answer class="sep full"></span>
      <button data-view="live" data-answer class="skip full" title="Leave this answer for now and come back later">Skip ⏭</button>
      <span data-view="live" class="sep full"></span>
      <button data-view="live" class="pause keep" title="Pause the timer and logging">⏸ Pause</button>
      <button data-view="live" class="end" title="End the session and save files">■ End</button>
      <span class="tools"><button class="icon size" data-step="-1" title="Make the bar smaller">A−</button><button class="icon size" data-step="1" title="Make the bar larger">A+</button><button class="icon help" title="How this works">?</button></span>
      <button class="icon min-btn keep" title="Minimize">–</button>
    </div>
    <div class="msg" hidden></div>
  </div>`;
const $b = (sel) => bar.querySelector(sel);
let ui = { minimized: false, left: null, top: null, scale: 1 };
const SCALE_MIN = 0.8, SCALE_MAX = 2;
let endArmed = false;
let msgTimer = null;

function showMessage(text, shake = false) {
  const msg = $b(".msg");
  msg.textContent = text;
  msg.hidden = false;
  if (shake) { const b = $b(".bar"); b.classList.remove("shake"); void b.offsetWidth; b.classList.add("shake"); ui.minimized = false; renderBar(); }
  clearTimeout(msgTimer);
  msgTimer = setTimeout(hideMessage, 6000);
}
function hideMessage() { $b(".msg").hidden = true; }

bar.addEventListener("click", async (e) => {
  const button = e.target.closest("button");
  if (!button) return;
  if (button.classList.contains("help")) return command("openTutorial");
  if (button.classList.contains("min-btn")) { ui.minimized = !ui.minimized; chrome.storage.local.set({ barUi: ui }); return renderBar(); }
  if (button.classList.contains("size")) {
    ui.scale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, Math.round(((ui.scale ?? 1) + Number(button.dataset.step) * 0.1) * 10) / 10));
    chrome.storage.local.set({ barUi: ui });
    return place();
  }
  if (button.classList.contains("go")) {
    const graderId = $b(".code").value;
    const error = graderIdError(graderId);
    if (error) { showMessage(error, true); return $b(".code").focus(); }
    const result = await command("startSession", { graderId });
    if (result?.error) showMessage(result.error);
    return;
  }
  if (button.classList.contains("pause")) {
    if (status.paused) return command("resume");
    setHover({ region: null, section: null }); endTyping(); flushTrace();
    flushAttention(); snapshot("pause");
    return command("pause");
  }
  if (button.classList.contains("resume")) return command("resume");
  if (button.classList.contains("skip")) return skip();
  if (button.classList.contains("end")) {
    if (!endArmed) {
      endArmed = true;
      showMessage("Click ■ End again to end the session and save your files.");
      setTimeout(() => { endArmed = false; }, 5000);
      return;
    }
    endArmed = false;
    closeWidget("session_end");
    setHover({ region: null, section: null }); endTyping(); flushTrace();
    flushAttention(); snapshot("session_end");
    await command("endSession");
    showMessage("Session ended. Your logs are being saved to Downloads/grading-study/.");
  }
});
bar.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter" && e.target.classList.contains("code")) $b(".go").click(); });
$b(".grip").addEventListener("mousedown", (e) => {
  const box = $b(".wrap").getBoundingClientRect(), dx = e.clientX - box.left, dy = e.clientY - box.top;
  const move = (m) => { ui.left = Math.max(0, m.clientX - dx); ui.top = Math.max(0, m.clientY - dy); place(); };
  const up = () => { removeEventListener("mousemove", move, true); removeEventListener("mouseup", up, true); chrome.storage.local.set({ barUi: ui }); };
  addEventListener("mousemove", move, true); addEventListener("mouseup", up, true);
  e.preventDefault();
});
function place() {
  $b(".wrap").style.setProperty("--scale", ui.scale ?? 1);
  if (ui.left === null) return;
  $b(".wrap").classList.add("moved");
  Object.assign($b(".wrap").style, { left: `${Math.min(ui.left, innerWidth - 160)}px`, top: `${Math.min(ui.top, innerHeight - 40)}px` });
}
function clock(ms) {
  const s = Math.floor((ms ?? 0) / 1000);
  const mm = String(Math.floor(s / 60) % 60).padStart(2, "0"), ss = String(s % 60).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm}:${ss}` : `${mm}:${ss}`;
}
const onCoursePage = () => /^\/courses\/\d+/.test(location.pathname) && inStudyCourse();
function renderBar() { try { drawBar(); } catch (err) { reportError("bar", err); } }
function drawBar() {
  if (!onCoursePage()) { barHost.remove(); return; }
  if (!barHost.isConnected) { document.documentElement.append(barHost); place(); }
  const view = !status.active ? "idle" : "live";
  $b(".bar").classList.toggle("min", ui.minimized);
  $b(".min-btn").textContent = ui.minimized ? "⤢" : "–";
  $b(".min-btn").title = ui.minimized ? "Show the full bar" : "Minimize";
  $b(".bar").classList.toggle("paused", status.paused);
  $b(".pause").textContent = status.paused ? "▶ Resume" : "⏸ Pause";
  $b(".pause").classList.toggle("primary", status.paused);
  bar.querySelectorAll("[data-view]").forEach((el) => {
    el.hidden = el.dataset.view !== view || ("answer" in el.dataset && !ctx.key) || (el.classList.contains("overview") && Boolean(ctx.key));
  });
  $b(".overlay").hidden = !(status.active && status.paused);
  if (view === "idle") {
    if (!$b(".code").value && status.graderId) $b(".code").value = status.graderId;
    return;
  }
  $b(".who").textContent = `Grader ${status.graderId.slice(0, 8)}`;
  $b(".who").title = `Grader ID ${status.graderId}`;
  $b(".dot").classList.toggle("on", !status.paused);
  $b(".rec-text").textContent = status.paused ? "Paused" : "Logging";
  const q = questionInfo();
  $b(".q").textContent = q ? `Q${q.number} ${q.title}` : `Question ${ctx.ids.question ?? ""}`;
  $b(".q").title = `Submission ${ctx.ids.submission ?? ""}`;
  $b(".clock").textContent = clock(entryMs[ctx.key]);
  const prefix = ctx.ids.question ? `q${ctx.ids.question}-` : null;
  const total = prefix ? Object.entries(entryMs).filter(([k]) => k.startsWith(prefix)).reduce((sum, [, ms]) => sum + ms, 0) : 0;
  $b(".qtotal").textContent = prefix ? `Q total ${clock(total)}` : "";
}

// ---- Calibration (researcher tool) -----------------------------------------------------------

const pickBox = document.createElement("div");
Object.assign(pickBox.style, { position: "fixed", zIndex: "2147483647", pointerEvents: "none", outline: "3px solid #1a73e8", background: "rgba(26,115,232,.12)" });
const toast = document.createElement("div");
Object.assign(toast.style, { position: "fixed", right: "12px", bottom: "56px", zIndex: "2147483647", pointerEvents: "none", maxWidth: "420px",
  background: "#202124", color: "#fff", font: "13px/1.4 system-ui, sans-serif", padding: "8px 12px", borderRadius: "6px" });
let toastTimer = null;
function showToast(text, ms = 5000) {
  toast.textContent = text;
  document.documentElement.append(toast);
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => toast.remove(), ms);
}
function highlight(el) {
  picking.el = el;
  const r = el.getBoundingClientRect();
  Object.assign(pickBox.style, { top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` });
}
const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
const pickListeners = [
  ["mousemove", (e) => highlight(e.target)],
  ["mousedown", swallow], ["mouseup", swallow], ["pointerdown", swallow], ["pointerup", swallow],
  ["click", (e) => { swallow(e); choose(); }],
  ["keydown", (e) => {
    swallow(e);
    if (e.key === "Escape") { stopPick(); showToast("Selection cancelled."); }
    else if (e.key === "ArrowUp" && picking.el?.parentElement && picking.el.parentElement !== document.documentElement) highlight(picking.el.parentElement);
    else if (e.key === "Enter") choose();
  }]
];
function startPick(region) {
  stopPick();
  picking = { region, el: null };
  document.documentElement.append(pickBox);
  showToast(`Click the ${REGIONS[region].label}. ↑ selects the parent element, Enter confirms, Esc cancels.`, 0);
  for (const [type, fn] of pickListeners) addEventListener(type, fn, true);
}
function stopPick() {
  if (!picking) return;
  for (const [type, fn] of pickListeners) removeEventListener(type, fn, true);
  pickBox.remove();
  setTimeout(() => { picking = null; }, 0);
}
const stableId = (id) => id && !/\d{3,}/.test(id);
function selectorFor(el) {
  if (stableId(el.id)) return `#${CSS.escape(el.id)}`;
  const parts = [];
  for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
    if (node !== el && stableId(node.id)) { parts.unshift(`#${CSS.escape(node.id)}`); return parts.join(" > "); }
    const classes = [...node.classList].filter((c) => !/\d{3,}|^(is-|active|hover|focus|selected)/.test(c)).slice(0, 2);
    let part = node.tagName.toLowerCase() + classes.map((c) => `.${CSS.escape(c)}`).join("");
    if (!classes.length && node.parentElement) part += `:nth-of-type(${[...node.parentElement.children].filter((c) => c.tagName === node.tagName).indexOf(node) + 1})`;
    parts.unshift(part);
    const selector = parts.join(" > ");
    if (classes.length && document.querySelectorAll(selector).length === 1) return selector;
  }
  return parts.join(" > ");
}
async function choose() {
  const { region, el } = picking ?? {};
  if (!el) return;
  stopPick();
  const selector = selectorFor(el);
  const { selectors: saved = {} } = await chrome.storage.local.get("selectors");
  await chrome.storage.local.set({ selectors: { ...saved, [region]: selector } });
  showToast(`${REGIONS[region].label} saved: ${selector}`);
}
function probe() {
  cache = {};
  const regions = {};
  for (const region of Object.keys(REGIONS)) {
    const selector = selectors[region];
    let matches = 0, chars = 0;
    try {
      const els = selector ? document.querySelectorAll(selector) : [];
      matches = els.length; chars = els[0]?.innerText.trim().length ?? 0;
    } catch { matches = -1; }
    regions[region] = { selector, matches, chars };
  }
  return {
    version: chrome.runtime.getManifest().version, barShown: barHost.isConnected,
    course: ctx.ids.course ?? null, studyCourse: inStudyCourse(),
    key: ctx.key, question: questionInfo(), regions,
    aiResults: aiResultsBlock() ? (aiExpanded() ? "found, expanded" : "found, collapsed") : "not found",
    sections: aiSections().map(({ id, mark, needsReview }) => (needsReview ? `${id}:needs review` : `${id}:${mark || "?"}`)),
    widget: { state: widget.state, match: widget.match, sections: widget.sections.map((s) => s.id), aiBand: widget.aiBand, open: widget.open, opens: widget.opens },
    gradeGroupMode: gradeGroupMode(), pointAdjustment: pointAdjustment(),
    rubric: rubricItems().map(({ desc, points, key, group, band, category, applied }) => ({ text: desc.slice(0, 80), points, key, group, band, category, applied })),
    commentBoxes: document.querySelectorAll(EDITABLE).length
  };
}
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.kind === "pick") { startPick(msg.region); reply({ ok: true }); }
  if (msg.kind === "probe") reply(probe());
});

function loadAnswers(saved) {
  answers = saved?.answers ?? {};
  lastEntry = saved?.lastEntry ?? null;
}
chrome.storage.local.get(["studyStatus", "selectors", "studyAnswers", "studyEntryMs", "barUi"]).then((saved) => {
  status = { ...status, ...saved.studyStatus };
  selectors = { ...DEFAULT_SELECTORS, ...saved.selectors };
  loadAnswers(saved.studyAnswers);
  entryMs = saved.studyEntryMs ?? {};
  ui = { ...ui, ...saved.barUi };
  announce(); renderBar(); ensureWidget();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.selectors) selectors = { ...DEFAULT_SELECTORS, ...changes.selectors.newValue };
  if (changes.studyAnswers) loadAnswers(changes.studyAnswers.newValue);
  if (changes.studyEntryMs) {
    // Another tab may also be timing answers; keep the larger count for each.
    const incoming = changes.studyEntryMs.newValue ?? {};
    entryMs = Object.keys(incoming).length ? Object.fromEntries([...new Set([...Object.keys(entryMs), ...Object.keys(incoming)])]
      .map((k) => [k, Math.max(entryMs[k] ?? 0, incoming[k] ?? 0)])) : {};
  }
  if (changes.studyStatus) {
    const was = logging();
    status = { ...status, ...changes.studyStatus.newValue };
    if (!was && logging()) { announce(); if (widget.state === "ready") send("ai_widget_ready", { match: widget.match, sectionIds: widget.sections.map((s) => s.id), aiBand: widget.aiBand, sectionCount: aiSections().length, replay: true }); }
    renderBar();
  }
});
