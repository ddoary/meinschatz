/* =========================================================
   APP.JS — Bộ điều phối chính của trang web "Gửi Bình · 2027"
   - Quản lý 4 màn hình & hiệu ứng chuyển cảnh mượt
   - Recap: chạm lá nào cũng mở đúng thứ tự 1 -> 2 -> 3 -> 4
   - Rút thăm 2027: xáo vị trí trực quan + trộn ngẫu nhiên thông điệp
   - Đồng bộ nhạc nền (audio.js) & lịch sử thao tác chính (history.js)
   - Nút cuộn thông minh cho cả trang chính, lá bài dài & lịch sử
   ========================================================= */

(() => {
  "use strict";

  const DATA = window.APP_DATA;
  if (!DATA) {
    console.error("[App] Không tìm thấy APP_DATA. Kiểm tra lại thứ tự nạp hoặc file data.js nha.");
    return;
  }

  const TIMING = DATA.timing || {};
  const UI_TEXT = DATA.ui || {};
  const DRAW_SETTINGS = DATA.drawSettings || {};
  const RECAP_CARDS = Array.isArray(DATA.recapCards) ? DATA.recapCards : [];
  const DRAW_CARDS = Array.isArray(DATA.drawCards) ? DATA.drawCards : [];

  const SCREEN_TRANSITION_MS = getNumber(TIMING.screenTransitionMs, 240);
  const MODAL_CLOSE_MS = getNumber(TIMING.modalCloseMs, 220);
  const FLIP_START_DELAY_MS = getNumber(TIMING.flipStartDelayMs, 110);
  const CARD_FLIP_MS = getNumber(TIMING.cardFlipMs, 720);
  const SHUFFLE_CYCLES = Math.max(1, getNumber(TIMING.shuffleCycles, 3));
  const SHUFFLE_STEP_MS = getNumber(TIMING.shuffleStepMs, 380);

  const DRAW_MAX_PICKS = clamp(
    getNumber(DRAW_SETTINGS.maxPicks, DRAW_CARDS.length),
    1,
    Math.max(1, DRAW_CARDS.length)
  );
  const SHUFFLE_MESSAGES = DRAW_SETTINGS.shuffleMessages !== false;
  const AUTO_SHUFFLE_ON_ENTER = DRAW_SETTINGS.autoShuffleOnEnter !== false;

  const SCROLL_THRESHOLD_PX = 28;
  const SCROLL_EDGE_TOLERANCE_PX = 24;

  // Theo dõi thiết lập giảm chuyển động của hệ điều hành / trình duyệt
  const reducedMotionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  // Cache phần tử DOM (tìm 1 lần duy nhất khi khởi tạo)
  let screens = {};
  let el = {};

  // Trạng thái ứng dụng
  const state = {
    currentScreen: "intro",
    isTransitioning: false,
    isCardModalOpen: false,
    isShuffling: false,

    // Màn Recap (luôn đi theo thứ tự cố định)
    recapStep: 0,
    openedRecapSlots: new Set(),

    // Màn Rút thăm 2027 (xáo ngẫu nhiên cả vỏ lẫn thông điệp)
    drawDeck: [],
    openedDrawSlots: new Set(),

    // Thông tin lá đang mở trong modal dùng chung
    activeModalMode: null, // "recap" | "draw" | null
    activeCardIsLastRecap: false,
    lastFocusEl: null
  };

  // Quản lý timer & requestAnimationFrame để tránh rò rỉ hoặc chồng thao tác
  let screenTimer = null;
  let modalCloseTimer = null;
  let flipTimer = null;
  let badgeBumpTimer = null;
  let readyPulseTimer = null;
  let shuffleTimers = [];
  let scrollUpdateRaf = null;
  let starResizeTimer = null;
  let lastStarTier = null;

  /* =======================================================
     TIỆN ÍCH NHỎ
     ======================================================= */

  function getNumber(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function isReducedMotion() {
    return Boolean(reducedMotionQuery && reducedMotionQuery.matches);
  }

  function getScrollBehavior() {
    return isReducedMotion() ? "instant" : "smooth";
  }

  function formatTemplate(template, vars) {
    if (typeof template !== "string") return "";
    return template.replace(/\{(\w+)\}/g, (_, key) =>
      Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : ""
    );
  }

  function shuffleArray(list) {
    const copy = list.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function safeAudioPlay(trackKey, options) {
    if (window.AudioManager && typeof window.AudioManager.play === "function") {
      window.AudioManager.play(trackKey, options);
    }
  }

  function safeAudioStop() {
    if (window.AudioManager && typeof window.AudioManager.stop === "function") {
      window.AudioManager.stop();
    }
  }

  function safeHistoryLog(type, title, detail) {
    if (window.HistoryManager && typeof window.HistoryManager.log === "function") {
      window.HistoryManager.log(type, title, detail);
    }
  }

  function isHistoryModalOpen() {
    if (window.HistoryManager && typeof window.HistoryManager.isOpen === "function") {
      return window.HistoryManager.isOpen();
    }
    return Boolean(el.historyModal && el.historyModal.classList.contains("is-open"));
  }

  function clearShuffleTimers() {
    shuffleTimers.forEach((id) => window.clearTimeout(id));
    shuffleTimers = [];
  }

  function scheduleShuffleTimer(callback, delayMs) {
    const id = window.setTimeout(() => {
      shuffleTimers = shuffleTimers.filter((item) => item !== id);
      callback();
    }, delayMs);
    shuffleTimers.push(id);
    return id;
  }

  /* =======================================================
     KHỞI TẠO DOM & SỰ KIỆN
     ======================================================= */

  function cacheDom() {
    screens = {
      intro: document.getElementById("screen-intro"),
      recap: document.getElementById("screen-recap"),
      bridge: document.getElementById("screen-bridge"),
      draw: document.getElementById("screen-draw")
    };

    el = {
      bgStars: document.getElementById("bg-stars"),
      appShell: document.getElementById("app-shell"),

      btnStart: document.getElementById("btn-start"),
      btnGoDraw: document.getElementById("btn-go-draw"),
      btnReshuffle: document.getElementById("btn-reshuffle"),
      btnRestart: document.getElementById("btn-restart"),

      recapProgress: document.getElementById("recap-progress"),
      recapBoard: document.getElementById("recap-board"),
      recapSlots: Array.from(document.querySelectorAll("#recap-board .card-slot")),

      drawSubtitle: document.getElementById("draw-subtitle"),
      drawBoard: document.getElementById("draw-board"),
      drawSlots: Array.from(document.querySelectorAll("#draw-board .card-slot")),

      cardModal: document.getElementById("card-modal"),
      cardBackdrop: document.getElementById("card-modal-backdrop"),
      cardFlipper: document.getElementById("card-flipper"),
      cardScrollArea: document.getElementById("card-scroll-area"),
      cardStepLabel: document.getElementById("card-step-label"),
      cardTitle: document.getElementById("card-title"),
      cardSubtitle: document.getElementById("card-subtitle"),
      cardBody: document.getElementById("card-body"),
      btnCardAction: document.getElementById("btn-card-action"),

      historyModal: document.getElementById("history-modal"),
      historyList: document.getElementById("history-list"),

      btnScroll: document.getElementById("btn-scroll")
    };
  }

  function init() {
    cacheDom();

    if (window.AudioManager && typeof window.AudioManager.init === "function") {
      window.AudioManager.init();
    }
    if (window.HistoryManager && typeof window.HistoryManager.init === "function") {
      window.HistoryManager.init();
    }

    prepareDrawDeck();
    updateRecapProgress(false);
    updateDrawSubtitle();
    renderBackgroundStars(true);
    bindEvents();
    bindScrollController();
    scheduleScrollFabUpdate();
  }

  function bindEvents() {
    // Màn 1 -> Màn 2 (bắt đầu phát sayhineversaygoodbye.mp3)
    if (el.btnStart) {
      el.btnStart.addEventListener("click", handleStartClick);
    }

    // Màn 2: 4 lá bài Recap (chọn lá nào cũng ra đúng thứ tự 1 -> 4)
    el.recapSlots.forEach((slotEl) => {
      slotEl.addEventListener("click", () => handleRecapSlotClick(slotEl));
    });

    // Màn 3 -> Màn 4 ("Rút thăm")
    if (el.btnGoDraw) {
      el.btnGoDraw.addEventListener("click", handleGoDrawClick);
    }

    // Màn 4: 4 lá bài Rút thăm 2027
    el.drawSlots.forEach((slotEl) => {
      slotEl.addEventListener("click", () => handleDrawSlotClick(slotEl));
    });

    if (el.btnReshuffle) {
      el.btnReshuffle.addEventListener("click", handleReshuffleClick);
    }

    if (el.btnRestart) {
      el.btnRestart.addEventListener("click", handleRestartClick);
    }

    // Modal phóng to lá bài
    if (el.btnCardAction) {
      el.btnCardAction.addEventListener("click", handleCardActionClick);
    }

    if (el.cardBackdrop) {
      el.cardBackdrop.addEventListener("click", handleCardBackdropClick);
    }

    // Đóng nhanh modal lá bài bằng phím Escape (trừ lá Recap 4 để tránh bỏ sót bước chuyển)
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (!state.isCardModalOpen || isHistoryModalOpen()) return;
      if (state.activeModalMode === "recap" && state.activeCardIsLastRecap) return;

      event.preventDefault();
      closeCardModal();
    });

    // Cập nhật số lượng sao nền khi đổi cỡ màn hình qua mốc mobile/desktop
    window.addEventListener(
      "resize",
      () => {
        if (starResizeTimer !== null) {
          window.clearTimeout(starResizeTimer);
        }
        starResizeTimer = window.setTimeout(() => {
          starResizeTimer = null;
          renderBackgroundStars(false);
        }, 200);
        scheduleScrollFabUpdate();
      },
      { passive: true }
    );
  }

  /* =======================================================
     CHUYỂN CẢNH GIỮA 4 MÀN HÌNH
     ======================================================= */

  function transitionToScreen(nextKey, onComplete) {
    const nextScreen = screens[nextKey];
    const currentScreen = screens[state.currentScreen];
    if (!nextScreen || nextKey === state.currentScreen || state.isTransitioning) {
      return;
    }

    state.isTransitioning = true;

    if (screenTimer !== null) {
      window.clearTimeout(screenTimer);
      screenTimer = null;
    }

    const revealNext = () => {
      if (currentScreen) {
        currentScreen.classList.remove("is-active", "is-leaving");
        currentScreen.setAttribute("aria-hidden", "true");
      }

      nextScreen.classList.add("is-active");
      nextScreen.setAttribute("aria-hidden", "false");
      state.currentScreen = nextKey;
      state.isTransitioning = false;

      // Đưa trang về đầu mượt gọn khi đổi màn
      window.scrollTo({ top: 0, behavior: "instant" });
      scheduleScrollFabUpdate();

      if (typeof onComplete === "function") {
        onComplete();
      }
    };

    if (!currentScreen || isReducedMotion()) {
      revealNext();
      return;
    }

    currentScreen.classList.add("is-leaving");
    screenTimer = window.setTimeout(() => {
      screenTimer = null;
      revealNext();
    }, SCREEN_TRANSITION_MS);
  }

  /* =======================================================
     LUỒNG CHÍNH: MÀN 1 -> MÀN 2 -> MÀN 3 -> MÀN 4
     ======================================================= */

  function handleStartClick() {
    if (state.isTransitioning) return;

    safeAudioPlay("intro");
    safeHistoryLog("start", "Bắt đầu mở web", "Nhấn nút 'Nhấn ở đây nè'");
    transitionToScreen("recap");
  }

  function handleRecapSlotClick(slotEl) {
    if (state.isTransitioning || state.isCardModalOpen) return;

    const slotIndex = Number.parseInt(slotEl.dataset.slot || "", 10);
    if (!Number.isInteger(slotIndex)) return;
    if (state.openedRecapSlots.has(slotIndex)) return;
    if (state.recapStep >= RECAP_CARDS.length) return;

    const card = RECAP_CARDS[state.recapStep];
    if (!card) return;

    // Ngay khi chạm lá đầu tiên -> chuyển êm sang alittledreamofme.mp3
    if (state.recapStep === 0) {
      safeAudioPlay("recap");
    }

    state.openedRecapSlots.add(slotIndex);
    state.recapStep += 1;

    // Đánh dấu khóa lá bài vừa chọn ngay lập tức để không thể bấm lại
    markSlotOpened(slotEl);
    triggerTapFeedback(slotEl);

    const isLastRecap = state.recapStep >= RECAP_CARDS.length;

    safeHistoryLog(
      "recap",
      card.historyLabel || `Mở ${card.stepLabel}`,
      `Chọn lá vị trí số ${slotIndex + 1}`
    );

    openCardModal({
      mode: "recap",
      card,
      isLastRecap,
      triggerEl: slotEl
    });
  }

  function handleGoDrawClick() {
    if (state.isTransitioning) return;

    // Đảm bảo đúng bài nhạc cochacyeuladay.mp3 đang chạy (nếu đã phát thì giữ nguyên)
    safeAudioPlay("draw");
    safeHistoryLog("bridge", "Vào màn rút thăm 2027", "Nhấn nút 'Rút thăm'");

    resetDrawBoardState();

    transitionToScreen("draw", () => {
      if (AUTO_SHUFFLE_ON_ENTER) {
        shuffleDrawBoard();
      }
    });
  }

  function handleDrawSlotClick(slotEl) {
    if (state.isTransitioning || state.isCardModalOpen || state.isShuffling) return;

    const slotIndex = Number.parseInt(slotEl.dataset.drawSlot || "", 10);
    if (!Number.isInteger(slotIndex)) return;
    if (state.openedDrawSlots.has(slotIndex)) return;
    if (state.openedDrawSlots.size >= DRAW_MAX_PICKS) return;

    const card = state.drawDeck[slotIndex];
    if (!card) return;

    state.openedDrawSlots.add(slotIndex);
    markSlotOpened(slotEl);
    triggerTapFeedback(slotEl);

    // Nếu giới hạn rút < 4 lá và đã đủ lượt -> khóa mờ các lá còn lại (không gắn dấu ✓)
    if (state.openedDrawSlots.size >= DRAW_MAX_PICKS) {
      el.drawSlots.forEach((btn, idx) => {
        if (!state.openedDrawSlots.has(idx)) {
          btn.disabled = true;
          btn.setAttribute("aria-disabled", "true");
        }
      });
    }

    safeHistoryLog(
      "draw",
      card.historyLabel || "Rút thông điệp 2027",
      `Chọn lá vị trí số ${slotIndex + 1}`
    );

    openCardModal({
      mode: "draw",
      card,
      isLastRecap: false,
      triggerEl: slotEl
    });
  }

  function handleReshuffleClick() {
    if (state.isTransitioning || state.isShuffling || state.isCardModalOpen) return;

    resetDrawBoardState();
    safeHistoryLog("reshuffle", "Xáo lại bài rút thăm", "Trộn lại 4 thông điệp 2027");
    shuffleDrawBoard();
  }

  function handleRestartClick() {
    if (state.isTransitioning || state.isShuffling || state.isCardModalOpen) return;

    safeHistoryLog("restart", "Xem lại từ đầu", "Quay về khung thông báo mở đầu");
    safeAudioStop();

    resetRecapBoardState();
    resetDrawBoardState();
    transitionToScreen("intro");
  }

  /* =======================================================
     QUẢN LÝ TRẠNG THÁI 2 BÀN BÀI & HIỆU ỨNG XÁO BÀI
     ======================================================= */

  function markSlotOpened(slotEl) {
    slotEl.classList.add("is-opened");
    slotEl.disabled = true;
    slotEl.setAttribute("aria-disabled", "true");
  }

  function triggerTapFeedback(slotEl) {
    if (isReducedMotion()) return;
    slotEl.classList.remove("is-tapped");
    void slotEl.offsetWidth;
    slotEl.classList.add("is-tapped");
    window.setTimeout(() => {
      slotEl.classList.remove("is-tapped");
    }, 240);
  }

  function resetRecapBoardState() {
    state.recapStep = 0;
    state.openedRecapSlots.clear();

    el.recapSlots.forEach((slotEl) => {
      slotEl.classList.remove("is-opened", "is-tapped");
      slotEl.disabled = false;
      slotEl.removeAttribute("aria-disabled");
    });

    updateRecapProgress(false);
  }

  function updateRecapProgress(shouldBump) {
    if (!el.recapProgress) return;

    const text = formatTemplate(UI_TEXT.recapProgressTemplate || "Đã mở {done} / {total} lá", {
      done: state.recapStep,
      total: RECAP_CARDS.length
    });
    el.recapProgress.textContent = text;

    if (shouldBump && !isReducedMotion()) {
      el.recapProgress.classList.remove("is-bump");
      void el.recapProgress.offsetWidth;
      el.recapProgress.classList.add("is-bump");
      if (badgeBumpTimer !== null) {
        window.clearTimeout(badgeBumpTimer);
      }
      badgeBumpTimer = window.setTimeout(() => {
        badgeBumpTimer = null;
        if (el.recapProgress) {
          el.recapProgress.classList.remove("is-bump");
        }
      }, 400);
    }
  }

  function prepareDrawDeck() {
    state.drawDeck = SHUFFLE_MESSAGES ? shuffleArray(DRAW_CARDS) : DRAW_CARDS.slice();
  }

  function resetDrawBoardState() {
    clearShuffleTimers();
    state.isShuffling = false;
    state.openedDrawSlots.clear();

    if (el.drawBoard) {
      el.drawBoard.classList.remove("is-shuffling", "is-ready-pulse");
    }

    el.drawSlots.forEach((slotEl) => {
      slotEl.classList.remove("is-opened", "is-tapped", "is-shuffle-move");
      slotEl.disabled = false;
      slotEl.removeAttribute("aria-disabled");
      clearShuffleVars(slotEl);
    });

    prepareDrawDeck();
    updateDrawSubtitle();
  }

  function updateDrawSubtitle() {
    if (!el.drawSubtitle) return;

    const done = state.openedDrawSlots.size;
    if (done === 0) {
      el.drawSubtitle.textContent =
        UI_TEXT.drawSubtitleDefault ||
        "Bình chạm chọn một lá bất kỳ để nhận thông điệp năm mới nhaa.";
      return;
    }

    if (done >= DRAW_MAX_PICKS) {
      el.drawSubtitle.textContent =
        UI_TEXT.drawSubtitleDone || "Mở hết ròi nè. Chúc Bình một năm 2027 thật rực rỡ nha!";
      return;
    }

    el.drawSubtitle.textContent = formatTemplate(
      UI_TEXT.drawSubtitlePicked || "Đã mở {done} / {total} thông điệp năm 2027.",
      { done, total: DRAW_MAX_PICKS }
    );
  }

  function clearShuffleVars(slotEl) {
    slotEl.style.removeProperty("--shuffle-x");
    slotEl.style.removeProperty("--shuffle-y");
    slotEl.style.removeProperty("--shuffle-rot");
    slotEl.style.removeProperty("--shuffle-scale");
    slotEl.style.removeProperty("--shuffle-z");
  }

  function setDrawControlsBusy(busy) {
    if (el.btnReshuffle) {
      el.btnReshuffle.disabled = busy;
    }
    if (el.btnRestart) {
      el.btnRestart.disabled = busy;
    }
  }

  function shuffleDrawBoard() {
    if (!el.drawBoard || el.drawSlots.length === 0) return;

    clearShuffleTimers();
    if (readyPulseTimer !== null) {
      window.clearTimeout(readyPulseTimer);
      readyPulseTimer = null;
    }

    if (isReducedMotion()) {
      el.drawBoard.classList.remove("is-shuffling", "is-ready-pulse");
      scheduleScrollFabUpdate();
      return;
    }

    const boardRect = el.drawBoard.getBoundingClientRect();
    const centerX = boardRect.left + boardRect.width / 2;
    const centerY = boardRect.top + boardRect.height / 2;

    // Đo tọa độ thật của từng lá để xáo mượt trên cả hàng ngang (PC) lẫn lưới 2x2 (mobile)
    const centers = el.drawSlots.map((slotEl) => {
      const rect = slotEl.getBoundingClientRect();
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2
      };
    });

    state.isShuffling = true;
    setDrawControlsBusy(true);
    el.drawBoard.classList.remove("is-ready-pulse");
    el.drawBoard.classList.add("is-shuffling");

    const applyShuffleStep = (cycleIndex) => {
      const isGatherBeat = cycleIndex === 0;
      const perm = shuffleArray(centers.map((_, idx) => idx));
      const zOrder = shuffleArray(centers.map((_, idx) => idx + 2));

      el.drawSlots.forEach((slotEl, idx) => {
        const origin = centers[idx];
        let dx = 0;
        let dy = 0;
        let rot = 0;
        let scale = 0.96;

        if (isGatherBeat) {
          // Nhịp 1: gom nhẹ cả 4 lá vào giữa và xoay lệch kiểu xấp bài
          dx = (centerX - origin.x) * 0.72 + (Math.random() - 0.5) * 14;
          dy = (centerY - origin.y) * 0.72 + (Math.random() - 0.5) * 10;
          rot = (idx % 2 === 0 ? -1 : 1) * (5 + Math.random() * 8);
          scale = 0.94;
        } else {
          // Các nhịp sau: đổi chéo vị trí thật giữa các ô + rung nhẹ ngẫu nhiên
          const target = centers[perm[idx]];
          const jitterX = (Math.random() - 0.5) * 20;
          const jitterY = (Math.random() - 0.5) * 16;
          dx = clamp(target.x - origin.x + jitterX, -boardRect.width * 0.72, boardRect.width * 0.72);
          dy = clamp(target.y - origin.y + jitterY, -boardRect.height * 0.65, boardRect.height * 0.65);
          rot = (Math.random() - 0.5) * 28;
          scale = 0.93 + Math.random() * 0.08;
        }

        slotEl.style.setProperty("--shuffle-x", `${dx.toFixed(1)}px`);
        slotEl.style.setProperty("--shuffle-y", `${dy.toFixed(1)}px`);
        slotEl.style.setProperty("--shuffle-rot", `${rot.toFixed(1)}deg`);
        slotEl.style.setProperty("--shuffle-scale", scale.toFixed(3));
        slotEl.style.setProperty("--shuffle-z", String(zOrder[idx]));
        slotEl.classList.add("is-shuffle-move");
      });
    };

    // Chạy lần lượt các nhịp xáo bài nối tiếp nhau
    for (let step = 0; step < SHUFFLE_CYCLES; step += 1) {
      scheduleShuffleTimer(() => applyShuffleStep(step), step * SHUFFLE_STEP_MS);
    }

    // Nhịp thu gọn: trả mượt cả 4 lá về lại vị trí gốc
    scheduleShuffleTimer(() => {
      el.drawSlots.forEach((slotEl) => {
        slotEl.classList.remove("is-shuffle-move");
      });
    }, SHUFFLE_CYCLES * SHUFFLE_STEP_MS);

    // Kết thúc xáo -> mở khóa thao tác và nhún nhẹ báo hiệu sẵn sàng
    scheduleShuffleTimer(() => {
      el.drawSlots.forEach(clearShuffleVars);
      el.drawBoard.classList.remove("is-shuffling");
      el.drawBoard.classList.add("is-ready-pulse");

      state.isShuffling = false;
      setDrawControlsBusy(false);
      scheduleScrollFabUpdate();

      readyPulseTimer = window.setTimeout(() => {
        readyPulseTimer = null;
        if (el.drawBoard) {
          el.drawBoard.classList.remove("is-ready-pulse");
        }
      }, 620);
    }, (SHUFFLE_CYCLES + 1) * SHUFFLE_STEP_MS);
  }

  /* =======================================================
     MODAL PHÓNG TO & LẬT LÁ BÀI 3D
     ======================================================= */

  function openCardModal({ mode, card, isLastRecap, triggerEl }) {
    if (!el.cardModal || !el.cardFlipper) return;

    if (modalCloseTimer !== null) {
      window.clearTimeout(modalCloseTimer);
      modalCloseTimer = null;
    }
    if (flipTimer !== null) {
      window.clearTimeout(flipTimer);
      flipTimer = null;
    }

    state.activeModalMode = mode;
    state.activeCardIsLastRecap = Boolean(isLastRecap);
    state.lastFocusEl = triggerEl instanceof HTMLElement ? triggerEl : null;
    state.isCardModalOpen = true;

    // Bơm nội dung ngay lúc mở (đảm bảo luôn dùng textContent an toàn)
    if (el.cardStepLabel) el.cardStepLabel.textContent = card.stepLabel || "";
    if (el.cardTitle) el.cardTitle.textContent = card.title || "";
    if (el.cardSubtitle) el.cardSubtitle.textContent = card.subtitle || "";
    if (el.cardBody) el.cardBody.textContent = card.body || "";

    if (el.cardScrollArea) {
      el.cardScrollArea.classList.toggle("is-draw-card", mode === "draw");
      el.cardScrollArea.scrollTop = 0;
    }

    if (el.btnCardAction) {
      el.btnCardAction.textContent =
        card.actionLabel || (mode === "draw" ? UI_TEXT.drawCloseButton || "Đóng lại" : "Mở lá tiếp theo");
    }

    // Đặt lại mặt úp trước khi kích hoạt xoay 3D
    el.cardFlipper.classList.remove("is-flipped");
    el.cardModal.classList.remove("is-closing");
    el.cardModal.classList.add("is-open");
    el.cardModal.setAttribute("aria-hidden", "false");
    el.cardModal.scrollTop = 0;
    document.body.classList.add("is-modal-open");

    // Ép reflow 1 nhịp để đảm bảo hiệu ứng lật chạy đủ từ 0 -> 180deg
    void el.cardFlipper.offsetWidth;

    const flipDelay = isReducedMotion() ? 20 : FLIP_START_DELAY_MS;
    flipTimer = window.setTimeout(() => {
      flipTimer = null;
      if (state.isCardModalOpen && el.cardFlipper) {
        el.cardFlipper.classList.add("is-flipped");
      }
      scheduleScrollFabUpdate();
    }, flipDelay);

    // Sau khi lật xong, kiểm tra lại chiều cao chữ để hiện/ẩn nút cuộn đúng lúc
    window.setTimeout(scheduleScrollFabUpdate, flipDelay + CARD_FLIP_MS + 40);

    if (el.btnCardAction) {
      el.btnCardAction.focus({ preventScroll: true });
    }
  }

  function handleCardActionClick() {
    if (!state.isCardModalOpen) return;

    if (state.activeModalMode === "recap" && state.activeCardIsLastRecap) {
      // Nhấn "Hết chưa ta" -> chuyển sang cochacyeuladay.mp3 + màn "Chờ chút..."
      safeAudioPlay("draw");
      safeHistoryLog("bridge", "Nhấn 'Hết chưa ta'", "Chuyển tới thông báo 'Chờ chút...'");
      closeCardModal({ goToBridge: true });
      return;
    }

    closeCardModal();
  }

  function handleCardBackdropClick() {
    if (!state.isCardModalOpen) return;
    // Giữ nguyên modal ở lá Recap 4 để người xem nhấn nút "Hết chưa ta"
    if (state.activeModalMode === "recap" && state.activeCardIsLastRecap) return;
    closeCardModal();
  }

  function closeCardModal(options = {}) {
    if (!el.cardModal || !state.isCardModalOpen) return;

    const { goToBridge = false } = options;
    const finishedMode = state.activeModalMode;
    const prevFocusEl = state.lastFocusEl;

    if (flipTimer !== null) {
      window.clearTimeout(flipTimer);
      flipTimer = null;
    }

    state.isCardModalOpen = false;
    el.cardModal.classList.add("is-closing");
    el.cardModal.setAttribute("aria-hidden", "true");

    if (goToBridge) {
      transitionToScreen("bridge");
    } else if (finishedMode === "recap") {
      updateRecapProgress(true);
    } else if (finishedMode === "draw") {
      updateDrawSubtitle();
    }

    if (modalCloseTimer !== null) {
      window.clearTimeout(modalCloseTimer);
    }

    modalCloseTimer = window.setTimeout(() => {
      modalCloseTimer = null;
      el.cardModal.classList.remove("is-open", "is-closing");

      // Xóa chữ và úp lại sau khi modal đã ẩn hẳn để tránh nháy ngược nội dung cũ
      if (el.cardFlipper) {
        el.cardFlipper.classList.remove("is-flipped");
      }
      if (el.cardStepLabel) el.cardStepLabel.textContent = "";
      if (el.cardTitle) el.cardTitle.textContent = "";
      if (el.cardSubtitle) el.cardSubtitle.textContent = "";
      if (el.cardBody) el.cardBody.textContent = "";
      if (el.cardScrollArea) {
        el.cardScrollArea.classList.remove("is-draw-card");
        el.cardScrollArea.scrollTop = 0;
      }

      state.activeModalMode = null;
      state.activeCardIsLastRecap = false;
      state.lastFocusEl = null;

      if (!document.querySelector(".modal.is-open")) {
        document.body.classList.remove("is-modal-open");
      }

      if (!goToBridge && prevFocusEl && !prevFocusEl.disabled) {
        prevFocusEl.focus({ preventScroll: true });
      } else if (goToBridge && el.btnGoDraw) {
        el.btnGoDraw.focus({ preventScroll: true });
      } else if (finishedMode === "recap") {
        const nextSlot = el.recapSlots.find((btn) => !btn.disabled);
        if (nextSlot) nextSlot.focus({ preventScroll: true });
      } else if (finishedMode === "draw") {
        const nextDrawSlot = el.drawSlots.find((btn) => !btn.disabled);
        const fallbackBtn = nextDrawSlot || el.btnReshuffle;
        if (fallbackBtn && !fallbackBtn.disabled) {
          fallbackBtn.focus({ preventScroll: true });
        }
      }

      scheduleScrollFabUpdate();
    }, MODAL_CLOSE_MS);
  }

  /* =======================================================
     NÚT CUỘN THÔNG MINH (tự nhận biết trang, lá bài hay lịch sử)
     ======================================================= */

  function getActiveScrollTarget() {
    if (isHistoryModalOpen() && el.historyList) {
      return { kind: "element", target: el.historyList };
    }

    if (state.isCardModalOpen) {
      if (el.cardScrollArea && isScrollableElement(el.cardScrollArea)) {
        return { kind: "element", target: el.cardScrollArea };
      }
      if (el.cardModal && isScrollableElement(el.cardModal)) {
        return { kind: "element", target: el.cardModal };
      }
      return null;
    }

    const docScroller = document.scrollingElement || document.documentElement;
    if (docScroller && isScrollableElement(docScroller)) {
      return { kind: "window", target: docScroller };
    }

    return null;
  }

  function isScrollableElement(node) {
    if (!node) return false;
    return node.scrollHeight - node.clientHeight > SCROLL_THRESHOLD_PX;
  }

  function updateScrollFab() {
    scrollUpdateRaf = null;
    if (!el.btnScroll) return;

    const active = getActiveScrollTarget();
    if (!active) {
      el.btnScroll.hidden = true;
      return;
    }

    const node = active.target;
    const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight);
    const currentTop = active.kind === "window" ? window.scrollY : node.scrollTop;
    const nearBottom = currentTop >= maxScroll - SCROLL_EDGE_TOLERANCE_PX;

    el.btnScroll.hidden = false;
    el.btnScroll.dataset.direction = nearBottom ? "up" : "down";
    el.btnScroll.setAttribute("aria-label", nearBottom ? "Cuộn lên đầu" : "Cuộn xuống dưới");
    el.btnScroll.setAttribute("title", nearBottom ? "Lên đầu" : "Cuộn xuống");
  }

  function scheduleScrollFabUpdate() {
    if (scrollUpdateRaf !== null) return;
    scrollUpdateRaf = window.requestAnimationFrame(updateScrollFab);
  }

  function handleScrollFabClick() {
    const active = getActiveScrollTarget();
    if (!active) {
      if (el.btnScroll) el.btnScroll.hidden = true;
      return;
    }

    const node = active.target;
    const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight);
    const currentTop = active.kind === "window" ? window.scrollY : node.scrollTop;
    const direction = el.btnScroll?.dataset.direction || "down";
    const behavior = getScrollBehavior();

    const targetTop =
      direction === "up"
        ? 0
        : Math.min(maxScroll, currentTop + Math.max(160, Math.round(node.clientHeight * 0.78)));

    if (active.kind === "window") {
      window.scrollTo({ top: targetTop, behavior });
    } else {
      node.scrollTo({ top: targetTop, behavior });
    }
  }

  function bindScrollController() {
    if (!el.btnScroll) return;

    el.btnScroll.addEventListener("click", handleScrollFabClick);
    window.addEventListener("scroll", scheduleScrollFabUpdate, { passive: true });

    if (el.cardScrollArea) {
      el.cardScrollArea.addEventListener("scroll", scheduleScrollFabUpdate, { passive: true });
    }
    if (el.cardModal) {
      el.cardModal.addEventListener("scroll", scheduleScrollFabUpdate, { passive: true });
    }
    if (el.historyList) {
      el.historyList.addEventListener("scroll", scheduleScrollFabUpdate, { passive: true });
    }

    // Tự theo dõi khi nội dung đổi chiều cao (font tải xong, resize, đổi màn)
    if (typeof ResizeObserver === "function") {
      const resizeObserver = new ResizeObserver(scheduleScrollFabUpdate);
      if (el.appShell) resizeObserver.observe(el.appShell);
      if (el.cardScrollArea) resizeObserver.observe(el.cardScrollArea);
      if (el.historyList) resizeObserver.observe(el.historyList);
    }

    // Đồng bộ nút cuộn ngay cả khi history.js tự mở/đóng modal lịch sử
    if (typeof MutationObserver === "function" && el.historyModal) {
      const historyObserver = new MutationObserver(scheduleScrollFabUpdate);
      historyObserver.observe(el.historyModal, {
        attributes: true,
        attributeFilter: ["class"]
      });
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(scheduleScrollFabUpdate).catch(() => {});
    }
  }

  /* =======================================================
     SAO BỤI NỀN NHẸ (tập trung ở rìa màn hình để giữ độ thoáng)
     ======================================================= */

  function createFourPointStarSvg(size, color) {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("aria-hidden", "true");

    const path = document.createElementNS(svgNS, "path");
    path.setAttribute(
      "d",
      "M12 1.5C12.8 7.5 16.5 11.2 22.5 12C16.5 12.8 12.8 16.5 12 22.5C11.2 16.5 7.5 12.8 1.5 12C7.5 11.2 11.2 7.5 12 1.5Z"
    );
    path.setAttribute("fill", color);
    svg.appendChild(path);
    return svg;
  }

  function renderBackgroundStars(force) {
    if (!el.bgStars) return;

    const isMobile = window.matchMedia("(max-width: 768px)").matches;
    const tier = isMobile ? "mobile" : "desktop";
    if (!force && tier === lastStarTier) return;
    lastStarTier = tier;

    const starCfg = DATA.stars || {};
    const count = isMobile
      ? getNumber(starCfg.countMobile, 8)
      : getNumber(starCfg.countDesktop, 14);
    const colors =
      Array.isArray(starCfg.colors) && starCfg.colors.length > 0
        ? starCfg.colors
        : ["#F5B8CC", "#EFA6BF", "#FCECA5"];

    // Chia vùng rìa để tránh rơi đúng giữa khung chữ và lá bài
    const edgeZones = [
      { x: [4, 22], y: [6, 32] },
      { x: [78, 95], y: [8, 34] },
      { x: [4, 20], y: [66, 92] },
      { x: [78, 95], y: [64, 92] },
      { x: [26, 72], y: [4, 13] },
      { x: [26, 72], y: [87, 96] }
    ];

    const fragment = document.createDocumentFragment();

    for (let i = 0; i < count; i += 1) {
      const zone = edgeZones[i % edgeZones.length];
      const leftPct = zone.x[0] + Math.random() * (zone.x[1] - zone.x[0]);
      const topPct = zone.y[0] + Math.random() * (zone.y[1] - zone.y[0]);
      const color = colors[i % colors.length];
      const isSparkle = i % 3 !== 0;
      const size = isSparkle ? 12 + Math.round(Math.random() * 10) : 5 + Math.round(Math.random() * 4);

      const star = document.createElement("span");
      star.className = "bg-star";
      star.style.left = `${leftPct.toFixed(1)}%`;
      star.style.top = `${topPct.toFixed(1)}%`;
      star.style.setProperty("--star-dur", `${(7 + Math.random() * 6).toFixed(1)}s`);
      star.style.setProperty("--star-twinkle", `${(3.2 + Math.random() * 3.5).toFixed(1)}s`);
      star.style.setProperty("--star-delay", `${(-Math.random() * 6).toFixed(1)}s`);
      star.style.setProperty("--star-drift-x", `${((Math.random() - 0.5) * 18).toFixed(1)}px`);
      star.style.setProperty("--star-drift-y", `${(-8 - Math.random() * 16).toFixed(1)}px`);
      star.style.setProperty("--star-min-op", (0.22 + Math.random() * 0.14).toFixed(2));
      star.style.setProperty("--star-max-op", (0.58 + Math.random() * 0.25).toFixed(2));

      if (isSparkle) {
        star.appendChild(createFourPointStarSvg(size, color));
      } else {
        star.style.width = `${size}px`;
        star.style.height = `${size}px`;
        star.style.borderRadius = "50%";
        star.style.backgroundColor = color;
      }

      fragment.appendChild(star);
    }

    el.bgStars.replaceChildren(fragment);
  }

  /* =======================================================
     KHỞI CHẠY AN TOÀN
     ======================================================= */

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
