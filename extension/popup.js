(() => {
'use strict';
const BUILD_INFO = Object.freeze({"version":"0.3.3","rulesCommit":"5eadd263ff581034a6392aa655d5a4e1b9baa108","rulesSha256":"c2c05b103f714fbc5087ffb41587c733335f0fb845e43849c9bb71c93cdc5931"});
// ---- popup ----
// Toolbar popup: a data notice and one button that opens the options page.
function initPopup() {
  const btn = document.getElementById('open');
  btn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });
}

initPopup();
})();
