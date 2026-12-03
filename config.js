// Grader IDs are issued by the study team (one per grader, e.g. a UUID) and the ID-to-name key is
// kept separately, so the data never contains names. GRADER_ID_PATTERN checks the format; list the
// issued IDs in GRADER_IDS to also reject typos (leave it empty to accept any well-formed ID).
const GRADER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GRADER_IDS = [];
const normalizeGraderId = (id) => String(id ?? "").trim().toLowerCase();
function graderIdError(id) {
  const value = normalizeGraderId(id);
  if (!value) return "Enter the grader ID the study team gave you.";
  if (!GRADER_ID_PATTERN.test(value)) return "That doesn't look like a grader ID. Copy and paste it from the study team's message.";
  if (GRADER_IDS.length && !GRADER_IDS.map(normalizeGraderId).includes(value)) return "That grader ID isn't on the study list. Check it for typos.";
  return null;
}

// AI feedback comes from the claude-grading-assistant Gradescope autograder (tests[] in
// results.json), shown on the grading page under "Autograder Results". Each test header renders
// as "<question> — <criterion> (<score>/<max>)", where the criterion usually begins with the AI's
// band, e.g. "2.1 — R — Show Reduction to Sorting (0/0)". Ungradable questions render as
// "<label> — needs human review (0/5)".
const AI_RESULTS_HEADING = /^\s*Autograder Results\s*$/i;
const AI_SECTION_PATTERN = /^\s*(.{1,40}?)\s+[—–]\s+(.+?)\s*\(\s*([\d.]+)\s*\/\s*([\d.]+)\s*\)\s*$/;
const AI_BAND_PATTERN = /^(\S{1,4})\s+[—–]\s+(.+)$/;
const AI_NEEDS_REVIEW_PATTERN = /needs human review/i;

// Gradescope course(s) the study runs in: the number in the course URL, gradescope.com/courses/<ID>.
// The study bar, timing, logging and the move-on guard run only on these courses; other courses are
// left untouched. Leave the list empty to run on every course.
const STUDY_COURSE_IDS = ["1422555"]; // test course; replace with the study course ID(s)
const isStudyCourse = (courseId) => !STUDY_COURSE_IDS.length || STUDY_COURSE_IDS.map(String).includes(String(courseId));

// Gradescope's question title in the grading pane, e.g. "3.1: Show reduction".
const QUESTION_TITLE_PATTERN = /^\s*(\d+(?:\.\d+)*)\s*:\s*(\S.{0,100})$/;

// Rubric items that record the grader's verdict on the autograder result. Each applied rubric
// item is matched against these in order; the first match decides its category. The exact text
// of every applied item is logged too, so categories can be re-derived in analysis.
// Check them on a live page with the popup's "Check current page".
const RUBRIC_VERDICTS = [
  ["ai_error", /made an error|NOT CONFIRMED/i],
  ["ai_correct_with_comments", /correct\.?\s*See below for instructor/i],
  ["ai_correct", /comments are correct|score (and comments )?(is|are) correct|CONFIRMED/i]
];

// AI feedback widget (replaces the Kept / Edited / Didn't-use self-report). On study-course grading
// pages Gradescope's own "Autograder Results" block is hidden and a collapsed widget above the
// rubric shows only the current question's AI section. Opening it is logged as "seen"; time open,
// time on screen and scrolling inside it are logged as dwell. AI use is derived in summary.js
// from the TF's rubric verdict, the Final Grade band and the comment text.
const AI_WIDGET = {
  enabled: true,
  hideGradescopeBlock: true,   // hide Gradescope's Autograder Results block (restored automatically if the widget fails)
  expandGradeGroup: false,     // true opens the collapsed "Final Grade" group on load (not needed: the collapsed group's summary shows the applied band)
  mount: ".submissionGraderSidebar--rubricAndAdjustment", // where the widget is inserted (top of the rubric column)
  toggleSelector: 'button[aria-label="View autograder results"]',
  sectionWaitMs: 6000
};
// Gradescope question ID -> AI section ID(s) in the autograder output. The autograder numbers
// sections by PDF problem (2.1), Gradescope by outline (Q3.1), so they do not match by name.
// Fill this per assignment; questions not listed fall back to matching titles by shared words,
// and finally to showing every section. The match path is logged (ai_match) and shown by the
// popup's "Check current page". PSET 2 (Short Answers Autograder Version), course 1422555:
const AI_SECTION_MAP = {
  "77257845": ["1"],      // 2: First page (name, collaborators, late day info)
  "77257847": ["2.1"],    // 3.1: Show reduction
  "77257848": ["2.2"],    // 3.2: Justify time complexity
  "77257849": ["2.3"],    // 3.3: (extra credit) Reduction with basic operations
  "77257850": ["3"],      // 4: Composition of Reductions
  "77257852": ["4.1"],    // 5.1: Fix errors
  "77257853": ["4.2"]     // 5.2: Rotate on size-augmented trees
};
// The rubric group whose items are the final grade bands (R+, R, R-, L, N). The applied item in
// this group is logged as tf_band and compared with the AI's band from the section header.
const GRADE_GROUP_PATTERN = /final grade/i;
// Derived AI-use categories (answers.csv ai_use) are not_seen, kept, edited and seen_only; see USAGE_KEYS in summary.js.

// Optional page regions for finer attention measures. Selectors can be set from the popup's
// "Calibrate page regions" panel; overrides are saved in chrome.storage.local under "selectors".
const REGIONS = {
  ai_panel: { label: "AI feedback (auto-detected; override only if needed)", selector: "" },
  rubric: { label: "Rubric panel", selector: "[class*='rubric' i]" },
  submission: { label: "Student submission", selector: "" }
};
const DEFAULT_SELECTORS = Object.fromEntries(Object.entries(REGIONS).map(([region, { selector }]) => [region, selector]));
