// Runs at document_start (with config.js, which content.js reuses from the same isolated world), before Gradescope paints. On study-course pages it marks <html> so
// hide-ai.css can hide Gradescope's own Autograder Results block before the TF sees it; the study
// widget in content.js shows the current question's AI section instead. Other courses are untouched.
(() => {
  const m = location.pathname.match(/\/courses\/(\d+)/);
  if (m && isStudyCourse(m[1]) && AI_WIDGET.enabled && AI_WIDGET.hideGradescopeBlock) {
    document.documentElement.classList.add("gs-study-ai-hide");
  }
})();
