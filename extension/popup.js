(() => {
'use strict';
const BUILD_INFO = Object.freeze({"version":"0.3.4","rulesCommit":"5eadd263ff581034a6392aa655d5a4e1b9baa108","rulesSha256":"c2c05b103f714fbc5087ffb41587c733335f0fb845e43849c9bb71c93cdc5931"});
// ---- popup ----
// Toolbar popup: a data notice, one button that opens the options page, and two project links.
// Only the two URLs below can be linked; each is checked against this list before an anchor is made.
const POPUP_LINKS = Object.freeze([
  Object.freeze({ label: 'Project website', url: 'https://anirudhkaushik0211.github.io/ClaimCheck-audit/' }),
  Object.freeze({ label: 'Source on GitHub', url: 'https://github.com/AnirudhKaushik0211/ClaimCheck-extension' })
]);
function isAllowedLink(url) {
  return POPUP_LINKS.some((l) => l.url === url);
}
function initPopup(info) {
  const btn = document.getElementById('open');
  btn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });
  const box = document.getElementById('links');
  if (!box) return;
  POPUP_LINKS.forEach((l, i) => {
    if (!isAllowedLink(l.url)) return;
    if (i > 0) box.appendChild(document.createTextNode(' \u00b7 '));
    const a = document.createElement('a');
    a.href = l.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = l.label;
    box.appendChild(a);
  });
  if (info && info.version) box.appendChild(document.createTextNode(' \u00b7 v' + info.version));
}
initPopup(BUILD_INFO);
})();
