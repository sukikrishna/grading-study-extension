// Derives analysis tables from the raw event stream at export time, so the raw events stay the
// source of truth and these definitions can be revised later without re-collecting:
//   summarize()           one row per answer (question × submission) per session
//   summarizeByQuestion() one row per question, aggregating those answers
// README "Data collected" documents each column.
function blankRow(sessionId, key, session) {
  return {
    // identity
    grader_id: session?.graderId ?? "", session_id: sessionId,
    question_number: "", question_title: "", question_id: "", submission_id: "", course_id: "", assignment_id: "",
    answer_key: key, first_opened: "", visits: 0,
    // efficiency
    active_ms: 0, time_on_page_ms: 0, time_to_rubric_ms: "",
    // AI output shown (the widget's section for this question)
    ai_sections_found: 0, ai_section_count: "", ai_match: "", ai_band: "", ai_marks: "", ai_needs_review: "",
    // AI feedback seen and read (widget)
    ai_seen: 0, ai_opens: 0, ai_first_open_ms: "", ai_open_ms: 0, ai_read_ms: 0, ai_scroll_px: 0, ai_results_opened: 0,
    // the grader's verdict and grade (read from the rubric)
    rubric_verdict: "", verdict_conflict: 0, tf_band: "", band_count: 0, band_agree: "", point_adjustment: "", grade_group_mode: "",
    rubric_items_applied: "", rubric_points: "", rubric_source: "", rubric_actions: 0,
    // derived AI use and workflow
    ai_use: "", status: "", skips: 0,
    // grader's added feedback
    comment_chars: "", comment_ai_overlap: "", comment_pastes: 0, comment_pastes_from_ai: 0,
    // engagement
    hover_ai_panel_ms: 0, hover_rubric_ms: 0, hover_submission_ms: 0, comment_focus_ms: 0, scroll_px: 0,
    ai_section_hover_s: "", ai_section_clicks: "", ai_copies: 0, markers: 0,
    _firstT: null, _toggles: {}, _dom: null, _sectionHover: {}, _sectionClicks: {}
  };
}
const VERDICT_ORDER = ["ai_error", "ai_correct_with_comments", "ai_correct"];
const strongest = (categories) => VERDICT_ORDER.find((c) => categories.includes(c)) ?? (categories.length ? "other" : "none");
const add = (obj, key, n) => { obj[key] = (obj[key] ?? 0) + n; };
const joinMap = (obj, scale = 1) => Object.entries(obj).map(([k, v]) => `${k}:${Math.round((v / scale) * 10) / 10}`).join(";");
// Derived AI-use categories (answers.csv ai_use).
const USAGE_KEYS = ["not_seen", "kept", "edited", "seen_only"];

// How the grader used the AI feedback, from what the page recorded rather than a self-report:
//   not_seen   the widget was never opened on this answer
//   edited     seen, and the grader changed something: NOT CONFIRMED applied, a different band
//              than the AI's, a point adjustment, or a comment written
//   kept       seen, and CONFIRMED applied or the AI's band applied, with no comment or adjustment
//   seen_only  seen, but nothing applied or written (yet)
// Contradictory rubric states (both verdicts, or several bands) are flagged in verdict_conflict
// and band_count rather than guessed; band_agree is blank unless exactly one band is applied.
function deriveAiUse(r) {
  if (!r.ai_seen) return "not_seen";
  const adjusted = r.point_adjustment !== "" && Number(r.point_adjustment) !== 0;
  const disagreed = r.rubric_verdict === "ai_error" || r.band_agree === 0 || adjusted || (r.comment_chars !== "" && r.comment_chars > 0);
  if (disagreed) return "edited";
  if (r.rubric_verdict.startsWith("ai_correct") || r.band_agree === 1) return "kept";
  return "seen_only";
}

