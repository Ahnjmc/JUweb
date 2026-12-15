import { showNotice, hideNotice } from './ui.js';

/** 悬浮控件的渐进增强层；脚本不可用时页面内容仍完整可读。 */

const MUSIC_KEY = 'juweb:music';

// 交互时序阈值：保证反馈可见、避免加载态闪烁与缓冲抖动
const MIN_LOADING_MS = 300;
const LOADING_TIMEOUT_MS = 8000;
const WAITING_GRACE_MS = 200;
const MIN_BUFFERING_MS = 300;
const MIN_PLAY_STABLE_MS = 400;

// 显式 UI 状态：视觉只由 uiState 决定，不再跟随 audio.paused 抖动
const S0 = 'S0';          // 未播放
const S1 = 'S1';          // 加载中
const S2 = 'S2';          // 播放中（S2-buffering 只是 S2 + aria-busy）
const S3 = 'S3';          // 错误停止
const S4 = 'S4';          // 播放中出错

const SPECS = {
  [S0]: { playing: false, dataState: null, icon: 'play', pressed: false, busy: false },
  [S1]: { playing: true, dataState: 'loading', icon: 'loading', pressed: true, busy: true },
  [S2]: { playing: true, dataState: null, icon: 'pause', pressed: true, busy: false },
  [S3]: { playing: false, dataState: 'error', icon: 'error', pressed: false, busy: false },
  [S4]: { playing: true, dataState: 'error', icon: 'error', pressed: true, busy: false }
};

const LABELS = {
  [S0]: '播放背景音乐',
  [S1]: '背景音乐加载中',
  [S2]: '暂停背景音乐',
  [S3]: '背景音乐加载失败，点击重试',
  [S4]: '背景音乐播放中断，点击重试'
};

