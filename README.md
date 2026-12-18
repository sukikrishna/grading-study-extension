# Grading Study Logger

A Chrome extension for collecting data in the **human + AI grading study**. The study measures how Teaching Fellows (TFs) work with AI-generated feedback on Gradescope. While a TF grades a problem set, the extension:

- records how long each answer takes, with a pause for stepping away;
- shows the AI feedback for the question being graded in a collapsed widget, and records whether it was opened and for how long (no self-report);
- reads the TF's rubric verdict on the AI, the Final Grade band they applied, and their comment;
- keeps a detailed backup log of every click, key press, scroll and pointer move, tagged with the part of the page it happened in, so a grader's path through the page can be replayed later.

It does not record the screen; every measure comes from the page itself.

> **v0.11** replaced the Kept / Edited / Didn't-use buttons and the Next-blocking with the AI feedback widget. Gradescope's own *Autograder Results* block is hidden on study-course pages. See §2 "The AI feedback widget" and the `ai_*`, `tf_band` and `band_agree` columns in §4.
>
> **v0.12** removes screen recording. A session now saves only log files.
>
> **v0.13** adds the interaction log (`interactions.csv`) and per-page-part summaries (`regions.csv`); see §4.

Grading itself works the same as without the extension.

The AI feedback comes from [`claude-grading-assistant`](https://github.com/rebeccanesson/claude-grading-assistant). Its Gradescope autograder grades each student answer against the instructor's rubric and posts per-criterion feedback under **Autograder Results** before a human looks at it. This repo is the measurement side of that project.

---

## 1. The study

### Questions this tool answers (grader side)

| Research question | What the tool measures |
|---|---|
| **Efficiency:** how long does grading take with AI feedback, and where does the time go? | Active time per answer and per question, time to the first rubric decision, time spent on the AI feedback vs. the rubric vs. the student's work, scrolling |
| **Accuracy:** how often is the AI wrong, and where? | The rubric item the TF applies (autograder correct / correct with comments / made an error, with points), and which AI sections the TF says were wrong |
| **Use of the AI feedback:** what do graders do with it? | Whether the AI feedback widget was opened (`ai_seen`), when, for how long and how far it was scrolled; and `ai_use`, derived from the rubric: `not_seen`, `kept` (CONFIRMED or the AI's band applied, no comment), `edited` (NOT CONFIRMED, a different band, or a comment), `seen_only`. |
| **Feedback quality:** what do graders add or change? | The TF's comment text next to the AI text, overlap between them, and pastes of AI text. The text is kept for an LLM-as-judge comparison later. |
| **Engagement:** do graders check the AI feedback or just accept it? | Whether the AI feedback was opened, how long it was open and on screen, pointer time per AI section |

All results can be grouped **per question**: each answer is tagged with its Gradescope question ID and title (e.g. "3.1: Show reduction"), and a per-question summary file is produced.

Student-side measures (perceived fairness, learning from feedback, surveys) and expert review of human-AI disagreements are collected separately. They are not part of this tool.

### How grading works in the study

1. The instructor builds the rubric with [`claude-grading-assistant`](https://github.com/rebeccanesson/claude-grading-assistant). The autograder runs on every submission.
2. On Gradescope, each answer carries the autograder's output: one section per PDF problem for the whole problem set, such as `2.1 — R — Show Reduction to Sorting (0/0)`, followed by the AI's reasoning per criterion. The extension hides Gradescope's own *Autograder Results* block and shows only the current question's section in the **AI feedback** widget at the top of the rubric column (§2).
3. The TF checks the student's work, optionally opens the widget, and applies rubric items:
   - **AI feedback and mark CONFIRMED** or **AI feedback NOT CONFIRMED. See comments.** (the verdict on the AI), and
   - a band in the **Final Grade** group (R+, R, R-, L, N; keys Q W E R T), which is the actual grade.

   The TF adds comments in *Provide Comments Specific To This Submission*.
4. The TF clicks **Next Ungraded**. Nothing has to be pressed on the study bar.

### Design notes

- **Every session is human + AI.** To say whether AI makes grading *faster*, the analysis needs a baseline. Options are previous semesters' grading times, human-only grading of comparable questions, or the counterbalanced split discussed in the planning meetings.
- **The grader enters as little as possible.** Anything the page already shows is captured automatically: question, timing, rubric items, comments, AI sections. The bar asks only the one thing the page can't show: what the grader did with the AI.
- **No screen recording.** Every measure above comes from the logs. Time spent on the AI feedback is measured from the widget: time open, time open and on screen with recent input, scrolling and pointer time inside it.
- **Works with both Gradescope grading orders:** one question across all students (Next / Next Ungraded), or all questions for one student (the question dropdown). Each student × question pair is one record either way.

---

## 2. What the grader sees and does

### The study bar (top of the study course's Gradescope pages)

The extension runs only in the study's Gradescope course(s), set by `STUDY_COURSE_IDS` in `config.js` (currently the test course, `gradescope.com/courses/1422555`). On any other course it does nothing: no bar, no timing, no logging, and Next is never blocked.

A dark bar pinned to the top center of every page of the study course. It can be dragged by its **⋮⋮** handle and remembers its position, size and minimized state.

```
⋮⋮ Grader 3f2a9c1e ● Logging │ Q3.1 Show reduction 02:31 Q total 1:12:05 │ [Skip ⏭] │ [⏸ Pause] [■ End] [A−][A+][?] [–]
```

Minimized (**–**), it keeps only what's needed to move on and to step away. **⤢** restores the full bar.

```
⋮⋮ ● [⏸ Pause] [⤢]
```

| Part | What it does |
|---|---|
| **● Logging** | Session state: green while logging, grey while paused. |
| **Q3.1 Show reduction 02:31** | The question being graded, from Gradescope, and a live timer for this student's answer. The timer counts only while the page is visible, the grader isn't paused, and there has been input in the last 2 minutes. |
| **Q total** | Time on all answers to this question so far. |
| **Skip ⏭** | Leaves this answer for now, records the skip, and goes to the next ungraded answer. If Gradescope has no other ungraded answer for the question, the bar says so. |
| **⏸ Pause** | Pauses the timer and the logging, and covers the page with a solid "Paused" screen so student work isn't visible while the grader is away. **▶ Resume** continues. |
| **■ End** | Ends the session (click twice to confirm). A tab opens and saves the log files. |
| **A− / A+** | Make the bar smaller or larger (80%–200%). A larger bar wraps onto a second row, never off the screen. |
| **?** | Opens the tutorial. |

**Timing follows the page; there is nothing to start or stop per question.** On an assignment's question list (or any other non-grading page) the bar reads "Not grading right now. Open a question to grade; timing starts automatically." Opening a question's grading page starts that student × question's timer. Next / Next Ungraded closes it and starts the next one. When Gradescope returns to the question list after the last student, the timer stops. Time spent on the question list is never counted toward any answer.

Before a session starts, the bar shows a **grader ID** field and **Start session** instead. During a session it shows the first characters of the ID ("Grader 3f2a9c1e", full ID on hover), so graders can confirm it is theirs.

### The AI feedback widget

On study-course grading pages the extension hides Gradescope's *Autograder Results* block (`hide-ai.css`, applied at `document_start` so it never flashes) and inserts a collapsed card at the top of the rubric column:

```
┌ AI feedback for Q3.1                        STUDY   ▸ Show ┐
└─────────────────────────────────────────────────────────────┘
```

Closed, it shows nothing else: no band, no text. Opening it (**Show**) reveals this question's section from the autograder output, with the AI's band as a pill and the reasoning below, in a scrollable panel. **Hide** or Esc closes it. The card is rebuilt for every answer and always starts closed.

What it records: `ai_widget_ready` (which section was matched and how), `ai_widget_opened` / `ai_widget_closed`, time open (`ai_open_s`), time open and on screen with recent input (`ai_read_s`), scrolling inside it, pointer time and copies. The answer's `ai_use` is then derived from the rubric, never asked.

How the section is chosen (`ai_match`): the `AI_SECTION_MAP` in `config.js` (Gradescope question ID → autograder section ID), else the section whose title shares the most words with the Gradescope question title, else all sections. If the autograder output cannot be found at all, the widget is not shown, Gradescope's block is restored and `ai_widget_fallback` is logged, so the AI arm never silently loses its feedback. **Check current page** in the extension menu shows the match.

The applied **Final Grade** band is read from the group's summary row while the group is collapsed, and from its items once Gradescope expands it (it does so when a band key is pressed). `AI_WIDGET.expandGradeGroup` can open the group on load, but it is off by default because Gradescope then scrolls the verdict items and the widget out of view.

### Tutorial

A two-minute guide (`tutorial.html`) opens automatically when the extension is installed. It can be reopened from the bar's **?** button or the toolbar menu.

---

## 3. Running it

### Test it locally (until the extension is deployed)

Until the extension is distributed through the Chrome Web Store or Harvard-managed Chrome, it runs as an "unpacked" extension loaded from a folder on your computer.

**1. Get the code**

```bash
git clone git@github.com:sukikrishna/grading-study-extension.git
```

Or, on GitHub, use **Code → Download ZIP** and unzip it. If you work in WSL but use Chrome on Windows, clone or copy the folder to a Windows location (for example `C:\Users\<you>\grading-study-extension`); Chrome may refuse to load an extension from a `\\wsl.localhost\…` path.

**2. Load it in Chrome**

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `grading-study-extension` folder (the one containing `manifest.json`).
4. Pin **Grading Study Logger** from the puzzle-piece menu so its icon is easy to reach.

The two-minute tutorial opens in a new tab.

**3. Run a test session**

1. Open the test course, [gradescope.com/courses/1422555](https://www.gradescope.com/courses/1422555); reload the tab if it was already open. The study bar appears at the top of the page. It doesn't appear on other courses (see `STUDY_COURSE_IDS`).
2. In the bar, paste the test grader ID `00000000-0000-4000-8000-000000000001` and click **Start session**.
3. Open a question and grade a few answers. Try each control:
   - the **AI feedback** card: Show, scroll, Hide;
   - a Final Grade band by key (Q W E R T) and by click, then **Next Ungraded**;
   - **Skip**;
   - **⏸ Pause** / **▶ Resume**;
   - **A− / A+**;
   - minimize **–** and restore **⤢**.
4. Press **■ End** twice. A tab opens, saves the files and says where they are.
5. Open `Downloads/grading-study/grader-00000000-0000-4000-8000-000000000001/`. There's one folder per session containing `visits.csv`, `answers.csv`, `questions.csv`, `regions.csv`, `events.json` and `interactions.csv`.
6. Optional: run the analysis script on your test data (§5):

   ```bash
   python3 tools/combine_sessions.py ~/Downloads/grading-study
   ```

**4. Update after code changes**

1. Pull the latest code (`git pull`) or download and unzip it again into the same folder.
2. On `chrome://extensions`, click **Reload** (↻) on the Grading Study Logger card.
3. Reload the Gradescope tab. Pages opened before the reload keep running the old version.
4. Check the version next to the title in the extension menu.

If you loaded a new copy from a different folder, remove the old card first so only one copy is installed.

**5. Reset test data**

- End the session, then use **Clear logs** in the extension menu. This deletes the logged events and per-answer state stored in the browser. Files already saved to Downloads are untouched.
- Delete the `grader-00000000-…` folders from `Downloads/grading-study/`.

**6. When something doesn't work**

- **Extension menu → Calibrate page regions → Check current page** shows:
  - the version;
  - whether the bar is showing and the page is in a study course;
  - what the extension reads from the page;
  - the last error on the page, if any.
- `chrome://extensions` → **Errors** on the Grading Study Logger card lists errors from the extension itself.
- On the Gradescope page, the browser console (F12 → Console) shows messages starting with `[grading study]`.

### Install for graders (pilot)

For a small pilot, graders install the same way as steps 1–2 above, from a zip of this folder. Each grader then needs their own grader ID (see below) in place of the test ID. For a larger rollout, distribute through Harvard-managed Chrome or an unlisted Chrome Web Store listing (§7) so graders don't need Developer mode.

### Each grading session (grader)

1. Open any Gradescope grading page. In the study bar, paste your **grader ID** and click **Start session**. It's remembered for later sessions.
2. Grade as usual. For each answer: open the AI feedback card if you want it, apply the rubric, add comments, then click **Next Ungraded**. Use **Skip** to come back to an answer later.
3. **⏸ Pause** whenever you step away. When you're finished, press **■ End** twice.
4. Upload the new files in `Downloads/grading-study/` to the study drive.

### Issuing grader IDs (research team)

Every grader needs an ID before their first session. The ID is attached to every logged event, every CSV row (`grader_id`) and every file name, so all of a grader's work can be traced to them across sessions and computers.

1. Generate one ID per grader, for example with `python3 -c "import uuid; print(uuid.uuid4())"`.
2. Record the ID → grader name key in a separate, access-controlled file. It is never needed by the extension.
3. Send each grader their ID. They paste it into the study bar once; it's remembered after that.
4. Optional: list the issued IDs in `GRADER_IDS` in `config.js` before distributing the extension. Any other ID, including typos, is then rejected. Without the list, any correctly formatted UUID is accepted.

For trying the extension out, use the test ID `00000000-0000-4000-8000-000000000001`. Drop rows with that `grader_id`, and files named `grader-00000000-…`, before analysis.

### Before the pilot (research team)

1. Set `STUDY_COURSE_IDS` in `config.js` to the study course's ID, the number in its Gradescope URL (`gradescope.com/courses/<ID>`). It's currently the test course, `1422555`. List several IDs if the study spans more than one course.
2. On a real grading page with AI feedback, **expand Autograder Results**. Then in the extension menu open **Calibrate page regions** → **Check current page**. It should show:
   - the question (e.g. `3.1: Show reduction`);
   - the AI sections (e.g. `1:R, 2.1:R, 2.2:R-`);
   - each rubric item with its points, its verdict category, and whether it is **APPLIED** or off.

   If a rubric item shows **state unreadable**, verdicts fall back to replaying clicks. That fallback is correct for first-time grading but not for reopened answers. Send a page sample, and `appliedState()` in `content.js` can be adapted. If a rubric item has **no verdict category**, adjust `RUBRIC_VERDICTS` in `config.js`.
3. Set the **Final Grade** rubric group to **Select one** (gear icon on the group) so a grader cannot leave two bands applied; **Check current page** warns if it is still "Select many". Consider making CONFIRMED / NOT CONFIRMED a select-one group as well.
4. Fill `AI_SECTION_MAP` in `config.js` for the assignment (or ask the autograder to name sections with the Gradescope question number) and confirm the match with **Check current page**.
5. Set the **Student submission** region: extension menu → **Calibrate page regions** → **Pick**, then click the area showing the student's work. Without it, time and clicks on the student's work count as `page` in `regions.csv` and `interactions.csv`. (Pointer time inside Chrome's PDF viewer itself is not visible to the extension; see §8.)
6. Grade 5–10 mock submissions. Then compare `answers.csv` against your own notes for timing, rubric verdicts, bands and widget opens.

---

### Troubleshooting

| Problem | Fix |
|---|---|
| No study bar on Gradescope | Check that you're in the study course: the bar appears only on courses listed in `STUDY_COURSE_IDS` (`gradescope.com/courses/<ID>/…`). Then reload the Gradescope tab; pages opened before installing or reloading the extension don't have the study script. |
| Still no bar | Open the extension menu → **Calibrate page regions** → **Check current page**. The first lines show the extension version, whether the study bar is showing, and whether this page's course is a study course. If the script failed on the page, the last error is shown at the end; send it to the study team. |
| Not sure which version is loaded | The version is next to the title in the extension menu. After pulling a new version, click **Reload** on the extension card in `chrome://extensions`. |
| Files not in Downloads after End | Use **Export logs now** in the extension menu. It saves the most recent session's files. |

## 4. Data collected

### What each session saves

When a grader presses **■ End**, everything from that session is saved together in one folder. The folder is named with the grader ID and the session's local start time:

```
Downloads/grading-study/
└── grader-3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c/
    ├── 2026-11-04_14-02-11/        ← Monday's session
    │   ├── visits.csv             ┐
    │   ├── answers.csv            │ study files: what the analysis uses
    │   ├── questions.csv          │
    │   ├── regions.csv            ┘
    │   ├── events.json            ┐ backup files: everything, for
    │   └── interactions.csv       ┘ replaying or re-deriving later
    └── 2026-11-05_09-30-48/        ← Tuesday's session
        └── … same six files
```

| File | Contents |
|---|---|
| `visits.csv` | **One row per visit**: each continuous stretch one student × question was open. It has the clock start and end (`started_at`, `ended_at`), `active_s`, `wall_s`, `paused_s`, whether and how long the AI feedback was open during the visit (`ai_opened`, `ai_open_s`), and how it ended (`navigate: Next Ungraded`, `skip`, `session_end`, …). |
| `answers.csv` | **One row per student × question** in this session, with every measure below |
| `questions.csv` | **One row per question** in this session: answers opened, graded, skipped and unfinished; total active time and wall time; mean and median time per answer; share with the AI feedback opened, mean open and read time; derived AI-use shares; band agreement; rubric verdict shares |
| `regions.csv` | **One row per student × question × page part**: how long the pointer was over that part (`pointer_s`, `pointer_visits`), and the clicks, key presses, typed characters, scrolling, focuses and value changes there. AI feedback rows are split per AI section (`ai_section`). Rows with a blank `answer_key` are pages that aren't an answer, such as the question list. |
| `events.json` | *Backup.* Every study event of this session with a timestamp. This is the source of truth for the study files; they are recomputed from it by `summary.js`. |
| `interactions.csv` | *Backup.* **One row per interaction**, in time order: every click, key press, typing burst, scroll, focus, value change, page change, window focus change, and each stretch the pointer spent over one page part, with the study events merged in (`source` = `interaction` / `study`). Use it to replay how a grader moved through the page. |

**Coming back another day starts a new session and a new folder.** Earlier folders are never changed, and each folder holds only its own session. An answer that was skipped on Monday and finished on Tuesday has a visit in each folder. `tools/combine_sessions.py` (§5) merges them into one row.

### `answers.csv` columns

| Group | Column | Meaning |
|---|---|---|
| Identity | `grader_id`, `session_id`, `question_number`, `question_title`, `question_id`, `submission_id`, `course_id`, `assignment_id`, `answer_key`, `first_opened`, `visits` | Which answer; `visits` > 1 means the grader came back to it |
| Efficiency | `active_s` | Seconds actively on this answer, summed over all its visits (see `visits.csv` for each visit): tab visible, input in the last 2 minutes, not paused |
| | `time_on_page_s` | Wall-clock seconds the answer was open |
| | `time_to_rubric_s` | Seconds from opening the answer to the first rubric action |
| AI output | `ai_sections_found`, `ai_section_count`, `ai_marks`, `ai_needs_review` | All autograder sections on the page and the band per section (`1:R;2.1:R;2.2:R-`) |
| | `ai_match`, `ai_band` | How this question's section was chosen (`map`, `title`, `all`, `fallback`) and the AI's band for it (`R`) |
| AI seen | `ai_seen`, `ai_opens`, `ai_first_open_s` | 1 if the widget was opened on this answer; how many times; seconds from opening the answer to the first open |
| | `ai_open_s`, `ai_read_s`, `ai_scroll_px` | Seconds the widget was open; seconds it was open, on screen and with input in the last 2 minutes; pixels scrolled inside it |
| | `ai_results_opened` | Fallback only: times Gradescope's own *Autograder Results* was expanded |
| Rubric verdict | `rubric_verdict` | `ai_correct`, `ai_correct_with_comments`, `ai_error`, `other` (an applied item with no verdict category), or `none` |
| | `tf_band`, `band_count`, `band_agree` | The Final Grade band the grader applied (`R-`); how many band items are applied (more than 1 is a slip, possible while the group is "Select many"); 1 / 0 whether the single band equals `ai_band` (blank if either is missing or `band_count` ≠ 1) |
| | `verdict_conflict` | 1 if CONFIRMED and NOT CONFIRMED are both applied |
| | `point_adjustment`, `grade_group_mode` | The submission-specific point adjustment; whether the Final Grade group was "one" (radio) or "many" (checkbox) |
| | `rubric_items_applied`, `rubric_points` | Exact text and points of every applied rubric item |
| | `rubric_source`, `rubric_actions` | `page` (read from the rubric) or `clicks` (fallback); number of rubric clicks and number-key presses |
| AI use | `ai_use` | Derived: `not_seen` (widget never opened), `edited` (seen and NOT CONFIRMED, a different band, a point adjustment, or a comment), `kept` (seen and CONFIRMED or the AI's band, nothing changed), `seen_only` |
| | `status` | `graded` (a rubric item is applied), `skipped` (only ever skipped), or `unfinished` |
| | `skips` | Times the answer was skipped |
| Grader feedback | `comment_chars`, `comment_ai_overlap` | Length of the grader's comment, and the share of its word trigrams found in the AI text (0–1) |
| | `comment_pastes`, `comment_pastes_from_ai` | Pastes into the comment, and how many were AI text |
| Engagement | `hover_ai_panel_s`, `hover_rubric_s`, `hover_submission_s`, `comment_focus_s`, `scroll_px` | Pointer and typing time per page component. The submission area needs a calibrated selector. |
| | `ai_section_hover_s`, `ai_section_clicks`, `ai_copies` | Per-section pointer seconds (`2.1:8.5;2.2:3`), clicks, and copies from AI text |
| | `markers` | "Mark moment" notes added from the extension menu |

The full comment text and AI text are kept in the `comment_snapshot` events of the events file, for the LLM-as-judge analysis.

### Page parts (`region`) and `interactions.csv`

Every interaction is tagged with the part of the Gradescope page it happened in:

| `region` | Part of the page |
|---|---|
| `ai_widget` | The AI feedback card's header (the Show / Hide toggle) |
| `ai_panel` | The open AI feedback, with `ai_section` set to the section under the pointer |
| `rubric` | The rubric column (rubric items, groups, point adjustment) |
| `comment` | The comment box |
| `submission` | The student's work (needs the calibrated selector, §3 "Before the pilot") |
| `navigation` | Next / Previous / Next Ungraded and links to another answer or question |
| `study_bar` | The study bar |
| `page` | Anything else |

`interactions.csv` columns: `grader_id`, `session_id`, `ts`, `source`, `type`, `answer_key`, `question_id`, `submission_id`, `page_path`, `tab_id`, `region`, `ai_section`, `target` (the element and two ancestors, e.g. `div.rubricItem > button.rubricItem--key`), `label` (the button or link text, up to 80 characters), `key_pressed`, `x`, `y` (click position in the window), `value`, `duration_s` (pointer stretches), and `detail` (any other fields, as JSON).

Interaction types: `click` / `dblclick` / `contextmenu` · `key` (shortcuts and keys outside text fields) · `typing` (a burst of typing in a field: characters and deletions, never the text) · `scroll` (one per burst: start, end, pixels) · `focus` (a text field or dropdown) · `change` (dropdown choice, checkbox, point adjustment; other input values are not logged) · `pointer` (time over one page part before moving to another; idle time excluded) · `page` · `visibility` · `window_blur` / `window_focus`.

Labels of controls inside the student's work are not logged.

### Event types (events.json)

`session_started` / `session_ended` / `paused` / `resumed` · `page_changed` (answer opened) · `question_info` · `visibility` · `idle_state` · `ai_feedback_present` (sections + marks) · `ai_widget_ready` / `ai_widget_opened` / `ai_widget_closed` / `ai_widget_fallback` · `ai_results_toggle` (fallback) · `rubric_action` (click or key, with the item's text, band and group) · `skip` · `navigate` (Next / Previous / answer links) · `comment_snapshot` (applied rubric items, comment text, AI text, overlap) · `comment_paste` · `attention` (15-second aggregates) · `ai_interaction` (section click / copy) · `marker`

---

## 5. After collecting: combine sessions

Collect every grader's `grading-study/` folders into one place, keeping the `grader-<ID>/<session>/` structure; for example, everything uploaded to the study drive. The script in `tools/` needs only Python 3.

```bash
python3 tools/combine_sessions.py path/to/grading-study
```

Writes `path/to/grading-study/combined/` (add `--interactions` to also merge every `interactions.csv` into `all_interactions.csv`):

| File | Contents |
|---|---|
| `all_visits.csv` | Every visit from every session and grader, with `session_folder` and `overall_visit` (1st, 2nd, … visit to that answer across all sessions) |
| `all_answers.csv` | One row per grader × student × question, **merged across sessions**: number of sessions and visits, first start and last end time, total `active_s` / `wall_s` / `paused_s`, derived AI use, whether the AI feedback was ever opened, bands and agreement, status, rubric verdict |
| `all_regions.csv` | Every session's `regions.csv`, with `session_folder` |
| `all_questions.csv` | One row per question across all graders (`scope = all graders`) and one per grader × question: answers, answered / skipped / missing, total, mean and median active time, AI-use and rubric shares |

## 6. Configuration (`config.js`)

| Setting | Purpose |
|---|---|
| `AI_RESULTS_HEADING`, `AI_SECTION_PATTERN`, `AI_BAND_PATTERN`, `AI_NEEDS_REVIEW_PATTERN` | How the AI feedback is recognized; matches `grade.py` test names in [`claude-grading-assistant`](https://github.com/rebeccanesson/claude-grading-assistant) |
| `QUESTION_TITLE_PATTERN` | How the Gradescope question title ("3.1: Show reduction") is recognized |
| `RUBRIC_VERDICTS` | Text patterns that put each rubric item into `ai_error` / `ai_correct_with_comments` / `ai_correct` |
| `STUDY_COURSE_IDS` | Gradescope course ID(s) the study runs in; the extension is inactive on every other course. Empty list = all courses. |
| `GRADER_ID_PATTERN`, `GRADER_IDS` | Grader ID format (UUID by default) and optional list of issued IDs |
| `AI_WIDGET` | The AI feedback widget: on/off, hide Gradescope's block, expand the Final Grade group, mount point, toggle selector |
| `AI_SECTION_MAP` | Gradescope question ID → autograder section ID(s), per assignment |
| `GRADE_GROUP_PATTERN` | The rubric group whose items are the grade bands (`Final Grade`) |
| `REGIONS` | Optional selectors for the rubric and student-submission areas. These can also be set from the extension menu with **Pick**. |

The idle threshold (120 s) is `IDLE_SECONDS` in `background.js` and `ATTENTION_IDLE_MS` in `content.js`.

## 7. Privacy, IRB and deployment

- Comment and AI text contain student work. These are FERPA-protected education records. The consent forms (TFs, and students per the protocol) should name comment-text capture. The protocol should state where files are uploaded, who can view them, and how long they are kept.
- The interaction log stores button and link labels (up to 80 characters) and click positions, but no typed text, no input values other than dropdown choices and the point adjustment, and no text from the student's work.
- Graders are identified only by their grader ID, and answers only by Gradescope IDs, never by names. Keep the grader ID → name key separate from the data.
- Everything stays on the grader's computer until they upload it. Automatic upload to approved storage (for example Harvard OneDrive or a research server) would need HUIT/IRB approval and is not built yet.
- For more than a few graders, distribute through Harvard-managed Chrome policy or an unlisted Chrome Web Store listing rather than Developer mode.

## 8. Known limits

- Tested end to end in Chromium against a mock page modeled on the real Gradescope screens. Run the pilot steps in §3 on the live site first.
- Clicks, scrolls and pointer movement inside Chrome's PDF viewer (the student's PDF) do not reach the page, so they are not in `interactions.csv`. The time is still counted as active time on the answer while the viewer has focus.
- Rubric applied/not-applied state is read from the page's accessibility attributes or classes. Confirm it with **Check current page**.
- Chrome only, `gradescope.com` only, and only the courses in `STUDY_COURSE_IDS`.

## Files

| File | Role |
|---|---|
| `manifest.json` | Extension manifest (Chrome MV3) |
| `config.js` | Study-specific settings (§6) |
| `early.js` / `hide-ai.css` | At `document_start`: hide Gradescope's Autograder Results block on study-course pages |
| `content.js` | Runs on Gradescope: the study bar, the AI feedback widget, page reading, logging, the interaction trace, calibration |
| `background.js` | Single writer for the event log; session state; idle detection; opens the save page at End |
| `saved.html` / `saved.js` | Opens at **■ End** and saves the session's log files to Downloads |
| `summary.js` | Builds `visits.csv`, `answers.csv`, `questions.csv`, `regions.csv` and `interactions.csv` from the events and the trace, and saves the session's files |
| `tools/combine_sessions.py` | Merges all graders' session folders into study-wide tables |
| `tutorial.html` | Two-minute guide for graders; opens on install and from the bar's **?** |
| `popup.html` / `popup.js` / `popup.css` | Toolbar menu: session controls, tutorial link, calibration, manual export |
