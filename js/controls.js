import { showNotice } from './ui.js';

/** 悬浮控件的渐进增强层；脚本不可用时页面内容仍完整可读。 */

const MUSIC_KEY = 'juweb:music';

function readMusicState() {
  try {
    const raw = localStorage.getItem(MUSIC_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (typeof obj !== 'object' || obj === null) return null;
    return obj;
  } catch {
    return null;
  }
}

function writeMusicState(state) {
  try {
    localStorage.setItem(MUSIC_KEY, JSON.stringify(state));
  } catch {
    /* 隐私模式或配额不足时静默忽略 */
  }
}

export function initControls() {
  // 两个控件彼此独立：任一初始化失败都不影响另一个。
  try { initMusic(); } catch (err) { console.warn('music control init failed', err); }
  try { initBackToTop(); } catch (err) { console.warn('back-to-top init failed', err); }
}

function initMusic() {
  const audio = document.getElementById('bgMusic');
  const button = document.getElementById('musicToggle');
  const slot = document.getElementById('musicControl');
  if (!audio || !button) return;

  const playIcon = button.querySelector('.float-icon--play');
  const pauseIcon = button.querySelector('.float-icon--pause');
  if (!playIcon || !pauseIcon) return;

  // 启动期把相对 src 归一化为绝对地址，
  // 避免软导航切页后相对路径解析到错误目录，导致暂停后再播放失败。
  if (audio.src) { try { audio.src = audio.src; } catch { /* 忽略 */ } }

  // 跨页面续播：把播放状态与进度写入 localStorage，新页面加载时恢复。
  let resumeOnMeta = false;
  let lastSave = 0;

  const save = () => {
    writeMusicState({
      playing: !audio.paused,
      time: audio.currentTime || 0,
      vol: audio.volume
    });
  };

  const sync = () => {
    const playing = !audio.paused;
    const label = playing ? '暂停背景音乐' : '播放背景音乐';

    // 同一个按钮切换图标，不再出现「播放 / 暂停」两枚按钮。
    playIcon.hidden = playing;
    pauseIcon.hidden = !playing;
    button.setAttribute('aria-pressed', String(playing));
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    button.removeAttribute('aria-busy');
    if (slot) {
      slot.dataset.playing = String(playing);
      if (!playing) slot.removeAttribute('data-state');
    }
  };

  // 新页面加载：若上次在播放，则自动回到原位续播。
  const tryResume = async () => {
    const state = readMusicState();
    if (!state || !state.playing) return;
    resumeOnMeta = true;
    if (typeof state.vol === 'number') audio.volume = state.vol;
    if (audio.readyState >= 1) {
      try { audio.currentTime = state.time || 0; } catch { /* 元数据未就绪 */ }
    }
    try {
      await audio.play();
    } catch {
      // 浏览器自动播放策略拦截：等待用户首次交互（点击/按键）再续播。
      const resume = () => {
        audio.play().catch(() => {});
        document.removeEventListener('pointerdown', resume);
        document.removeEventListener('keydown', resume);
      };
      document.addEventListener('pointerdown', resume, { once: true });
      document.addEventListener('keydown', resume, { once: true });
    }
    sync();
  };

  audio.addEventListener('loadedmetadata', () => {
    if (resumeOnMeta) {
      const state = readMusicState();
      if (state && state.playing) {
        try { audio.currentTime = state.time || 0; } catch { /* 忽略 */ }
      }
      resumeOnMeta = false;
    }
  });

  button.addEventListener('click', async () => {
    if (!audio.paused) {
      audio.pause();
      save();
      sync();
      return;
    }

    button.setAttribute('aria-busy', 'true');
    try {
      await audio.play();
      save();
    } catch {
      if (slot) slot.dataset.state = 'error';
      showNotice('浏览器阻止了播放，请再次点击播放。', 'error');
    }
    sync();
  });

  audio.addEventListener('play', () => { save(); sync(); });
  audio.addEventListener('pause', () => { save(); sync(); });
  audio.addEventListener('volumechange', save);
  audio.addEventListener('timeupdate', () => {
    const now = Date.now();
    if (now - lastSave > 1000) { lastSave = now; save(); }
  });
  // 跳走前先落盘进度，保证下一页能精确续上。
  window.addEventListener('pagehide', save);
  window.addEventListener('beforeunload', save);

  audio.addEventListener('error', () => {
    if (slot) slot.dataset.state = 'error';
    showNotice('背景音乐加载失败。', 'error');
  });

  sync();
  tryResume();
}

function initBackToTop() {
  const button = document.getElementById('backToTop');
  if (!button) return;

  const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const scroller = document.scrollingElement || document.documentElement;
  let queued = false;
  let dismissUntilTop = false;

  const y = () => window.scrollY || scroller.scrollTop || 0;

  const update = () => {
    queued = false;
    const current = y();

    // 点击后在回到顶部前保持稳定隐藏，避免平滑滚动过程中按钮反复闪现。
    if (dismissUntilTop) {
      if (current <= 2) dismissUntilTop = false;
      else { button.hidden = true; return; }
    }
    button.hidden = current < 240;
  };

  update();

  const scheduleUpdate = () => {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(update);
  };

  window.addEventListener('scroll', scheduleUpdate, { passive: true });
  window.addEventListener('resize', scheduleUpdate);
  window.addEventListener('pageshow', scheduleUpdate);

  button.addEventListener('click', () => {
    const behavior = reduceMotion() ? 'auto' : 'smooth';
    try {
      if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top: 0, behavior });
      else window.scrollTo({ top: 0, behavior });
    } catch {
      window.scrollTo(0, 0);
    }

    dismissUntilTop = true;
    button.hidden = true;

    // 控件消失后把焦点交回正文，避免焦点落到 body。
    const main = document.querySelector('main');
    if (main) {
      main.setAttribute('tabindex', '-1');
      main.focus({ preventScroll: true });
      main.removeAttribute('tabindex');
    }

    // 无滚动事件的环境（例如锚点已在顶部）也要复位状态。
    window.requestAnimationFrame(update);
  });
}