const BLOCKED_LABEL = '点击继续播放背景音乐';
const BLOCKED_NOTICE = '浏览器阻止了自动播放，点击音乐按钮即可继续。';
const ERROR_NOTICE = '背景音乐加载失败，点击重试。';
const INTERRUPT_NOTICE = '背景音乐播放中断，点击重试。';
const TIMEOUT_NOTICE = '背景音乐加载超时，点击重试。';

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

  const icons = {
    play: button.querySelector('.float-icon--play'),
    pause: button.querySelector('.float-icon--pause'),
    loading: button.querySelector('.float-icon--loading'),
    error: button.querySelector('.float-icon--error')
  };
  if (!icons.play || !icons.pause || !icons.loading || !icons.error) return;

  const statusEl = document.getElementById('musicStatus');
  const notice = () => document.getElementById('notice');

  // 启动期把相对 src 归一化为绝对地址，
  // 避免软导航切页后相对路径解析到错误目录，导致暂停后再播放失败。
  if (audio.src) { try { audio.src = audio.src; } catch { /* 忽略 */ } }

  // 页面初始化种子状态：这是 audio.paused 的两处合法读取之一。
  let uiState = audio.paused ? S0 : S2;
  let renderKey = '';
  let stateVariant = '';          // S3 的拦截变体：'blocked'
  let buffering = false;          // S2 上的瞬时缓冲标志，只影响 aria-busy
  let loadSeq = 0;                // 每次新的播放请求递增，用于废弃过期回调
  let playPromise = null;
  let playReady = false;
  let loadingStartedAt = 0;
  let loadingTimer = null;
  let watchdogTimer = null;
  let announceTimer = null;
  let waitTimer = null;
  let bufferClearTimer = null;
  let bufferSince = 0;
  let pauseFlagTimer = null;
  let s2EnteredAt = 0;
  let autoRetryCount = 0;
  let resumeOnMeta = false;
  let userInitiatedPause = false;
  let userEverTriedPlay = false;
  let mediaUnavailable = false;
  let lastErrorText = '';
  let statusPrimed = false;
  let lastAnnouncement = '';
  let resumeAttached = false;
  let prewarmAttached = false;
  let lastSave = 0;

  const save = () => {
    // 不读 audio.paused：落盘的“是否在播放”以显式 UI 意图为准。
    writeMusicState({
      playing: uiState === S1 || uiState === S2,
      time: audio.currentTime || 0,
      vol: audio.volume
    });
  };

  const announce = (text) => {
    if (!statusEl || !text || text === lastAnnouncement) return;
    lastAnnouncement = text;
    statusEl.textContent = text;
  };

  const statusText = (state) => {
    if (state === S0) return '背景音乐已暂停';
    if (state === S2) return '背景音乐播放中';
    if (state === S3) {
      return stateVariant === 'blocked'
        ? '播放被浏览器拦截，点击音乐按钮继续'
        : '背景音乐加载失败，点击重试';
    }
    if (state === S4) return '背景音乐播放中断，点击重试';
    return '';
  };

  const showErrorNotice = (text) => {
    lastErrorText = text;
    showNotice(text, 'error');
  };

  function clearLoadTimers() {
    if (loadingTimer) clearTimeout(loadingTimer);
    if (watchdogTimer) clearTimeout(watchdogTimer);
    if (announceTimer) clearTimeout(announceTimer);
    loadingTimer = null;
    watchdogTimer = null;
    announceTimer = null;
    playReady = false;
  }

  function armAnnounce() {
    if (announceTimer) clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      announceTimer = null;
      if (uiState === S1) announce('正在加载背景音乐');
    }, 2000);
  }

  /** 唯一的 UI 写入口：幂等，相同渲染签名直接返回。 */
  function setState(next) {
    if (!SPECS[next]) return;
    const prev = uiState;
    uiState = next;
    const spec = SPECS[next];

    if (next === S1) loadingStartedAt = Date.now();
    else clearLoadTimers();

    if (prev !== S2 && next === S2) {
      s2EnteredAt = Date.now();
      autoRetryCount = 0;
      resumeOnMeta = false;
      mediaUnavailable = false;
    }
    if (next !== S2) buffering = false;

    const busyNow = spec.busy || (next === S2 && buffering);
    const label = next === S3 && stateVariant === 'blocked' ? BLOCKED_LABEL : LABELS[next];
    const key = [next, stateVariant, busyNow, label].join('|');
    if (key === renderKey) return;
    renderKey = key;

    // SVGElement 的 hidden 属性在部分浏览器不映射到 hidden 特性，
    // 必须直接切换特性，CSS 的 [hidden] 与读屏语义才能同步。
    for (const [name, el] of Object.entries(icons)) el.toggleAttribute('hidden', name !== spec.icon);
    button.setAttribute('aria-pressed', String(spec.pressed));
    if (busyNow) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);

    if (slot) {
      slot.dataset.playing = String(spec.playing);
      if (spec.dataState) slot.dataset.state = spec.dataState;
      else slot.removeAttribute('data-state');
    }

    // 错误提示临时升级为 alert，离开错误态恢复 status；不改 ui.js 的通用逻辑。
    const noticeEl = notice();
    if (noticeEl) {
      if (next === S3 || next === S4) noticeEl.setAttribute('role', 'alert');
      else if (noticeEl.getAttribute('role') === 'alert') noticeEl.setAttribute('role', 'status');
    }

    if (next === S1) {
      if (prev !== S1) armAnnounce();
    } else if (statusPrimed && (next === S0 || next === S2 || next === S3 || next === S4)) {
      announce(statusText(next));
    }
  }

  function flushLoading(seq) {
    if (seq !== loadSeq || uiState !== S1 || !playReady) return;
    const remain = MIN_LOADING_MS - (Date.now() - loadingStartedAt);
    if (remain > 0) {
      if (loadingTimer) clearTimeout(loadingTimer);
      loadingTimer = setTimeout(() => flushLoading(seq), remain);
      return;
    }
    loadingTimer = null;
    loadSeq += 1;
    stateVariant = '';
    setState(S2);
    save();
  }

  function onPlayReady(seq) {
    if (seq !== loadSeq || uiState !== S1) return;
    playReady = true;
    flushLoading(seq);
  }

  function detachResumeListeners() {
    if (!resumeAttached) return;
    document.removeEventListener('pointerdown', onResumeGesture, true);
    document.removeEventListener('keydown', onResumeGesture, true);
    resumeAttached = false;
  }

  function attachResumeListeners() {
    detachResumeListeners();
    resumeAttached = true;
    document.addEventListener('pointerdown', onResumeGesture, true);
    document.addEventListener('keydown', onResumeGesture, true);
  }

  function onResumeGesture(e) {
    // 原子移除两个监听，任一手势只处理一次。
    detachResumeListeners();
    // 点在按钮上时交给 click 处理，避免双触发。
    if (button.contains(e.target)) return;
    startPlay();
  }

  function detachPrewarm() {
    if (!prewarmAttached) return;
    document.removeEventListener('pointerdown', prewarm, true);
    document.removeEventListener('keydown', prewarm, true);
    prewarmAttached = false;
  }

  function prewarm() {
    detachPrewarm();
    if (uiState !== S0 || playPromise) return;
    try {
      if (audio.preload !== 'auto') audio.preload = 'auto';
      audio.load();
    } catch { /* 忽略预热失败 */ }
  }

  /** 播放的唯一入口：去重守卫 + 同步加载态 + 超时兜底。 */
  function startPlay({ silent = false } = {}) {
    if (playPromise) return playPromise;
    clearLoadTimers();
    const seq = ++loadSeq;
    userEverTriedPlay = true;

    if (!silent) {
      stateVariant = '';
      setState(S1);
      hideNotice();
      armAnnounce();
    }

    watchdogTimer = setTimeout(() => {
      if (seq !== loadSeq) return;
      if (uiState === S2) {
        stateVariant = '';
        setState(S4);
        showErrorNotice(INTERRUPT_NOTICE);
      } else if (uiState === S1) {
        stateVariant = '';
        setState(S3);
        showErrorNotice(TIMEOUT_NOTICE);
      }
    }, LOADING_TIMEOUT_MS);

    let raw;
    try { raw = audio.play(); } catch (err) { raw = Promise.reject(err); }
    const p = Promise.resolve(raw);
    playPromise = p;
    const settle = () => { if (playPromise === p) playPromise = null; };

    p.then(() => {
      settle();
      if (seq !== loadSeq) return;
      if (uiState !== S1) {
        // 静默重试：已在 S2，仅需撤销看门狗，不重播加载态。
        if (watchdogTimer) clearTimeout(watchdogTimer);
        watchdogTimer = null;
        return;
      }
      mediaUnavailable = false;
      onPlayReady(seq);
    }, (err) => {
      settle();
      if (seq !== loadSeq) return;
      const name = err && err.name;
      if (name === 'AbortError') return; // 被 pause/load 打断，静默
      if (name === 'NotAllowedError') {
        stateVariant = 'blocked';
        setState(S3);
        showErrorNotice(BLOCKED_NOTICE);
        attachResumeListeners();
      } else {
        stateVariant = '';
        setState(S3);
        showErrorNotice(ERROR_NOTICE);
      }
    });
    return p;
  }

  function pauseByUser() {
    detachResumeListeners();
    loadSeq += 1;
    userInitiatedPause = true;
    if (pauseFlagTimer) clearTimeout(pauseFlagTimer);
    pauseFlagTimer = setTimeout(() => { userInitiatedPause = false; }, 300);
    stateVariant = '';
    setState(S0);
    try { audio.pause(); } catch { /* 忽略 */ }
    save();
  }

  function retryPlay() {
    detachResumeListeners();
    hideNotice();
    userInitiatedPause = true;
    if (pauseFlagTimer) clearTimeout(pauseFlagTimer);
    pauseFlagTimer = setTimeout(() => { userInitiatedPause = false; }, 300);
    try { audio.pause(); } catch { /* 忽略 */ }
    if (mediaUnavailable) {
      try { audio.load(); } catch { /* 忽略 */ }
      mediaUnavailable = false;
    }
    startPlay();
  }

  function handleWaiting() {
    if (uiState !== S2 || waitTimer) return;
    waitTimer = setTimeout(() => {
      waitTimer = null;
      if (uiState !== S2) return;
      buffering = true;
      bufferSince = Date.now();
      setState(S2); // 仅更新 aria-busy，图标保持暂停双竖线
    }, WAITING_GRACE_MS);
  }

  function clearBuffering() {
    if (waitTimer) { clearTimeout(waitTimer); waitTimer = null; }
    if (!buffering) return;
    if (bufferClearTimer) clearTimeout(bufferClearTimer);
    const hold = Math.max(0, MIN_BUFFERING_MS - (Date.now() - bufferSince));
    bufferClearTimer = setTimeout(() => {
      bufferClearTimer = null;
      if (uiState === S2 && buffering) {
        buffering = false;
        setState(S2);
      }
    }, hold);
  }

  button.addEventListener('click', () => {
    detachResumeListeners();
    detachPrewarm();
    // 意图优先用 uiState；audio.paused 只在 S0 兜底（第二处合法读取）。
    if (uiState === S1 || uiState === S2) { pauseByUser(); return; }
    if (uiState === S3 || uiState === S4) { retryPlay(); return; }
    if (!audio.paused) { pauseByUser(); return; }
    startPlay();
  });

  audio.addEventListener('play', () => {
    save();
    if (uiState === S1) onPlayReady(loadSeq);
    else if (uiState === S2) {
      if (watchdogTimer) clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  });
  audio.addEventListener('playing', () => { clearBuffering(); onPlayReady(loadSeq); });
  audio.addEventListener('pause', () => {
    if (userInitiatedPause) {
      userInitiatedPause = false;
      if (pauseFlagTimer) { clearTimeout(pauseFlagTimer); pauseFlagTimer = null; }
      return;
    }
    // S2 刚建立 400ms 内的非用户 pause 视为瞬时中断，保持视觉并最多自动重发一次。
    if (uiState === S2 && Date.now() - s2EnteredAt < MIN_PLAY_STABLE_MS && autoRetryCount < 1) {
      autoRetryCount += 1;
      startPlay({ silent: true });
      return;
    }
    if (uiState === S1 || uiState === S2) {
      stateVariant = '';
      setState(S0);
    }
    save();
  });
  audio.addEventListener('waiting', handleWaiting);
  audio.addEventListener('stalled', handleWaiting);
  audio.addEventListener('canplay', clearBuffering);
  audio.addEventListener('seeked', clearBuffering);
  audio.addEventListener('error', () => {
    mediaUnavailable = true;
    loadSeq += 1;
    if (uiState === S2) {
      stateVariant = '';
      setState(S4);
      showErrorNotice(INTERRUPT_NOTICE);
    } else if (uiState === S1 || (uiState === S0 && userEverTriedPlay)) {
      stateVariant = '';
      setState(S3);
      showErrorNotice(ERROR_NOTICE);
    }
    // S0 且用户从未发起播放：静默记录 mediaUnavailable，不打扰读者。
  });
  audio.addEventListener('volumechange', save);
  audio.addEventListener('timeupdate', () => {
    const now = Date.now();
    if (now - lastSave > 1000) { lastSave = now; save(); }
  });

  audio.addEventListener('loadedmetadata', () => {
    if (!resumeOnMeta) return;
    const state = readMusicState();
    if (state && state.playing) {
      try { audio.currentTime = state.time || 0; } catch { /* 忽略 */ }
    }
    resumeOnMeta = false;
  });

  window.addEventListener('pagehide', () => { detachResumeListeners(); save(); });
  window.addEventListener('beforeunload', save);

  // 软导航只替换 body：重新断言当前态（不读 audio.paused、不重新初始化），
  // 并在错误态下重播 notice，因为 #notice 节点已被换掉。
  document.addEventListener('juweb:navigated', () => {
    renderKey = '';
    setState(uiState);
    if ((uiState === S3 || uiState === S4) && lastErrorText) showNotice(lastErrorText, 'error');
  });

  // 首次任意交互预热缓冲，让用户真正点按钮时首播已就绪。
  document.addEventListener('pointerdown', prewarm, true);
  document.addEventListener('keydown', prewarm, true);
  prewarmAttached = true;

  const initial = uiState;
  renderKey = '';
  setState(initial);
  statusPrimed = true;

  // 跨页面续播：第一帧同步亮出加载态，再发起播放。
  const resumeState = readMusicState();
  if (resumeState && resumeState.playing) {
    resumeOnMeta = true;
    if (typeof resumeState.vol === 'number') audio.volume = resumeState.vol;
    if (audio.readyState >= 1) {
      try { audio.currentTime = resumeState.time || 0; } catch { /* 元数据未就绪 */ }
    }
    stateVariant = '';
    setState(S1);
    startPlay();
  }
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
