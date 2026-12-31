/* =========================================================
   HISTORY.JS — Lưu toàn bộ lịch sử & nội dung mở lá bài
   - Chỉ lưu thao tác mở lá bài (recap & draw), bỏ qua thao tác khác
   - Tách rõ 3 tab: Tất cả | Recap | Bốc thăm (Lịch sử bốc thăm)
   - Hiển thị theo đúng dạng:
     • Mở lá bài số 1: Recap 2026
     • Rút thăm may mắn: Lá bài số 3 (+ nhãn thông điệp đã trúng)
   - Lưu đầy đủ bản chụp nội dung (snapshot) của từng lần mở,
     tải lại hoặc mở lại web vẫn giữ nguyên toàn bộ các lần truy cập
   - Cho phép: xóa lẻ từng mục, tích chọn nhiều mục để xóa,
     hoặc xóa tất cả / xóa riêng từng tab
   - Nhấn vào một dòng sẽ quay lại đúng màn / đúng nội dung lá đó
   - Tự chèn CSS nhẹ cho tab, nhãn thông điệp & chế độ chọn xóa
     (đồng bộ bảng màu pastel)
   ========================================================= */

(() => {
  "use strict";

  const data = window.APP_DATA || {};
  const meta = data.meta || {};
  const timing = data.timing || {};

  const STORAGE_KEY = meta.storageKey || "meinschatz_2027_history_v1";
  const SCHEMA_VERSION = 2;
  const MODAL_CLOSE_MS =
    typeof timing.modalCloseMs === "number" ? timing.modalCloseMs : 220;

  // Chỉ lưu việc mở lá bài (Recap & Rút thăm), bỏ toàn bộ thao tác khác
  const ALLOWED_TYPES = new Set(["recap", "draw"]);
  const VALID_TABS = new Set(["all", "recap", "draw"]);
  const DEDUPE_WINDOW_MS = 800;

  const TAB_ORDER = [
    { key: "all", label: "Tất cả" },
    { key: "recap", label: "Recap" },
    { key: "draw", label: "Bốc thăm" }
  ];

  const TEXT = {
    titles: {
      all: "Lịch sử mở bài",
      recap: "Lịch sử Recap",
      draw: "Lịch sử bốc thăm"
    },
    empty: {
      all: "Chưa có lá bài nào được mở trong lịch sử nè.",
      recap: "Chưa có lá Recap nào được mở nè.",
      draw: "Chưa có lượt bốc thăm 2027 nào nè."
    },
    hintNormal: {
      all: "Chạm vào một lá để xem lại đúng nội dung của lần đó.",
      recap: "Chạm vào một lá Recap để xem lại đúng nội dung của lần đó.",
      draw: "Chạm vào một lượt để xem lại đúng thông điệp đã bốc."
    },
    hintSelect: "Tích chọn các mục bạn muốn xóa nha.",
    btnSelectMode: "Chọn xóa",
    btnCancelSelect: "Hủy",
    btnSelectAll: "Chọn tất cả",
    btnUnselectAll: "Bỏ chọn",
    btnClearTab: {
      all: "Xóa tất cả",
      recap: "Xóa hết Recap",
      draw: "Xóa hết bốc thăm"
    },
    btnDeleteOneLabel: "Xóa mục lịch sử này",
    confirmDeleteOne: "Xóa mục lịch sử này nha?",
    confirmDeleteSelected: (count) => `Xóa ${count} mục lịch sử đã chọn nha?`,
    confirmClearAll: "Xóa tất cả lịch sử đã lưu trên máy này nha?",
    confirmClearRecap: (count) => `Xóa tất cả ${count} lá Recap trong lịch sử nha?`,
    confirmClearDraw: (count) => `Xóa tất cả ${count} lượt bốc thăm trong lịch sử nha?`
  };

  // Trạng thái nội bộ
  let storageRef = null;
  let entries = [];
  let visitCounter = 0;
  let currentVisitNumber = 1;
  let currentVisitId = "";
  let visitCommitted = false;

  let isInitialized = false;
  let isModalOpen = false;
  let isDirty = true;
  let activeTab = "all";
  let isSelectMode = false;
  const selectedIds = new Set();
  let expandedEntryId = null;

  let onSelectCallback = null;
  let closeTimer = null;
  let lastFocusedEl = null;

  // Cache phần tử DOM
  let btnOpen = null;
  let btnClose = null;
  let btnClearAll = null;
  let btnToggleSelect = null;
  let btnSelectAll = null;
  let btnCancelSelect = null;
  let btnDeleteSelected = null;
  let panelTitleEl = null;
  let tabsEl = null;
  let tabButtons = {};
  let hintEl = null;
  let footerEl = null;
  let modalEl = null;
  let backdropEl = null;
  let listEl = null;

  // Bộ định dạng ngày giờ tiếng Việt (tái sử dụng cho nhẹ)
  let vnDateFormatter = null;
  try {
    vnDateFormatter = new Intl.DateTimeFormat("vi-VN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hourCycle: "h23"
    });
  } catch (_) {
    vnDateFormatter = null;
  }

  /* =======================================================
     CHÈN CSS BỔ TRỢ NHẸ CHO TAB, NHÃN THÔNG ĐIỆP & CHỌN XÓA
     (Tự đồng bộ biến màu pastel của style.css)
     ======================================================= */

  function injectEnhancedStyles() {
    if (document.getElementById("history-enhanced-styles")) return;

    const style = document.createElement("style");
    style.id = "history-enhanced-styles";
    style.textContent = `
      .history-tabs {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 6px;
        margin: 12px 0 0;
        padding: 4px;
        border-radius: 999px;
        background-color: rgba(255, 238, 244, 0.92);
        border: 1px solid var(--pink-border, #f3cddb);
      }

      .history-tab {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        min-height: 32px;
        padding: 5px 8px;
        border-radius: 999px;
        font-family: var(--font-display, "Quicksand", sans-serif);
        font-size: 0.81rem;
        font-weight: 700;
        color: var(--text-muted, #846572);
        white-space: nowrap;
        transition:
          background-color 0.2s ease,
          color 0.2s ease,
          box-shadow 0.2s ease;
      }

      .history-tab:hover:not(.is-active) {
        color: var(--pink-deep, #cf5e85);
        background-color: rgba(255, 255, 255, 0.56);
      }

      .history-tab.is-active {
        color: var(--pink-deep, #cf5e85);
        background-color: #ffffff;
        box-shadow: 0 4px 12px rgba(212, 114, 148, 0.18);
      }

      .history-tab-count {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 19px;
        height: 18px;
        padding: 0 5px;
        border-radius: 999px;
        font-size: 0.7rem;
        font-weight: 700;
        color: var(--text-muted, #846572);
        background-color: rgba(243, 205, 219, 0.55);
      }

      .history-tab.is-active .history-tab-count {
        color: #ffffff;
        background: var(--grad-btn, linear-gradient(135deg, #ee8cab 0%, #de7197 100%));
      }

      .history-hint {
        margin: 10px 0 0;
        font-size: 0.81rem;
        line-height: 1.45;
        color: var(--text-muted, #846572);
      }

      .history-visit-divider {
        display: flex;
        align-items: center;
        gap: 10px;
        margin: 6px 0 2px;
        padding: 2px 2px 0;
        font-family: var(--font-display, "Quicksand", sans-serif);
        font-size: 0.78rem;
        font-weight: 700;
        color: var(--pink-deep, #cf5e85);
        letter-spacing: 0.01em;
      }

      .history-visit-divider:first-child {
        margin-top: 0;
      }

      .history-visit-divider::after {
        content: "";
        flex: 1 1 auto;
        height: 1px;
        background: linear-gradient(90deg, rgba(235, 175, 197, 0.75), transparent);
      }

      .history-item.history-item-row {
        padding: 0;
        display: flex;
        align-items: stretch;
        gap: 8px;
      }

      .history-item.history-item-row .history-item-btn {
        flex: 1 1 auto;
        min-width: 0;
        padding: 11px 13px;
        border-radius: 16px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        text-align: left;
        background: linear-gradient(135deg, #fff9fb 0%, #fff4f8 100%);
        border: 1px solid var(--pink-border, #f3cddb);
        box-shadow: 0 2px 8px rgba(212, 114, 148, 0.08);
        transition:
          transform 0.2s ease,
          border-color 0.2s ease,
          background 0.2s ease,
          box-shadow 0.2s ease;
      }

      .history-item.history-item-row.is-selected .history-item-btn {
        background: linear-gradient(135deg, #fff0f6 0%, #ffe6f0 100%);
        border-color: var(--pink-primary, #e07a9c);
        box-shadow: 0 4px 12px rgba(212, 114, 148, 0.16);
      }

      .history-item-main {
        flex: 1 1 auto;
        min-width: 0;
      }

      .history-item-badge {
        display: inline-block;
        max-width: 100%;
        margin-top: 4px;
        padding: 2px 9px;
        border-radius: 999px;
        font-family: var(--font-display, "Quicksand", sans-serif);
        font-size: 0.74rem;
        font-weight: 700;
        line-height: 1.4;
        color: var(--pink-deep, #cf5e85);
        background-color: #ffeef5;
        border: 1px solid rgba(235, 175, 197, 0.85);
        word-break: break-word;
      }

      .history-item-preview {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        margin-top: 5px;
        font-size: 0.79rem;
        line-height: 1.48;
        color: var(--text-main, #4f343f);
        opacity: 0.86;
        white-space: normal;
        word-break: break-word;
      }

      .history-item-preview.is-expanded {
        display: block;
        -webkit-line-clamp: unset;
        overflow: visible;
        white-space: pre-line;
        padding-top: 6px;
        border-top: 1px dashed rgba(235, 175, 197, 0.7);
      }

      .history-item-subtitle {
        display: block;
        margin-top: 3px;
        font-family: var(--font-display, "Quicksand", sans-serif);
        font-size: 0.8rem;
        font-weight: 600;
        color: #9b5970;
      }

      .history-item-check {
        flex: 0 0 auto;
        width: 21px;
        height: 21px;
        border-radius: 7px;
        border: 1.8px solid var(--pink-border-strong, #ebafc5);
        background-color: #ffffff;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.18s ease, border-color 0.18s ease;
      }

      .history-item-check::after {
        content: "";
        width: 6px;
        height: 10px;
        border-right: 2.2px solid #ffffff;
        border-bottom: 2.2px solid #ffffff;
        transform: rotate(42deg) scale(0);
        margin-top: -2px;
        transition: transform 0.16s ease;
      }

      .history-item.is-selected .history-item-check {
        background-color: var(--pink-primary, #e07a9c);
        border-color: var(--pink-deep, #cf5e85);
      }

      .history-item.is-selected .history-item-check::after {
        transform: rotate(42deg) scale(1);
      }

      .history-item-delete {
        flex: 0 0 auto;
        align-self: center;
        width: 34px;
        height: 34px;
        border-radius: 12px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--text-muted, #846572);
        background-color: #fff6f9;
        border: 1px solid var(--pink-border, #f3cddb);
        transition:
          background-color 0.2s ease,
          border-color 0.2s ease,
          color 0.2s ease,
          transform 0.18s ease;
      }

      .history-item-delete:hover {
        background-color: #ffe3ee;
        border-color: var(--pink-primary, #e07a9c);
        color: var(--pink-deep, #cf5e85);
        transform: translateY(-1px);
      }

      .history-item-delete:active {
        transform: scale(0.94);
      }

      .history-footer {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }

      .history-footer-group {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
      }

      .history-footer-btn {
        padding: 7px 13px;
        border-radius: 999px;
        font-family: var(--font-display, "Quicksand", sans-serif);
        font-size: 0.86rem;
        font-weight: 700;
        color: var(--text-muted, #846572);
        background-color: transparent;
        transition: color 0.2s ease, background-color 0.2s ease, opacity 0.2s ease;
      }

      .history-footer-btn:hover:not(:disabled) {
        color: var(--pink-deep, #cf5e85);
        background-color: rgba(255, 225, 235, 0.55);
      }

      .history-footer-btn.is-danger {
        color: #ffffff;
        background: linear-gradient(135deg, #ee8cab 0%, #de7197 100%);
        box-shadow: 0 4px 12px rgba(222, 113, 151, 0.26);
      }

      .history-footer-btn.is-danger:hover:not(:disabled) {
        background: linear-gradient(135deg, #e77ca0 0%, #cf5f88 100%);
        color: #ffffff;
      }

      .history-footer-btn:disabled {
        opacity: 0.45;
        cursor: default;
      }

      @media (max-width: 380px) {
        .history-tab {
          font-size: 0.76rem;
          padding: 5px 4px;
          gap: 3px;
        }
        .history-tab-count {
          min-width: 16px;
          height: 16px;
          font-size: 0.65rem;
          padding: 0 4px;
        }
        .history-item.history-item-row {
          gap: 6px;
        }
        .history-item-delete {
          width: 30px;
          height: 30px;
          border-radius: 10px;
        }
        .history-footer-btn {
          font-size: 0.81rem;
          padding: 6px 10px;
        }
      }
    `;
    document.head.appendChild(style);
  }

  /* =======================================================
     KIỂM TRA & ĐỌC / GHI LOCALSTORAGE AN TOÀN
     ======================================================= */

  function detectLocalStorage() {
    try {
      const storage = window.localStorage;
      const probeKey = "__meinschatz_probe__";
      storage.setItem(probeKey, "1");
      storage.removeItem(probeKey);
      return storage;
    } catch (err) {
      try {
        const storage = window.localStorage;
        if (
          err &&
          (err.name === "QuotaExceededError" ||
            err.name === "NS_ERROR_DOM_QUOTA_REACHED") &&
          storage &&
          storage.length !== 0
        ) {
          return storage;
        }
      } catch (_) {}
      return null;
    }
  }

  function isQuotaError(err) {
    return (
      Boolean(err) &&
      (err.name === "QuotaExceededError" ||
        err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
        err.code === 22)
    );
  }

  function generateId(prefix = "h") {
    return `${prefix}_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
  }

  function cloneSnapshot(raw) {
    if (!raw || typeof raw !== "object") return null;
    const stepLabel = typeof raw.stepLabel === "string" ? raw.stepLabel.trim() : "";
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    const subtitle = typeof raw.subtitle === "string" ? raw.subtitle.trim() : "";
    const body = typeof raw.body === "string" ? raw.body.trim() : "";
    const actionLabel =
      typeof raw.actionLabel === "string" ? raw.actionLabel.trim() : "";

    if (!title && !subtitle && !body) return null;
    return { stepLabel, title, subtitle, body, actionLabel };
  }

  function cloneEntry(entry) {
    return {
      ...entry,
      snapshot: entry.snapshot ? { ...entry.snapshot } : null
    };
  }

  function parsePositiveInt(text, regex) {
    if (typeof text !== "string") return null;
    const match = text.match(regex);
    if (!match) return null;
    const parsed = Number.parseInt(match[1], 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }

  function formatEntryTitle(type, cardNumber, slotIndex, snapshot, fallbackTitle) {
    if (type === "recap") {
      const cardTitle = snapshot?.title || "";
      if (Number.isInteger(cardNumber) && cardNumber > 0) {
        return cardTitle
          ? `Mở lá bài số ${cardNumber}: ${cardTitle}`
          : `Mở lá bài số ${cardNumber}`;
      }
      return fallbackTitle || (cardTitle ? `Mở lá bài: ${cardTitle}` : "Mở lá bài Recap");
    }

    if (type === "draw") {
      const drawNumber = Number.isInteger(slotIndex)
        ? slotIndex + 1
        : Number.isInteger(cardNumber)
          ? cardNumber
          : null;
      if (drawNumber !== null) {
        return `Rút thăm may mắn: Lá bài số ${drawNumber}`;
      }
      return fallbackTitle || "Rút thăm may mắn";
    }

    return fallbackTitle || "";
  }

  function findDrawCard(cardId, rawTitle, bodyText) {
    if (!Array.isArray(data.drawCards)) return null;
    if (cardId) {
      const byId = data.drawCards.find((card) => card.id === cardId);
      if (byId) return byId;
    }
    if (typeof rawTitle === "string" && rawTitle.trim()) {
      const byLabel = data.drawCards.find((card) => card.historyLabel === rawTitle.trim());
      if (byLabel) return byLabel;
    }
    if (typeof bodyText === "string" && bodyText.trim()) {
      const cleanBody = bodyText.trim();
      const byBody = data.drawCards.find(
        (card) => typeof card.body === "string" && card.body.trim() === cleanBody
      );
      if (byBody) return byBody;
    }
    return null;
  }

  function findFallbackSnapshot(type, cardNumber, rawTitle, cardId) {
    if (type === "recap" && Array.isArray(data.recapCards)) {
      if (cardId) {
        const byId = data.recapCards.find((card) => card.id === cardId);
        if (byId) return cloneSnapshot(byId);
      }
      if (Number.isInteger(cardNumber)) {
        return cloneSnapshot(data.recapCards[cardNumber - 1]);
      }
    }
    if (type === "draw") {
      const matched = findDrawCard(cardId, rawTitle, "");
      if (matched) return cloneSnapshot(matched);
    }
    return null;
  }

  function normalizeEntry(raw) {
    if (!raw || typeof raw !== "object") return null;

    const type = typeof raw.type === "string" ? raw.type.trim() : "";
    if (!ALLOWED_TYPES.has(type)) return null;

    const rawTitle = typeof raw.title === "string" ? raw.title.trim() : "";
    const rawDetail = typeof raw.detail === "string" ? raw.detail.trim() : "";
    const timestamp =
      typeof raw.timestamp === "number" && Number.isFinite(raw.timestamp)
        ? raw.timestamp
        : Date.now();
    const cardId = typeof raw.cardId === "string" ? raw.cardId.trim() : "";

    let slotIndex =
      typeof raw.slotIndex === "number" && Number.isInteger(raw.slotIndex) && raw.slotIndex >= 0
        ? raw.slotIndex
        : null;
    if (slotIndex === null) {
      const slotFromDetail = parsePositiveInt(rawDetail, /vị trí\s*(?:số\s*)?(\d+)/i);
      if (slotFromDetail !== null) {
        slotIndex = slotFromDetail - 1;
      }
    }

    let cardNumber =
      typeof raw.cardNumber === "number" &&
      Number.isInteger(raw.cardNumber) &&
      raw.cardNumber >= 1
        ? raw.cardNumber
        : null;
    if (cardNumber === null && type === "recap") {
      cardNumber =
        parsePositiveInt(rawTitle, /lá\s*(?:bài\s*số\s*|Recap\s*)?(\d+)/i) || null;
    } else if (cardNumber === null && type === "draw" && slotIndex !== null) {
      cardNumber = slotIndex + 1;
    }

    const snapshot =
      cloneSnapshot(raw.snapshot) ||
      findFallbackSnapshot(type, cardNumber, rawTitle, cardId);
    const title = formatEntryTitle(type, cardNumber, slotIndex, snapshot, rawTitle);
    if (!title) return null;

    // Nếu là lượt bốc thăm cũ chưa có detail -> tự lấy historyLabel từ data.js cho dễ nhìn
    let detail = rawDetail;
    if (type === "draw" && !detail) {
      const matchedDraw = findDrawCard(cardId, rawTitle, snapshot?.body || "");
      if (matchedDraw && typeof matchedDraw.historyLabel === "string") {
        detail = matchedDraw.historyLabel.trim();
      }
    }

    const visitNumber =
      typeof raw.visitNumber === "number" &&
      Number.isInteger(raw.visitNumber) &&
      raw.visitNumber >= 1
        ? raw.visitNumber
        : 1;
    const visitId =
      typeof raw.visitId === "string" && raw.visitId.trim()
        ? raw.visitId.trim()
        : `legacy_v${visitNumber}`;
    const id =
      typeof raw.id === "string" && raw.id.trim()
        ? raw.id.trim()
        : `legacy_${timestamp.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const screen =
      raw.screen === "recap" || raw.screen === "draw" ? raw.screen : type;

    return {
      id,
      type,
      screen,
      cardId,
      cardNumber,
      slotIndex,
      title,
      detail,
      timestamp,
      visitId,
      visitNumber,
      snapshot
    };
  }

  function sortNewestFirst(list) {
    return list.slice().sort((a, b) => b.timestamp - a.timestamp);
  }

  function readStore() {
    if (!storageRef) {
      return { visitCounter: 0, entries: [] };
    }

    try {
      const rawText = storageRef.getItem(STORAGE_KEY);
      if (!rawText) {
        return { visitCounter: 0, entries: [] };
      }

      const parsed = JSON.parse(rawText);

      // Hỗ trợ tự chuyển đổi từ dữ liệu mảng cũ (phiên bản v1)
      if (Array.isArray(parsed)) {
        const migrated = sortNewestFirst(
          parsed.map(normalizeEntry).filter(Boolean)
        );
        return {
          visitCounter: migrated.length > 0 ? 1 : 0,
          entries: migrated
        };
      }

      if (parsed && typeof parsed === "object" && Array.isArray(parsed.entries)) {
        const list = sortNewestFirst(
          parsed.entries.map(normalizeEntry).filter(Boolean)
        );
        const maxEntryVisit = list.reduce(
          (max, item) => Math.max(max, item.visitNumber || 1),
          0
        );
        const savedCounter =
          typeof parsed.visitCounter === "number" &&
          Number.isInteger(parsed.visitCounter) &&
          parsed.visitCounter >= 0
            ? parsed.visitCounter
            : 0;
        return {
          visitCounter: Math.max(savedCounter, maxEntryVisit),
          entries: list
        };
      }
    } catch (_) {}

    return { visitCounter: 0, entries: [] };
  }

  function writeStore() {
    if (!storageRef) return;

    const makePayload = (list) =>
      JSON.stringify({
        version: SCHEMA_VERSION,
        visitCounter,
        entries: list
      });

    try {
      storageRef.setItem(STORAGE_KEY, makePayload(entries));
    } catch (err) {
      // Nếu đầy bộ nhớ trình duyệt (hiếm khi xảy ra với chữ), giữ lại phần mới nhất còn vừa
      if (isQuotaError(err) && entries.length > 1) {
        let trimmed = entries.slice();
        while (trimmed.length > 1) {
          trimmed = trimmed.slice(0, Math.max(1, Math.floor(trimmed.length * 0.75)));
          try {
            storageRef.setItem(STORAGE_KEY, makePayload(trimmed));
            entries = trimmed;
            return;
          } catch (_) {}
        }
      }
      storageRef = null;
    }
  }

  /* =======================================================
     ĐỊNH DẠNG THỜI GIAN GỌN & ĐỒNG NHẤT
     ======================================================= */

  function pad2(num) {
    return String(num).padStart(2, "0");
  }

  function getDateParts(ms) {
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return null;

    if (vnDateFormatter && typeof vnDateFormatter.formatToParts === "function") {
      try {
        const parts = {};
        vnDateFormatter.formatToParts(date).forEach((part) => {
          if (part.type !== "literal") parts[part.type] = part.value;
        });
        const hour = parts.hour === "24" ? "00" : parts.hour;
        if (hour && parts.minute && parts.second && parts.day && parts.month && parts.year) {
          return {
            time: `${hour}:${parts.minute}:${parts.second}`,
            date: `${parts.day}/${parts.month}/${parts.year}`
          };
        }
      } catch (_) {}
    }

    return {
      time: `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`,
      date: `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`
    };
  }

  function formatFullTimestamp(ms) {
    const p = getDateParts(ms);
    return p ? `${p.time} · ${p.date}` : "";
  }

  /* =======================================================
     LỌC DANH SÁCH & ĐẾM SỐ LƯỢNG THEO TỪNG TAB
     ======================================================= */

  function getCounts() {
    let recap = 0;
    let draw = 0;
    for (let i = 0; i < entries.length; i += 1) {
      if (entries[i].type === "recap") recap += 1;
      else if (entries[i].type === "draw") draw += 1;
    }
    return {
      all: entries.length,
      recap,
      draw
    };
  }

  function getVisibleEntries() {
    if (activeTab === "all") return entries;
    return entries.filter((item) => item.type === activeTab);
  }

  function setTab(tabKey) {
    const nextTab = VALID_TABS.has(tabKey) ? tabKey : "all";
    if (activeTab === nextTab) return;

    activeTab = nextTab;
    isSelectMode = false;
    selectedIds.clear();
    expandedEntryId = null;
    isDirty = true;

    if (listEl) {
      listEl.scrollTop = 0;
    }
    render(true);
  }

  /* =======================================================
     KHỞI TẠO GIAO DIỆN & SỰ KIỆN MODAL LỊCH SỬ
     ======================================================= */

  function setupDynamicControls() {
    if (!modalEl) return;

    const panel = modalEl.querySelector(".history-panel");
    const header = modalEl.querySelector(".history-header");
    panelTitleEl = document.getElementById("history-modal-title");

    // Thanh 3 tab: Tất cả | Recap | Bốc thăm
    tabsEl = modalEl.querySelector(".history-tabs");
    if (!tabsEl && panel && header) {
      tabsEl = document.createElement("div");
      tabsEl.className = "history-tabs";
      tabsEl.setAttribute("role", "tablist");
      tabsEl.setAttribute("aria-label", "Lọc loại lịch sử");

      tabButtons = {};
      TAB_ORDER.forEach(({ key, label }) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "history-tab";
        btn.dataset.historyTab = key;
        btn.setAttribute("role", "tab");
        btn.setAttribute("aria-selected", key === activeTab ? "true" : "false");

        const labelSpan = document.createElement("span");
        labelSpan.textContent = label;

        const countSpan = document.createElement("span");
        countSpan.className = "history-tab-count";
        countSpan.textContent = "0";

        btn.append(labelSpan, countSpan);
        btn.addEventListener("click", () => setTab(key));

        tabsEl.appendChild(btn);
        tabButtons[key] = { btn, countSpan };
      });

      header.insertAdjacentElement("afterend", tabsEl);
    }

    // Gợi ý ngắn dưới thanh tab
    hintEl = modalEl.querySelector(".history-hint");
    if (!hintEl && panel) {
      hintEl = document.createElement("p");
      hintEl.className = "history-hint";
      hintEl.textContent = TEXT.hintNormal.all;
      const anchor = tabsEl || header;
      if (anchor) {
        anchor.insertAdjacentElement("afterend", hintEl);
      }
    }

    // Dựng thanh nút ở footer: Chọn xóa | Xóa tất cả  (chế độ chọn: Chọn tất cả | Hủy | Xóa đã chọn)
    footerEl = modalEl.querySelector(".history-footer");
    if (!footerEl) return;

    // Giữ lại nút #btn-clear-history cũ để tương thích index.html
    btnClearAll = document.getElementById("btn-clear-history");
    if (btnClearAll) {
      btnClearAll.textContent = TEXT.btnClearTab.all;
      btnClearAll.classList.add("history-footer-btn");
    }

    if (!document.getElementById("btn-history-select-mode")) {
      const leftGroup = document.createElement("div");
      leftGroup.className = "history-footer-group";

      const rightGroup = document.createElement("div");
      rightGroup.className = "history-footer-group";

      btnToggleSelect = document.createElement("button");
      btnToggleSelect.type = "button";
      btnToggleSelect.id = "btn-history-select-mode";
      btnToggleSelect.className = "history-footer-btn";
      btnToggleSelect.textContent = TEXT.btnSelectMode;

      btnSelectAll = document.createElement("button");
      btnSelectAll.type = "button";
      btnSelectAll.id = "btn-history-select-all";
      btnSelectAll.className = "history-footer-btn";
      btnSelectAll.textContent = TEXT.btnSelectAll;
      btnSelectAll.hidden = true;

      btnCancelSelect = document.createElement("button");
      btnCancelSelect.type = "button";
      btnCancelSelect.id = "btn-history-cancel-select";
      btnCancelSelect.className = "history-footer-btn";
      btnCancelSelect.textContent = TEXT.btnCancelSelect;
      btnCancelSelect.hidden = true;

      btnDeleteSelected = document.createElement("button");
      btnDeleteSelected.type = "button";
      btnDeleteSelected.id = "btn-history-delete-selected";
      btnDeleteSelected.className = "history-footer-btn is-danger";
      btnDeleteSelected.textContent = "Xóa đã chọn";
      btnDeleteSelected.hidden = true;

      leftGroup.appendChild(btnToggleSelect);
      leftGroup.appendChild(btnSelectAll);

      rightGroup.appendChild(btnCancelSelect);
      rightGroup.appendChild(btnDeleteSelected);
      if (btnClearAll) {
        rightGroup.appendChild(btnClearAll);
      }

      footerEl.replaceChildren(leftGroup, rightGroup);
    }
  }

  function createTrashSvg() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.9");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const paths = [
      ["path", { d: "M3 6h18" }],
      ["path", { d: "M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" }],
      ["path", { d: "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" }],
      ["line", { x1: "10", y1: "11", x2: "10", y2: "17" }],
      ["line", { x1: "14", y1: "11", x2: "14", y2: "17" }]
    ];

    paths.forEach(([tag, attrs]) => {
      const node = document.createElementNS(svgNS, tag);
      Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
      svg.appendChild(node);
    });

    return svg;
  }

  function init() {
    if (isInitialized) return;
    isInitialized = true;

    injectEnhancedStyles();

    storageRef = detectLocalStorage();
    const loaded = readStore();
    visitCounter = loaded.visitCounter;
    entries = loaded.entries;
    currentVisitNumber = visitCounter + 1;
    currentVisitId = generateId(`v${currentVisitNumber}`);
    visitCommitted = false;
    isDirty = true;

    btnOpen = document.getElementById("btn-history");
    btnClose = document.getElementById("btn-close-history");
    modalEl = document.getElementById("history-modal");
    backdropEl = document.getElementById("history-modal-backdrop");
    listEl = document.getElementById("history-list");

    setupDynamicControls();

    if (btnOpen) {
      btnOpen.addEventListener("click", () => open());
    }

    if (btnClose) {
      btnClose.addEventListener("click", () => close());
    }

    if (backdropEl) {
      backdropEl.addEventListener("click", () => close());
    }

    if (btnClearAll) {
      btnClearAll.addEventListener("click", () => {
        if (activeTab === "all") {
          if (entries.length === 0) return;
          if (window.confirm(TEXT.confirmClearAll)) {
            clear();
          }
          return;
        }

        const visible = getVisibleEntries();
        if (visible.length === 0) return;
        const message =
          activeTab === "draw"
            ? TEXT.confirmClearDraw(visible.length)
            : TEXT.confirmClearRecap(visible.length);
        if (window.confirm(message)) {
          removeMany(visible.map((item) => item.id));
        }
      });
    }

    if (btnToggleSelect) {
      btnToggleSelect.addEventListener("click", () => {
        if (getVisibleEntries().length === 0) return;
        setSelectMode(true);
      });
    }

    if (btnCancelSelect) {
      btnCancelSelect.addEventListener("click", () => setSelectMode(false));
    }

    if (btnSelectAll) {
      btnSelectAll.addEventListener("click", () => {
        const visible = getVisibleEntries();
        if (visible.length === 0) return;
        const allSelected = visible.every((entry) => selectedIds.has(entry.id));
        if (allSelected) {
          selectedIds.clear();
        } else {
          visible.forEach((entry) => selectedIds.add(entry.id));
        }
        isDirty = true;
        render(true);
      });
    }

    if (btnDeleteSelected) {
      btnDeleteSelected.addEventListener("click", () => {
        const count = selectedIds.size;
        if (count === 0) return;
        if (window.confirm(TEXT.confirmDeleteSelected(count))) {
          removeMany(Array.from(selectedIds));
        }
      });
    }

    // Nhấn phím Escape trên máy tính để đóng nhanh modal lịch sử
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && isModalOpen) {
        event.preventDefault();
        close();
      }
    });

    // Đồng bộ trực tiếp nếu mở web trên 2 tab cùng lúc
    window.addEventListener("storage", (event) => {
      if (event.key !== STORAGE_KEY) return;
      const synced = readStore();
      visitCounter = synced.visitCounter;
      entries = synced.entries;
      if (!visitCommitted) {
        currentVisitNumber = visitCounter + 1;
        currentVisitId = generateId(`v${currentVisitNumber}`);
      }
      // Loại bỏ ID đã bị xóa ở tab khác khỏi danh sách đang tích chọn
      const validIds = new Set(entries.map((item) => item.id));
      Array.from(selectedIds).forEach((id) => {
        if (!validIds.has(id)) selectedIds.delete(id);
      });
      if (getVisibleEntries().length === 0) {
        isSelectMode = false;
      }
      isDirty = true;
      if (isModalOpen) {
        render(true);
      }
    });

    render(true);
  }

  /* =======================================================
     GHI / ĐỌC / XÓA LỊCH SỬ (HỖ TRỢ CẢ CÁCH GỌI CŨ & MỚI)
     ======================================================= */

  function parseLogArgs(typeOrEntry, title, detail, extra) {
    if (typeOrEntry && typeof typeOrEntry === "object") {
      return { ...typeOrEntry };
    }
    return {
      ...(extra && typeof extra === "object" ? extra : {}),
      type: typeOrEntry,
      title: typeof title === "string" ? title : "",
      detail: typeof detail === "string" ? detail : ""
    };
  }

  function log(typeOrEntry, title = "", detail = "", extra = null) {
    if (!isInitialized) init();

    const payload = parseLogArgs(typeOrEntry, title, detail, extra);
    const type = typeof payload.type === "string" ? payload.type.trim() : "";

    // Chỉ lưu mở lá bài (recap / draw) — bỏ qua hoàn toàn các thao tác phụ khác
    if (!ALLOWED_TYPES.has(type)) {
      return false;
    }

    const now = Date.now();
    const visitNum = visitCommitted ? currentVisitNumber : Math.max(visitCounter + 1, 1);

    const normalized = normalizeEntry({
      ...payload,
      id: generateId(type),
      type,
      timestamp: now,
      visitId: currentVisitId,
      visitNumber: visitNum
    });

    if (!normalized) return false;

    // Chặn ghi trùng nếu vô tình bấm đúp trong tích tắc
    const latest = entries[0];
    if (
      latest &&
      latest.type === normalized.type &&
      latest.title === normalized.title &&
      latest.slotIndex === normalized.slotIndex &&
      latest.cardNumber === normalized.cardNumber &&
      (latest.snapshot?.body || "") === (normalized.snapshot?.body || "") &&
      now - latest.timestamp < DEDUPE_WINDOW_MS
    ) {
      return false;
    }

    // Chỉ tăng bộ đếm lần truy cập khi lần đó thực sự có mở lá bài
    if (!visitCommitted) {
      visitCommitted = true;
      currentVisitNumber = visitNum;
      visitCounter = Math.max(visitCounter, currentVisitNumber);
    }

    entries = sortNewestFirst([normalized, ...entries]);
    isDirty = true;
    writeStore();

    if (isModalOpen) {
      render(true);
    }

    return true;
  }

  function getAll() {
    if (!isInitialized) init();
    return entries.map(cloneEntry);
  }

  function getById(id) {
    if (!isInitialized) init();
    const found = entries.find((item) => item.id === id);
    return found ? cloneEntry(found) : null;
  }

  function remove(id) {
    if (!isInitialized) init();
    if (!id) return false;
    return removeMany([id]) > 0;
  }

  function removeMany(ids) {
    if (!isInitialized) init();
    if (!Array.isArray(ids) || ids.length === 0) return 0;

    const idSet = new Set(ids);
    const before = entries.length;
    entries = entries.filter((item) => !idSet.has(item.id));
    const removedCount = before - entries.length;

    if (removedCount === 0) return 0;

    idSet.forEach((id) => selectedIds.delete(id));
    if (expandedEntryId && idSet.has(expandedEntryId)) {
      expandedEntryId = null;
    }
    if (getVisibleEntries().length === 0) {
      isSelectMode = false;
      selectedIds.clear();
    }

    isDirty = true;
    writeStore();
    render(true);
    return removedCount;
  }

  function clear() {
    if (!isInitialized) init();

    entries = [];
    selectedIds.clear();
    expandedEntryId = null;
    isSelectMode = false;

    // Đặt lại số lần truy cập để lần mở kế tiếp tính lại từ Lần 1 gọn đẹp
    visitCounter = 0;
    currentVisitNumber = 1;
    visitCommitted = false;
    currentVisitId = generateId("v1");

    isDirty = true;

    if (storageRef) {
      try {
        storageRef.removeItem(STORAGE_KEY);
      } catch (_) {
        storageRef = null;
      }
    }

    render(true);
  }

  /* =======================================================
     CHẾ ĐỘ CHỌN XÓA & MỞ LẠI ĐÚNG LÁ BÀI ĐÃ LƯU
     ======================================================= */

  function setSelectMode(enabled) {
    const next = Boolean(enabled) && getVisibleEntries().length > 0;
    if (isSelectMode === next) return;
    isSelectMode = next;
    selectedIds.clear();
    isDirty = true;
    render(true);
  }

  function toggleSelectEntry(id) {
    if (selectedIds.has(id)) {
      selectedIds.delete(id);
    } else {
      selectedIds.add(id);
    }
    isDirty = true;
    render(true);
  }

  function handleEntryClick(entry) {
    if (isSelectMode) {
      toggleSelectEntry(entry.id);
      return;
    }

    const entryCopy = cloneEntry(entry);

    // Khi app.js đã gắn callback -> đóng lịch sử và nhảy thẳng về đúng đoạn / đúng lá bài
    if (typeof onSelectCallback === "function") {
      close({ restoreFocus: false });
      onSelectCallback(entryCopy);
      window.dispatchEvent(new CustomEvent("history:select", { detail: entryCopy }));
      return;
    }

    // Dự phòng nếu chưa gắn callback: bung ngay nội dung đã lưu để đọc
    expandedEntryId = expandedEntryId === entry.id ? null : entry.id;
    isDirty = true;
    render(true);
    window.dispatchEvent(new CustomEvent("history:select", { detail: entryCopy }));
  }

  function setOnSelect(callback) {
    onSelectCallback = typeof callback === "function" ? callback : null;
  }

  function getVisitInfo() {
    if (!isInitialized) init();
    return {
      visitId: currentVisitId,
      visitNumber: currentVisitNumber,
      committed: visitCommitted
    };
  }

  /* =======================================================
     RENDER DANH SÁCH (LỌC THEO TAB & GOM NHÓM LẦN TRUY CẬP)
     ======================================================= */

  function syncControls(visibleEntries) {
    const counts = getCounts();
    const hasVisible = visibleEntries.length > 0;
    const selectedCount = visibleEntries.filter((item) => selectedIds.has(item.id)).length;

    if (panelTitleEl) {
      panelTitleEl.textContent = TEXT.titles[activeTab] || TEXT.titles.all;
    }

    TAB_ORDER.forEach(({ key }) => {
      const tabRef = tabButtons[key];
      if (!tabRef) return;
      const isCurrent = key === activeTab;
      tabRef.btn.classList.toggle("is-active", isCurrent);
      tabRef.btn.setAttribute("aria-selected", isCurrent ? "true" : "false");
      tabRef.countSpan.textContent = String(counts[key] || 0);
    });

    if (hintEl) {
      hintEl.hidden = !hasVisible;
      hintEl.textContent = isSelectMode
        ? TEXT.hintSelect
        : TEXT.hintNormal[activeTab] || TEXT.hintNormal.all;
    }

    if (footerEl) {
      footerEl.hidden = !hasVisible;
    }

    if (btnToggleSelect) {
      btnToggleSelect.hidden = !hasVisible || isSelectMode;
    }

    if (btnClearAll) {
      btnClearAll.hidden = !hasVisible || isSelectMode;
      btnClearAll.textContent = TEXT.btnClearTab[activeTab] || TEXT.btnClearTab.all;
    }

    if (btnSelectAll) {
      btnSelectAll.hidden = !hasVisible || !isSelectMode;
      btnSelectAll.textContent =
        hasVisible && selectedCount === visibleEntries.length
          ? TEXT.btnUnselectAll
          : TEXT.btnSelectAll;
    }

    if (btnCancelSelect) {
      btnCancelSelect.hidden = !isSelectMode;
    }

    if (btnDeleteSelected) {
      btnDeleteSelected.hidden = !isSelectMode;
      btnDeleteSelected.disabled = selectedCount === 0;
      btnDeleteSelected.textContent =
        selectedCount > 0 ? `Xóa đã chọn (${selectedCount})` : "Xóa đã chọn";
    }
  }

  function render(force = false) {
    if (!listEl) return;
    if (!force && !isDirty) return;

    const visibleEntries = getVisibleEntries();
    const fragment = document.createDocumentFragment();

    if (visibleEntries.length === 0) {
      const emptyItem = document.createElement("li");
      emptyItem.className = "history-empty";
      emptyItem.textContent = TEXT.empty[activeTab] || TEXT.empty.all;
      fragment.appendChild(emptyItem);
    } else {
      let lastVisitKey = null;

      visibleEntries.forEach((entry) => {
        const visitKey = `${entry.visitNumber}_${entry.visitId}`;
        if (visitKey !== lastVisitKey) {
          lastVisitKey = visitKey;
          const dateParts = getDateParts(entry.timestamp);
          const divider = document.createElement("li");
          divider.className = "history-visit-divider";
          divider.setAttribute("role", "presentation");
          divider.textContent = dateParts
            ? `Lần truy cập ${entry.visitNumber} · ${dateParts.date}`
            : `Lần truy cập ${entry.visitNumber}`;
          fragment.appendChild(divider);
        }

        const isSelected = selectedIds.has(entry.id);
        const isExpanded = !isSelectMode && expandedEntryId === entry.id;

        const li = document.createElement("li");
        li.className = "history-item history-item-row is-clickable";
        if (isSelected) li.classList.add("is-selected");

        // Nút chính: xem lại đúng lá bài (hoặc tích chọn khi bật chế độ Chọn xóa)
        const mainBtn = document.createElement("button");
        mainBtn.type = "button";
        mainBtn.className = "history-item-btn";
        if (isSelectMode) {
          mainBtn.setAttribute("aria-pressed", isSelected ? "true" : "false");
        } else {
          mainBtn.setAttribute("title", "Nhấn để xem lại đúng lá bài này");
        }
        mainBtn.addEventListener("click", () => handleEntryClick(entry));

        const content = document.createElement("span");
        content.className = "history-item-main";

        const titleEl = document.createElement("span");
        titleEl.className = "history-item-title";
        titleEl.textContent = entry.title;
        content.appendChild(titleEl);

        if (entry.detail) {
          const badgeEl = document.createElement("span");
          badgeEl.className = "history-item-badge";
          badgeEl.textContent = entry.detail;
          content.appendChild(badgeEl);
        }

        if (entry.snapshot?.subtitle) {
          const subEl = document.createElement("span");
          subEl.className = "history-item-subtitle";
          subEl.textContent = entry.snapshot.subtitle.replace(/\s*\n\s*/g, " ");
          content.appendChild(subEl);
        }

        const metaEl = document.createElement("span");
        metaEl.className = "history-item-meta";
        const timeText = formatFullTimestamp(entry.timestamp);
        const slotNote =
          entry.type === "recap" && Number.isInteger(entry.slotIndex)
            ? `Ô số ${entry.slotIndex + 1}`
            : "";
        metaEl.textContent = slotNote ? `${timeText} · ${slotNote}` : timeText;
        content.appendChild(metaEl);

        if (entry.snapshot?.body) {
          const previewEl = document.createElement("span");
          previewEl.className = "history-item-preview";
          if (isExpanded) previewEl.classList.add("is-expanded");
          previewEl.textContent = entry.snapshot.body;
          content.appendChild(previewEl);
        }

        mainBtn.appendChild(content);

        if (isSelectMode) {
          const checkEl = document.createElement("span");
          checkEl.className = "history-item-check";
          checkEl.setAttribute("aria-hidden", "true");
          mainBtn.appendChild(checkEl);
        } else {
          const arrowEl = document.createElement("span");
          arrowEl.className = "history-item-arrow";
          arrowEl.setAttribute("aria-hidden", "true");
          arrowEl.textContent = "→";
          mainBtn.appendChild(arrowEl);
        }

        li.appendChild(mainBtn);

        // Nút thùng rác xóa lẻ từng mục (ẩn gọn khi đang ở chế độ Chọn xóa)
        if (!isSelectMode) {
          const deleteBtn = document.createElement("button");
          deleteBtn.type = "button";
          deleteBtn.className = "history-item-delete";
          deleteBtn.setAttribute("aria-label", TEXT.btnDeleteOneLabel);
          deleteBtn.setAttribute("title", "Xóa mục này");
          deleteBtn.appendChild(createTrashSvg());
          deleteBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            if (window.confirm(TEXT.confirmDeleteOne)) {
              remove(entry.id);
            }
          });
          li.appendChild(deleteBtn);
        }

        fragment.appendChild(li);
      });
    }

    listEl.replaceChildren(fragment);
    syncControls(visibleEntries);
    isDirty = false;

    window.dispatchEvent(new CustomEvent("history:rendered"));
  }

  /* =======================================================
     ĐÓNG / MỞ MODAL LỊCH SỬ
     ======================================================= */

  function open(options = {}) {
    if (!isInitialized) init();
    if (!modalEl) return;

    const safeOptions =
      options && typeof options === "object" && !(options instanceof Event)
        ? options
        : {};
    const targetTab = VALID_TABS.has(safeOptions.tab) ? safeOptions.tab : "all";

    if (isModalOpen) {
      setTab(targetTab);
      return;
    }

    if (closeTimer !== null) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }

    lastFocusedEl =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    activeTab = targetTab;
    isSelectMode = false;
    selectedIds.clear();
    expandedEntryId = null;
    isDirty = true;

    render(true);
    if (listEl) {
      listEl.scrollTop = 0;
    }

    modalEl.classList.remove("is-closing");
    modalEl.classList.add("is-open");
    modalEl.setAttribute("aria-hidden", "false");
    document.body.classList.add("is-modal-open");
    isModalOpen = true;

    if (btnClose) {
      btnClose.focus({ preventScroll: true });
    }

    window.dispatchEvent(new CustomEvent("history:rendered"));
  }

  function openTab(tabKey) {
    open({ tab: tabKey });
  }

  function close(options = {}) {
    if (!modalEl || !isModalOpen) return;

    const { restoreFocus = true } = options;

    isModalOpen = false;
    isSelectMode = false;
    selectedIds.clear();
    expandedEntryId = null;
    isDirty = true;

    modalEl.classList.add("is-closing");
    modalEl.setAttribute("aria-hidden", "true");

    if (closeTimer !== null) {
      window.clearTimeout(closeTimer);
    }

    closeTimer = window.setTimeout(() => {
      modalEl.classList.remove("is-open", "is-closing");
      closeTimer = null;

      if (!document.querySelector(".modal.is-open")) {
        document.body.classList.remove("is-modal-open");
      }

      if (
        restoreFocus &&
        lastFocusedEl &&
        document.contains(lastFocusedEl) &&
        typeof lastFocusedEl.focus === "function"
      ) {
        lastFocusedEl.focus({ preventScroll: true });
      }
      lastFocusedEl = null;

      window.dispatchEvent(new CustomEvent("history:rendered"));
    }, MODAL_CLOSE_MS);
  }

  function isOpen() {
    return isModalOpen;
  }

  window.HistoryManager = Object.freeze({
    init,
    log,
    getAll,
    getById,
    getCounts,
    remove,
    removeMany,
    clear,
    render,
    setTab,
    open,
    openTab,
    close,
    isOpen,
    setOnSelect,
    getVisitInfo
  });
})();