function summarize(events) {
  const rows = new Map();
  const sessions = {};
  const visibleTabs = new Set();
  let current = null, idle = false, paused = false, lastT = null;
  const rowFor = (sessionId, key) => {
    const id = `${sessionId}|${key}`;
    if (!rows.has(id)) rows.set(id, blankRow(sessionId, key, sessions[sessionId]));
    return rows.get(id);
  };

  for (const e of events) {
    // Time since the previous event belongs to whatever answer was open. "Active" also
    // requires the grading tab to be visible and the computer not idle.
    if (current && lastT !== null && !paused && e.type !== "session_started") {
      const dt = e.t - lastT, row = rowFor(current.sessionId, current.key);
      row.time_on_page_ms += dt;
      if (!idle && visibleTabs.has(current.tabId)) row.active_ms += dt;
    }
    lastT = e.t;
    const r = e.key ? rowFor(e.sessionId, e.key) : null;
    switch (e.type) {
      case "session_started": sessions[e.sessionId] = e; current = null; idle = false; paused = false; visibleTabs.clear(); break;
      case "session_ended": current = null; break;
      case "paused": paused = true; break;
      case "resumed": paused = false; break;
      case "idle_state": idle = e.state !== "active"; break;
      case "visibility": if (e.visible) visibleTabs.add(e.tabId); else visibleTabs.delete(e.tabId); break;
      case "page_changed":
        current = e.key ? { sessionId: e.sessionId, key: e.key, tabId: e.tabId } : null;
        if (r) {
          r.visits++; r.first_opened ||= e.ts; r._firstT ??= e.t;
          Object.assign(r, { course_id: e.ids?.course ?? "", assignment_id: e.ids?.assignment ?? "", question_id: e.ids?.question ?? "", submission_id: e.ids?.submission ?? "" });
        }
        break;
      case "question_info": if (r) Object.assign(r, { question_number: e.number, question_title: e.title }); break;
      case "ai_feedback_present": if (r) {
        const sections = e.sections ?? [];
        Object.assign(r, {
          ai_sections_found: 1, ai_section_count: sections.length,
          ai_marks: sections.filter((s) => !s.needsReview).map((s) => `${s.id}:${s.mark}`).join(";"),
          ai_needs_review: sections.filter((s) => s.needsReview).map((s) => s.id).join(";")
        });
      } break;
      case "ai_widget_ready": if (r) { r.ai_match = e.match ?? ""; r.ai_band = e.aiBand ?? ""; } break;
      case "ai_widget_fallback": if (r) r.ai_match = "fallback"; break;
      case "ai_widget_opened": if (r) {
        r.ai_seen = 1; r.ai_opens++;
        if (r.ai_first_open_ms === "" && r._firstT !== null) r.ai_first_open_ms = e.t - r._firstT;
      } break;
      case "ai_results_toggle": if (r && e.expanded) { r.ai_results_opened++; r.ai_seen = 1; } break; // fallback path: Gradescope's own block
      case "rubric_action": if (r) {
        r.rubric_actions++;
        if (e.category) r._toggles[e.category] = !r._toggles[e.category];
        if (r.time_to_rubric_ms === "" && r._firstT !== null) r.time_to_rubric_ms = e.t - r._firstT;
      } break;
      case "skip": if (r) r.skips++; break;
      case "comment_snapshot": if (r) {
        r.comment_chars = e.commentChars; r.comment_ai_overlap = e.aiOverlap ?? "";
        if (e.pointAdjustment !== undefined) r.point_adjustment = e.pointAdjustment;
        if (e.rubric?.gradeGroupMode) r.grade_group_mode = e.rubric.gradeGroupMode;
        if (e.rubric?.readable) r._dom = e.rubric.applied;
      } break;
      case "comment_paste": if (r) { r.comment_pastes++; if (e.fromAi) r.comment_pastes_from_ai++; } break;
      case "attention": if (r) {
        const hover = e.hoverMs ?? {};
        r.ai_read_ms += e.aiVisibleMs ?? 0; r.ai_open_ms += e.aiOpenMs ?? 0; r.ai_scroll_px += e.aiScrollPx ?? 0;
        r.comment_focus_ms += e.commentFocusMs ?? 0; r.scroll_px += e.scrollPx ?? 0;
        r.hover_ai_panel_ms += hover.ai_panel ?? 0; r.hover_rubric_ms += hover.rubric ?? 0; r.hover_submission_ms += hover.submission ?? 0;
        for (const [section, ms] of Object.entries(e.sectionHoverMs ?? {})) add(r._sectionHover, section, ms);
      } break;
      case "ai_interaction": if (r) {
        if (e.action === "copy") r.ai_copies++;
        else if (e.section) add(r._sectionClicks, e.section, 1);
      } break;
      case "marker": if (e.currentKey) rowFor(e.sessionId, e.currentKey).markers++; break;
    }
  }

  return [...rows.values()].map((r) => {
    // Prefer the rubric items read from the page; fall back to replaying clicks.
    let categories = [];
    if (r._dom) {
      r.rubric_source = "page";
      categories = r._dom.map((i) => i.category).filter(Boolean);
      r.rubric_verdict = strongest(categories);
      if (!r._dom.length) r.rubric_verdict = "none";
      r.rubric_items_applied = r._dom.map((i) => i.desc ?? i.text).join(" | ");
      r.rubric_points = r._dom.map((i) => i.points).filter(Boolean).join(";");
      const bands = r._dom.map((i) => i.band).filter(Boolean);
      r.band_count = bands.length;
      r.tf_band = bands.join("/");
    } else if (r.rubric_actions) {
      r.rubric_source = "clicks";
      categories = Object.entries(r._toggles).filter(([, on]) => on).map(([c]) => c);
      r.rubric_verdict = strongest(categories);
    } else r.rubric_verdict = "none";
    r.verdict_conflict = categories.includes("ai_error") && categories.some((c) => c.startsWith("ai_correct")) ? 1 : 0;
    r.band_agree = r.ai_band && r.band_count === 1 ? (r.ai_band === r.tf_band ? 1 : 0) : "";
    r.ai_section_hover_s = joinMap(r._sectionHover, 1000);
    r.ai_section_clicks = joinMap(r._sectionClicks);
    r.ai_use = deriveAiUse(r);
    // graded: a rubric item is applied; skipped: only ever skipped; unfinished: neither.
    const graded = r._dom ? r._dom.length > 0 : r.rubric_actions > 0;
    r.status = graded ? "graded" : r.skips ? "skipped" : "unfinished";
    return Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("_")).map(([k, v]) =>
      k.endsWith("_ms") ? [`${k.slice(0, -3)}_s`, v === "" ? "" : Math.round(v / 100) / 10] : [k, v]));
  });
}

