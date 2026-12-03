# Grading Study Logger

A Chrome extension for collecting data in the **human + AI grading study**. The study measures how Teaching Fellows (TFs) work with AI-generated feedback on Gradescope. While a TF grades a problem set, the extension:

- records how long each answer takes, with a pause for stepping away;
- shows the AI feedback for the question being graded in a collapsed widget, and records whether it was opened and for how long (no self-report);
- reads the TF's rubric verdict on the AI, the Final Grade band they applied, and their comment;
- records the screen.

> **v0.11 (branch `ai-widget`)** replaces the Kept / Edited / Didn't-use buttons and the Next-blocking with the AI feedback widget. Gradescope's own *Autograder Results* block is hidden on study-course pages. See §2 "The AI feedback widget" and the `ai_*`, `tf_band` and `band_agree` columns in §4.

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
| **Engagement:** do graders check the AI feedback or just accept it? | Whether *Autograder Results* was opened, time it was on screen, pointer time per AI section, plus the screen recording for qualitative coding |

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
- **Screen recordings are a backup, not the main data source.** Every measure above comes from the logs, so the videos only need to be watched for qualitative coding or to resolve questions.
- **Works with both Gradescope grading orders:** one question across all students (Next / Next Ungraded), or all questions for one student (the question dropdown). Each student × question pair is one record either way.

---

## 2. What the grader sees and does

### The study bar (top of the study course's Gradescope pages)

The extension runs only in the study's Gradescope course(s), set by `STUDY_COURSE_IDS` in `config.js` (currently the test course, `gradescope.com/courses/1422555`). On any other course it does nothing: no bar, no timing, no logging, and Next is never blocked.

A dark bar pinned to the top center of every page of the study course, like a screen-share control bar. It can be dragged by its **⋮⋮** handle and remembers its position, size and minimized state.

```
⋮⋮ Grader 3f2a9c1e ● REC │ Q3.1 Show reduction 02:31 Q total 1:12:05 │ [Skip ⏭] │ [⏸ Pause] [■ End] [A−][A+][?] [–]
```

Minimized (**–**), it keeps only what's needed to move on and to step away. **⤢** restores the full bar.

```
⋮⋮ ● [⏸ Pause] [⤢]
```

| Part | What it does |
|---|---|
| **● REC** | Recording state. If the recording isn't running, a **Start recording** button appears here. |
| **Q3.1 Show reduction 02:31** | The question being graded, from Gradescope, and a live timer for this student's answer. The timer counts only while the page is visible, the grader isn't paused, and there has been input in the last 2 minutes. |
| **Q total** | Time on all answers to this question so far. |
| **Skip ⏭** | Leaves this answer for now, records the skip, and goes to the next ungraded answer. If Gradescope has no other ungraded answer for the question, the bar says so. |
| **⏸ Pause** | Pauses the timer, the logging and the screen recording, and covers the page with a solid "Paused" screen so student work isn't visible while the grader is away. **▶ Resume** continues. |
| **■ End** | Ends the session (click twice to confirm). Saves the video and the log files. |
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

### Screen recording: one video per session

1. **Start session** opens a pinned *Study screen recorder* tab. Click **Start recording**, choose **Entire screen**, and click **Share**. Chrome then switches you back to Gradescope.
2. Chrome encodes the screen as WebM at 5 frames per second (about 450 MB per hour).
3. While recording, a new 10-second piece is saved in the browser every 10 seconds, so a crash loses at most about 10 seconds. These pieces are internal and never appear as separate files.
4. **Pause** pauses the same recording. **End session** stops it, joins all pieces into **one `.webm` covering the whole session**, and saves it as `screen-recording.webm` in the session's folder (see §4). Once Chrome confirms the file is written, **the pieces are deleted from the browser**.
5. Every logged event carries `videoSec`, its second in that video, adjusted for breaks. Every visit in `visits.csv` has `video_start_s` and `video_end_s`, so the video can be cut down to particular answers without watching it (see §5).

The only case with more than one video in a session is when sharing is stopped and restarted mid-session, for example by clicking Chrome's "Stop sharing" bar. Each restart becomes its own file (`screen-recording (1).webm`, …).

**If a file seems missing:** first look in the session's folder under `Downloads/grading-study/`. If the recorder tab was closed mid-session, the saved pieces are joined and saved automatically at **End session**. The recorder tab (extension icon → **Open screen recorder**) also lists every recording, with **Save to Downloads** for any not yet saved. Nothing is uploaded anywhere, so graders must upload the folder to the study drive.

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
5. macOS only: allow Chrome under System Settings → Privacy & Security → Screen Recording.

The two-minute tutorial opens in a new tab.

**3. Run a test session**

