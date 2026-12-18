// Single writer for the event log. Content scripts and the popup send messages here so events
// are appended in one place and in order.
importScripts("config.js");
const IDLE_SECONDS = 120;
let state = null;
let ready = null;
let saveTimer = null;
let saving = Promise.resolve();

function load() {
  ready ??= chrome.storage.local.get("studyState").then(({ studyState }) => {
    state = studyState ?? { sessionActive: false, events: [] };
  });
  return ready;
}
function persist() {
  clearTimeout(saveTimer); saveTimer = null;
  saving = saving.then(() => chrome.storage.local.set({ studyState: state }));
  return saving;
}
function scheduleSave() { saveTimer ??= setTimeout(persist, 1000); }
function publishStatus() {
  return chrome.storage.local.set({ studyStatus: {
    active: Boolean(state.sessionActive), paused: Boolean(state.paused), graderId: state.graderId ?? ""
  } });
}
function addEvent(type, data = {}) {
  const t = Date.now();
  state.events.push({ t, ts: new Date(t).toISOString(), graderId: state.graderId ?? null, sessionId: state.sessionId ?? null, type, ...data });
}
// Downloads/grading-study/grader-<ID>/<local start date>_<time>/ holds everything from one session.
function sessionFolder(graderId, start) {
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}_${pad(start.getHours())}-${pad(start.getMinutes())}-${pad(start.getSeconds())}`;
  return `grading-study/grader-${graderId.replace(/[^\w-]+/g, "_")}/${stamp}`;
}

// The interaction trace (content.js) is kept apart from the study events, in chunks of up to
// TRACE_CHUNK entries under "trace:<sessionId>:<n>", so a save rewrites only the newest chunk.
const TRACE_CHUNK = 2000;
const traceKey = (sid, n) => `trace:${sid}:${n}`;
let traceTail = null;
let traceTimer = null;
let traceQueue = Promise.resolve();
async function storedChunk(key) { return (await chrome.storage.local.get(key))[key] ?? null; }
async function appendTrace(entries) {
  const sid = state.sessionId;
  if (traceTail?.sid !== sid) {
    let n = 0;
    while (await storedChunk(traceKey(sid, n + 1))) n++;
    traceTail = { sid, n, entries: (await storedChunk(traceKey(sid, n))) ?? [] };
  }
  traceTail.entries.push(...entries);
  if (traceTail.entries.length >= TRACE_CHUNK) {
    await writeTrace();
    traceTail = { sid, n: traceTail.n + 1, entries: [] };
  } else traceTimer ??= setTimeout(() => { traceQueue = traceQueue.then(writeTrace); }, 2000);
}
async function writeTrace() {
  clearTimeout(traceTimer); traceTimer = null;
  if (traceTail?.entries.length) await chrome.storage.local.set({ [traceKey(traceTail.sid, traceTail.n)]: traceTail.entries });
}
const flushTrace = () => (traceQueue = traceQueue.then(writeTrace).catch(() => {}));

// At End, a small extension page writes the session's log files to Downloads (a service worker
// cannot create the blob URLs that chrome.downloads needs) and tells the grader what was saved.
function openSavePage(sessionId) {
  return chrome.tabs.create({ url: chrome.runtime.getURL(`saved.html?session=${encodeURIComponent(sessionId)}`) });
}

const handlers = {
  getState: () => ({
    sessionActive: Boolean(state.sessionActive), paused: Boolean(state.paused), graderId: state.graderId ?? "",
    startedAt: state.startedAt ?? null,
    current: state.current ?? null, submissionsSeen: state.submissionsSeen?.length ?? 0,
    eventCount: state.events.length, sessionFolder: state.sessionFolder ?? null, lastGradescopeTab: state.lastGradescopeTab ?? null
  }),

  flush: () => flushTrace().then(persist).then(() => ({ ok: true })),

  seenGradescope: (_msg, sender) => { state.lastGradescopeTab = sender.tab?.id ?? state.lastGradescopeTab; return { ok: true }; },

  async startSession({ graderId }) {
    const error = graderIdError(graderId);
    if (error) return { error };
    graderId = normalizeGraderId(graderId);
    if (state.sessionActive) return { error: "A session is already active." };
    Object.assign(state, {
      sessionActive: true, sessionId: crypto.randomUUID(), graderId, captureText: true,
      startedAt: new Date().toISOString(), paused: false, current: null, submissionsSeen: []
    });
    state.sessionFolder = sessionFolder(graderId, new Date(state.startedAt));
    addEvent("session_started", { graderId, sessionFolder: state.sessionFolder, extensionVersion: chrome.runtime.getManifest().version, userAgent: navigator.userAgent });
    await persist(); await publishStatus();
    await chrome.storage.local.remove(["studyAnswers", "studyEntryMs"]);
    return { ok: true };
  },

  async endSession() {
    if (!state.sessionActive) return { ok: true };
    addEvent("session_ended");
    Object.assign(state, { sessionActive: false, paused: false, current: null });
    await flushTrace();
    await persist(); await publishStatus();
    await openSavePage(state.sessionId);
    return { ok: true };
  },

  async pause() {
    if (!state.sessionActive || state.paused) return { ok: true };
    addEvent("paused"); state.paused = true;
    await persist(); await publishStatus();
    return { ok: true };
  },

  async resume() {
    if (!state.sessionActive || !state.paused) return { ok: true };
    state.paused = false; addEvent("resumed");
    await persist(); await publishStatus();
    return { ok: true };
  },

  async mark({ note }) {
    if (!state.sessionActive) return { ok: false };
    addEvent("marker", { note: note || null, currentKey: state.current?.key ?? null });
    await persist();
    return { ok: true };
  },

  log({ event }, sender) {
    if (!state.sessionActive || state.paused) return { logged: false };
    const tabId = sender.tab?.id ?? null;
    if (event.type === "page_context") {
      state.lastGradescopeTab = tabId;
      const key = event.key ?? null;
      if (key === (state.current?.key ?? null) && (!key || tabId === state.current.tabId)) return { logged: false };
      state.current = key ? { key, tabId, since: Date.now() } : null;
      if (key && !state.submissionsSeen.includes(key)) state.submissionsSeen.push(key);
      addEvent("page_changed", { tabId, key, ids: event.ids, path: event.path });
    } else addEvent(event.type, { ...event, tabId });
    scheduleSave();
    return { logged: true };
  },

  trace({ entries }, sender) {
    if (!state.sessionActive || state.paused || !Array.isArray(entries)) return { logged: false };
    const tabId = sender.tab?.id ?? null;
    traceQueue = traceQueue.then(() => appendTrace(entries.map((e) => ({ ...e, tabId })))).catch(() => {});
    return traceQueue.then(() => ({ logged: true }));
  },

  openTutorial: () => chrome.tabs.create({ url: chrome.runtime.getURL("tutorial.html") }).then(() => ({ ok: true })),

  async clear() {
    if (state.sessionActive) return { error: "End the session before clearing logs." };
    state = { sessionActive: false, events: [], graderId: state.graderId };
    await persist();
    await flushTrace();
    traceTail = null;
    await chrome.storage.local.remove(Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith("trace:")));
    await chrome.storage.local.remove(["studyAnswers", "studyEntryMs"]);
    return { ok: true };
  }
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const handler = handlers[msg.kind];
  if (!handler) return false;
  load().then(() => handler(msg, sender)).then(reply, (err) => reply({ error: String(err) }));
  return true;
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") chrome.tabs.create({ url: chrome.runtime.getURL("tutorial.html") });
  // Versions before 0.12 recorded the screen. Drop any video pieces and recording list they left
  // in the browser; videos already saved to Downloads are untouched.
  if (reason === "update") {
    indexedDB.deleteDatabase("grading-study-recordings");
    chrome.storage.local.remove("recordings");
  }
});

chrome.idle.setDetectionInterval(IDLE_SECONDS);
chrome.idle.onStateChanged.addListener((idleState) => load().then(() => {
  if (!state.sessionActive || state.paused) return;
  addEvent("idle_state", { state: idleState });
  scheduleSave();
}));
