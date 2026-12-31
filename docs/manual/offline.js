// Local files can have separate storage per page. Carry a chosen theme through file links.
const root = document.documentElement;
const base = new URL('.', document.currentScript.src);
let selected = new URLSearchParams(location.search).get('theme');
try { selected ||= localStorage.getItem('atelierx-manual-theme'); } catch {}
const scheme = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  root.classList.toggle('dark', selected ? selected === 'dark' : scheme.matches);
}
if (!['dark', 'light'].includes(selected)) selected = null;
applyTheme();
scheme.addEventListener('change', applyTheme);

document.addEventListener('DOMContentLoaded', () => {
  const find = selector => document.querySelector(selector);
  const toggle = find('#nav-toggle');
  const mobile = matchMedia('(max-width: 900px)');
  const search = find('#search'), gallery = find('#gallery');
  const input = find('#search input'), results = find('#search-results');
  const summary = find('#search-summary');

  find('#theme').onclick = () => {
    selected = root.classList.contains('dark') ? 'light' : 'dark';
    applyTheme();
    try { localStorage.setItem('atelierx-manual-theme', selected); } catch {}
  };
  document.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (!link || !selected || link.protocol !== 'file:' || !link.pathname.endsWith('.html')) return;
    if (link.getAttribute('href').startsWith('#')) return;
    const url = new URL(link.href);
    url.searchParams.set('theme', selected);
    link.href = url.href;
  }, true);

  function showNav(open) {
    root.classList.toggle('menu-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? '목차 닫기' : '목차 열기');
    find('main').inert = open;
    if (open) find('#sidebar [aria-current]').focus();
  }
  toggle.onclick = () => showNav(!root.classList.contains('menu-open'));
  find('#shade').onclick = () => { showNav(false); toggle.focus(); };
  mobile.onchange = () => showNav(false);
  if (!mobile.matches) {
    const current = find('#sidebar [aria-current]');
    const nav = find('#sidebar');
    if (current.getBoundingClientRect().bottom > nav.getBoundingClientRect().bottom) {
      nav.scrollTop = current.offsetTop - nav.clientHeight / 2;
    }
  }
  for (const link of document.querySelectorAll('.inline-toc a')) {
    link.onclick = () => { find('.inline-toc').open = false; };
  }
  const outline = [...document.querySelectorAll('.outline a')];
  if (outline.length) {
    const headings = outline.map(link => find(link.hash));
    let active;
    function updateOutline() {
      const index = headings.findLastIndex(heading => heading.getBoundingClientRect().top <= 120);
      if (outline[index] === active) return;
      active?.removeAttribute('aria-current');
      active = outline[index];
      active?.setAttribute('aria-current', 'location');
    }
    updateOutline();
    window.addEventListener('scroll', updateOutline, { passive: true });
  }

  function renderResults() {
    const query = input.value.trim().toLocaleLowerCase();
    results.replaceChildren();
    if (!query) {
      summary.textContent = '검색어를 입력하면 해당 설명으로 바로 이동할 수 있습니다.';
      return;
    }
    const matches = [];
    for (const section of window.manualPages) {
      const index = section.text.toLocaleLowerCase().indexOf(query);
      if (index !== -1) matches.push({ section, index });
    }
    matches.sort((a, b) => a.index - b.index);
    summary.textContent = matches.length ? '검색 결과 ' + matches.length + '개' : '검색 결과가 없습니다.';
    for (const { section, index } of matches) {
      const { url, title, heading, text } = section;
      const link = document.createElement('a');
      link.href = new URL(url, base);
      const name = document.createElement('strong');
      name.textContent = title === heading ? title : title + ' › ' + heading;
      const snippet = document.createElement('span');
      const hit = document.createElement('mark');
      hit.textContent = text.slice(index, index + query.length);
      const start = Math.max(0, index - 32), end = index + query.length;
      snippet.append((start ? '…' : '') + text.slice(start, index), hit,
        text.slice(end, end + 80) + (text.length > end + 80 ? '…' : ''));
      link.append(name, snippet);
      link.onclick = () => search.close();
      results.append(link);
    }
    results.scrollTop = 0;
  }
  find('#find').onclick = () => {
    showNav(false);
    search.showModal();
    input.select();
    renderResults();
  };
  input.oninput = renderResults;
  search.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      // The browser otherwise clears a populated search field before closing the dialog.
      event.preventDefault();
      search.close();
    } else if (event.key === 'Enter' && event.target === input) {
      results.firstElementChild?.click();
    } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const target = event.target === input ? results.firstElementChild :
        event.key === 'ArrowDown' ? event.target.nextElementSibling : event.target.previousElementSibling;
      (target || input).focus();
    }
  };

  const shots = [...document.querySelectorAll('article a[href*="screenshots/"] img')];
  const image = find('.picture img'), size = find('#size');
  const prev = find('#prev-shot'), next = find('#next-shot');
  let current;
  function magnify(original) {
    gallery.classList.toggle('original', original);
    size.setAttribute('aria-label', original ? '화면에 맞추기' : '원본 크기로 보기');
    find('.picture').scrollTo(0, 0);
  }
  function showShot(index) {
    if (!shots[index]) return;
    current = index;
    image.src = shots[index].parentElement.href;
    image.alt = shots[index].alt;
    find('#position').textContent = '그림 ' + (index + 1) + ' / ' + shots.length;
    find('#caption').textContent = image.alt;
    magnify(false);
    prev.disabled = current === 0;
    next.disabled = current === shots.length - 1;
    if (!gallery.open) gallery.showModal();
  }
  shots.forEach((shot, index) => {
    const link = shot.parentElement;
    link.setAttribute('aria-haspopup', 'dialog');
    link.onclick = event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      showShot(index);
    };
  });
  prev.onclick = () => showShot(current - 1);
  next.onclick = () => showShot(current + 1);
  size.onclick = image.onclick = () => magnify(!gallery.classList.contains('original'));
  gallery.onkeydown = event => {
    if (event.altKey || event.metaKey || event.ctrlKey || gallery.classList.contains('original')) return;
    if (event.key === 'ArrowLeft') showShot(current - 1);
    if (event.key === 'ArrowRight') showShot(current + 1);
  };
  for (const dialog of [search, gallery]) {
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  }
  document.addEventListener('keydown', event => {
    if (search.open || gallery.open || event.isComposing) return;
    if (event.key === 'Escape' && root.classList.contains('menu-open')) {
      showNav(false);
      toggle.focus();
    }
    if (event.key === '/' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k')) {
      event.preventDefault();
      find('#find').click();
    }
  });
});
