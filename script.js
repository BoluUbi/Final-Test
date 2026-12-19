/* ==========================================================================
   1. KONFIGURASI
   ========================================================================== */
const CONFIG = {
  totalSlides: 6,
  slideTransitionMs: 620,
  staggerStepMs: 110,
  audio: {
    music1Src: 'assets/music1.mp3',
    music2Src: 'assets/music2.mp3',
    defaultVolume: 0.85,
    slide5DuckVolume: 0.14,
    fadeInMs: 1400,
    fadeDuckMs: 1500,
    fadeOutMs: 450,
    gapBeforeMusic2Ms: 520,
  },
  typing: {
    baseCharDelayMs: 52,
    shortPhraseSpeedFactor: 0.78,
    commaPauseMs: 165,
    periodPauseMs: 340,
    ellipsisPauseMs: 480,
    questionExclaimPauseMs: 280,
  },
  stickers: {
    maxJitterPx: 10,
    maxExtraRotDeg: 5,
    tapBounceMs: 380,
  },
};

/* ==========================================================================
   2. DOM REFERENCES & STATE
   ========================================================================== */
const DOM = {
  body: document.body,
  deck: document.getElementById('app-deck'),
  slides: Array.from(document.querySelectorAll('.slide')),
  navButtons: Array.from(document.querySelectorAll('[data-go-to-slide]')),
  audio1: document.getElementById('bgm-1'),
  audio2: document.getElementById('bgm-2'),
  stickerSlots: Array.from(document.querySelectorAll('.sticker-slot')),
  equationBox: document.getElementById('age-equation-box'),
  equationExpr: document.querySelector('#age-equation-box .equation-expr'),
};

const STATE = {
  currentSlide: 1,
  isTransitioning: false,
  prefersReducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  activeSlideTimers: new Set(),
  stickerPositionsInitialized: false,
};

function trackTimer(fn, delayMs) {
  const id = window.setTimeout(() => {
    STATE.activeSlideTimers.delete(id);
    fn();
  }, delayMs);
  STATE.activeSlideTimers.add(id);
  return id;
}

function clearSlideTimers() {
  STATE.activeSlideTimers.forEach((id) => window.clearTimeout(id));
  STATE.activeSlideTimers.clear();
}

function getSlideElement(slideNumber) {
  return document.getElementById(`slide-${slideNumber}`);
}

/* ==========================================================================
   3. AUDIO CONTROLLER (SINGLE STATE MACHINE)
   Memastikan tidak pernah ada dua lagu berjalan tumpang tindih serta
   mengelola fade-in, ducking di Slide 5, dan switch ke music2 di Slide 6.
   ========================================================================== */
