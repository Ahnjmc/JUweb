import { normalizeArticle, parseJSON, stripHTML, splitTitle } from './core.js';
import { sanitizeHTML } from './sanitize.js';
import { initTheme, showNotice } from './ui.js';
import { initControls } from './controls.js';
import { initRouter } from './router.js';

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** 文章页的数据在构建期内嵌为 JSON，正文同时以静态 HTML 写出。 */
function resolveArticle() {
  const inline = document.getElementById('post-data');
  if (!inline) return null;
  return normalizeArticle(parseJSON(inline.textContent));
}

function render(article) {
  document.title = `${article.title} | DRGJU`;
  const description = document.querySelector('meta[name="description"]');
  if (description) description.setAttribute('content', stripHTML(article.excerpt).slice(0, 160));

  const { main, sub } = splitTitle(article.title);
  document.getElementById('postTitle').textContent = main;
  const subtitle = document.getElementById('postSubtitle');
  if (subtitle) {
    subtitle.textContent = sub;
    subtitle.hidden = !sub;
  }
  document.getElementById('postCategory').textContent = article.category;
  document.getElementById('postDate').textContent = article.date;

  const tags = document.getElementById('postTags');
  tags.replaceChildren();
  article.tags.forEach((tag) => tags.append(node('span', 'post__tag', tag)));

  // 唯一允许插入 HTML 的位置，且必须经过白名单消毒
  document.getElementById('postContent').innerHTML = sanitizeHTML(article.content);

  const host = document.getElementById('postActions');
  if (!host) return;
  host.replaceChildren();

  const back = node('a', '', '返回目录');
  back.href = '../index.html';
  host.append(back);
}

/** 渐进增强：给每个代码块包一层容器并注入复制按钮（button 不在消毒白名单内）。 */
function enhanceCodeBlocks() {
  const body = document.getElementById('postContent');
  if (!body) return;
  body.querySelectorAll('pre').forEach((pre) => {
    if (pre.parentElement?.classList.contains('code-block')) return;
    const wrap = document.createElement('div');
    wrap.className = 'code-block';
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'code-copy';
    btn.setAttribute('aria-label', '复制代码');
    btn.textContent = '复制';
    btn.addEventListener('click', async () => {
      const text = pre.innerText || pre.textContent || '';
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand('copy');
          ta.remove();
          if (!ok) throw new Error('copy failed');
        }
        btn.textContent = '已复制';
        btn.classList.add('is-copied');
      } catch {
        btn.textContent = '复制失败';
        btn.classList.add('is-error');
      }
      window.setTimeout(() => {
        btn.textContent = '复制';
        btn.classList.remove('is-copied', 'is-error');
      }, 1800);
    });
    wrap.appendChild(btn);
  });
}

/** 从正文 h2/h3 生成固定目录，点击平滑滚动，滚动时高亮当前章节。 */
function buildTOC() {
  const body = document.getElementById('postContent');
  const toc = document.getElementById('postToc');
  if (!body || !toc) return;
  const headings = [...body.querySelectorAll('h2, h3')];
  if (!headings.length) {
    toc.hidden = true;
    return;
  }
  const links = [];
  headings.forEach((h, i) => {
    if (!h.id) h.id = `section-${i + 1}`;
    const a = document.createElement('a');
    a.href = `#${h.id}`;
    a.textContent = h.textContent.trim();
    if (h.tagName === 'H3') a.classList.add('post-toc__sub');
    toc.appendChild(a);
    links.push({ a, h });
  });

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 中小屏的悬浮面板：按钮切换、点击遮罩 / ESC 关闭。宽屏按钮隐藏，面板常驻。
  const toggle = document.getElementById('tocToggle');
  const backdrop = document.getElementById('tocBackdrop');
  const closePanel = () => {
    toc.classList.remove('is-open');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    if (backdrop) backdrop.hidden = true;
  };
  const openPanel = () => {
    toc.classList.add('is-open');
    if (toggle) toggle.setAttribute('aria-expanded', 'true');
    if (backdrop) backdrop.hidden = false;
  };
  if (toggle) {
    toggle.addEventListener('click', () => {
      if (toc.classList.contains('is-open')) closePanel();
      else openPanel();
    });
  }
  if (backdrop) backdrop.addEventListener('click', closePanel);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && toc.classList.contains('is-open')) {
      closePanel();
      toggle?.focus();
    }
  });

  links.forEach(({ a, h }) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      h.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      history.replaceState(null, '', `#${h.id}`);
      // 面板形态下点完即收起，避免遮挡正文；宽屏常驻栏不受影响
      if (window.matchMedia('(max-width: 87.5rem)').matches) closePanel();
    });
  });

  let ticking = false;
  const update = () => {
    const line = 200;
    let active = links[0];
    for (const item of links) {
      if (item.h.getBoundingClientRect().top <= line) active = item;
      else break;
    }
    links.forEach(({ a }) => a.classList.remove('is-active'));
    active?.a.classList.add('is-active');
    ticking = false;
  };
  window.addEventListener('scroll', () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(update);
    }
  }, { passive: true });
  update();
}

initTheme();
initControls();
initRouter();

const article = resolveArticle();
if (article) {
  render(article);
} else {
  showNotice('文章数据未能读取，正文仍以静态内容显示。', 'error');
}
enhanceCodeBlocks();
buildTOC();
