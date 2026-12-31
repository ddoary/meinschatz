/* =========================================================
   AUDIO.JS — Bộ điều khiển 3 bài nhạc nền (mở sẵn tiếng & mượt)
   - Vào web là tự gọi phát bài mở đầu có tiếng ngay lập tức
   - Nếu trình duyệt chặn autoplay -> tự bắt lần chạm/click/phím
     đầu tiên ở bất kỳ đâu trên trang để bật tiếng ngay (trừ nút loa
     để tránh xung đột bật/tắt)
   - Hỗ trợ forceUnmute: bấm Logo hoặc "Xem lại từ đầu" sẽ luôn
     tự mở lại tiếng bài mở đầu từ giây 0:00 (kể cả khi đang tắt loa)
   - Chuyển bài nối tiếp: nhỏ dần bài cũ -> dừng & tua về 0
     -> phát bài mới tăng dần (không đè lời giữa 2 bài)
   - Desktop / Android dùng el.volume trực tiếp để tránh lỗi
     AudioContext bị suspended khi tự phát lúc mới mở trang;
     iOS Safari tự chuyển sang Web Audio GainNode để fade mượt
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
  const FADE_OUT_MS = Math.round(TOTAL_FADE_MS * 0.46);
  const FADE_IN_MS = TOTAL_FADE_MS - FADE_OUT_MS;
  const AUTOPLAY_FADE_IN_MS = 650;
  const TOGGLE_FADE_OUT_MS = 300;
  const TOGGLE_FADE_IN_MS = 420;

  // Danh sách sự kiện mở khóa autoplay khi trình duyệt chặn phát tự động
  const UNLOCK_EVENTS = ["pointerup", "touchend", "click", "keydown"];
  const UNLOCK_LISTENER_OPTIONS = { capture: true, passive: true };

  // Trạng thái nội bộ
  const tracks = {};
  let toggleBtn = null;
  let isInitialized = false;
  let isMuted = false;
  let isPlaying = false;
  let waitingForGesture = false;
  let unlockListenersAttached = false;
  let currentTrackKey = null;
  let targetTrackKey = null;

  // Token chống xung đột khi bấm chuyển nhanh liên tiếp
  let transitionToken = 0;
  let activeRafId = null;
  let activeFadeFinish = null;

  // Kiểm tra quyền chỉnh el.volume (iOS Safari khóa read-only = 1)
  let canWriteVolume = true;
  let needsWebAudioGain = false;
  let audioCtx = null;
  const canTryWebAudio = window.location.protocol !== "file:";

  function clamp01(value) {
    if (Number.isNaN(value)) return 0;
    return Math.min(1, Math.max(0, value));
  }

  function easeOutPower(t) {
    return Math.pow(1 - t, 1.6);
  }

  function easeInPower(t) {
    return Math.pow(t, 1.5);
  }

  function getFirstTrackKey() {
    if (TRACK_ORDER.includes("intro")) return "intro";
    return TRACK_ORDER[0] || null;
  }

  function detectVolumeWritable(sampleEl) {
    try {
      const prev = sampleEl.volume;
      const probe = Math.abs(prev - 0.5) < 0.05 ? 0.4 : 0.5;
      sampleEl.volume = probe;
      const writable = Math.abs(sampleEl.volume - probe) < 0.05;
      sampleEl.volume = prev;
      return writable;
    } catch (_) {
      return false;
    }
  }

  /* =======================================================
     KHỞI TẠO & TỰ ĐỘNG PHÁT NHẠC NGAY KHI VÀO WEB
     ======================================================= */

  function init() {
    if (isInitialized) return;
    isInitialized = true;

    let sampledEl = null;

    TRACK_ORDER.forEach((key) => {
      const cfg = tracksConfig[key];
      const el = cfg?.elementId ? document.getElementById(cfg.elementId) : null;
      if (!el) return;

      if (!sampledEl) sampledEl = el;

      el.loop = true;
      el.playsInline = true;

      const track = {
        key,
        el,
        label: cfg.label || key,
        gainNode: null,
        sourceNode: null,
        currentGain: 0,
        isPrimed: false,
        isPriming: false,
        isStarting: false,
        startedByGesture: false,
        startToken: 0,
        isActivePlay: false,
        hasError: false
      };

      // Dự phòng nếu loop bị bỏ qua trên một số trình duyệt cũ
      el.addEventListener("ended", () => {
        if (!track.isActivePlay || isMuted) return;
        safeResetTime(el);
        el.play().catch(() => {});
      });

      el.addEventListener("error", () => {
        track.hasError = true;
        track.isStarting = false;
        track.startedByGesture = false;
        console.warn(`[Audio] Không tải được file nhạc: ${cfg.src || key}`);
        if (currentTrackKey === key && track.isActivePlay) {
          track.isActivePlay = false;
          isPlaying = false;
          syncToggleButton();
        }
      });

      tracks[key] = track;
    });

    if (sampledEl) {
      canWriteVolume = detectVolumeWritable(sampledEl);
      needsWebAudioGain = canTryWebAudio && !canWriteVolume;
    }

    // Đặt âm lượng khởi điểm an toàn cho các thẻ audio
    TRACK_ORDER.forEach((key) => {
      const track = tracks[key];
      if (!track) return;
      try {
        track.el.volume = canWriteVolume ? 0 : 1;
      } catch (_) {}
    });

    // Gắn nút loa góc trên bên phải
    toggleBtn = document.getElementById("btn-audio");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        if (!currentTrackKey) {
          const firstKey = getFirstTrackKey();
          if (firstKey) {
            isMuted = false;
            play(firstKey, { fromGesture: true, fadeInMs: AUTOPLAY_FADE_IN_MS });
          }
          return;
        }
        toggleMute();
      });
    }

    // Nếu tab bị ẩn giữa lúc fade -> hoàn tất ngay tránh kẹt nửa âm lượng
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && typeof activeFadeFinish === "function") {
        const finishFn = activeFadeFinish;
        cancelActiveFade();
        finishFn();
      }
    });

    syncToggleButton();

    // Vào web là thử mở sẵn tiếng bài đầu tiên luôn
    tryAutoplayOnLoad();
  }

  function tryAutoplayOnLoad() {
    const firstKey = getFirstTrackKey();
    if (!firstKey || !tracks[firstKey] || tracks[firstKey].hasError) return;

    // Gắn sẵn lắng nghe cử chỉ đầu tiên để lỡ trình duyệt chặn thì chạm đâu cũng lên nhạc
    attachUnlockListeners();
    play(firstKey, { isAutoplay: true, fadeInMs: AUTOPLAY_FADE_IN_MS });
  }

  /* =======================================================
     WEB AUDIO API (chỉ bật cho iOS Safari / thiết bị khóa volume)
     ======================================================= */

  function ensureWebAudio() {
    if (!needsWebAudioGain) return null;

    if (!audioCtx) {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextCtor) return null;

      try {
        if ("audioSession" in navigator && navigator.audioSession) {
          navigator.audioSession.type = "playback";
        }
      } catch (_) {}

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
    if (!needsWebAudioGain || !track || track.gainNode) return;
    const ctx = ensureWebAudio();
    if (!ctx) return;

    try {
      const initialGain =
        track.isActivePlay && !track.el.paused
          ? track.currentGain > 0
            ? track.currentGain
            : 1
          : track.currentGain;

      const source = ctx.createMediaElementSource(track.el);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(clamp01(initialGain), ctx.currentTime);
      source.connect(gain);
      gain.connect(ctx.destination);

      track.sourceNode = source;
      track.gainNode = gain;
      track.currentGain = clamp01(initialGain);
      track.el.volume = 1;
    } catch (_) {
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
      } catch (_) {}
    }

    if (canWriteVolume) {
      try {
        track.el.volume = safeVal;
      } catch (_) {}
    }
  }

  function safeResetTime(el) {
    try {
      if (el.readyState > 0 || el.currentTime > 0) {
        el.currentTime = 0;
      }
    } catch (_) {}
  }

  function stopTrackImmediate(track, resetToStart = true) {
    track.isActivePlay = false;
    track.isPriming = false;
    track.isStarting = false;
    track.startedByGesture = false;
    setTrackGain(track, 0);
    track.el.muted = false;
    try {
      track.el.pause();
    } catch (_) {}
    if (resetToStart) {
      safeResetTime(track.el);
    }
  }

  /* =======================================================
     MỞ KHÓA AUTOPLAY Ở LẦN CHẠM ĐẦU TIÊN & NẠP TRƯỚC BÀI SAU
     ======================================================= */

  function handleGlobalUnlock(event) {
    if (isMuted || isPlaying) {
      detachUnlockListeners();
      return;
    }

    // Nhường quyền xử lý cho nút loa nếu cú chạm đầu tiên đúng vào nút loa
    const target = event.target;
    if (target && typeof target.closest === "function" && target.closest("#btn-audio")) {
      return;
    }

    if (event.type === "keydown" && (event.metaKey || event.ctrlKey || event.altKey)) {
      return;
    }

    const keyToPlay = targetTrackKey || currentTrackKey || getFirstTrackKey();
    if (!keyToPlay || !tracks[keyToPlay] || tracks[keyToPlay].hasError) return;

    play(keyToPlay, { fromGesture: true, fadeInMs: AUTOPLAY_FADE_IN_MS });
  }

  function attachUnlockListeners() {
    if (unlockListenersAttached) return;
    unlockListenersAttached = true;
    UNLOCK_EVENTS.forEach((evt) => {
      document.addEventListener(evt, handleGlobalUnlock, UNLOCK_LISTENER_OPTIONS);
    });
  }

  function detachUnlockListeners() {
    if (!unlockListenersAttached) return;
    unlockListenersAttached = false;
    UNLOCK_EVENTS.forEach((evt) => {
      document.removeEventListener(evt, handleGlobalUnlock, UNLOCK_LISTENER_OPTIONS);
    });
  }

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

  function unlock(preferredKey = null, fromUserGesture = true) {
    if (!isInitialized) init();
    if (!fromUserGesture || !needsWebAudioGain) return;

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
        nextTrack.el.preload = "auto";
        nextTrack.el.load();
      } catch (_) {}
    }
  }

  /* =======================================================
     BỘ CHẠY FADE (hủy an toàn khi đổi bài / bấm liên tục)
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
      if (!track || (excludeKey !== null && track.key === excludeKey)) return false;
      return (
        track.currentGain > 0.002 ||
        track.isActivePlay ||
        (!track.el.paused && !track.isPriming)
      );
    });
  }

  /* =======================================================
     CHUYỂN BÀI, TẠM DỪNG (MUTE) & DỪNG HẲN
     ======================================================= */

  function play(trackKey, options = {}) {
    if (!isInitialized) init();
    const nextTrack = tracks[trackKey];
    if (!nextTrack || nextTrack.hasError) return;

    const {
      restart = false,
      isAutoplay = false,
      fromGesture = !isAutoplay,
      fadeInMs = FADE_IN_MS,
      forceUnmute = false
    } = options;

    // Khi bấm logo hoặc "Xem lại từ đầu" -> luôn tự bật lại tiếng dù trước đó đã tắt loa
    if (forceUnmute && isMuted) {
      isMuted = false;
    }

    // Nếu bài đích đang phát hoặc vừa được kích hoạt bằng cử chỉ thật -> giữ nguyên không cắt nhịp
    if (
      !restart &&
      targetTrackKey === trackKey &&
      !isMuted &&
      ((nextTrack.isActivePlay && !nextTrack.el.paused) ||
        (nextTrack.isStarting && (nextTrack.startedByGesture || isAutoplay)))
    ) {
      syncToggleButton();
      return;
    }

    // Nếu người dùng đã chủ động tắt tiếng, chỉ ghi nhớ bài tương ứng màn hiện tại
    if (isMuted) {
      transitionToken += 1;
      cancelActiveFade();
      detachUnlockListeners();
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

    targetTrackKey = trackKey;
    currentTrackKey = trackKey;
    nextTrack.isPriming = false;
    nextTrack.el.muted = false;

    // Trên iOS Safari: gắn GainNode ngay trong cử chỉ thật để fade mượt
    if (fromGesture && needsWebAudioGain) {
      unlock(trackKey, true);
    }

    const tracksToFadeOut = getActiveTracks(trackKey);

    const startNext = () => {
      if (token !== transitionToken) return;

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

      const startGain =
        nextTrack.isActivePlay && !nextTrack.el.paused ? nextTrack.currentGain : 0;
      nextTrack.el.loop = true;
      nextTrack.el.muted = false;
      nextTrack.isPriming = false;
      nextTrack.isStarting = true;
      nextTrack.startedByGesture = Boolean(fromGesture);
      nextTrack.startToken = token;

      // Nếu thiết bị khóa volume (iOS) mà chưa có GainNode -> giữ mức mặc định 1
      if (!canWriteVolume && !nextTrack.gainNode) {
        nextTrack.currentGain = 1;
      } else {
        setTrackGain(nextTrack, startGain);
      }

      let playPromise;
      try {
        playPromise = nextTrack.el.play();
      } catch (err) {
        onBlocked(err);
        return;
      }

      function onStarted() {
        if (nextTrack.startToken === token) {
          nextTrack.isStarting = false;
        }
        if (token !== transitionToken) return;

        nextTrack.isActivePlay = true;
        nextTrack.isPrimed = true;
        isPlaying = true;
        waitingForGesture = false;
        detachUnlockListeners();
        preloadNextTrack(trackKey);
        syncToggleButton();

        // Thiết bị khóa volume và chưa dùng GainNode -> phát trực tiếp không cần fade
        if (!canWriteVolume && !nextTrack.gainNode) {
          nextTrack.currentGain = 1;
          return;
        }

        const gainGap = Math.max(0, TARGET_VOLUME - startGain);
        const fadeDuration = Math.max(
          160,
          Math.round(fadeInMs * (gainGap / TARGET_VOLUME || 1))
        );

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
      }

      function onBlocked(err) {
        if (nextTrack.startToken === token) {
          nextTrack.isStarting = false;
          nextTrack.startedByGesture = false;
        }
        if (token !== transitionToken) return;
        if (err && err.name === "AbortError") return;

        nextTrack.isActivePlay = false;
        isPlaying = false;
        waitingForGesture = true;
        setTrackGain(nextTrack, 0);
        attachUnlockListeners();
        syncToggleButton();
      }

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

    const snapshot = tracksToFadeOut.map((track) => ({
      track,
      startGain:
        track.currentGain > 0
          ? track.currentGain
          : canWriteVolume || track.gainNode
            ? TARGET_VOLUME
            : 1
    }));

    if (!canWriteVolume && snapshot.every(({ track }) => !track.gainNode)) {
      snapshot.forEach(({ track }) => stopTrackImmediate(track, true));
      startNext();
      return;
    }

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
      waitingForGesture = false;
      detachUnlockListeners();
      syncToggleButton();

      const activeTracks = getActiveTracks();
      if (activeTracks.length === 0) return;

      const snapshot = activeTracks.map((track) => ({
        track,
        startGain:
          track.currentGain > 0
            ? track.currentGain
            : canWriteVolume || track.gainNode
              ? TARGET_VOLUME
              : 1
      }));

      if (!canWriteVolume && snapshot.every(({ track }) => !track.gainNode)) {
        snapshot.forEach(({ track }) => stopTrackImmediate(track, false));
        return;
      }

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
            stopTrackImmediate(track, false);
          });
        },
        token
      );
      return;
    }

    // BẬT LẠI TIẾNG: phát tiếp bài hiện tại (hoặc bài đầu nếu autoplay bị chặn)
    isMuted = false;
    const resumeKey = currentTrackKey || getFirstTrackKey();
    const resumeTrack = resumeKey ? tracks[resumeKey] : null;
    if (!resumeTrack || resumeTrack.hasError) {
      syncToggleButton();
      return;
    }

    targetTrackKey = resumeKey;
    currentTrackKey = resumeKey;

    if (needsWebAudioGain) {
      ensureWebAudio();
      attachGainNode(resumeTrack);
    }

    TRACK_ORDER.forEach((key) => {
      if (key !== resumeKey && tracks[key]) {
        stopTrackImmediate(tracks[key], true);
      }
    });

    resumeTrack.isPriming = false;
    resumeTrack.el.muted = false;
    resumeTrack.el.loop = true;
    resumeTrack.isStarting = true;
    resumeTrack.startedByGesture = true;
    resumeTrack.startToken = token;

    if (!canWriteVolume && !resumeTrack.gainNode) {
      resumeTrack.currentGain = 1;
    } else {
      setTrackGain(resumeTrack, 0);
    }

    let playPromise;
    try {
      playPromise = resumeTrack.el.play();
    } catch (_) {
      onBlocked();
      return;
    }

    function onResumed() {
      if (resumeTrack.startToken === token) {
        resumeTrack.isStarting = false;
      }
      if (token !== transitionToken) return;

      resumeTrack.isActivePlay = true;
      resumeTrack.isPrimed = true;
      isPlaying = true;
      waitingForGesture = false;
      detachUnlockListeners();
      preloadNextTrack(resumeKey);
      syncToggleButton();

      if (!canWriteVolume && !resumeTrack.gainNode) {
        resumeTrack.currentGain = 1;
        return;
      }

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
    }

    function onBlocked() {
      if (resumeTrack.startToken === token) {
        resumeTrack.isStarting = false;
        resumeTrack.startedByGesture = false;
      }
      if (token !== transitionToken) return;

      isPlaying = false;
      resumeTrack.isActivePlay = false;
      waitingForGesture = true;
      attachUnlockListeners();
      syncToggleButton();
    }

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
    detachUnlockListeners();

    const activeTracks = getActiveTracks();
    targetTrackKey = null;
    currentTrackKey = null;
    isPlaying = false;
    waitingForGesture = false;
    syncToggleButton();

    if (activeTracks.length === 0) return;

    const snapshot = activeTracks.map((track) => ({
      track,
      startGain:
        track.currentGain > 0
          ? track.currentGain
          : canWriteVolume || track.gainNode
            ? TARGET_VOLUME
            : 1
    }));

    if (!canWriteVolume && snapshot.every(({ track }) => !track.gainNode)) {
      snapshot.forEach(({ track }) => stopTrackImmediate(track, true));
      return;
    }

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
      active ? "Tắt nhạc nền" : "Bật nhạc nền"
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
      isPlaying,
      waitingForGesture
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

  // Khởi chạy sớm để tự bật nhạc ngay khi mở trang (không chờ app.js)
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