// One row per visit: each continuous stretch a grader had one student's answer to one question
// open, from opening it until moving to another answer or ending the session. An answer that is
// skipped and revisited, or reopened later, has several visits; answers.csv adds them up.
function summarizeVisits(events) {
  const visits = [];
  const sessions = {};
  const visibleTabs = new Set();
  const counts = {};
  let visit = null, idle = false, paused = false, lastT = null;
  const close = (e, endedBy) => {
    if (!visit) return;
    visit.ended_at = e.ts;
    visit.ended_by ||= endedBy;
    visits.push(visit);
    visit = null;
  };
  for (const e of events) {
    if (visit && lastT !== null && e.type !== "session_started") {
      const dt = e.t - lastT;
      visit.wall_ms += dt;
      if (paused) visit.paused_ms += dt;
      else if (!idle && visibleTabs.has(visit._tabId)) visit.active_ms += dt;
    }
    lastT = e.t;
    switch (e.type) {
      case "session_started": close(e, "session_restart"); sessions[e.sessionId] = e; idle = false; paused = false; visibleTabs.clear(); break;
      case "session_ended": close(e, "session_end"); break;
      case "paused": paused = true; break;
      case "resumed": paused = false; break;
      case "idle_state": idle = e.state !== "active"; break;
      case "visibility": if (e.visible) visibleTabs.add(e.tabId); else visibleTabs.delete(e.tabId); break;
      case "page_changed": {
        close(e, "other");
        if (!e.key) break;
        const id = `${e.sessionId}|${e.key}`;
        counts[id] = (counts[id] ?? 0) + 1;
        visit = {
          grader_id: sessions[e.sessionId]?.graderId ?? "", session_id: e.sessionId,
          question_number: "", question_title: "", question_id: e.ids?.question ?? "", submission_id: e.ids?.submission ?? "",
          answer_key: e.key, visit_number: counts[id], started_at: e.ts, ended_at: "",
          active_ms: 0, wall_ms: 0, paused_ms: 0, ai_opened: 0, ai_open_ms: 0, ended_by: "", _tabId: e.tabId
        };
        break;
      }
      case "question_info": if (visit && e.key === visit.answer_key) Object.assign(visit, { question_number: e.number, question_title: e.title }); break;
      case "ai_widget_opened": if (visit && e.key === visit.answer_key) visit.ai_opened++; break;
      case "ai_results_toggle": if (visit && e.key === visit.answer_key && e.expanded) visit.ai_opened++; break;
      case "attention": if (visit && e.key === visit.answer_key) visit.ai_open_ms += e.aiOpenMs ?? 0; break;
      case "skip": if (visit && e.key === visit.answer_key) visit.ended_by = "skip"; break;
      case "navigate": if (visit && e.key === visit.answer_key && !visit.ended_by) visit.ended_by = `navigate: ${e.control || "link"}`; break;
    }
  }
  if (visit) visits.push({ ...visit, ended_by: visit.ended_by || "log ended" });
  // The question title is read once per page; copy it to every visit of the same question.
  const titles = {};
  for (const v of visits) if (v.question_number) titles[v.question_id] = [v.question_number, v.question_title];
  for (const v of visits) if (!v.question_number && titles[v.question_id]) [v.question_number, v.question_title] = titles[v.question_id];
  return visits.map((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith("_")).map(([k, val]) =>
    k.endsWith("_ms") ? [`${k.slice(0, -3)}_s`, Math.round(val / 100) / 10] : [k, val])));
}

