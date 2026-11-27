(() => {
'use strict';
const BUILD_INFO = Object.freeze({"version":"0.1.0","rulesCommit":"ebe7fbafe0fbb04ab7301d08587400a93895c03b","rulesSha256":"2c4057825219c3d623c461e8371b15069eea1b1866471dbc73ae2b61c974a929"});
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
