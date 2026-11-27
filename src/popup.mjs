// Toolbar popup: a data notice and one button that opens the options page.
export function initPopup() {
  const btn = document.getElementById('open');
  btn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });
}