// One row per question per grader (grader_id): answers handled, time spent, AI use and rubric verdicts.
// Combine the files of all graders to get totals per question across graders.
function summarizeByQuestion(rows) {
  const groups = new Map();
  for (const r of rows) {
    const id = `${r.grader_id}|${r.question_id || r.answer_key}`;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(r);
  }
  const sum = (xs) => Math.round(xs.reduce((a, b) => a + b, 0) * 10) / 10;
  const mean = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : "");
  const median = (xs) => {
    if (!xs.length) return "";
    const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 10) / 10;
  };
  const share = (list, test) => (list.length ? Math.round((list.filter(test).length / list.length) * 1000) / 1000 : "");
  return [...groups.values()].map((list) => {
    const graded = list.filter((r) => r.status === "graded");
    const active = graded.map((r) => r.active_s);
    return {
      grader_id: list[0].grader_id, question_id: list[0].question_id,
      question_number: list.find((r) => r.question_number)?.question_number ?? "",
      question_title: list.find((r) => r.question_title)?.question_title ?? "",
      answers_opened: list.length, graded: graded.length,
      skipped_unfinished: list.filter((r) => r.status === "skipped").length, unfinished: list.filter((r) => r.status === "unfinished").length,
      total_active_s: sum(list.map((r) => r.active_s)), total_time_on_page_s: sum(list.map((r) => r.time_on_page_s)),
      mean_active_s_per_answer: mean(active), median_active_s_per_answer: median(active),
      share_ai_seen: share(graded, (r) => r.ai_seen === 1),
      mean_ai_open_s: mean(graded.map((r) => r.ai_open_s)), mean_ai_read_s: mean(graded.map((r) => r.ai_read_s)),
      ...Object.fromEntries(USAGE_KEYS.map((u) => [`share_ai_${u}`, share(graded, (r) => r.ai_use === u)])),
      share_band_agree: share(graded.filter((r) => r.band_agree !== ""), (r) => r.band_agree === 1),
      rubric_conflicts: graded.filter((r) => r.verdict_conflict === 1 || r.band_count > 1).length,
      share_rubric_ai_correct: share(graded, (r) => r.rubric_verdict.startsWith("ai_correct")),
      share_rubric_ai_error: share(graded, (r) => r.rubric_verdict === "ai_error"),
      share_rubric_none: share(graded, (r) => r.rubric_verdict === "none"),
      mean_comment_chars: mean(graded.map((r) => r.comment_chars).filter((v) => v !== ""))
    };
  }).sort((a, b) => String(a.question_number).localeCompare(String(b.question_number), undefined, { numeric: true }));
}

