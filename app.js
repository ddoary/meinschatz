/* =========================================================
   APP.JS — Bộ điều phối chính của trang web "Ngôi sao nhỏ"
   - Quản lý 4 màn hình & hiệu ứng chuyển cảnh mượt
   - Logo linh hoạt theo từng màn qua body[data-logo-pos]:
     • Màn 1 (intro):  hero        -> lớn, giữa phía trên "Ừm..."
     • Màn 2 (recap):  bottom-left -> huy hiệu nhỏ ở góc dưới trái
     • Màn 3 (bridge): bridge      -> vừa, giữa phía trên "Chờ chút..."
     • Màn 4 (draw):   hidden      -> ẩn hoàn toàn
   - Logo góc (#btn-logo) & nút "Xem lại từ đầu" (#btn-restart):
     quay về nơi bắt đầu + tự bật lại nhạc nền từ giây 0:00
     (kể cả khi trước đó người xem đã tắt loa)
   - Xáo bài trực quan cho cả Màn 2 (Recap) lẫn Màn 4 (Rút thăm 2027)
     • Recap vẫn luôn mở đúng thứ tự nội dung 1 -> 2 -> 3 -> 4
     • Rút thăm trộn ngẫu nhiên thật cả vị trí lẫn thông điệp
   - Tách riêng dòng số (vd "05070622053." ở Recap 4) để căn giữa
     dưới phần nội dung chính căn đều 2 bên
   - Lưu lịch sử đúng chuẩn (kèm nhãn thông điệp đã bốc cho
     Lịch sử bốc thăm) & nút #btn-draw-history ở Màn 4 mở thẳng
     tab "Bốc thăm"
   - Nhấn vào lịch sử sẽ nhảy về đúng đoạn đó
   - Hiệu ứng di chuyển chuột: 100% ngôi sao pastel (ngôi sao bám
     mượt theo chuột + vệt sao 4 cánh + bung sao khi click),
     chỉ bật trên máy tính có chuột thật, tự tắt trên điện thoại
   - Nền sao bụi đa sắc lung linh & nút cuộn thông minh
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
  const RECAP_SETTINGS = DATA.recapSettings || {};
  const RECAP_CARDS = Array.isArray(DATA.recapCards) ? DATA.recapCards : [];
  const DRAW_CARDS = Array.isArray(DATA.drawCards) ? DATA.drawCards : [];

  const SCREEN_TRANSITION_MS = getNumber(TIMING.screenTransitionMs, 240);
  const MODAL_CLOSE_MS = getNumber(TIMING.modalCloseMs, 220);
  const FLIP_START_DELAY_MS = getNumber(TIMING.flipStartDelayMs, 110);
  const CARD_FLIP_MS = getNumber(TIMING.cardFlipMs, 720);
  const SHUFFLE_CYCLES = Math.max(1, getNumber(TIMING.shuffleCycles, 3));
  const SHUFFLE_STEP_MS = getNumber(TIMING.shuffleStepMs, 380);

  const AUTO_SHUFFLE_RECAP = RECAP_SETTINGS.autoShuffleOnEnter !== false;
  const AUTO_SHUFFLE_DRAW = DRAW_SETTINGS.autoShuffleOnEnter !== false;
  const DRAW_MAX_PICKS = clamp(
    getNumber(DRAW_SETTINGS.maxPicks, DRAW_CARDS.length),
    1,
    Math.max(1, DRAW_CARDS.length)
  );
  const SHUFFLE_MESSAGES = DRAW_SETTINGS.shuffleMessages !== false;

  const SCROLL_THRESHOLD_PX = 28;
  const SCROLL_EDGE_TOLERANCE_PX = 24;

  // Bản đồ vị trí logo theo từng màn hình (khớp với style.css)
  const LOGO_POS_MAP = {
    intro: "hero",
    recap: "bottom-left",
    bridge: "bridge",
    draw: "hidden"
  };

  // Bảng màu pastel đa sắc dùng chung cho sao nền & vệt sao di chuyển chuột
  const DEFAULT_STAR_COLORS = [
    "#F497B8",
    "#FCECA5",
    "#CDBBFF",
    "#FFC4AD",
    "#B8E3FF",
    "#F8BBD0"
  ];
  const DEFAULT_CURSOR_COLORS = [
    "#F28FB2",
    "#FCECA5",
    "#CDBBFF",
    "#FFBA9E",
    "#FFFFFF"
  ];

  // Theo dõi thiết lập giảm chuyển động & thiết bị có chuột thật
  const reducedMotionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  const finePointerQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(hover: hover) and (pointer: fine)")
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

    // Màn Recap (luôn đi theo thứ tự cố định 1 -> 4)
    recapStep: 0,
    openedRecapSlots: new Set(),

    // Màn Rút thăm 2027 (xáo ngẫu nhiên cả vị trí lẫn thông điệp)
    drawDeck: [],
    openedDrawSlots: new Set(),

    // Lá đang mở trong modal dùng chung
    activeModalMode: null, // "recap" | "draw" | null
    activeCardIsLastRecap: false,
    lastFocusEl: null
  };

  // Quản lý timer & requestAnimationFrame để hủy sạch khi chuyển nhanh
  let screenTimer = null;
  let modalCloseTimer = null;
  let flipTimer = null;
  let flipScrollTimer = null;
  let badgeBumpTimer = null;
  let readyPulseTimer = null;
  let shuffleTimers = [];
  let scrollUpdateRaf = null;
  let starResizeTimer = null;
  let lastStarTier = null;

  // Bộ điều khiển hiệu ứng ngôi sao theo chuột
  const cursorState = {
    enabled: false,
    bound: false,
    glowEl: null,
    trailLayerEl: null,
    targetX: -500,
    targetY: -500,
    currentX: -500,
    currentY: -500,
    lastSpawnX: -999,
    lastSpawnY: -999,
    lastSpawnTime: 0,
    lastFrameTime: 0,
    rafId: null,
    isVisible: false,
    activeParticles: 0
  };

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

  function hasFinePointer() {
    return Boolean(finePointerQuery && finePointerQuery.matches);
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

  function mergeUniqueColors(primary, fallback) {
    const seen = new Set();
    const result = [];
    []
      .concat(Array.isArray(primary) ? primary : [], Array.isArray(fallback) ? fallback : [])
      .forEach((hex) => {
        if (typeof hex !== "string") return;
        const clean = hex.trim();
        const key = clean.toUpperCase();
        if (clean && !seen.has(key)) {
          seen.add(key);
          result.push(clean);
        }
      });
    return result;
  }

  function isCenteredCardLine(line) {
    return /^\d{6,}[.,!?]?$/.test(line.trim());
  }

  function renderCardBody(container, rawText, mode) {
    if (!container) return;
    const text = typeof rawText === "string" ? rawText : "";

    if (mode !== "recap") {
      container.textContent = text;
      return;
    }

    // Tách riêng dãy số ở cuối đoạn (hỗ trợ cả bản chụp lịch sử cũ chưa có \n)
    const normalized = text.replace(/\s+(05070622053\.?)\s*$/, "\n$1");
    const lines = normalized.split("\n");
    const fragment = document.createDocumentFragment();
    let prevWasBlock = false;

    lines.forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed === "") {
        if (index > 0 && !prevWasBlock) {
          fragment.appendChild(document.createElement("br"));
        }
        prevWasBlock = false;
        return;
      }

      if (isCenteredCardLine(trimmed)) {
        const centeredSpan = document.createElement("span");
        centeredSpan.className = "card-body-center";
        centeredSpan.textContent = trimmed;
        fragment.appendChild(centeredSpan);
        prevWasBlock = true;
        return;
      }

      if (index > 0 && !prevWasBlock) {
        fragment.appendChild(document.createElement("br"));
      }
      fragment.appendChild(document.createTextNode(trimmed));
      prevWasBlock = false;
    });

    container.replaceChildren(fragment);
  }

  function syncLogoPlacement(screenKey) {
    if (!document.body) return;
    document.body.dataset.logoPos = LOGO_POS_MAP[screenKey] || "hero";
  }

  function safeAudioPlay(trackKey, options) {
    if (window.AudioManager && typeof window.AudioManager.play === "function") {
      window.AudioManager.play(trackKey, options);
    }
  }

  function safeHistoryLog(payload) {
    if (window.HistoryManager && typeof window.HistoryManager.log === "function") {
      window.HistoryManager.log(payload);
    }
  }

  function isHistoryModalOpen() {
    if (window.HistoryManager && typeof window.HistoryManager.isOpen === "function") {
      return window.HistoryManager.isOpen();
    }
    return Boolean(el.historyModal && el.historyModal.classList.contains("is-open"));
  }

  function addMediaQueryListener(mq, callback) {
    if (!mq) return;
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", callback);
    } else if (typeof mq.addListener === "function") {
      mq.addListener(callback);
    }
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

  function clearBoardShuffleVisuals(boardEl, slots) {
    if (boardEl) {
      boardEl.classList.remove("is-shuffling", "is-ready-pulse");
    }
    if (Array.isArray(slots)) {
      slots.forEach((slotEl) => {
        slotEl.classList.remove("is-shuffle-move");
        clearShuffleVars(slotEl);
      });
    }
  }

  function cancelActiveShuffle() {
    clearShuffleTimers();
    if (readyPulseTimer !== null) {
      window.clearTimeout(readyPulseTimer);
      readyPulseTimer = null;
    }
    clearBoardShuffleVisuals(el.recapBoard, el.recapSlots);
    clearBoardShuffleVisuals(el.drawBoard, el.drawSlots);
    state.isShuffling = false;
    setDrawControlsBusy(false);
  }

  function cancelScreenTransition() {
    if (screenTimer !== null) {
      window.clearTimeout(screenTimer);
      screenTimer = null;
    }
    Object.keys(screens).forEach((key) => {
      if (screens[key]) screens[key].classList.remove("is-leaving");
    });
    state.isTransitioning = false;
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

      btnLogo: document.getElementById("btn-logo"),
      btnStart: document.getElementById("btn-start"),
      btnGoDraw: document.getElementById("btn-go-draw"),
      btnReshuffle: document.getElementById("btn-reshuffle"),
      btnDrawHistory: document.getElementById("btn-draw-history"),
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

    // audio.js tự khởi chạy & thử mở sẵn tiếng ngay khi DOM ready; gọi init() đảm bảo idempotent
    if (window.AudioManager && typeof window.AudioManager.init === "function") {
      window.AudioManager.init();
    }

    if (window.HistoryManager && typeof window.HistoryManager.init === "function") {
      window.HistoryManager.init();
      if (typeof window.HistoryManager.setOnSelect === "function") {
        window.HistoryManager.setOnSelect(handleHistorySelect);
      }
    }

    prepareDrawDeck();
    syncLogoPlacement(state.currentScreen);
    updateRecapProgress(false);
    updateDrawSubtitle();
    renderBackgroundStars(true);
    initCursorEffect();
    bindEvents();
    bindScrollController();
    scheduleScrollFabUpdate();
  }

  function bindEvents() {
    // Logo linh hoạt: bấm để quay về nơi bắt đầu & tự mở lại nhạc từ đầu
    if (el.btnLogo) {
      el.btnLogo.addEventListener("click", handleRestartClick);
    }

    // Màn 1 -> Màn 2 (giữ/bật nhạc mở đầu & xáo nhẹ 4 lá bài Recap)
    if (el.btnStart) {
      el.btnStart.addEventListener("click", handleStartClick);
    }

    // Màn 2: 4 lá Recap (chạm lá nào cũng mở đúng thứ tự 1 -> 2 -> 3 -> 4)
    el.recapSlots.forEach((slotEl) => {
      slotEl.addEventListener("click", () => handleRecapSlotClick(slotEl));
    });

    // Màn 3 -> Màn 4 ("Rút thăm")
    if (el.btnGoDraw) {
      el.btnGoDraw.addEventListener("click", handleGoDrawClick);
    }

    // Màn 4: 4 lá Rút thăm 2027
    el.drawSlots.forEach((slotEl) => {
      slotEl.addEventListener("click", () => handleDrawSlotClick(slotEl));
    });

    if (el.btnReshuffle) {
      el.btnReshuffle.addEventListener("click", handleReshuffleClick);
    }

    // Nút "Lịch sử bốc thăm" ở Màn 4 -> mở thẳng tab "Bốc thăm"
    if (el.btnDrawHistory) {
      el.btnDrawHistory.addEventListener("click", handleDrawHistoryClick);
    }

    // Nút "Xem lại từ đầu" ở cuối trang -> về màn intro & tự mở lại nhạc từ đầu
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

    // Đóng nhanh modal lá bài bằng phím Escape (trừ lá Recap 4 để giữ nút "Hết chưa ta")
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (!state.isCardModalOpen || isHistoryModalOpen()) return;
      if (state.activeModalMode === "recap" && state.activeCardIsLastRecap) return;

      event.preventDefault();
      closeCardModal();
    });

    // Đồng bộ nút cuộn thông minh mỗi khi đổi tab / xóa / mở / đóng modal Lịch sử
    window.addEventListener("history:rendered", scheduleScrollFabUpdate);

    // Đồng bộ số lượng sao nền khi đổi cỡ màn hình qua mốc mobile/desktop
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

    // Đồng bộ lại hiệu ứng chuột nếu người dùng đổi cài đặt giảm chuyển động / thiết bị trỏ
    addMediaQueryListener(reducedMotionQuery, syncCursorEnabled);
    addMediaQueryListener(finePointerQuery, syncCursorEnabled);
  }

  /* =======================================================
     CHUYỂN CẢNH GIỮA 4 MÀN HÌNH
     ======================================================= */

  function showScreenImmediate(nextKey) {
    const nextScreen = screens[nextKey];
    if (!nextScreen) return;

    cancelScreenTransition();

    Object.keys(screens).forEach((key) => {
      const node = screens[key];
      if (!node) return;
      const active = key === nextKey;
      node.classList.toggle("is-active", active);
      node.classList.remove("is-leaving");
      node.setAttribute("aria-hidden", active ? "false" : "true");
    });

    state.currentScreen = nextKey;
    syncLogoPlacement(nextKey);
    window.scrollTo({ top: 0, behavior: "instant" });
    scheduleScrollFabUpdate();
  }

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
      syncLogoPlacement(nextKey);
      state.isTransitioning = false;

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
    if (state.isTransitioning || state.isShuffling) return;

    // Giữ bài intro đang phát (hoặc kích hoạt ngay nếu trước đó trình duyệt chặn autoplay)
    safeAudioPlay("intro", { fromGesture: true });
    resetRecapBoardState();

    transitionToScreen("recap", () => {
      if (AUTO_SHUFFLE_RECAP) {
        shuffleBoard("recap", el.recapBoard, el.recapSlots);
      }
    });
  }

  function handleRecapSlotClick(slotEl) {
    if (state.isTransitioning || state.isCardModalOpen || state.isShuffling) return;

    const slotIndex = Number.parseInt(slotEl.dataset.slot || "", 10);
    if (!Number.isInteger(slotIndex)) return;
    if (state.openedRecapSlots.has(slotIndex)) return;
    if (state.recapStep >= RECAP_CARDS.length) return;

    const card = RECAP_CARDS[state.recapStep];
    if (!card) return;

    // Ngay khi chạm lá đầu tiên -> chuyển êm sang alittledreamofme.mp3
    if (state.recapStep === 0) {
      safeAudioPlay("recap", { fromGesture: true });
    }

    state.openedRecapSlots.add(slotIndex);
    state.recapStep += 1;

    const cardNumber = state.recapStep;
    const isLastRecap = cardNumber >= RECAP_CARDS.length;

    markSlotOpened(slotEl);
    triggerTapFeedback(slotEl);

    // Ghi lịch sử chuẩn: "Mở lá bài số X: Tiêu đề" + bản chụp đầy đủ nội dung
    safeHistoryLog({
      type: "recap",
      screen: "recap",
      cardId: card.id || "",
      cardNumber,
      slotIndex,
      title: `Mở lá bài số ${cardNumber}: ${card.title || "Recap"}`,
      detail: "",
      snapshot: {
        stepLabel: card.stepLabel || `Lá ${cardNumber} / ${RECAP_CARDS.length}`,
        title: card.title || "",
        subtitle: card.subtitle || "",
        body: card.body || "",
        actionLabel: card.actionLabel || (isLastRecap ? "Hết chưa ta" : "Mở lá tiếp theo")
      }
    });

    openCardModal({
      mode: "recap",
      card,
      isLastRecap,
      triggerEl: slotEl
    });
  }

  function handleGoDrawClick() {
    if (state.isTransitioning || state.isShuffling) return;

    safeAudioPlay("draw", { fromGesture: true });
    resetDrawBoardState();

    transitionToScreen("draw", () => {
      if (AUTO_SHUFFLE_DRAW) {
        shuffleBoard("draw", el.drawBoard, el.drawSlots);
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

    // Nếu giới hạn rút < 4 lá và đã đủ lượt -> khóa mờ các lá còn lại
    if (state.openedDrawSlots.size >= DRAW_MAX_PICKS) {
      el.drawSlots.forEach((btn, idx) => {
        if (!state.openedDrawSlots.has(idx)) {
          btn.disabled = true;
          btn.setAttribute("aria-disabled", "true");
        }
      });
    }

    const drawNumber = slotIndex + 1;
    const historyBadge =
      typeof card.historyLabel === "string" ? card.historyLabel.trim() : "";

    // Ghi lịch sử chuẩn: "Rút thăm may mắn: Lá bài số X" + nhãn thông điệp + bản chụp nội dung
    safeHistoryLog({
      type: "draw",
      screen: "draw",
      cardId: card.id || "",
      cardNumber: drawNumber,
      slotIndex,
      title: `Rút thăm may mắn: Lá bài số ${drawNumber}`,
      detail: historyBadge,
      snapshot: {
        stepLabel: card.stepLabel || "Rút thăm 2027",
        title: card.title || "Thông điệp 2027",
        subtitle: card.subtitle || "",
        body: card.body || "",
        actionLabel: card.actionLabel || UI_TEXT.drawCloseButton || "Đóng lại"
      }
    });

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
    shuffleBoard("draw", el.drawBoard, el.drawSlots);
  }

  function handleDrawHistoryClick() {
    if (state.isCardModalOpen) return;
    if (!window.HistoryManager) return;

    if (typeof window.HistoryManager.openTab === "function") {
      window.HistoryManager.openTab("draw");
    } else if (typeof window.HistoryManager.open === "function") {
      window.HistoryManager.open({ tab: "draw" });
    }
  }

  // Dùng chung cho cả Logo (#btn-logo) lẫn nút "Xem lại từ đầu" (#btn-restart)
  function handleRestartClick() {
    if (state.isCardModalOpen) return;

    cancelActiveShuffle();
    cancelScreenTransition();

    // Quay về nơi bắt đầu & luôn tự mở lại nhạc nền từ giây 0:00 (kể cả khi đang tắt loa)
    safeAudioPlay("intro", { restart: true, fromGesture: true, forceUnmute: true });
    syncLogoPlacement(state.currentScreen);

    if (state.currentScreen !== "intro") {
      resetRecapBoardState();
      resetDrawBoardState();
      transitionToScreen("intro");
    }
  }

  /* =======================================================
     QUAY LẠI ĐÚNG ĐOẠN & ĐÚNG NỘI DUNG KHI NHẤN VÀO LỊCH SỬ
     ======================================================= */

  function handleHistorySelect(entry) {
    if (!entry || typeof entry !== "object") return;

    // Hủy sạch hiệu ứng / timer dang dở để nhảy ngay không bị kẹt trạng thái
    cancelActiveShuffle();
    cancelScreenTransition();

    const snap = entry.snapshot && typeof entry.snapshot === "object" ? entry.snapshot : null;

    if (entry.type === "recap") {
      const totalRecap = Math.max(1, RECAP_CARDS.length);
      const cardNumber = clamp(
        Number.isInteger(entry.cardNumber) ? entry.cardNumber : 1,
        1,
        totalRecap
      );
      const slotCount = el.recapSlots.length;
      const slotIndex =
        Number.isInteger(entry.slotIndex) && entry.slotIndex >= 0 && entry.slotIndex < slotCount
          ? entry.slotIndex
          : clamp(cardNumber - 1, 0, Math.max(0, slotCount - 1));

      const fallback = RECAP_CARDS[cardNumber - 1] || {};
      const isLastRecap = cardNumber >= RECAP_CARDS.length;
      const restoredCard = {
        id: entry.cardId || fallback.id || `recap-${cardNumber}`,
        stepLabel: snap?.stepLabel || fallback.stepLabel || `Lá ${cardNumber} / ${totalRecap}`,
        title: snap?.title || fallback.title || "Recap 2026",
        subtitle: snap ? (snap.subtitle || "") : (fallback.subtitle || ""),
        body: snap?.body || fallback.body || "",
        actionLabel:
          snap?.actionLabel ||
          fallback.actionLabel ||
          (isLastRecap ? "Hết chưa ta" : "Mở lá tiếp theo")
      };

      // Khôi phục bàn Recap đúng tới mốc lá bài này để đọc tiếp mượt mạch
      resetRecapBoardState();
      if (el.recapSlots[slotIndex]) {
        state.openedRecapSlots.add(slotIndex);
        markSlotOpened(el.recapSlots[slotIndex]);
      }
      for (let idx = 0; idx < slotCount && state.openedRecapSlots.size < cardNumber; idx += 1) {
        if (!state.openedRecapSlots.has(idx)) {
          state.openedRecapSlots.add(idx);
          markSlotOpened(el.recapSlots[idx]);
        }
      }
      state.recapStep = Math.min(cardNumber, RECAP_CARDS.length);
      updateRecapProgress(false);

      showScreenImmediate("recap");
      safeAudioPlay("recap", { fromGesture: true });

      openCardModal({
        mode: "recap",
        card: restoredCard,
        isLastRecap,
        triggerEl: el.recapSlots[slotIndex] || null
      });
      return;
    }

    if (entry.type === "draw") {
      const slotCount = el.drawSlots.length;
      const slotIndex =
        Number.isInteger(entry.slotIndex) && entry.slotIndex >= 0 && entry.slotIndex < slotCount
          ? entry.slotIndex
          : Number.isInteger(entry.cardNumber) &&
              entry.cardNumber >= 1 &&
              entry.cardNumber <= slotCount
            ? entry.cardNumber - 1
            : 0;

      const fallback =
        (entry.cardId && DRAW_CARDS.find((c) => c.id === entry.cardId)) ||
        DRAW_CARDS[slotIndex] ||
        DRAW_CARDS[0] ||
        {};
      const restoredCard = {
        id: entry.cardId || fallback.id || `draw-${slotIndex + 1}`,
        stepLabel: snap?.stepLabel || fallback.stepLabel || "Rút thăm 2027",
        title: snap?.title || fallback.title || "Thông điệp 2027",
        subtitle: snap ? (snap.subtitle || "") : (fallback.subtitle || ""),
        body: snap?.body || fallback.body || "",
        actionLabel:
          snap?.actionLabel || fallback.actionLabel || UI_TEXT.drawCloseButton || "Đóng lại"
      };

      resetDrawBoardState();

      // Đưa đúng thông điệp đã lưu về lại đúng ô để không bị lệch hay trùng
      const existingIdx = state.drawDeck.findIndex((item) => item && item.id === restoredCard.id);
      if (existingIdx !== -1 && existingIdx !== slotIndex) {
        const tmp = state.drawDeck[slotIndex];
        state.drawDeck[slotIndex] = restoredCard;
        state.drawDeck[existingIdx] = tmp;
      } else {
        state.drawDeck[slotIndex] = restoredCard;
      }

      if (el.drawSlots[slotIndex]) {
        state.openedDrawSlots.add(slotIndex);
        markSlotOpened(el.drawSlots[slotIndex]);
      }

      if (state.openedDrawSlots.size >= DRAW_MAX_PICKS) {
        el.drawSlots.forEach((btn, idx) => {
          if (!state.openedDrawSlots.has(idx)) {
            btn.disabled = true;
            btn.setAttribute("aria-disabled", "true");
          }
        });
      }

      updateDrawSubtitle();
      showScreenImmediate("draw");
      safeAudioPlay("draw", { fromGesture: true });

      openCardModal({
        mode: "draw",
        card: restoredCard,
        isLastRecap: false,
        triggerEl: el.drawSlots[slotIndex] || null
      });
    }
  }

  /* =======================================================
     QUẢN LÝ 2 BÀN BÀI & HIỆU ỨNG XÁO BÀI DÙNG CHUNG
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
    clearBoardShuffleVisuals(el.recapBoard, el.recapSlots);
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
    cancelActiveShuffle();
    state.openedDrawSlots.clear();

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
        "Mấy lá thăm dưới này tính chính xác cao lắm í. Bình bốc thử xem sao nè";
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

  // Hàm xáo bài dùng chung cho cả bàn Recap (Màn 2) và bàn Rút thăm (Màn 4)
  function shuffleBoard(boardKey, boardEl, slots) {
    if (!boardEl || !Array.isArray(slots) || slots.length === 0) return;

    cancelActiveShuffle();

    if (isReducedMotion()) {
      scheduleScrollFabUpdate();
      return;
    }

    state.isShuffling = true;
    if (boardKey === "draw") {
      setDrawControlsBusy(true);
    }

    // Gắn .is-shuffling trước khi đo để ngắt animation cardEnter và lấy đúng tọa độ nghỉ
    boardEl.classList.remove("is-ready-pulse");
    boardEl.classList.add("is-shuffling");
    void boardEl.offsetWidth;

    const boardRect = boardEl.getBoundingClientRect();
    const centerX = boardRect.left + boardRect.width / 2;
    const centerY = boardRect.top + boardRect.height / 2;

    const centers = slots.map((slotEl) => {
      const rect = slotEl.getBoundingClientRect();
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2
      };
    });

    const applyShuffleStep = (cycleIndex) => {
      const isGatherBeat = cycleIndex === 0;
      const perm = shuffleArray(centers.map((_, idx) => idx));
      const zOrder = shuffleArray(centers.map((_, idx) => idx + 2));

      slots.forEach((slotEl, idx) => {
        const origin = centers[idx];
        let dx = 0;
        let dy = 0;
        let rot = 0;
        let scale = 0.96;

        if (isGatherBeat) {
          // Nhịp đầu: gom nhẹ cả 4 lá vào giữa kiểu xấp bài trên tay
          dx = (centerX - origin.x) * 0.72 + (Math.random() - 0.5) * 14;
          dy = (centerY - origin.y) * 0.72 + (Math.random() - 0.5) * 10;
          rot = (idx % 2 === 0 ? -1 : 1) * (5 + Math.random() * 8);
          scale = 0.94;
        } else {
          // Các nhịp sau: đổi chéo vị trí thật giữa các ô + xoay nghiêng vui mắt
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

    const startOffsetMs = 20;

    for (let step = 0; step < SHUFFLE_CYCLES; step += 1) {
      scheduleShuffleTimer(() => applyShuffleStep(step), startOffsetMs + step * SHUFFLE_STEP_MS);
    }

    // Nhịp thu gọn: trả mượt cả 4 lá về đúng ô gốc
    scheduleShuffleTimer(() => {
      slots.forEach((slotEl) => {
        slotEl.classList.remove("is-shuffle-move");
      });
    }, startOffsetMs + SHUFFLE_CYCLES * SHUFFLE_STEP_MS);

    // Kết thúc xáo -> mở khóa thao tác và nhún nhẹ báo hiệu sẵn sàng chọn
    scheduleShuffleTimer(() => {
      slots.forEach(clearShuffleVars);
      boardEl.classList.remove("is-shuffling");
      boardEl.classList.add("is-ready-pulse");

      state.isShuffling = false;
      if (boardKey === "draw") {
        setDrawControlsBusy(false);
      }
      scheduleScrollFabUpdate();

      readyPulseTimer = window.setTimeout(() => {
        readyPulseTimer = null;
        boardEl.classList.remove("is-ready-pulse");
      }, 620);
    }, startOffsetMs + (SHUFFLE_CYCLES + 1) * SHUFFLE_STEP_MS);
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
    if (flipScrollTimer !== null) {
      window.clearTimeout(flipScrollTimer);
      flipScrollTimer = null;
    }

    state.activeModalMode = mode;
    state.activeCardIsLastRecap = Boolean(isLastRecap);
    state.lastFocusEl = triggerEl instanceof HTMLElement ? triggerEl : null;
    state.isCardModalOpen = true;

    if (el.cardStepLabel) el.cardStepLabel.textContent = card.stepLabel || "";
    if (el.cardTitle) el.cardTitle.textContent = card.title || "";
    if (el.cardSubtitle) el.cardSubtitle.textContent = card.subtitle || "";
    renderCardBody(el.cardBody, card.body, mode);

    if (el.cardScrollArea) {
      el.cardScrollArea.classList.toggle("is-draw-card", mode === "draw");
      el.cardScrollArea.scrollTop = 0;
    }

    if (el.btnCardAction) {
      el.btnCardAction.textContent =
        card.actionLabel || (mode === "draw" ? UI_TEXT.drawCloseButton || "Đóng lại" : "Mở lá tiếp theo");
    }

    el.cardFlipper.classList.remove("is-flipped");
    el.cardModal.classList.remove("is-closing");
    el.cardModal.classList.add("is-open");
    el.cardModal.setAttribute("aria-hidden", "false");
    el.cardModal.scrollTop = 0;
    document.body.classList.add("is-modal-open");

    // Ép reflow 1 nhịp để hiệu ứng lật chạy trọn từ mặt úp sang mặt ngửa
    void el.cardFlipper.offsetWidth;

    const flipDelay = isReducedMotion() ? 20 : FLIP_START_DELAY_MS;
    flipTimer = window.setTimeout(() => {
      flipTimer = null;
      if (state.isCardModalOpen && el.cardFlipper) {
        el.cardFlipper.classList.add("is-flipped");
      }
      scheduleScrollFabUpdate();
    }, flipDelay);

    flipScrollTimer = window.setTimeout(() => {
      flipScrollTimer = null;
      scheduleScrollFabUpdate();
    }, flipDelay + CARD_FLIP_MS + 40);

    if (el.btnCardAction) {
      el.btnCardAction.focus({ preventScroll: true });
    }
  }

  function handleCardActionClick() {
    if (!state.isCardModalOpen) return;

    if (state.activeModalMode === "recap" && state.activeCardIsLastRecap) {
      safeAudioPlay("draw", { fromGesture: true });
      closeCardModal({ goToBridge: true });
      return;
    }

    closeCardModal();
  }

  function handleCardBackdropClick() {
    if (!state.isCardModalOpen) return;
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
    if (flipScrollTimer !== null) {
      window.clearTimeout(flipScrollTimer);
      flipScrollTimer = null;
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

      if (el.cardFlipper) {
        el.cardFlipper.classList.remove("is-flipped");
      }
      if (el.cardStepLabel) el.cardStepLabel.textContent = "";
      if (el.cardTitle) el.cardTitle.textContent = "";
      if (el.cardSubtitle) el.cardSubtitle.textContent = "";
      if (el.cardBody) el.cardBody.replaceChildren();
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
     NÚT CUỘN THÔNG MINH (lịch sử -> lá bài -> trang chính)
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

    if (typeof ResizeObserver === "function") {
      const resizeObserver = new ResizeObserver(scheduleScrollFabUpdate);
      if (el.appShell) resizeObserver.observe(el.appShell);
      if (el.cardScrollArea) resizeObserver.observe(el.cardScrollArea);
      if (el.historyList) resizeObserver.observe(el.historyList);
    }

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
     SAO BỤI NỀN ĐA SẮC (tập trung ở rìa để giữa màn luôn thoáng)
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
    path.setAttribute("fill", color || "currentColor");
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
      ? Math.max(12, getNumber(starCfg.countMobile, 12))
      : Math.max(24, getNumber(starCfg.countDesktop, 24));
    const colors = mergeUniqueColors(DEFAULT_STAR_COLORS, starCfg.colors);

    // Chia vùng rìa & viền ngoài để nền sinh động hơn mà không đè lên lá bài / chữ
    const edgeZones = [
      { x: [3, 21], y: [5, 34] },
      { x: [79, 96], y: [6, 36] },
      { x: [3, 19], y: [62, 93] },
      { x: [80, 96], y: [62, 93] },
      { x: [24, 74], y: [3, 14] },
      { x: [24, 74], y: [86, 96] },
      { x: [2, 13], y: [36, 62] },
      { x: [87, 97], y: [36, 62] }
    ];

    const fragment = document.createDocumentFragment();

    for (let i = 0; i < count; i += 1) {
      const zone = edgeZones[i % edgeZones.length];
      const leftPct = zone.x[0] + Math.random() * (zone.x[1] - zone.x[0]);
      const topPct = zone.y[0] + Math.random() * (zone.y[1] - zone.y[0]);
      const color = colors[i % colors.length];
      const isSparkle = i % 3 !== 0;
      const size = isSparkle
        ? 13 + Math.round(Math.random() * 13)
        : 6 + Math.round(Math.random() * 6);

      const star = document.createElement("span");
      star.className = "bg-star";
      star.style.left = `${leftPct.toFixed(1)}%`;
      star.style.top = `${topPct.toFixed(1)}%`;
      star.style.setProperty("--star-dur", `${(6.5 + Math.random() * 5.5).toFixed(1)}s`);
      star.style.setProperty("--star-twinkle", `${(2.8 + Math.random() * 3.2).toFixed(1)}s`);
      star.style.setProperty("--star-delay", `${(-Math.random() * 6).toFixed(1)}s`);
      star.style.setProperty("--star-drift-x", `${((Math.random() - 0.5) * 22).toFixed(1)}px`);
      star.style.setProperty("--star-drift-y", `${(-10 - Math.random() * 18).toFixed(1)}px`);
      star.style.setProperty(
        "--star-rot",
        `${((Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 18)).toFixed(0)}deg`
      );
      star.style.setProperty("--star-min-op", (0.3 + Math.random() * 0.16).toFixed(2));
      star.style.setProperty("--star-max-op", (0.76 + Math.random() * 0.2).toFixed(2));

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
     HIỆU ỨNG DI CHUYỂN CHUỘT (100% NGÔI SAO PASTEL)
     Tự tạo DOM nếu index.html chưa có sẵn; tắt trên màn cảm ứng
     ======================================================= */

  function ensureCursorElements() {
    if (!cursorState.glowEl) {
      let glow = document.querySelector(".cursor-glow");
      if (!glow) {
        glow = document.createElement("div");
        glow.className = "cursor-glow";
        glow.setAttribute("aria-hidden", "true");
        document.body.appendChild(glow);
      }
      cursorState.glowEl = glow;
    }

    if (!cursorState.trailLayerEl) {
      let layer = document.querySelector(".cursor-trail-layer");
      if (!layer) {
        layer = document.createElement("div");
        layer.className = "cursor-trail-layer";
        layer.setAttribute("aria-hidden", "true");
        document.body.appendChild(layer);
      }
      cursorState.trailLayerEl = layer;
    }
  }

  function getCursorConfig() {
    const cfg = DATA.cursor || {};
    return {
      enabled: cfg.enabled !== false,
      maxParticles: Math.max(6, Math.min(24, getNumber(cfg.maxParticles, 18))),
      colors: mergeUniqueColors(cfg.colors, DEFAULT_CURSOR_COLORS)
    };
  }

  function spawnCursorParticle(x, y, isBurst = false) {
    if (!cursorState.enabled || !cursorState.trailLayerEl) return;

    const cfg = getCursorConfig();
    while (
      cursorState.trailLayerEl.childElementCount >= cfg.maxParticles &&
      cursorState.trailLayerEl.firstElementChild
    ) {
      cursorState.trailLayerEl.firstElementChild.remove();
      cursorState.activeParticles = Math.max(0, cursorState.activeParticles - 1);
    }

    // 100% ngôi sao 4 cánh pastel (không còn chấm tròn)
    const size = isBurst
      ? 9.5 + Math.random() * 8.5
      : 10 + Math.random() * 9;
    const color = cfg.colors[Math.floor(Math.random() * cfg.colors.length)];
    const dur = Math.round((isBurst ? 560 : 680) + Math.random() * 240);

    let dx;
    let dy;
    if (isBurst) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 20 + Math.random() * 34;
      dx = Math.cos(angle) * dist;
      dy = Math.sin(angle) * dist - 8;
    } else {
      dx = (Math.random() - 0.5) * 32;
      dy = -16 - Math.random() * 26;
    }

    const particle = document.createElement("span");
    particle.className = "cursor-particle";
    particle.style.left = `${x.toFixed(1)}px`;
    particle.style.top = `${y.toFixed(1)}px`;
    particle.style.setProperty("--p-size", `${size.toFixed(1)}px`);
    particle.style.setProperty("--p-color", color);
    particle.style.setProperty("--p-dur", `${dur}ms`);
    particle.style.setProperty("--p-dx", `${dx.toFixed(1)}px`);
    particle.style.setProperty("--p-dy", `${dy.toFixed(1)}px`);
    particle.style.setProperty(
      "--p-rot",
      `${((Math.random() > 0.5 ? 1 : -1) * (55 + Math.random() * 65)).toFixed(0)}deg`
    );

    particle.appendChild(createFourPointStarSvg(Math.round(size), "currentColor"));

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      particle.remove();
      cursorState.activeParticles = Math.max(0, cursorState.activeParticles - 1);
    };

    particle.addEventListener("animationend", cleanup, { once: true });
    window.setTimeout(cleanup, dur + 120);

    cursorState.trailLayerEl.appendChild(particle);
    cursorState.activeParticles += 1;
  }

  function stepCursorGlow(timestamp) {
    if (!cursorState.enabled || !cursorState.glowEl) {
      cursorState.rafId = null;
      return;
    }

    if (!cursorState.lastFrameTime) {
      cursorState.lastFrameTime = timestamp;
    }
    const dt = Math.min(0.05, Math.max(0.001, (timestamp - cursorState.lastFrameTime) / 1000));
    cursorState.lastFrameTime = timestamp;

    // Lerp phụ thuộc thời gian để mượt đồng nhất trên cả màn 60Hz lẫn 120Hz
    const alpha = 1 - Math.exp(-10 * dt);
    cursorState.currentX += (cursorState.targetX - cursorState.currentX) * alpha;
    cursorState.currentY += (cursorState.targetY - cursorState.currentY) * alpha;

    cursorState.glowEl.style.transform =
      `translate3d(${cursorState.currentX.toFixed(1)}px, ${cursorState.currentY.toFixed(1)}px, 0)`;

    const dist = Math.hypot(
      cursorState.targetX - cursorState.currentX,
      cursorState.targetY - cursorState.currentY
    );

    if (dist > 0.35) {
      cursorState.rafId = window.requestAnimationFrame(stepCursorGlow);
    } else {
      cursorState.currentX = cursorState.targetX;
      cursorState.currentY = cursorState.targetY;
      cursorState.glowEl.style.transform =
        `translate3d(${cursorState.currentX.toFixed(1)}px, ${cursorState.currentY.toFixed(1)}px, 0)`;
      cursorState.lastFrameTime = 0;
      cursorState.rafId = null;
    }
  }

  function handlePointerMove(event) {
    if (!cursorState.enabled) return;
    if (event.pointerType && event.pointerType !== "mouse") return;

    const x = event.clientX;
    const y = event.clientY;
    cursorState.targetX = x;
    cursorState.targetY = y;

    if (!cursorState.isVisible && cursorState.glowEl) {
      cursorState.isVisible = true;
      cursorState.currentX = x;
      cursorState.currentY = y;
      cursorState.glowEl.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      cursorState.glowEl.classList.add("is-active");
    }

    if (cursorState.rafId === null) {
      cursorState.lastFrameTime = 0;
      cursorState.rafId = window.requestAnimationFrame(stepCursorGlow);
    }

    const now = performance.now();
    const movedDist = Math.hypot(x - cursorState.lastSpawnX, y - cursorState.lastSpawnY);
    if (movedDist >= 22 && now - cursorState.lastSpawnTime >= 36) {
      cursorState.lastSpawnX = x;
      cursorState.lastSpawnY = y;
      cursorState.lastSpawnTime = now;
      spawnCursorParticle(x, y, false);
    }
  }

  function handlePointerDown(event) {
    if (!cursorState.enabled) return;
    if (event.pointerType && event.pointerType !== "mouse") return;

    for (let i = 0; i < 5; i += 1) {
      spawnCursorParticle(event.clientX, event.clientY, true);
    }
  }

  function hideCursorGlow() {
    cursorState.isVisible = false;
    if (cursorState.glowEl) {
      cursorState.glowEl.classList.remove("is-active");
    }
  }

  function syncCursorEnabled() {
    const cfg = getCursorConfig();
    const shouldEnable = cfg.enabled && hasFinePointer() && !isReducedMotion();
    cursorState.enabled = shouldEnable;

    if (!shouldEnable) {
      hideCursorGlow();
      if (cursorState.rafId !== null) {
        window.cancelAnimationFrame(cursorState.rafId);
        cursorState.rafId = null;
      }
      if (cursorState.trailLayerEl) {
        cursorState.trailLayerEl.replaceChildren();
        cursorState.activeParticles = 0;
      }
      return;
    }

    ensureCursorElements();
    if (!cursorState.bound) {
      cursorState.bound = true;
      document.addEventListener("pointermove", handlePointerMove, { passive: true });
      document.addEventListener("pointerdown", handlePointerDown, { passive: true });
      document.addEventListener("mouseleave", hideCursorGlow, { passive: true });
      window.addEventListener("blur", hideCursorGlow, { passive: true });
    }
  }

  function initCursorEffect() {
    syncCursorEnabled();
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
