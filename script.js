/* =========================================================
   BOLU UBI 🐣
   ---------------------------------------------------------
   script.js (6-Slide Architecture)
   HTML = STORY | CSS = FEELING | JS = TIME
   ---------------------------------------------------------
   Tongzi × Tata
   ========================================================= */

(() => {
  "use strict";

  /* =======================================================
     01. CONFIGURATION
     ======================================================= */

  const CONFIG = {
    totalSlides: 6,

    audio: {
      music1: ["music1.mp3", "./music1.mp3", "assets/music1.mp3"],
      music2: ["music2.mp3", "./music2.mp3", "assets/music2.mp3"]
    },

    audioTiming: {
      music1Volume: 0.48,
      music1QuietVolume: 0.16, // Volume saat masuk Slide 5 (transisi)
      music2Volume: 0.52,

      fadeIn1: 1200,
      fadeDownSlide5: 1400,
      fadeOutStop1: 900,
      betweenMusicSilence: 550,
      fadeIn2: 1800,

      interval: 45
    },

    transition: {
      leaveDelay: 80,
      unlockDelay: 680
    },

    respectReducedMotion: true
  };

  /* =======================================================
     02. DOM & UTILITIES
     ======================================================= */

  const $ = (selector, root = document) =>
    root ? root.querySelector(selector) : null;

  const $$ = (selector, root = document) =>
    root ? Array.from(root.querySelectorAll(selector)) : [];

  const wait = (ms) =>
    new Promise((resolve) => window.setTimeout(resolve, ms));

  const clamp = (value, min, max) =>
    Math.min(Math.max(value, min), max);

  const prefersReducedMotion = () =>
    CONFIG.respectReducedMotion &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* =======================================================
     03. APP STATE
     ======================================================= */

  const state = {
    initialized: false,
    currentSlide: 1,
    previousSlide: null,
    isTransitioning: false,
    userHasInteracted: false,

    music1Started: false,
    music2Started: false,

    answered: false,
    reducedMotion: prefersReducedMotion()
  };

  /* =======================================================
     04. SCENE DISCOVERY & NAVIGATION SYNC
     ======================================================= */

  const getSlides = () =>
    $$(".scene[data-scene]").sort(
      (a, b) => Number(a.dataset.scene) - Number(b.dataset.scene)
    );

  const getSlide = (num) =>
    $(`.scene[data-scene="${Number(num)}"]`);

  const syncNavIndicators = (activeSlide) => {
    $$(".scene-nav button[data-go]").forEach((btn) => {
      const target = Number(btn.dataset.go);
      const isCurrent = target === activeSlide;

      btn.classList.toggle("is-active", isCurrent);
      btn.classList.toggle("active", isCurrent);

      if (isCurrent) {
        btn.setAttribute("aria-current", "step");
      } else {
        btn.removeAttribute("aria-current");
      }
    });
  };

  /* =======================================================
     05. AUDIO ENGINE (2-TRACK STATE MACHINE)
     ======================================================= */

  const AudioEngine = {
    music1: null,
    music2: null,
    timers: { music1: null, music2: null },

    init() {
      this.music1 = $("#music1") || this.createAudio(CONFIG.audio.music1[0]);
      this.music2 = $("#music2") || this.createAudio(CONFIG.audio.music2[0]);

      [this.music1, this.music2].forEach((audio) => {
        audio.loop = true;
        audio.preload = "auto";
        audio.volume = 0;
        audio.setAttribute("playsinline", "");
      });
    },

    createAudio(src) {
      const audio = document.createElement("audio");
      audio.src = src;
      return audio;
    },

    clearFade(trackKey) {
      if (this.timers[trackKey]) {
        window.clearTimeout(this.timers[trackKey]);
        this.timers[trackKey] = null;
      }
    },

    fadeTo(audio, trackKey, targetVol, duration) {
      return new Promise((resolve) => {
        if (!audio) return resolve();

        this.clearFade(trackKey);

        const safeTarget = clamp(targetVol, 0, 1);

        if (state.reducedMotion || duration <= 0) {
          audio.volume = safeTarget;
          return resolve();
        }

        const startVol = audio.volume;
        const diff = safeTarget - startVol;

        if (Math.abs(diff) < 0.005) {
          audio.volume = safeTarget;
          return resolve();
        }

        const startTime = performance.now();

        const step = (now) => {
          const progress = clamp((now - startTime) / duration, 0, 1);
          const eased = progress * progress * (3 - 2 * progress);

          audio.volume = clamp(startVol + diff * eased, 0, 1);

          if (progress < 1) {
            this.timers[trackKey] = window.setTimeout(
              () => step(performance.now()),
              CONFIG.audioTiming.interval
            );
          } else {
            audio.volume = safeTarget;
            this.timers[trackKey] = null;
            resolve();
          }
        };

        step(performance.now());
      });
    },

    async startMusic1() {
      if (!this.music1) this.init();

      if (state.music1Started && !this.music1.paused) {
        await this.fadeTo(
          this.music1,
          "music1",
          CONFIG.audioTiming.music1Volume,
          600
        );
        return true;
      }

      this.music1.volume = 0;

      try {
        await this.music1.play();
        state.music1Started = true;

        this.fadeTo(
          this.music1,
          "music1",
          CONFIG.audioTiming.music1Volume,
          CONFIG.audioTiming.fadeIn1
        );

        document.documentElement.dataset.music = "music1";
        return true;
      } catch (err) {
        console.warn("[Bolu Ubi] music1 gagal diputar:", err);
        return false;
      }
    },

    async quietMusic1ForSlide5() {
      if (!this.music1 || this.music1.paused) return;

      await this.fadeTo(
        this.music1,
        "music1",
        CONFIG.audioTiming.music1QuietVolume,
        CONFIG.audioTiming.fadeDownSlide5
      );
    },

    stopMusic1() {
      if (!this.music1) return;

      this.clearFade("music1");

      try {
        this.music1.pause();
        this.music1.currentTime = 0;
      } catch {
        /* Abaikan */
      }

      this.music1.volume = 0;
    },

    stopMusic2() {
      if (!this.music2) return;

      this.clearFade("music2");

      try {
        this.music2.pause();
        this.music2.currentTime = 0;
      } catch {
        /* Abaikan */
      }

      this.music2.volume = 0;
      state.music2Started = false;
    },

    async switchToMusic2() {
      if (!this.music2) this.init();

      if (this.music1 && !this.music1.paused) {
        await this.fadeTo(
          this.music1,
          "music1",
          0,
          CONFIG.audioTiming.fadeOutStop1
        );
      }

      this.stopMusic1();

      await wait(
        state.reducedMotion ? 100 : CONFIG.audioTiming.betweenMusicSilence
      );

      if (state.music2Started && !this.music2.paused) return true;

      this.music2.volume = 0;

      try {
        this.music2.currentTime = 0;
        await this.music2.play();
        state.music2Started = true;

        this.fadeTo(
          this.music2,
          "music2",
          CONFIG.audioTiming.music2Volume,
          CONFIG.audioTiming.fadeIn2
        );

        document.documentElement.dataset.music = "music2";
        return true;
      } catch (err) {
        console.warn("[Bolu Ubi] music2 gagal diputar:", err);
        return false;
      }
    }
  };

  /* =======================================================
     06. SCENE MANAGER
     ======================================================= */

  const SceneManager = {
    async goTo(targetNumber, options = {}) {
      const dest = Number(targetNumber);
      if (!Number.isFinite(dest) || dest < 1 || dest > CONFIG.totalSlides) {
        return false;
      }

      const targetSlide = getSlide(dest);
      if (!targetSlide) return false;

      if (dest === state.currentSlide && !options.force) {
        return false;
      }

      if (state.isTransitioning) return false;

      state.isTransitioning = true;
      document.documentElement.classList.add("is-transitioning");

      const prev = state.currentSlide;
      const prevSlide = getSlide(prev);
      state.previousSlide = prev;

      /* Transisi audio khusus antar-bab */
      if (dest === 6 && prev !== 6 && (options.switchMusic || prev === 5)) {
        AudioEngine.switchToMusic2();
      } else if (dest < 6 && prev === 6) {
        AudioEngine.stopMusic2();
        if (state.userHasInteracted) {
          AudioEngine.startMusic1();
        }
      }

      if (prevSlide && prevSlide !== targetSlide) {
        prevSlide.classList.add("is-leaving");
        prevSlide.classList.remove("is-active", "active");
        prevSlide.setAttribute("aria-hidden", "true");
      }

      if (!state.reducedMotion) {
        await wait(CONFIG.transition.leaveDelay);
      }

      state.currentSlide = dest;

      targetSlide.classList.remove("is-leaving");
      targetSlide.classList.add("is-active", "active");
      targetSlide.setAttribute("aria-hidden", "false");

      /* Reset scroll internal hanya pada slide tujuan */
      targetSlide.scrollTop = 0;
      targetSlide.scrollLeft = 0;

      syncNavIndicators(dest);

      /* Efek spesifik saat memasuki slide */
      if (dest === 5 && state.music1Started) {
        AudioEngine.quietMusic1ForSlide5();
      } else if (dest >= 2 && dest <= 4 && state.music1Started && prev === 5) {
        AudioEngine.fadeTo(
          AudioEngine.music1,
          "music1",
          CONFIG.audioTiming.music1Volume,
          700
        );
      }

      await wait(state.reducedMotion ? 50 : CONFIG.transition.unlockDelay);

      state.isTransitioning = false;
      document.documentElement.classList.remove("is-transitioning");

      return true;
    },

    next() {
      return this.goTo(state.currentSlide + 1);
    },

    previous() {
      return this.goTo(state.currentSlide - 1);
    }
  };

  /* =======================================================
     07. INTERACTION HANDLERS
     ======================================================= */

  const Interactions = {
    init() {
      this.initClicks();
      this.initPressFeedback();
      this.initKeyboard();
      this.initViewportSafety();
    },

    initClicks() {
      document.addEventListener("click", async (event) => {
        /* 1. Tombol masuk Slide 1 -> mulai music1 & pindah ke Slide 2 */
        const enterBtn = event.target.closest("[data-enter], .enter-btn");
        if (enterBtn) {
          event.preventDefault();
          state.userHasInteracted = true;

          await AudioEngine.startMusic1();

          const target = Number(enterBtn.dataset.go || 2);
          await SceneManager.goTo(target);
          return;
        }

        /* 2. Tombol pindah slide dengan pergantian musik ke music2 */
        const musicSwitchBtn = event.target.closest("[data-switch-music]");
        if (musicSwitchBtn) {
          event.preventDefault();
          state.userHasInteracted = true;

          const target = Number(musicSwitchBtn.dataset.go || 6);
          await SceneManager.goTo(target, { switchMusic: true });
          return;
        }

        /* 3. Tombol navigasi slide eksplisit */
        const goBtn = event.target.closest("[data-go]");
        if (goBtn) {
          event.preventDefault();
          state.userHasInteracted = true;

          const target = Number(goBtn.dataset.go);
          await SceneManager.goTo(target);
          return;
        }

        /* 4. Jawaban di Slide 6 -> tampilkan epilog */
        const answerBtn = event.target.closest("[data-proposal-answer]");
        if (answerBtn) {
          event.preventDefault();
          this.handleSlide6Answer(answerBtn);
        }
      });
    },

    handleSlide6Answer(button) {
      if (state.answered) return;
      state.answered = true;

      const slide6 = getSlide(6);
      if (!slide6) return;

      const epilogue = $("[data-epilogue]", slide6);
      if (!epilogue) return;

      epilogue.hidden = false;
      button.classList.add("is-selected");

      window.setTimeout(() => {
        epilogue.scrollIntoView({
          behavior: state.reducedMotion ? "auto" : "smooth",
          block: "nearest"
        });
      }, 120);
    },

    initPressFeedback() {
      const selector = "button, .btn";

      document.addEventListener(
        "pointerdown",
        (event) => {
          const btn = event.target.closest(selector);
          if (btn) btn.classList.add("is-pressed");
        },
        { passive: true }
      );

      const clear = (event) => {
        const btn = event.target.closest(selector);
        if (btn) btn.classList.remove("is-pressed");
      };

      document.addEventListener("pointerup", clear, { passive: true });
      document.addEventListener("pointercancel", clear, { passive: true });
    },

    initKeyboard() {
      document.addEventListener("keydown", (event) => {
        const tag = event.target?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
          return;
        }

        if (event.key === "ArrowRight") {
          event.preventDefault();
          SceneManager.next();
        } else if (event.key === "ArrowLeft") {
          event.preventDefault();
          SceneManager.previous();
        }
      });
    },

    initViewportSafety() {
      if ("scrollRestoration" in history) {
        try {
          history.scrollRestoration = "manual";
        } catch {
          /* Abaikan */
        }
      }

      const updateVH = () => {
        document.documentElement.style.setProperty(
          "--viewport-height",
          `${window.innerHeight}px`
        );
      };

      updateVH();
      window.addEventListener("resize", updateVH, { passive: true });
      window.addEventListener("orientationchange", updateVH, { passive: true });
    }
  };

  /* =======================================================
     08. GLOBAL DEBUG API
     ======================================================= */

  window.BoluUbi = {
    go: (slide) => SceneManager.goTo(Number(slide)),
    next: () => SceneManager.next(),
    previous: () => SceneManager.previous(),
    state: () => ({ ...state })
  };

  /* =======================================================
     09. BOOTSTRAP
     ======================================================= */

  const init = () => {
    if (state.initialized) return;
    state.initialized = true;

    const slides = getSlides();
    slides.forEach((slide) => {
      const num = Number(slide.dataset.scene);
      const isFirst = num === 1;

      slide.classList.toggle("is-active", isFirst);
      slide.classList.toggle("active", isFirst);
      slide.setAttribute("aria-hidden", isFirst ? "false" : "true");
    });

    syncNavIndicators(1);
    AudioEngine.init();
    Interactions.init();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