// ---- Interaction trace (backup files) --------------------------------------------------------

async function loadTrace(sessionId) {
  const out = [];
  for (let n = 0; ; n++) {
    const key = `trace:${sessionId}:${n}`;
    const chunk = (await chrome.storage.local.get(key))[key];
    if (!chunk) break;
    out.push(...chunk);
  }
  return out;
}
const answerIds = (key) => {
  const m = String(key ?? "").match(/^[qa](\d+|\?)-s(\d+)$/);
  return m ? { question_id: key.startsWith("q") ? m[1] : "", submission_id: m[2] } : { question_id: "", submission_id: "" };
};
const TRACE_COLUMNS = ["t", "type", "key", "path", "tabId", "region", "section", "target", "label", "pressed", "x", "y", "value", "ms"];
// Study event fields left out of interactions.csv (kept in events.json).
const BULKY = ["commentText", "aiText", "userAgent"];

// interactions.csv: every traced interaction and every study event of the session, in time order
// (source = interaction / study). Columns that don't apply are blank; the rest is in `detail`.
function interactionRows(events, trace) {
  const started = events.find((e) => e.type === "session_started");
  const graderId = started?.graderId ?? "", sessionId = started?.sessionId ?? "";
  const rows = [];
  for (const e of trace) {
    const detail = Object.fromEntries(Object.entries(e).filter(([k, v]) => !TRACE_COLUMNS.includes(k) && v !== undefined));
    rows.push({ t: e.t, source: "interaction", type: e.type, key: e.key, path: e.path, tabId: e.tabId, region: e.region, section: e.section, target: e.target, label: e.label, pressed: e.pressed, x: e.x, y: e.y, value: e.value, ms: e.ms, detail });
  }
  for (const e of events) {
    const skip = ["t", "ts", "graderId", "sessionId", "type", "key", "tabId", ...BULKY];
    const detail = Object.fromEntries(Object.entries(e).filter(([k, v]) => !skip.includes(k) && v !== undefined));
    rows.push({ t: e.t, source: "study", type: e.type, key: e.key, path: e.path, tabId: e.tabId, detail });
  }
  rows.sort((a, b) => a.t - b.t || (a.source === "study" ? -1 : 1));
  return rows.map((r) => ({
    grader_id: graderId, session_id: sessionId, ts: new Date(r.t).toISOString(), source: r.source, type: r.type,
    answer_key: r.key ?? "", ...answerIds(r.key), page_path: r.path ?? "", tab_id: r.tabId ?? "",
    region: r.region ?? "", ai_section: r.section ?? "", target: r.target ?? "", label: r.label ?? "", key_pressed: r.pressed ?? "",
    x: r.x ?? "", y: r.y ?? "", value: r.value ?? "", duration_s: r.ms === undefined ? "" : Math.round(r.ms / 100) / 10,
    detail: Object.keys(r.detail).length ? JSON.stringify(r.detail) : ""
  }));
}