const AudioController = (() => {
  const TRACK_STATE = {
    IDLE: 'idle',
    FADING_IN: 'fading-in',
    PLAYING: 'playing',
    DUCKING: 'ducking',
    DUCKED: 'ducked',
    FADING_OUT: 'fading-out',
  };

  const players = new Map();
  let isMutedByUser = false;
  let switchSequenceToken = 0;

  function registerPlayer(key, el, fallbackSrc) {
    if (!el) return null;
    if (!el.getAttribute('src') && fallbackSrc) {
      el.setAttribute('src', fallbackSrc);
    }
    el.preload = 'metadata';
    el.loop = true;

    const entry = {
      key,
      el,
      state: TRACK_STATE.IDLE,
      rafId: null,
      fadeTimerId: null,
    };
    players.set(key, entry);
    return entry;
  }

  function init() {
    registerPlayer('bgm-1', DOM.audio1, CONFIG.audio.music1Src);
    registerPlayer('bgm-2', DOM.audio2, CONFIG.audio.music2Src);

    const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    STATE.prefersReducedMotion = mql.matches;
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', (e) => {
        STATE.prefersReducedMotion = e.matches;
      });
    }
  }

  function cancelFade(entry) {
    if (!entry) return;
    if (entry.rafId !== null) {
      window.cancelAnimationFrame(entry.rafId);
      entry.rafId = null;
    }
    if (entry.fadeTimerId !== null) {
      window.clearTimeout(entry.fadeTimerId);
      entry.fadeTimerId = null;
    }
  }

  function animateVolume(entry, targetVol, durationMs, nextStateOnDone, onComplete) {
    if (!entry || !entry.el) {
      if (typeof onComplete === 'function') onComplete();
      return;
    }

    cancelFade(entry);

    const clampedTarget = Math.max(0, Math.min(1, targetVol));
    if (isMutedByUser) {
      entry.el.volume = 0;
      if (nextStateOnDone) entry.state = nextStateOnDone;
      if (typeof onComplete === 'function') onComplete();
      return;
    }

    const startVol = Number.isFinite(entry.el.volume) ? entry.el.volume : 0;
    const effectiveDuration = STATE.prefersReducedMotion ? Math.min(durationMs, 120) : Math.max(40, durationMs);
    const startTime = performance.now();

    function step(now) {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / effectiveDuration);
      // Ease-in-out sine yang lembut di telinga
      const eased = 0.5 - 0.5 * Math.cos(Math.PI * progress);
      entry.el.volume = Math.max(0, Math.min(1, startVol + (clampedTarget - startVol) * eased));

      if (progress < 1) {
        entry.rafId = window.requestAnimationFrame(step);
      } else {
        entry.rafId = null;
        entry.el.volume = clampedTarget;
        if (nextStateOnDone) entry.state = nextStateOnDone;
        if (typeof onComplete === 'function') onComplete();
      }
    }

    entry.rafId = window.requestAnimationFrame(step);
  }

  function safePlay(entry, initialVol = 0.01) {
    if (!entry || !entry.el) return Promise.resolve(false);
    entry.el.volume = isMutedByUser ? 0 : Math.max(0, Math.min(1, initialVol));

    const playPromise = entry.el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      return playPromise
        .then(() => true)
        .catch(() => false);
    }
    return Promise.resolve(true);
  }

  function stopTrackImmediately(entry, resetTime = true) {
    if (!entry || !entry.el) return;
    cancelFade(entry);
    try {
      entry.el.pause();
      if (resetTime) {
        entry.el.currentTime = 0;
      }
      entry.el.volume = 0;
    } catch (_) {
      // Abaikan jika media belum siap
    }
    entry.state = TRACK_STATE.IDLE;
  }

  function fadeOutAndStop(entry, durationMs = CONFIG.audio.fadeOutMs, onStopped) {
    if (!entry || !entry.el) {
      if (typeof onStopped === 'function') onStopped();
      return;
    }

    cancelFade(entry);
    if (entry.el.paused || entry.el.volume <= 0.005 || entry.state === TRACK_STATE.IDLE) {
      stopTrackImmediately(entry, true);
      if (typeof onStopped === 'function') onStopped();
      return;
    }

    entry.state = TRACK_STATE.FADING_OUT;
    animateVolume(entry, 0, durationMs, TRACK_STATE.IDLE, () => {
      stopTrackImmediately(entry, true);
      if (typeof onStopped === 'function') onStopped();
    });
  }

  function startMusic1() {
    switchSequenceToken += 1;
    const m1 = players.get('bgm-1');
    const m2 = players.get('bgm-2');
    if (!m1) return;

    // Pastikan bgm-2 tidak pernah tumpang tindih
    if (m2) stopTrackImmediately(m2, true);

    if (!m1.el.paused && (m1.state === TRACK_STATE.PLAYING || m1.state === TRACK_STATE.FADING_IN)) {
      animateVolume(m1, CONFIG.audio.defaultVolume, CONFIG.audio.fadeInMs, TRACK_STATE.PLAYING);
      return;
    }

    m1.state = TRACK_STATE.FADING_IN;
    safePlay(m1, 0.01).then((started) => {
      if (!started) {
        m1.state = TRACK_STATE.IDLE;
        return;
      }
      animateVolume(m1, CONFIG.audio.defaultVolume, CONFIG.audio.fadeInMs, TRACK_STATE.PLAYING);
    });
  }

  function duckMusic1ForSlide5() {
    const m1 = players.get('bgm-1');
    if (!m1 || !m1.el || m1.el.paused || m1.state === TRACK_STATE.IDLE) return;

    m1.state = TRACK_STATE.DUCKING;
    animateVolume(m1, CONFIG.audio.slide5DuckVolume, CONFIG.audio.fadeDuckMs, TRACK_STATE.DUCKED);
  }

  function unduckMusic1IfNeeded() {
    const m1 = players.get('bgm-1');
    if (!m1 || !m1.el || m1.el.paused) return;
    if (m1.state === TRACK_STATE.DUCKED || m1.state === TRACK_STATE.DUCKING) {
      m1.state = TRACK_STATE.FADING_IN;
      animateVolume(m1, CONFIG.audio.defaultVolume, CONFIG.audio.fadeInMs * 0.65, TRACK_STATE.PLAYING);
    }
  }

  function switchToMusic2OnSlide6() {
    switchSequenceToken += 1;
    const token = switchSequenceToken;
    const m1 = players.get('bgm-1');
    const m2 = players.get('bgm-2');
    if (!m2) return;

    fadeOutAndStop(m1, CONFIG.audio.fadeOutMs, () => {
      if (token !== switchSequenceToken) return;

      const pauseGap = STATE.prefersReducedMotion ? 80 : CONFIG.audio.gapBeforeMusic2Ms;
      m2.fadeTimerId = window.setTimeout(() => {
        m2.fadeTimerId = null;
        if (token !== switchSequenceToken) return;

        if (!m2.el.paused && (m2.state === TRACK_STATE.PLAYING || m2.state === TRACK_STATE.FADING_IN)) {
          return;
        }

        m2.state = TRACK_STATE.FADING_IN;
        safePlay(m2, 0.01).then((started) => {
          if (token !== switchSequenceToken) return;
          if (!started) {
            m2.state = TRACK_STATE.IDLE;
            return;
          }
          animateVolume(m2, CONFIG.audio.defaultVolume, CONFIG.audio.fadeInMs, TRACK_STATE.PLAYING);
        });
      }, pauseGap);
    });
  }

  function resetAllToIdle() {
    switchSequenceToken += 1;
    players.forEach((entry) => stopTrackImmediately(entry, true));
  }

  function setMuted(mute) {
    isMutedByUser = Boolean(mute);
    players.forEach((entry) => {
      if (!entry.el) return;
      if (isMutedByUser) {
        cancelFade(entry);
        entry.el.volume = 0;
      } else if (!entry.el.paused) {
        const target =
          entry.state === TRACK_STATE.DUCKED || entry.state === TRACK_STATE.DUCKING
            ? CONFIG.audio.slide5DuckVolume
            : CONFIG.audio.defaultVolume;
        entry.el.volume = target;
      }
    });
  }

  function toggleMute() {
    setMuted(!isMutedByUser);
    return isMutedByUser;
  }

  function handleSlideAudio(targetSlide, buttonEl) {
    const triggerAudioAttr = buttonEl ? buttonEl.getAttribute('data-trigger-audio') : null;
    const stopAudioAttr = buttonEl ? buttonEl.getAttribute('data-stop-audio') : null;
    const startAudioAttr = buttonEl ? buttonEl.getAttribute('data-start-audio') : null;

    if (targetSlide === 1) {
      resetAllToIdle();
      return;
    }

    if (stopAudioAttr === 'bgm-1' && startAudioAttr === 'bgm-2') {
      switchToMusic2OnSlide6();
      return;
    }

    if (triggerAudioAttr === 'bgm-1' || targetSlide === 2) {
      startMusic1();
      return;
    }

    if (targetSlide === 5) {
      duckMusic1ForSlide5();
      return;
    }

    if (targetSlide === 6) {
      switchToMusic2OnSlide6();
      return;
    }

    // Jika kembali ke slide 2, 3, atau 4 dari slide 5, kembalikan volume musik 1
    if (targetSlide >= 2 && targetSlide <= 4) {
      unduckMusic1IfNeeded();
    }
  }

  return {
    init,
    handleSlideAudio,
    startMusic1,
    duckMusic1ForSlide5,
    switchToMusic2OnSlide6,
    setMuted,
    toggleMute,
  };
})();