1. Open the test course, [gradescope.com/courses/1422555](https://www.gradescope.com/courses/1422555); reload the tab if it was already open. The study bar appears at the top of the page. It doesn't appear on other courses (see `STUDY_COURSE_IDS`).
2. In the bar, paste the test grader ID `00000000-0000-4000-8000-000000000001` and click **Start session**.
3. In the recorder tab that opens, click **Start recording** → **Entire screen** → **Share**. You're switched back to Gradescope.
4. Open a question and grade a few answers. Try each control:
   - the **AI feedback** card: Show, scroll, Hide;
   - a Final Grade band by key (Q W E R T) and by click, then **Next Ungraded**;
   - **Skip**;
   - **⏸ Pause** / **▶ Resume**;
   - **A− / A+**;
   - minimize **–** and restore **⤢**.
5. Press **■ End** twice.
6. Open `Downloads/grading-study/grader-00000000-0000-4000-8000-000000000001/`. There's one folder per session containing `screen-recording.webm`, `visits.csv`, `answers.csv`, `questions.csv` and `events.json`.
7. Optional: run the analysis scripts on your test data (§5):

   ```bash
   python3 tools/combine_sessions.py ~/Downloads/grading-study
   python3 tools/cut_clips.py ~/Downloads/grading-study --dry-run
   ```

**4. Update after code changes**

1. Pull the latest code (`git pull`) or download and unzip it again into the same folder.
2. On `chrome://extensions`, click **Reload** (↻) on the Grading Study Logger card.
3. Reload the Gradescope tab. Pages opened before the reload keep running the old version.
4. Check the version next to the title in the extension menu.

If you loaded a new copy from a different folder, remove the old card first so only one copy is installed.

**5. Reset test data**

- End the session, then use **Clear logs** in the extension menu. This deletes the logged events and per-answer state stored in the browser. Files already saved to Downloads are untouched.
- Remove old test recordings from the list in the recorder tab (extension menu → **Open screen recorder**).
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
2. In the recorder tab: **Start recording** → **Entire screen** → **Share**. You're returned to Gradescope.
3. Grade as usual. For each answer: open the AI feedback card if you want it, apply the rubric, add comments, then click **Next Ungraded**. Use **Skip** to come back to an answer later.
4. **⏸ Pause** whenever you step away. When you're finished, press **■ End** twice.
5. Upload the new files in `Downloads/grading-study/` to the study drive.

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
5. Grade 5–10 mock submissions. Then compare `answers.csv` against the recording for timing, rubric verdicts, bands and widget opens.

---

### Troubleshooting

| Problem | Fix |
|---|---|
| No study bar on Gradescope | Check that you're in the study course: the bar appears only on courses listed in `STUDY_COURSE_IDS` (`gradescope.com/courses/<ID>/…`). Then reload the Gradescope tab; pages opened before installing or reloading the extension don't have the study script. |
| Still no bar | Open the extension menu → **Calibrate page regions** → **Check current page**. The first lines show the extension version, whether the study bar is showing, and whether this page's course is a study course. If the script failed on the page, the last error is shown at the end; send it to the study team. |
| Not sure which version is loaded | The version is next to the title in the extension menu. After pulling a new version, click **Reload** on the extension card in `chrome://extensions`. |
| Stuck on the recorder tab after sharing | Click your Gradescope tab. The recorder normally switches back automatically. |

## 4. Data collected

### What each session saves

When a grader presses **■ End**, everything from that session is saved together in one folder. The folder is named with the grader ID and the session's local start time:

```
Downloads/grading-study/
└── grader-3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c/
    ├── 2026-11-04_14-02-11/        ← Monday's session
    │   ├── screen-recording.webm
    │   ├── visits.csv
    │   ├── answers.csv
    │   ├── questions.csv
    │   └── events.json
    └── 2026-11-05_09-30-48/        ← Tuesday's session
        └── … same five files
```

| File | Contents |
|---|---|
| `screen-recording.webm` | The session's screen recording, with pauses cut out. It plays in Chrome or VLC. To make it seekable elsewhere, run `ffmpeg -i in.webm -c copy out.webm`. |
| `visits.csv` | **One row per visit**: each continuous stretch one student × question was open. It has the clock start and end (`started_at`, `ended_at`), where that falls in the video (`video_file`, `video_start_s`, `video_end_s`), `active_s`, `wall_s`, `paused_s`, whether and how long the AI feedback was open during the visit (`ai_opened`, `ai_open_s`), and how it ended (`navigate: Next Ungraded`, `skip`, `session_end`, …). |
| `answers.csv` | **One row per student × question** in this session, with every measure below |
| `questions.csv` | **One row per question** in this session: answers opened, graded, skipped and unfinished; total active time and wall time; mean and median time per answer; share with the AI feedback opened, mean open and read time; derived AI-use shares; band agreement; rubric verdict shares |
| `events.json` | Every raw event of this session with a timestamp and `videoSec`. This is the source of truth; the CSVs are recomputed from it by `summary.js`. |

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

### Event types (events.json)

`session_started` / `session_ended` / `paused` / `resumed` · `page_changed` (answer opened) · `question_info` · `visibility` · `idle_state` · `ai_feedback_present` (sections + marks) · `ai_widget_ready` / `ai_widget_opened` / `ai_widget_closed` / `ai_widget_fallback` · `ai_results_toggle` (fallback) · `rubric_action` (click or key, with the item's text, band and group) · `skip` · `navigate` (Next / Previous / answer links) · `comment_snapshot` (applied rubric items, comment text, AI text, overlap) · `comment_paste` · `attention` (15-second aggregates) · `ai_interaction` (section click / copy) · `marker` · `recording_started` / `recording_paused` / `recording_resumed` / `recording_stopped`

---

## 5. After collecting: combine sessions and cut clips

Collect every grader's `grading-study/` folders into one place, keeping the `grader-<ID>/<session>/` structure; for example, everything uploaded to the study drive. The two scripts in `tools/` need only Python 3. Cutting clips also needs [ffmpeg](https://ffmpeg.org/download.html) installed.

**1. Combine all sessions and graders**

```bash
python3 tools/combine_sessions.py path/to/grading-study
```

Writes `path/to/grading-study/combined/`:

| File | Contents |
|---|---|
| `all_visits.csv` | Every visit from every session and grader, with `session_folder`, `video_path` and `overall_visit` (1st, 2nd, … visit to that answer across all sessions) |
| `all_answers.csv` | One row per grader × student × question, **merged across sessions**: number of sessions and visits, first start and last end time, total `active_s` / `wall_s` / `paused_s`, derived AI use, whether the AI feedback was ever opened, bands and agreement, status, rubric verdict |
| `all_questions.csv` | One row per question across all graders (`scope = all graders`) and one per grader × question: answers, answered / skipped / missing, total, mean and median active time, AI-use and rubric shares |

**2. Cut the videos down to the answers where the AI was used**

```bash
python3 tools/cut_clips.py path/to/grading-study                 # answers where the AI feedback was opened
python3 tools/cut_clips.py path/to/grading-study --uses edited   # only answers where the grader disagreed with the AI
python3 tools/cut_clips.py path/to/grading-study --dry-run       # list the ffmpeg commands only
```

For each visit to a matching answer, the script cuts that stretch out of the session's recording, with 2 seconds of context on each side (`--pad`). It writes `clips/grader-<ID>/Q<question>_sub<submission>_visit<N>.mp4` plus `clips/clips_index.csv`, which lists each clip with its grader, question, submission, AI use, clock times and position in the source video. Coders review only those clips instead of whole sessions.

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

- Screen recordings and comment/AI text contain student work and any names on screen. These are FERPA-protected education records. The consent forms (TFs, and students per the protocol) should name screen recording and comment-text capture. The protocol should state where files are uploaded, who can view them, and how long they are kept.
- Graders are identified only by their grader ID, and answers only by Gradescope IDs, never by names. Keep the grader ID → name key separate from the data.
- Graders should close unrelated windows before sharing the screen. If the protocol prefers, they can share just the Chrome window; the `surface` field in `recording_started` records which they chose.
- Everything stays on the grader's computer until they upload it. Automatic upload to approved storage (for example Harvard OneDrive or a research server) would need HUIT/IRB approval and is not built yet.
- For more than a few graders, distribute through Harvard-managed Chrome policy or an unlisted Chrome Web Store listing rather than Developer mode.

## 8. Known limits

- Tested end to end in Chromium against a mock page modeled on the real Gradescope screens. Screen capture was simulated in that test. Run the pilot steps in §3 on the live site first.
- Rubric applied/not-applied state is read from the page's accessibility attributes or classes. Confirm it with **Check current page**.
- Chrome only, `gradescope.com` only, and only the courses in `STUDY_COURSE_IDS`. The recorder tab must stay open while recording; it warns before closing.

## Files

| File | Role |
|---|---|
| `manifest.json` | Extension manifest (Chrome MV3) |
| `config.js` | Study-specific settings (§6) |
| `early.js` / `hide-ai.css` | At `document_start`: hide Gradescope's Autograder Results block on study-course pages |
| `content.js` | Runs on Gradescope: the study bar, the AI feedback widget, page reading, logging, calibration |
| `background.js` | Single writer for the event log; session state; idle detection; opens the recorder |
| `recorder.html` / `recorder.js` | Screen recording; joins it into one video; saves video and log files at session end |
| `summary.js` | Builds `visits.csv`, `answers.csv`, `questions.csv` and video offsets from the events, and saves the session's files |
| `tools/combine_sessions.py` | Merges all graders' session folders into study-wide tables |
| `tools/cut_clips.py` | Cuts recordings down to the answers where the AI was used |
| `tutorial.html` | Two-minute guide for graders; opens on install and from the bar's **?** |
| `popup.html` / `popup.js` / `popup.css` | Toolbar menu: session controls, tutorial link, calibration, manual export |