// regions.csv: one row per answer x page part (and AI section): pointer time, clicks, key presses,
// typing and scrolling there. answer_key is blank for pages that are not an answer (question list).
function summarizeRegions(events, trace) {
  const started = events.find((e) => e.type === "session_started");
  const titles = {};
  for (const e of events) if (e.type === "question_info" && e.key) titles[e.key] = [e.number, e.title];
  const rows = new Map();
  for (const e of trace) {
    if (!e.region) continue;
    const id = `${e.key ?? ""}|${e.region}|${e.section ?? ""}`;
    if (!rows.has(id)) {
      const [number, title] = titles[e.key] ?? ["", ""];
      rows.set(id, {
        grader_id: started?.graderId ?? "", session_id: started?.sessionId ?? "", answer_key: e.key ?? "", ...answerIds(e.key),
        question_number: number, question_title: title, region: e.region, ai_section: e.section ?? "",
        pointer_s: 0, pointer_visits: 0, clicks: 0, keys: 0, typed_chars: 0, scroll_px: 0, scrolls: 0, focuses: 0, changes: 0,
        first_at: new Date(e.t).toISOString(), last_at: ""
      });
    }
    const r = rows.get(id);
    r.last_at = new Date(e.t).toISOString();
    switch (e.type) {
      case "pointer": r.pointer_s += (e.ms ?? 0) / 1000; r.pointer_visits++; break;
      case "click": case "dblclick": case "contextmenu": r.clicks++; break;
      case "key": r.keys++; break;
      case "typing": r.typed_chars += e.chars ?? 0; break;
      case "scroll": r.scroll_px += e.px ?? 0; r.scrolls++; break;
      case "focus": r.focuses++; break;
      case "change": r.changes++; break;
    }
  }
  return [...rows.values()].map((r) => ({ ...r, pointer_s: Math.round(r.pointer_s * 10) / 10 }));
}

function toCsv(rows) {
  if (!rows.length) return "";
  const header = Object.keys(rows[0]);
  const cell = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [header, ...rows.map((r) => header.map((h) => r[h]))].map((line) => line.map(cell).join(",")).join("\n") + "\n";
}

// Builds the export files for one session (the current or most recent one by default) and saves
// them into that session's folder. Earlier sessions are not repeated.
//   study files:  visits.csv, answers.csv, questions.csv, regions.csv
//   backup files: events.json (study events, the source of truth for the study files) and
//                 interactions.csv (every click, key, scroll and pointer move, plus the study events)
async function exportLogs(sessionId = null) {
  const { studyState } = await chrome.storage.local.get("studyState");
  const sid = sessionId ?? studyState?.sessionId;
  const events = (studyState?.events ?? []).filter((e) => e.sessionId === sid);
  if (!events.length) return 0;
  const started = events.find((e) => e.type === "session_started");
  const folder = started?.sessionFolder ?? studyState.sessionFolder ?? `grading-study/grader-${String(studyState.graderId || "unknown").replace(/[^\w-]+/g, "_")}`;
  const save = async (filename, text, type) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    await chrome.downloads.download({ url, filename: `${folder}/${filename}`, conflictAction: "overwrite" });
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const answers = summarize(events);
  await save("events.json", JSON.stringify({ schemaVersion: 9, exportedAt: new Date().toISOString(), extensionVersion: chrome.runtime.getManifest().version, events }, null, 2), "application/json");
  await save("answers.csv", toCsv(answers), "text/csv");
  await save("questions.csv", toCsv(summarizeByQuestion(answers)), "text/csv");
  await save("visits.csv", toCsv(summarizeVisits(events)), "text/csv");
  const trace = await loadTrace(sid);
  await save("regions.csv", toCsv(summarizeRegions(events, trace)), "text/csv");
  await save("interactions.csv", toCsv(interactionRows(events, trace)), "text/csv");
  return events.length;
}
