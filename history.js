/* =========================================================
   HISTORY.JS — Lưu & hiển thị lịch sử các thao tác chính
   - Chỉ ghi các mốc chính (bỏ qua thao tác phụ như cuộn/nhạc)
   - Lưu trong localStorage trên máy người mở web
   - Tự fallback bộ nhớ tạm nếu bị chặn / chế độ ẩn danh
   - Dùng DocumentFragment + textContent để render mượt & an toàn
   ========================================================= */

(() => {
  "use strict";

  const data = window.APP_DATA || {};
  const meta = data.meta || {};
  const ui = data.ui || {};
  const timing = data.timing || {};

  const STORAGE_KEY = meta.storageKey || "meinschatz_2027_history_v1";
  const MAX_ITEMS =
    typeof meta.maxHistoryItems === "number" && meta.maxHistoryItems > 0
      ? meta.maxHistoryItems
      : 30;
  const MODAL_CLOSE_MS =
    typeof timing.modalCloseMs === "number" ? timing.modalCloseMs : 220;

  const EMPTY_TEXT = ui.historyEmpty || "Chưa có thao tác chính nào được lưu nè.";
  const CLEAR_CONFIRM_TEXT =
    ui.historyClearConfirm || "Xóa toàn bộ lịch sử đã lưu trên máy này nha?";

  // Chỉ chấp nhận lưu các thao tác chính của kịch bản
  const ALLOWED_TYPES = new Set([
    "start",      // Bấm "Nhấn ở đây nè"
    "recap",      // Mở lá Recap 1/4 -> 4/4
    "bridge",     // Bấm "Hết chưa ta"
    "enter_draw", // Bấm "Rút thăm"
    "draw",       // Rút trúng thông điệp 2027
    "reshuffle",  // Bấm "Xáo lại bài"
    "restart"     // Bấm "Xem lại từ đầu"
  ]);

  const DEDUPE_WINDOW_MS = 800; // Chặn ghi trùng nếu lỡ bấm đúp nhanh

  // Trạng thái nội bộ
  let storageRef = null;
  let entries = [];
  let isInitialized = false;
  let isModalOpen = false;
  let isDirty = true;
  let closeTimer = null;
  let lastFocusedEl = null;

  // Cache phần tử DOM
  let btnOpen = null;
  let btnClose = null;
  let btnClear = null;
  let modalEl = null;
  let backdropEl = null;
  let listEl = null;

  // Cache bộ định dạng ngày giờ tiếng Việt (tái sử dụng để không tạo lại mỗi lần render)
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
      } catch (_) {
        // SecurityError khi trình duyệt chặn hẳn quyền truy cập localStorage
      }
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

  function normalizeEntry(raw) {
    if (!raw || typeof raw !== "object") return null;

    const type = typeof raw.type === "string" ? raw.type : "";
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    const detail = typeof raw.detail === "string" ? raw.detail.trim() : "";
    const timestamp =
      typeof raw.timestamp === "number" && Number.isFinite(raw.timestamp)
        ? raw.timestamp
        : Date.now();

    if (!ALLOWED_TYPES.has(type) || !title) return null;

    return {
      type,
      title,
      detail,
      timestamp
    };
  }

  function readEntries() {
    if (!storageRef) return [];
    try {
      const rawText = storageRef.getItem(STORAGE_KEY);
      if (!rawText) return [];
      const parsed = JSON.parse(rawText);
      if (!Array.isArray(parsed)) return [];

      return parsed
        .map(normalizeEntry)
        .filter(Boolean)
        .slice(0, MAX_ITEMS);
    } catch (_) {
      return [];
    }
  }

  function writeEntries(nextEntries) {
    if (!storageRef) return;

    const payload = JSON.stringify(nextEntries);
    try {
      storageRef.setItem(STORAGE_KEY, payload);
    } catch (err) {
      if (isQuotaError(err) && nextEntries.length > 1) {
        // Hết dung lượng -> giảm bớt các dòng cũ nhất rồi thử lưu lại 1 lần
        const trimmed = nextEntries.slice(0, Math.max(1, Math.floor(nextEntries.length / 2)));
        try {
          storageRef.setItem(STORAGE_KEY, JSON.stringify(trimmed));
          entries = trimmed;
          return;
        } catch (_) {
          // Bỏ qua và giữ bản trong bộ nhớ tạm
        }
      }
      storageRef = null;
    }
  }

  /* =======================================================
     ĐỊNH DẠNG THỜI GIAN GỌN & ĐỒNG NHẤT TRÊN MỌI TRÌNH DUYỆT
     ======================================================= */

  function pad2(num) {
    return String(num).padStart(2, "0");
  }

  function formatTimestamp(ms) {
    const date = new Date(ms);
    if (Number.isNaN(date.getTime())) return "";

    if (vnDateFormatter && typeof vnDateFormatter.formatToParts === "function") {
      try {
        const parts = {};
        vnDateFormatter.formatToParts(date).forEach((part) => {
          if (part.type !== "literal") {
            parts[part.type] = part.value;
          }
        });
        const hour = parts.hour === "24" ? "00" : parts.hour;
        if (hour && parts.minute && parts.second && parts.day && parts.month && parts.year) {
          return `${hour}:${parts.minute}:${parts.second} · ${parts.day}/${parts.month}/${parts.year}`;
        }
      } catch (_) {
        // Fallback xuống định dạng thủ công
      }
    }

    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(
      date.getSeconds()
    )} · ${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
  }

  /* =======================================================
     KHỞI TẠO & GẮN SỰ KIỆN MODAL LỊCH SỬ
     ======================================================= */

  function init() {
    if (isInitialized) return;
    isInitialized = true;

    storageRef = detectLocalStorage();
    entries = readEntries();
    isDirty = true;

    btnOpen = document.getElementById("btn-history");
    btnClose = document.getElementById("btn-close-history");
    btnClear = document.getElementById("btn-clear-history");
    modalEl = document.getElementById("history-modal");
    backdropEl = document.getElementById("history-modal-backdrop");
    listEl = document.getElementById("history-list");

    if (btnOpen) {
      btnOpen.addEventListener("click", open);
    }

    if (btnClose) {
      btnClose.addEventListener("click", close);
    }

    if (backdropEl) {
      backdropEl.addEventListener("click", close);
    }

    if (btnClear) {
      btnClear.addEventListener("click", () => {
        if (entries.length === 0) return;
        const ok = window.confirm(CLEAR_CONFIRM_TEXT);
        if (ok) {
          clear();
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

    // Đồng bộ nếu mở web trên 2 tab cùng lúc
    window.addEventListener("storage", (event) => {
      if (event.key !== STORAGE_KEY) return;
      entries = readEntries();
      isDirty = true;
      if (isModalOpen) {
        render(true);
      }
    });

    render(true);
  }

  /* =======================================================
     GHI / ĐỌC / XÓA LỊCH SỬ
     ======================================================= */

  function log(type, title, detail = "") {
    if (!isInitialized) init();

    const safeType = typeof type === "string" ? type.trim() : "";
    const safeTitle = typeof title === "string" ? title.trim() : "";
    const safeDetail = typeof detail === "string" ? detail.trim() : "";

    // Bỏ qua nếu không phải thao tác chính nằm trong danh sách cho phép
    if (!ALLOWED_TYPES.has(safeType) || !safeTitle) {
      return false;
    }

    const now = Date.now();
    const latest = entries[0];

    // Chặn ghi trùng khi bấm đúp liên tiếp
    if (
      latest &&
      latest.type === safeType &&
      latest.title === safeTitle &&
      latest.detail === safeDetail &&
      now - latest.timestamp < DEDUPE_WINDOW_MS
    ) {
      return false;
    }

    const nextEntry = {
      type: safeType,
      title: safeTitle,
      detail: safeDetail,
      timestamp: now
    };

    entries = [nextEntry, ...entries].slice(0, MAX_ITEMS);
    isDirty = true;
    writeEntries(entries);

    if (isModalOpen) {
      render(true);
    }

    return true;
  }

  function getAll() {
    if (!isInitialized) init();
    return entries.map((item) => ({ ...item }));
  }

  function clear() {
    if (!isInitialized) init();
    entries = [];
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
     RENDER DANH SÁCH & ĐÓNG / MỞ MODAL MƯỢT
     ======================================================= */

  function render(force = false) {
    if (!listEl) return;
    if (!force && !isDirty) return;

    const fragment = document.createDocumentFragment();

    if (entries.length === 0) {
      const emptyItem = document.createElement("li");
      emptyItem.className = "history-empty";
      emptyItem.textContent = EMPTY_TEXT;
      fragment.appendChild(emptyItem);
    } else {
      entries.forEach((entry) => {
        const li = document.createElement("li");
        li.className = "history-item";

        const titleEl = document.createElement("span");
        titleEl.className = "history-item-title";
        titleEl.textContent = entry.title;

        const metaEl = document.createElement("span");
        metaEl.className = "history-item-meta";
        const timeText = formatTimestamp(entry.timestamp);
        metaEl.textContent = entry.detail
          ? `${timeText} — ${entry.detail}`
          : timeText;

        li.appendChild(titleEl);
        li.appendChild(metaEl);
        fragment.appendChild(li);
      });
    }

    listEl.replaceChildren(fragment);

    if (btnClear) {
      btnClear.hidden = entries.length === 0;
    }

    isDirty = false;
  }

  function open() {
    if (!isInitialized) init();
    if (!modalEl || isModalOpen) return;

    if (closeTimer !== null) {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }

    lastFocusedEl =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    render(false);

    modalEl.classList.remove("is-closing");
    modalEl.classList.add("is-open");
    modalEl.setAttribute("aria-hidden", "false");
    document.body.classList.add("is-modal-open");
    isModalOpen = true;

    if (btnClose) {
      btnClose.focus({ preventScroll: true });
    }
  }

  function close() {
    if (!modalEl || !isModalOpen) return;

    isModalOpen = false;
    modalEl.classList.add("is-closing");
    modalEl.setAttribute("aria-hidden", "true");

    if (closeTimer !== null) {
      window.clearTimeout(closeTimer);
    }

    closeTimer = window.setTimeout(() => {
      modalEl.classList.remove("is-open", "is-closing");
      closeTimer = null;

      // Chỉ mở lại cuộn trang nền nếu không còn modal lá bài nào đang mở
      if (!document.querySelector(".modal.is-open")) {
        document.body.classList.remove("is-modal-open");
      }

      if (lastFocusedEl && typeof lastFocusedEl.focus === "function") {
        lastFocusedEl.focus({ preventScroll: true });
      }
      lastFocusedEl = null;
    }, MODAL_CLOSE_MS);
  }

  function isOpen() {
    return isModalOpen;
  }

  window.HistoryManager = Object.freeze({
    init,
    log,
    getAll,
    clear,
    render,
    open,
    close,
    isOpen
  });
})();
