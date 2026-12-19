/* ============================================================================
   BOLU UBI — SCRIPT.JS
   Core responsibilities:
   1. Navigasi slide eksplisit lewat tombol (tidak terpicu oleh scroll vertikal)
   2. Audio state machine untuk music1.mp3 & music2.mp3 (tanpa autoplay awal,
      fade-down di Slide 5, stop music1 + start music2 saat klik ke Slide 6)
   3. Variasi halus posisi & rotasi stiker 1-6 (tetap dalam batas aman)
   4. Render persamaan KaTeX aman & fallback rapi jika gambar/audio belum ada
   ============================================================================ */

(() => {
  "use strict";

  /* --------------------------------------------------------------------------
     1. KONFIGURASI & REFERENSI ELEMEN
     -------------------------------------------------------------------------- */
  const CONFIG = {
    totalSlides: 6,
    defaultVolume: 0.78,
    fadeDurationMs: 650,
    transitionFadeDownMs: 900,
    silenceGapMs: 220,
    stickerJitter: {
      maxRotDeg: 9,
      maxOffsetPx: 6
    }
  };

  const els = {
    body: document.body,
    slides: Array.from(document.querySelectorAll(".slide[data-slide]")),
    scrollContainers: Array.from(document.querySelectorAll("[data-scrollable-slide='true']")),
    slideIndicator: document.getElementById("slideIndicator"),
    progressFill: document.getElementById("progressFill"),
    audioToggleBtn: document.getElementById("audioToggleBtn"),
    audioStatusLabel: document.getElementById("audioStatusLabel"),
    music1: document.getElementById("music1"),
    music2: document.getElementById("music2"),
    stickerSlots: Array.from(document.querySelectorAll(".sticker-slot[data-sticker]")),
    mainPhotoImg: document.querySelector(".main-photo-img")
  };

  /* --------------------------------------------------------------------------
     2. STATE APLIKASI & AUDIO STATE MACHINE
     Keadaan audio:
     - IDLE
     - PLAYING_MUSIC1
     - FADING_DOWN_MUSIC1
     - SILENCE_GAP
     - PLAYING_MUSIC2
     - PAUSED
     -------------------------------------------------------------------------- */
  const state = {
    currentSlide: 1,
    isTransitioning: false,
    audioState: "IDLE",
    activeTrackKey: null, // "music1" | "music2" | null
    userPausedAudio: false,
    fadeFrameId: null,
    silenceTimerId: null
  };

  const tracks = {
    music1: els.music1,
    music2: els.music2
  };

  function setAudioState(nextState) {
    state.audioState = nextState;
    if (els.body) {
      els.body.dataset.audioState = nextState;
    }
    syncAudioHud();
  }

  function syncAudioHud() {
    if (!els.audioToggleBtn || !els.audioStatusLabel) return;

    const isPlaying =
      state.audioState === "PLAYING_MUSIC1" ||
      state.audioState === "PLAYING_MUSIC2" ||
      state.audioState === "FADING_DOWN_MUSIC1";

    els.audioToggleBtn.setAttribute("aria-pressed", String(isPlaying));

    if (state.userPausedAudio || state.audioState === "PAUSED") {
      els.audioStatusLabel.textContent = "Dijeda";
      return;
    }

    if (state.audioState === "PLAYING_MUSIC2") {
      els.audioStatusLabel.textContent = "Lagu 2";
    } else if (isPlaying || state.audioState === "SILENCE_GAP") {
      els.audioStatusLabel.textContent = "Lagu 1";
    } else {
      els.audioStatusLabel.textContent = "Musik";
    }
  }

  function cancelPendingAudioTimers() {
    if (state.fadeFrameId !== null) {
      cancelAnimationFrame(state.fadeFrameId);
      state.fadeFrameId = null;
    }
    if (state.silenceTimerId !== null) {
      clearTimeout(state.silenceTimerId);
      state.silenceTimerId = null;
    }
  }

  function stopTrackCompletely(key, resetTime = true) {
    const audio = tracks[key];
    if (!audio) return;
    try {
      audio.pause();
      audio.volume = 0;
      if (resetTime) {
        audio.currentTime = 0;
      }
    } catch (_) {
      // Abaikan jika browser membatasi akses metadata sebelum siap
    }
  }

  function stopAllTracks(resetTime = true) {
    stopTrackCompletely("music1", resetTime);
    stopTrackCompletely("music2", resetTime);
    state.activeTrackKey = null;
  }

  function fadeVolume(audio, fromVol, toVol, durationMs, onComplete) {
    if (!audio) {
      if (typeof onComplete === "function") onComplete();
      return;
    }

    const start = performance.now();
    const clampedFrom = Math.max(0, Math.min(1, fromVol));
    const clampedTo = Math.max(0, Math.min(1, toVol));
    audio.volume = clampedFrom;

    if (durationMs <= 0) {
      audio.volume = clampedTo;
      if (typeof onComplete === "function") onComplete();
      return;
    }

    function step(now) {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / durationMs);
      // Kurva ease-in-out halus
      const eased =
        progress < 0.5
          ? 2 * progress * progress
          : 1 - Math.pow(-2 * progress + 2, 2) / 2;

      audio.volume = clampedFrom + (clampedTo - clampedFrom) * eased;

      if (progress < 1) {
        state.fadeFrameId = requestAnimationFrame(step);
      } else {
        state.fadeFrameId = null;
        if (typeof onComplete === "function") onComplete();
      }
    }

    state.fadeFrameId = requestAnimationFrame(step);
  }

  async function startTrackWithFade(key, targetVol = CONFIG.defaultVolume, durationMs = CONFIG.fadeDurationMs) {
    const audio = tracks[key];
    if (!audio) return;

    cancelPendingAudioTimers();
    state.userPausedAudio = false;

    // Pastikan trek lain berhenti agar tidak pernah tumpang tindih
    const otherKey = key === "music1" ? "music2" : "music1";
    stopTrackCompletely(otherKey, true);

    state.activeTrackKey = key;
    audio.volume = 0;

    try {
      await audio.play();
      setAudioState(key === "music1" ? "PLAYING_MUSIC1" : "PLAYING_MUSIC2");
      fadeVolume(audio, 0, targetVol, durationMs);
    } catch (_) {
      // Jika file audio belum tersedia atau diblokir, tetap jaga state aman tanpa error fatal
      setAudioState("IDLE");
    }
  }

  function fadeDownMusic1ForTransition() {
    const m1 = tracks.music1;
    if (!m1 || m1.paused || state.userPausedAudio) return;
    if (state.audioState === "FADING_DOWN_MUSIC1") return;

    cancelPendingAudioTimers();
    setAudioState("FADING_DOWN_MUSIC1");
    const currentVol = m1.volume > 0 ? m1.volume : CONFIG.defaultVolume;
    const quieterVol = Math.min(currentVol, 0.22);

    fadeVolume(m1, currentVol, quieterVol, CONFIG.transitionFadeDownMs, () => {
      if (state.currentSlide === 5 && !m1.paused && !state.userPausedAudio) {
        setAudioState("PLAYING_MUSIC1");
      }
    });
  }

  function switchFromMusic1ToMusic2() {
    cancelPendingAudioTimers();
    state.userPausedAudio = false;

    const m1 = tracks.music1;
    const hasActiveM1 = m1 && !m1.paused;
    const startVol = hasActiveM1 && m1.volume > 0 ? m1.volume : 0.22;

    const beginMusic2AfterSilence = () => {
      stopTrackCompletely("music1", true);
      setAudioState("SILENCE_GAP");

      state.silenceTimerId = setTimeout(() => {
        state.silenceTimerId = null;
        startTrackWithFade("music2", CONFIG.defaultVolume, CONFIG.fadeDurationMs);
      }, CONFIG.silenceGapMs);
    };

    if (hasActiveM1) {
      setAudioState("FADING_DOWN_MUSIC1");
      fadeVolume(m1, startVol, 0, 320, beginMusic2AfterSilence);
    } else {
      beginMusic2AfterSilence();
    }
  }

  function handleAudioToggleClick() {
    cancelPendingAudioTimers();

    const activeKey = state.activeTrackKey || (state.currentSlide >= 6 ? "music2" : "music1");
    const audio = tracks[activeKey];
    if (!audio) return;

    if (!audio.paused) {
      state.userPausedAudio = true;
      fadeVolume(audio, audio.volume, 0, 220, () => {
        audio.pause();
        setAudioState("PAUSED");
      });
    } else {
      state.userPausedAudio = false;
      state.activeTrackKey = activeKey;
      audio.volume = 0;
      audio
        .play()
        .then(() => {
          setAudioState(activeKey === "music1" ? "PLAYING_MUSIC1" : "PLAYING_MUSIC2");
          fadeVolume(audio, 0, CONFIG.defaultVolume, 350);
        })
        .catch(() => {
          setAudioState("IDLE");
        });
    }
  }

  /* --------------------------------------------------------------------------
     3. NAVIGASI SLIDE (SCROLL BEBAS DI DALAM SLIDE, PINDAH HANYA VIA TOMBOL)
     -------------------------------------------------------------------------- */
  function formatTwoDigits(num) {
    return String(num).padStart(2, "0");
  }

  function updateHud(slideNumber) {
    if (els.slideIndicator) {
      els.slideIndicator.dataset.current = String(slideNumber);
      els.slideIndicator.textContent = `Bagian ${formatTwoDigits(slideNumber)} / ${formatTwoDigits(CONFIG.totalSlides)}`;
    }

    if (els.progressFill) {
      const pct = (slideNumber / CONFIG.totalSlides) * 100;
      els.progressFill.style.width = `${pct}%`;
    }
  }

  function resetSlideScroll(slideEl) {
    if (!slideEl) return;
    const scroller = slideEl.querySelector("[data-scrollable-slide='true']");
    if (scroller) {
      scroller.scrollTop = 0;
    }
  }

  function runSceneEntryHooks(slideNumber, triggerEl) {
    if (slideNumber === 5) {
      fadeDownMusic1ForTransition();
    }

    // Jika tombol menuju Slide 6 membawa instruksi pergantian musik
    const shouldStopMusic1 = triggerEl?.dataset.stopMusic === "music1";
    const shouldStartMusic2 = triggerEl?.dataset.startMusic === "music2";
    if (slideNumber === 6 && (shouldStopMusic1 || shouldStartMusic2)) {
      switchFromMusic1ToMusic2();
    }

    // Jika tombol memicu music1 (misalnya dari Slide 1 -> Slide 2)
    const musicToTrigger = triggerEl?.dataset.triggerMusic;
    if (musicToTrigger === "music1") {
      startTrackWithFade("music1", CONFIG.defaultVolume, CONFIG.fadeDurationMs);
    }

    // Jika tombol reset ke awal (dari Slide 6 -> Slide 1)
    if (triggerEl?.dataset.resetAudio === "true") {
      cancelPendingAudioTimers();
      stopAllTracks(true);
      state.userPausedAudio = false;
      setAudioState("IDLE");
    }
  }

  function goToSlide(targetNumber, triggerEl = null) {
    const num = Number(targetNumber);
    if (!Number.isInteger(num) || num < 1 || num > CONFIG.totalSlides) return;
    if (state.isTransitioning) return;

    const targetSlide = els.slides.find((s) => Number(s.dataset.slide) === num);
    if (!targetSlide) return;

    state.isTransitioning = true;
    state.currentSlide = num;

    if (els.body) {
      els.body.dataset.activeSlide = String(num);
    }

    resetSlideScroll(targetSlide);

    els.slides.forEach((slide) => {
      const isTarget = Number(slide.dataset.slide) === num;
      slide.classList.toggle("is-active", isTarget);
      slide.setAttribute("aria-hidden", String(!isTarget));
    });

    updateHud(num);
    runSceneEntryHooks(num, triggerEl);

    setTimeout(() => {
      state.isTransitioning = false;
    }, 320);
  }

  function bindNavigationButtons() {
    document.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-next-slide], [data-go-slide]");
      if (!btn) return;

      const nextTarget = btn.dataset.nextSlide || btn.dataset.goSlide;
      if (!nextTarget) return;

      event.preventDefault();
      goToSlide(nextTarget, btn);
    });
  }

  /* --------------------------------------------------------------------------
     4. VARIASI HALUS STIKER 1-6 & FALLBACK ASET AMAN
     -------------------------------------------------------------------------- */
  function randomizeStickerPlacements() {
    if (!els.stickerSlots.length) return;

    const { maxRotDeg, maxOffsetPx } = CONFIG.stickerJitter;

    els.stickerSlots.forEach((slot) => {
      const randRot = ((Math.random() * 2 - 1) * maxRotDeg).toFixed(1);
      const randX = Math.round((Math.random() * 2 - 1) * maxOffsetPx);
      const randY = Math.round((Math.random() * 2 - 1) * maxOffsetPx);

      slot.style.setProperty("--sticker-rot", `${randRot}deg`);
      slot.style.setProperty("--sticker-x", `${randX}px`);
      slot.style.setProperty("--sticker-y", `${randY}px`);
    });
  }

  function setupAssetFallbacks() {
    // Jika file stiker belum ada di folder assets/, beri label nama file lembut agar layout tetap rapi
    els.stickerSlots.forEach((slot) => {
      const img = slot.querySelector("img");
      if (!img) return;

      const handleMissing = () => {
        if (slot.dataset.fallbackApplied === "true") return;
        slot.dataset.fallbackApplied = "true";
        slot.classList.add("is-missing-img");
        img.style.display = "none";

        const badge = document.createElement("span");
        badge.textContent = slot.dataset.sticker || "stiker";
        badge.style.fontSize = "0.7rem";
        badge.style.fontWeight = "700";
        badge.style.opacity = "0.65";
        slot.appendChild(badge);
      };

      img.addEventListener("error", handleMissing, { once: true });
      if (img.complete && img.naturalWidth === 0) {
        handleMissing();
      }
    });

    // Fallback lembut untuk photo.jpg jika belum ditempatkan
    if (els.mainPhotoImg) {
      const photoBox = els.mainPhotoImg.closest(".photo-aspect-box");
      const handlePhotoMissing = () => {
        if (!photoBox || photoBox.dataset.fallbackApplied === "true") return;
        photoBox.dataset.fallbackApplied = "true";
        photoBox.classList.add("is-missing-img");
        els.mainPhotoImg.style.display = "none";

        const note = document.createElement("span");
        note.textContent = "assets/photo.jpg";
        note.style.fontSize = "0.85rem";
        note.style.fontWeight = "600";
        note.style.opacity = "0.65";
        photoBox.appendChild(note);
      };

      els.mainPhotoImg.addEventListener("error", handlePhotoMissing, { once: true });
      if (els.mainPhotoImg.complete && els.mainPhotoImg.naturalWidth === 0) {
        handlePhotoMissing();
      }
    }
  }

  function renderMathEquations() {
    const eqContainer = document.getElementById("ageEquationBox");
    if (!eqContainer) return;

    const tryRender = () => {
      if (typeof window.renderMathInElement === "function") {
        window.renderMathInElement(eqContainer, {
          delimiters: [
            { left: "$$", right: "$$", display: true },
            { left: "$", right: "$", display: false }
          ],
          throwOnError: false
        });
        return true;
      }
      return false;
    };

    if (!tryRender()) {
      window.addEventListener("load", tryRender, { once: true });
    }
  }

  /* --------------------------------------------------------------------------
     5. INISIALISASI
     -------------------------------------------------------------------------- */
  function init() {
    if (els.audioToggleBtn) {
      els.audioToggleBtn.addEventListener("click", handleAudioToggleClick);
    }

    bindNavigationButtons();
    randomizeStickerPlacements();
    setupAssetFallbacks();
    renderMathEquations();
    updateHud(state.currentSlide);
    syncAudioHud();

    els.slides.forEach((slide) => {
      const isInitialActive = Number(slide.dataset.slide) === state.currentSlide;
      slide.classList.toggle("is-active", isInitialActive);
      slide.setAttribute("aria-hidden", String(!isInitialActive));
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