/* ==========================================================================
   4. TYPING ENGINE (NATURAL RHYTHM & SAFE CANCELLATION)
   Mengetik teks personal dengan ritme bervariasi dan jeda tanda baca alami.
   ========================================================================== */
const TypingEngine = (() => {
  const activeJobs = new Map();

  function prepareElements(slideEl) {
    if (!slideEl) return;
    const targets = slideEl.querySelectorAll('[data-typing-text]');
    targets.forEach((el) => {
      if (!el.dataset.originalText) {
        el.dataset.originalText = el.textContent.trim();
      }
      if (STATE.prefersReducedMotion) {
        el.textContent = el.dataset.originalText;
      } else {
        el.textContent = '';
      }
    });
  }

  function cancelElementTyping(el) {
    if (!el) return;
    const job = activeJobs.get(el);
    if (job) {
      job.cancelled = true;
      if (job.timerId !== null) {
        window.clearTimeout(job.timerId);
        job.timerId = null;
      }
      activeJobs.delete(el);
    }
  }

  function cancelAllInSlide(slideEl, finishImmediately = false) {
    if (!slideEl) return;
    const targets = slideEl.querySelectorAll('[data-typing-text]');
    targets.forEach((el) => {
      cancelElementTyping(el);
      if (finishImmediately && el.dataset.originalText) {
        el.textContent = el.dataset.originalText;
      }
    });
  }

  function getCharDelay(fullText, index, char) {
    const isShortPhrase = fullText.length <= 36;
    let delay = CONFIG.typing.baseCharDelayMs;

    if (isShortPhrase) {
      delay *= CONFIG.typing.shortPhraseSpeedFactor;
    }

    // Variasi kecil yang terasa manusiawi, bukan ritme mesin kaku
    const jitter = (Math.random() * 0.34 - 0.17) * delay;
    delay = Math.max(18, delay + jitter);

    if (char === '.' && fullText.slice(index, index + 3) === '...') {
      return delay + CONFIG.typing.ellipsisPauseMs;
    }
    if (char === '.') {
      return delay + CONFIG.typing.periodPauseMs;
    }
    if (char === ',') {
      return delay + CONFIG.typing.commaPauseMs;
    }
    if (char === '?' || char === '!') {
      return delay + CONFIG.typing.questionExclaimPauseMs;
    }
    if (char === '—' || char === '-') {
      return delay + 140;
    }

    return delay;
  }

  function typeElement(el, onComplete) {
    if (!el) {
      if (typeof onComplete === 'function') onComplete();
      return;
    }

    const fullText = el.dataset.originalText || el.textContent.trim();
    el.dataset.originalText = fullText;

    if (STATE.prefersReducedMotion || !fullText) {
      el.textContent = fullText;
      if (typeof onComplete === 'function') onComplete();
      return;
    }

    cancelElementTyping(el);

    const job = {
      cancelled: false,
      timerId: null,
    };
    activeJobs.set(el, job);
    el.textContent = '';

    let index = 0;

    function tick() {
      if (job.cancelled) return;

      if (index < fullText.length) {
        // Tangani pasangan surrogate emoji/karakter dengan aman
        const codePoint = fullText.codePointAt(index);
        const chunk = codePoint > 0xffff ? fullText.slice(index, index + 2) : fullText.charAt(index);
        el.textContent += chunk;
        index += chunk.length;

        const pauseMs = getCharDelay(fullText, index - chunk.length, chunk);
        job.timerId = window.setTimeout(tick, pauseMs);
      } else {
        activeJobs.delete(el);
        if (typeof onComplete === 'function') onComplete();
      }
    }

    job.timerId = window.setTimeout(tick, 90);
  }

  function runForSlide(slideEl) {
    if (!slideEl) return;
    const targets = Array.from(slideEl.querySelectorAll('[data-typing-text]'));
    if (!targets.length) return;

    if (STATE.prefersReducedMotion) {
      targets.forEach((el) => {
        if (el.dataset.originalText) el.textContent = el.dataset.originalText;
      });
      return;
    }

    let chain = Promise.resolve();
    targets.forEach((el) => {
      chain = chain.then(
        () =>
          new Promise((resolve) => {
            typeElement(el, resolve);
          })
      );
    });
  }

  return {
    prepareElements,
    runForSlide,
    cancelAllInSlide,
  };
})();

