// Opened by background.js when a session ends: saves that session's log files to
// Downloads/grading-study/ and tells the grader where they are. Safe to close afterwards.
const sessionId = new URLSearchParams(location.search).get("session") || null;
const notice = (text) => { document.getElementById("notice").textContent = text; };

async function save() {
  await chrome.runtime.sendMessage({ kind: "flush" });
  const count = await exportLogs(sessionId);
  const { studyState } = await chrome.storage.local.get("studyState");
  const started = studyState?.events?.find((e) => e.type === "session_started" && e.sessionId === sessionId);
  const folder = started?.sessionFolder ?? "grading-study";
  notice(count
    ? `Session saved to Downloads/${folder}/: ${count} logged study events, the visit, answer, question and page-region summaries, and the full interaction log. Upload that folder to the study drive. You can close this tab.`
    : "No events were logged in this session, so there was nothing to save. You can close this tab.");
  document.getElementById("again").hidden = !count;
}
document.getElementById("again").addEventListener("click", () => save().catch((err) => notice(`Saving failed: ${err}`)));
save().catch((err) => notice(`Saving failed: ${err}. Click "Save the files again", or use Export logs now in the extension menu.`));
