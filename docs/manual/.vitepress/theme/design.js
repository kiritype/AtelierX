// Apply the design before paint and keep it for navigation in this manual tab only.
(() => {
  const fromApp = location.hash === '#blue-studio';
  const key = 'atelierx-manual-design';
  let studio = fromApp;
  try {
    if (fromApp) sessionStorage.setItem(key, 'blue-studio');
    else studio = sessionStorage.getItem(key) === 'blue-studio';
  } catch { /* Local file storage can be disabled. */ }
  if (studio) document.documentElement.dataset.designStyle = 'blue-studio';
})();