/* ==========================================================================
   5. STIKER & REVEAL MANAGER
   Mengatur kemunculan elemen bertahap, variasi posisi/rotasi aman pada stiker
   1–6, mikro-interaksi tap/hover, serta persiapan persamaan di Slide 2.
   ========================================================================== */
const RevealAndStickerManager = (() => {
  let revealObserver = null;

  function initObserver() {
    if (STATE.prefersReducedMotion || typeof IntersectionObserver === 'undefined') {
      document.querySelectorAll('[data-anim], [data-reveal]').forEach((el) => {
        el.classList.add('is-visible');
      });
      return;
    }

    revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            revealObserver.unobserve(entry.target);
          }
        });
      },
      {
        root: null,
        threshold: 0.12,
        rootMargin: '0px 0px -24px 0px',
      }
    );
  }

  function resetSlideReveals(slideEl) {
    if (!slideEl) return;
    const targets = slideEl.querySelectorAll('[data-anim], [data-reveal], .sticker-slot');
    targets.forEach((el) => {
      el.classList.remove('is-visible');
      el.style.removeProperty('transition-delay');
      el.style.removeProperty('animation-delay');
    });
  }

  function triggerSlideReveals(slideEl) {
    if (!slideEl) return;
    const targets = Array.from(slideEl.querySelectorAll('[data-anim], [data-reveal], .sticker-slot'));

    if (STATE.prefersReducedMotion) {
      targets.forEach((el) => el.classList.add('is-visible'));
      return;
    }

    targets.forEach((el, idx) => {
      const customDelay = Number(el.getAttribute('data-reveal-delay'));
      const delay = Number.isFinite(customDelay) ? customDelay : idx * CONFIG.staggerStepMs;

      trackTimer(() => {
        if (!slideEl.classList.contains('is-active') && !slideEl.classList.contains('is-entering')) {
          return;
        }
        el.classList.add('is-visible');
        if (revealObserver) {
          revealObserver.observe(el);
        }
      }, delay);
    });
  }

  function applyStickerJitter() {
    if (STATE.stickerPositionsInitialized || STATE.prefersReducedMotion) return;
    STATE.stickerPositionsInitialized = true;

    DOM.stickerSlots.forEach((slot, index) => {
      const baseRotMatch = getComputedStyle(slot).getPropertyValue('--sticker-rot').trim();
      const parsedBaseRot = parseFloat(baseRotMatch) || (index % 2 === 0 ? 7 : -7);

      const extraRot = (Math.random() * 2 - 1) * CONFIG.stickers.maxExtraRotDeg;
      const finalRot = (parsedBaseRot + extraRot).toFixed(1);
      slot.style.setProperty('--sticker-rot', `${finalRot}deg`);

      const dx = Math.round((Math.random() * 2 - 1) * CONFIG.stickers.maxJitterPx);
      const dy = Math.round((Math.random() * 2 - 1) * CONFIG.stickers.maxJitterPx);
      slot.style.marginLeft = `${dx}px`;
      slot.style.marginTop = `${dy}px`;
    });
  }

  function bindStickerInteractions() {
    DOM.stickerSlots.forEach((slot) => {
      const triggerMicroBounce = () => {
        if (STATE.prefersReducedMotion) return;
        slot.classList.remove('is-bouncing');
        // Force reflow singkat untuk memicu ulang transisi mikro
        void slot.offsetWidth;
        slot.classList.add('is-bouncing');
        slot.style.transform = `rotate(var(--sticker-rot, 0deg)) scale(1.08) translateY(-4px)`;

        window.setTimeout(() => {
          slot.classList.remove('is-bouncing');
          slot.style.transform = `rotate(var(--sticker-rot, 0deg)) scale(1) translateY(0)`;
        }, CONFIG.stickers.tapBounceMs);
      };

      slot.addEventListener('pointerenter', triggerMicroBounce, { passive: true });
      slot.addEventListener('pointerdown', triggerMicroBounce, { passive: true });
    });
  }

  function ensureEquationRendered() {
    if (!DOM.equationBox || !DOM.equationExpr) return;
    // Jika KaTeX atau MathJax tersedia di halaman, panggil render secara aman
    if (window.katex && typeof window.katex.render === 'function') {
      const tex = DOM.equationExpr.getAttribute('data-math-expr');
      if (tex && !DOM.equationExpr.dataset.katexRendered) {
        try {
          window.katex.render(tex, DOM.equationExpr, {
            throwOnError: false,
            displayMode: true,
          });
          DOM.equationExpr.dataset.katexRendered = 'true';
        } catch (_) {
          // Pertahankan fallback yang sudah ada di HTML
        }
      }
    } else if (window.MathJax && typeof window.MathJax.typesetPromise === 'function') {
      window.MathJax.typesetPromise([DOM.equationBox]).catch(() => {});
    }
  }

  function init() {
    initObserver();
    applyStickerJitter();
    bindStickerInteractions();
    ensureEquationRendered();
  }

  return {
    init,
    resetSlideReveals,
    triggerSlideReveals,
    ensureEquationRendered,
  };
})();

