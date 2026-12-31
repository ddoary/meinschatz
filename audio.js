/* =========================================================
   AUDIO.JS — Bộ điều khiển 3 bài nhạc nền (chuyển mượt, không đè bài)
   - Lặp tự động (loop) cho từng bài
   - Chuyển bài nối tiếp: nhỏ dần bài cũ -> dừng hẳn & reset về 0
     -> phát bài mới tăng dần âm lượng (hạn chế đè lời giữa 2 bài)
   - Dùng Web Audio GainNode để fade mượt cả trên iOS Safari
   - Tự fallback sang audio.volume nếu chạy file:// hoặc trình duyệt cũ
   ========================================================= */

(() => {
  "use strict";

  const audioConfig = window.APP_DATA?.audio || {};
  const tracksConfig = audioConfig.tracks || {};
  const TRACK_ORDER = Object.keys(tracksConfig);

  const TARGET_VOLUME = clamp01(
    typeof audioConfig.targetVolume === "number" ? audioConfig.targetVolume : 0.78
  );
  const TOTAL_FADE_MS = Math.max(
    400,
    typeof audioConfig.fadeDurationMs === "number" ? audioConfig.fadeDurationMs : 1200
  );
  // Chia nhịp chuyển bài: nhỏ dần bài cũ rồi mới tăng dần bài mới
  const FADE_OUT_MS = Math.round(TOTAL_FADE_MS * 0.46);
  const FADE_IN_MS = TOTAL_FADE_MS - FADE_OUT_MS;
  const TOGGLE_FADE_OUT_MS = 300;
  const TOGGLE_FADE_IN_MS = 420;

  // Trạng thái nội bộ
  const tracks = {};
  let toggleBtn = null;
  let isInitialized = false;
  let isMuted = false;
  let isPlaying = false;
  let currentTrackKey = null;
  let targetTrackKey = null;

  // Token chống xung đột khi bấm chuyển màn nhanh liên tiếp
  let transitionToken = 0;
  let activeRafId = null;
  let activeFadeFinish = null;

  // Web Audio API (giúp chỉnh âm lượng mượt trên iOS Safari)
  let audioCtx = null;
  const canTryWebAudio = window.location.protocol !== "file:";

  function clamp01(value) {
    if (Number.isNaN(value)) return 0;
    return Math.min(1, Math.max(0, value));
  }

  function easeOutPower(t) {
    // Giảm mượt tự nhiên theo cảm nhận tai người
    return Math.pow(1 - t, 1.6);
  }

  function easeInPower(t) {
    // Tăng êm dần từ im lặng, không bị giật tiếng
    return Math.pow(t, 1.5);
  }

  /* =======================================================
     KHỞI TẠO PHẦN TỬ AUDIO & WEB AUDIO CONTEXT
     ======================================================= */

  function init() {
    if (isInitialized) return;
    isInitialized = true;

    TRACK_ORDER.forEach((key) => {
      const cfg = tracksConfig[key];
      const el = cfg?.elementId ? document.getElementById(cfg.elementId) : null;
      if (!el) return;

      el.loop = true;
      el.playsInline = true;
      el.volume = TARGET_VOLUME;

      const track = {
        key,
        el,
        label: cfg.label || key,
        gainNode: null,
        sourceNode: null,
        currentGain: 0,
        isPrimed: false,
        isPriming: false,
        isActivePlay: false,
        hasError: false
      };

      // Dự phòng trường hợp loop bị bỏ qua hoặc file lỗi tải
      el.addEventListener("ended", () => {
        if (!track.isActivePlay || isMuted) return;
        safeResetTime(el);
        el.play().catch(() => {});
      });

      el.addEventListener("error", () => {
        track.hasError = true;
        console.warn(`[Audio] Không tải được file nhạc: ${cfg.src || key}`);
        if (currentTrackKey === key && track.isActivePlay) {
          track.isActivePlay = false;
          isPlaying = false;
          syncToggleButton();
        }
      });

      tracks[key] = track;
    });

    // Tự gắn nút loa góc trên bên phải nếu có trong index.html
    toggleBtn = document.getElementById("btn-audio");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        // Nếu người dùng bấm loa ngay ở màn đầu (chưa bấm "Nhấn ở đây nè")
        if (!currentTrackKey) {
          const firstKey = TRACK_ORDER.includes("intro") ? "intro" : TRACK_ORDER[0];
          if (firstKey) {
            isMuted = false;
            play(firstKey);
          }
          return;
        }
        toggleMute();
      });
    }

    // Nếu tab bị ẩn đúng lúc đang fade -> hoàn tất nhanh để không kẹt giữa chừng
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && typeof activeFadeFinish === "function") {
        const finishFn = activeFadeFinish;
        cancelActiveFade();
        finishFn();
      }
    });

    syncToggleButton();
  }

  function ensureWebAudio() {
    if (!canTryWebAudio) return null;

    if (!audioCtx) {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextCtor) return null;

      try {
        // Tùy chọn iOS 17+ giúp phát nhạc ổn định hơn khi ở chế độ media
        if ("audioSession" in navigator && navigator.audioSession) {
          navigator.audioSession.type = "playback";
        }
      } catch (_) {
        // Bỏ qua nếu trình duyệt không cho chỉnh audioSession
      }

      try {
        audioCtx = new AudioContextCtor();
      } catch (_) {
        audioCtx = null;
        return null;
      }
    }

    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }

    return audioCtx;
  }

  function attachGainNode(track) {
    if (track.gainNode || !track) return;
    const ctx = ensureWebAudio();
    if (!ctx) return;

    try {
      const source = ctx.createMediaElementSource(track.el);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(clamp01(track.currentGain), ctx.currentTime);
      source.connect(gain);
      gain.connect(ctx.destination);

      track.sourceNode = source;
      track.gainNode = gain;
      track.el.volume = 1;
    } catch (_) {
      // Fallback an toàn về el.volume nếu không tạo được MediaElementSource
      track.sourceNode = null;
      track.gainNode = null;
    }
  }

  function setTrackGain(track, value) {
    const safeVal = clamp01(value);
    track.currentGain = safeVal;

    if (track.gainNode && audioCtx) {
      try {
        track.gainNode.gain.setValueAtTime(safeVal, audioCtx.currentTime);
        return;
      } catch (_) {
        // Nếu AudioContext lỗi tạm thời, thử fallback xuống el.volume
      }
    }

    try {
      track.el.volume = safeVal;
    } catch (_) {
      // Một số phiên bản iOS Safari khóa el.volume ở chế độ read-only
    }
  }

  function safeResetTime(el) {
    try {
      if (el.readyState > 0 || el.currentTime > 0) {
        el.currentTime = 0;
      }
    } catch (_) {
      // Bỏ qua nếu file chưa sẵn sàng seek
    }
  }

  function stopTrackImmediate(track, resetToStart = true) {
    track.isActivePlay = false;
    track.isPriming = false;
    setTrackGain(track, 0);
    track.el.muted = false;
    try {
      track.el.pause();
    } catch (_) {
      // Bỏ qua nếu pause lỗi trên thiết bị cũ
    }
    if (resetToStart) {
      safeResetTime(track.el);
    }
  }

  /* =======================================================
     MỞ KHÓA AUTOPLAY TRÊN iOS / MOBILE & NẠP TRƯỚC BÀI KẾ TIẾP
     ======================================================= */

  function primeTrackSilently(track) {
    if (!track || track.isPrimed || track.isPriming || track.isActivePlay || track.hasError) {
      return;
    }
    if (targetTrackKey === track.key) return;

    track.isPriming = true;
    track.el.muted = true;
    setTrackGain(track, 0);

    const playPromise = track.el.play();
    if (!playPromise || typeof playPromise.then !== "function") {
      track.isPrimed = true;
      track.isPriming = false;
      if (targetTrackKey !== track.key) {
        try {
          track.el.pause();
        } catch (_) {}
        safeResetTime(track.el);
      }
      track.el.muted = false;
      return;
    }

    playPromise
      .then(() => {
        track.isPrimed = true;
        // Nếu người dùng đã chuyển sang đúng bài này trong lúc đang prime thì không được dừng nó
        if (targetTrackKey === track.key || track.isActivePlay || !track.isPriming) {
          track.isPriming = false;
          track.el.muted = false;
          return;
        }
        track.isPriming = false;
        try {
          track.el.pause();
        } catch (_) {}
        safeResetTime(track.el);
        track.el.muted = false;
      })
      .catch(() => {
        track.isPriming = false;
        track.el.muted = false;
      });
  }

  function unlock(preferredKey = null) {
    if (!isInitialized) init();
    ensureWebAudio();

    TRACK_ORDER.forEach((key) => {
      const track = tracks[key];
      if (!track) return;
      attachGainNode(track);
      if (preferredKey && key === preferredKey) return;
      primeTrackSilently(track);
    });
  }

  function preloadNextTrack(currentKey) {
    const idx = TRACK_ORDER.indexOf(currentKey);
    if (idx === -1 || idx + 1 >= TRACK_ORDER.length) return;
    const nextTrack = tracks[TRACK_ORDER[idx + 1]];
    if (nextTrack && !nextTrack.hasError && nextTrack.el.readyState === 0) {
      try {
        nextTrack.el.load();
      } catch (_) {}
    }
  }

  /* =======================================================
     BỘ CHẠY FADE (CÓ HỦY AN TOÀN KHI BẤM LIÊN TỤC)
     ======================================================= */

  function cancelActiveFade() {
    if (activeRafId !== null) {
      cancelAnimationFrame(activeRafId);
      activeRafId = null;
    }
    activeFadeFinish = null;
  }

  function runFade(durationMs, onUpdate, onDone, token) {
    cancelActiveFade();

    if (durationMs <= 0 || document.hidden) {
      if (token !== transitionToken) return;
      onUpdate(1);
      onDone();
      return;
    }

    const startTime = performance.now();

    const finish = () => {
      if (token !== transitionToken) return;
      activeRafId = null;
      activeFadeFinish = null;
      onUpdate(1);
      onDone();
    };

    activeFadeFinish = finish;

    const tick = (now) => {
      if (token !== transitionToken) return;
      const progress = clamp01((now - startTime) / durationMs);
      onUpdate(progress);

      if (progress < 1) {
        activeRafId = requestAnimationFrame(tick);
      } else {
        activeRafId = null;
        activeFadeFinish = null;
        onDone();
      }
    };

    activeRafId = requestAnimationFrame(tick);
  }

  function getActiveTracks(excludeKey = null) {
    return TRACK_ORDER.map((key) => tracks[key]).filter((track) => {
      if (!track || keyEquals(track.key, excludeKey)) return false;
      return track.currentGain > 0.002 || track.isActivePlay || (!track.el.paused && !track.isPriming);
    });
  }

  function keyEquals(a, b) {
    return a !== null && b !== null && a === b;
  }

  /* =======================================================
     CHUYỂN BÀI, TẠM DỪNG (MUTE) & DỪNG HẲN
     ======================================================= */

  function play(trackKey, options = {}) {
    if (!isInitialized) init();
    const nextTrack = tracks[trackKey];
    if (!nextTrack || nextTrack.hasError) return;

    const { restart = false } = options;

    // Nếu đang ở đúng bài đó và đang phát ổn định thì giữ nguyên mạch nhạc
    if (!restart && currentTrackKey === trackKey && nextTrack.isActivePlay && !isMuted) {
      syncToggleButton();
      return;
    }

    // Nếu người dùng đã chủ động tắt tiếng, chỉ ghi nhớ bài cần phát cho lần bật lại
    if (isMuted) {
      transitionToken += 1;
      cancelActiveFade();
      targetTrackKey = trackKey;
      currentTrackKey = trackKey;
      TRACK_ORDER.forEach((key) => {
        const track = tracks[key];
        if (!track) return;
        stopTrackImmediate(track, key !== trackKey || restart);
      });
      isPlaying = false;
      preloadNextTrack(trackKey);
      syncToggleButton();
      return;
    }

    const token = ++transitionToken;
    cancelActiveFade();

    // Đánh dấu bài đích trước khi unlock để không bị primeTrack tự pause nhầm
    targetTrackKey = trackKey;
    currentTrackKey = trackKey;
    nextTrack.isPriming = false;
    nextTrack.el.muted = false;

    // Mở khóa âm thanh trong đúng thao tác chạm của người dùng
    unlock(trackKey);

    const tracksToFadeOut = getActiveTracks(trackKey);
    const startNext = () => {
      if (token !== transitionToken) return;

      // Dọn chắc chắn các bài khác đã tắt hoàn toàn trước khi mở bài mới
      TRACK_ORDER.forEach((key) => {
        if (key !== trackKey && tracks[key]) {
          stopTrackImmediate(tracks[key], true);
        }
      });

      if (restart) {
        safeResetTime(nextTrack.el);
      } else if (!nextTrack.isActivePlay && tracksToFadeOut.length > 0) {
        safeResetTime(nextTrack.el);
      }

      const startGain = nextTrack.isActivePlay && !nextTrack.el.paused ? nextTrack.currentGain : 0;
      nextTrack.el.loop = true;
      nextTrack.el.muted = false;
      nextTrack.isPriming = false;
      setTrackGain(nextTrack, startGain);

      const playPromise = nextTrack.el.play();
      const onStarted = () => {
        if (token !== transitionToken) return;
        nextTrack.isActivePlay = true;
        nextTrack.isPrimed = true;
        isPlaying = true;
        preloadNextTrack(trackKey);
        syncToggleButton();

        const gainGap = Math.max(0, TARGET_VOLUME - startGain);
        const fadeDuration = Math.max(180, Math.round(FADE_IN_MS * (gainGap / TARGET_VOLUME || 1)));

        runFade(
          fadeDuration,
          (t) => {
            setTrackGain(nextTrack, startGain + gainGap * easeInPower(t));
          },
          () => {
            setTrackGain(nextTrack, TARGET_VOLUME);
          },
          token
        );
      };

      const onBlocked = (err) => {
        if (token !== transitionToken) return;
        if (err && err.name === "AbortError") return;
        nextTrack.isActivePlay = false;
        isPlaying = false;
        setTrackGain(nextTrack, 0);
        syncToggleButton();
        console.warn("[Audio] Trình duyệt tạm chặn tự phát nhạc, bấm nút loa để bật nha.", err);
      };

      if (playPromise && typeof playPromise.then === "function") {
        playPromise.then(onStarted).catch(onBlocked);
      } else {
        onStarted();
      }
    };

    if (tracksToFadeOut.length === 0) {
      startNext();
      return;
    }

    // Nhỏ dần các bài đang phát theo đúng mức âm lượng hiện tại
    const snapshot = tracksToFadeOut.map((track) => ({
      track,
      startGain: track.currentGain > 0 ? track.currentGain : TARGET_VOLUME
    }));
    const maxStart = Math.max(...snapshot.map((item) => item.startGain), 0);
    const fadeOutDuration = Math.max(
      120,
      Math.round(FADE_OUT_MS * Math.min(1, maxStart / TARGET_VOLUME))
    );

    runFade(
      fadeOutDuration,
      (t) => {
        const factor = easeOutPower(t);
        snapshot.forEach(({ track, startGain }) => {
          setTrackGain(track, startGain * factor);
        });
      },
      () => {
        snapshot.forEach(({ track }) => stopTrackImmediate(track, true));
        startNext();
      },
      token
    );
  }

  function toggleMute() {
    if (!isInitialized) init();
    const token = ++transitionToken;
    cancelActiveFade();

    // TẮT TIẾNG: nhỏ dần và tạm dừng tại đúng giây đang nghe
    if (!isMuted && isPlaying) {
      isMuted = true;
      isPlaying = false;
      syncToggleButton();

      const activeTracks = getActiveTracks();
      if (activeTracks.length === 0) return;

      const snapshot = activeTracks.map((track) => ({
        track,
        startGain: track.currentGain > 0 ? track.currentGain : TARGET_VOLUME
      }));

      runFade(
        TOGGLE_FADE_OUT_MS,
        (t) => {
          const factor = easeOutPower(t);
          snapshot.forEach(({ track, startGain }) => {
            setTrackGain(track, startGain * factor);
          });
        },
        () => {
          snapshot.forEach(({ track }) => {
            stopTrackImmediate(track, false); // Giữ nguyên vị trí đang nghe
          });
        },
        token
      );
      return;
    }

    // BẬT LẠI TIẾNG: tiếp tục bài hiện tại êm dần lên
    isMuted = false;
    const resumeKey = currentTrackKey || (TRACK_ORDER.includes("intro") ? "intro" : TRACK_ORDER[0]);
    const resumeTrack = resumeKey ? tracks[resumeKey] : null;
    if (!resumeTrack || resumeTrack.hasError) {
      syncToggleButton();
      return;
    }

    targetTrackKey = resumeKey;
    currentTrackKey = resumeKey;
    ensureWebAudio();
    attachGainNode(resumeTrack);

    TRACK_ORDER.forEach((key) => {
      if (key !== resumeKey && tracks[key]) {
        stopTrackImmediate(tracks[key], true);
      }
    });

    resumeTrack.isPriming = false;
    resumeTrack.el.muted = false;
    resumeTrack.el.loop = true;
    setTrackGain(resumeTrack, 0);

    const playPromise = resumeTrack.el.play();
    const onResumed = () => {
      if (token !== transitionToken) return;
      resumeTrack.isActivePlay = true;
      resumeTrack.isPrimed = true;
      isPlaying = true;
      syncToggleButton();

      runFade(
        TOGGLE_FADE_IN_MS,
        (t) => {
          setTrackGain(resumeTrack, TARGET_VOLUME * easeInPower(t));
        },
        () => {
          setTrackGain(resumeTrack, TARGET_VOLUME);
        },
        token
      );
    };

    const onBlocked = () => {
      if (token !== transitionToken) return;
      isPlaying = false;
      resumeTrack.isActivePlay = false;
      syncToggleButton();
    };

    if (playPromise && typeof playPromise.then === "function") {
      playPromise.then(onResumed).catch(onBlocked);
    } else {
      onResumed();
    }
  }

  function stop() {
    if (!isInitialized) init();
    const token = ++transitionToken;
    cancelActiveFade();

    const activeTracks = getActiveTracks();
    targetTrackKey = null;
    currentTrackKey = null;
    isPlaying = false;
    syncToggleButton();

    if (activeTracks.length === 0) return;

    const snapshot = activeTracks.map((track) => ({
      track,
      startGain: track.currentGain > 0 ? track.currentGain : TARGET_VOLUME
    }));

    runFade(
      TOGGLE_FADE_OUT_MS,
      (t) => {
        const factor = easeOutPower(t);
        snapshot.forEach(({ track, startGain }) => {
          setTrackGain(track, startGain * factor);
        });
      },
      () => {
        snapshot.forEach(({ track }) => stopTrackImmediate(track, true));
      },
      token
    );
  }

  function syncToggleButton() {
    if (!toggleBtn) return;
    const active = !isMuted && isPlaying;
    toggleBtn.setAttribute("aria-pressed", active ? "true" : "false");
    toggleBtn.setAttribute(
      "title",
      active ? "Tắt nhạc nền" : currentTrackKey ? "Bật lại nhạc nền" : "Bật nhạc nền"
    );
    toggleBtn.setAttribute(
      "aria-label",
      active ? "Tắt nhạc nền" : "Bật nhạc nền"
    );
  }

  function getState() {
    return {
      currentTrackKey,
      isMuted,
      isPlaying
    };
  }

  window.AudioManager = Object.freeze({
    init,
    unlock,
    play,
    toggleMute,
    stop,
    getState
  });
})();