/* ==========================================================================
   6. SLIDE NAVIGATION (EXPLICIT BUTTON ONLY; SCROLL NEVER CHANGES SLIDE)
   ========================================================================== */
const SlideNavigator = (() => {
  function setBodyMood(slideNumber) {
    if (!DOM.body) return;
    DOM.body.setAttribute('data-current-slide', String(slideNumber));
    if (slideNumber === 5) {
      DOM.body.classList.add('is-muted-mood');
    } else {
      DOM.body.classList.remove('is-muted-mood');
    }
  }

  function goToSlide(targetSlideNumber, triggerButton = null) {
    const targetNum = Number(targetSlideNumber);
    if (!Number.isInteger(targetNum) || targetNum < 1 || targetNum > CONFIG.totalSlides) {
      return;
    }

    if (STATE.isTransitioning || targetNum === STATE.currentSlide) {
      return;
    }

    const fromSlide = getSlideElement(STATE.currentSlide);
    const toSlide = getSlideElement(targetNum);
    if (!toSlide) return;

    STATE.isTransitioning = true;
    clearSlideTimers();

    if (fromSlide) {
      TypingEngine.cancelAllInSlide(fromSlide, false);
      RevealAndStickerManager.resetSlideReveals(fromSlide);
    }

    // Pastikan slide tujuan mulai dari posisi scroll paling atas
    toSlide.scrollTop = 0;
    TypingEngine.prepareElements(toSlide);
    RevealAndStickerManager.resetSlideReveals(toSlide);

    // Jalankan state machine audio bersamaan dengan transisi slide
    AudioController.handleSlideAudio(targetNum, triggerButton);
    setBodyMood(targetNum);

    if (fromSlide) {
      fromSlide.classList.remove('is-active', 'is-entering');
      fromSlide.classList.add('is-leaving');
    }

    toSlide.classList.remove('is-leaving');
    toSlide.classList.add('is-active', 'is-entering');

    if (targetNum === 2) {
      RevealAndStickerManager.ensureEquationRendered();
    }

    const duration = STATE.prefersReducedMotion ? 50 : CONFIG.slideTransitionMs;

    window.setTimeout(() => {
      if (fromSlide) {
        fromSlide.classList.remove('is-leaving', 'is-active');
      }
      toSlide.classList.remove('is-entering');
      toSlide.classList.add('is-active');

      STATE.currentSlide = targetNum;
      STATE.isTransitioning = false;

      RevealAndStickerManager.triggerSlideReveals(toSlide);
      TypingEngine.runForSlide(toSlide);
    }, duration);
  }

  function bindNavigationEvents() {
    // Hanya tombol dengan [data-go-to-slide] yang memicu perpindahan slide.
