/* =========================================================
   DATA.JS — Toàn bộ nội dung chữ & cấu hình dùng chung
   Chỉ cần sửa file này nếu bạn muốn đổi lời chúc, thời gian
   hoặc chế độ rút thăm (không cần đụng vào app.js)
   ========================================================= */

(() => {
  "use strict";

  // Đóng băng đệ quy để các file JS khác không lỡ tay ghi đè dữ liệu gốc
  function deepFreeze(target) {
    if (target === null || typeof target !== "object") {
      return target;
    }

    Object.getOwnPropertyNames(target).forEach((key) => {
      const value = target[key];
      if (value !== null && typeof value === "object") {
        deepFreeze(value);
      }
    });

    return Object.freeze(target);
  }

  const APP_DATA = {
    // Thông tin chung & khóa lưu lịch sử localStorage
    meta: {
      recipient: "Bình",
      targetYear: 2027,
      storageKey: "meinschatz_2027_history_v1",
      maxHistoryItems: 30
    },

    // Tên file ảnh lá bài đã tải sẵn ở thư mục gốc GitHub
    assets: {
      cardBack: "ngoisaonho.png",
      cardFront: "ngoisaonhomattruoc.png"
    },

    // Cấu hình 3 file nhạc nền (đã gắn trong index.html)
    audio: {
      fadeDurationMs: 1200, // Thời gian nhỏ dần bài cũ / tăng dần bài mới
      targetVolume: 0.78,   // Âm lượng chuẩn, dịu tai trên điện thoại & laptop
      tracks: {
        intro: {
          elementId: "audio-intro",
          src: "sayhineversaygoodbye.mp3",
          label: "Nhạc mở đầu"
        },
        recap: {
          elementId: "audio-recap",
          src: "alittledreamofme.mp3",
          label: "Nhạc tổng kết"
        },
        draw: {
          elementId: "audio-draw",
          src: "cochacyeuladay.mp3",
          label: "Nhạc rút thăm"
        }
      }
    },

    // Thông số nhịp chuyển động (khớp đúng thời lượng trong animations.css)
    timing: {
      screenTransitionMs: 240, // Khớp screenFadeOut 0.24s
      modalCloseMs: 220,       // Khớp modalCardOut / backdropOut 0.22s
      flipStartDelayMs: 110,   // Chờ modal hiện rõ một nhịp rồi mới lật 3D
      cardFlipMs: 720,         // Khớp transition 0.72s của .card-flipper
      shuffleCycles: 3,        // Số nhịp bay tản ra khi xáo bài
      shuffleStepMs: 380       // Khớp transition 0.36s lúc xáo bài
    },

    // Trang trí sao nền nhẹ (tránh nặng máy yếu)
    stars: {
      countDesktop: 14,
      countMobile: 8,
      colors: ["#F5B8CC", "#EFA6BF", "#FCECA5", "#F9D6E2"]
    },

    // Chữ giao diện động (tránh rải rác hard-code trong app.js)
    ui: {
      recapProgressTemplate: "Đã mở {done} / {total} lá",
      drawSubtitleDefault: "Mấy lá thăm dưới này tính chính xác cao lắm í. Bình bốc thử xem sao nè",
      drawSubtitlePicked: "Đã mở {done} / {total} thông điệp năm 2027. Chọn tiếp hoặc xáo lại nha.",
      drawSubtitleDone: "Mở hết ròi nè. Chúc Bình một năm 2027 thật rực rỡ nha!",
      drawCloseButton: "Đóng lại",
      historyEmpty: "Chưa có thao tác chính nào được lưu nè.",
      historyClearConfirm: "Xóa toàn bộ lịch sử đã lưu trên máy này nha?"
    },

    // Tùy chỉnh màn Rút thăm 2027
    drawSettings: {
      // Đổi thành 1 nếu bạn chỉ muốn Bình rút đúng 1 lá mỗi lần xáo
      // Để 4 nếu muốn mở xem được hết cả 4 thông điệp
      maxPicks: 4,
      // true = xáo ngẫu nhiên thật cả 4 thông điệp sau mỗi lần bấm "Xáo lại bài"
      shuffleMessages: true,
      // Tự động chạy hiệu ứng xáo bài ngay khi vừa bước vào màn Rút thăm
      autoShuffleOnEnter: true
    },

    // 4 LÁ BÀI RECAP — LUÔN MỞ ĐÚNG THỨ TỰ 1 -> 2 -> 3 -> 4
    // dù Bình chạm vào vị trí lá nào trên bàn trước
    recapCards: [
      {
        id: "recap-1",
        stepLabel: "Lá 1 / 4",
        title: "Recap 2026",
        subtitle: "Ngôi sao nhỏ\nđã cố gắng nhiều rồi",
        body: "Trải qua một năm đầy năng suất và hiệu quả, lá bài này muốn nói với ngôi sao đang đọc những dòng này là \"Bình giỏi lắm í\": Vừa đạt được học sinh xuất sắc, vừa có học sinh giỏi lại còn không ngừng nỗ lực, cố gắng để cải thiện điểm số, chứng minh bản thân với gia đình và mọi người. Không chỉ thế mà còn phát triển thêm kỹ năng mềm nữa chứ. Giỏi kinh lun í. Chỉ có điều là... (Mở lá tiếp theo nhe).",
        actionLabel: "Mở lá tiếp theo",
        historyLabel: "Mở lá Recap 1/4"
      },
      {
        id: "recap-2",
        stepLabel: "Lá 2 / 4",
        title: "Recap 2026",
        subtitle: "Bạn nhỏ này giỏi lắm í",
        body: "Có điều là bạn nhỏ tạo áp lực cho bản thân nhiều quá thì phải. \"Áp lực tạo ra kim cương\" là điều không sai. Nhưng mà nếu áp lực cao có khả năng sẽ làm mất động lực í. Coi chừng burn out á nha. Làm gì thì làm, nhớ giữ sức khoẻ, ngủ không được thiếu giấc nhiều quá, không được suy nghĩ quá nhiều về thành tích đâu đấy. Nghe chưa ! ... Lật ra tiếp theo nữa đi nè.",
        actionLabel: "Mở lá tiếp theo",
        historyLabel: "Mở lá Recap 2/4"
      },
      {
        id: "recap-3",
        stepLabel: "Lá 3 / 4",
        title: "Tổng kết",
        subtitle: "Hết năm vẫn mê nhỏ này",
        body: "Thời gian sử dụng năm 2026 đã về số âm. Nên tôi đề nghị ngôi sao tên Bình này bỏ lại những nỗi buồn ở năm cũ, chỉ giữ lại điều làm mình vui và được phép đem tới năm ngôi sao nhỏ này được 18 tuổi. Rõ chưa !",
        actionLabel: "Mở lá tiếp theo",
        historyLabel: "Mở lá Recap 3/4"
      },
      {
        id: "recap-4",
        stepLabel: "Lá 4 / 4",
        title: "2027",
        subtitle: "Tiếp tục mê ngôi sao nhỏ nàyy",
        body: "Chúc Bình 2027 sẽ luôn hoàn thành trên 90% mục tiêu mà mình đã đề ra, đừng quá áp lực các kì thi mà để ảnh hưởng sức khỏe đấy nhá. Năm bạn nhỏ này 18 tuổi, chúc bạn này luôn luôn cute và mãi dễ thương như này nhá.\n05070622053.",
        actionLabel: "Hết chưa ta",
        historyLabel: "Mở lá Recap 4/4"
      }
    ],

    // 4 THÔNG ĐIỆP RÚT THĂM MAY MẮN NĂM 2027
    drawCards: [
      {
        id: "draw-1",
        stepLabel: "Rút thăm 2027",
        title: "Thông điệp 2027",
        subtitle: "",
        body: "Đạt được 26+ trong kỳ thi trung học phổ thông quốc gia.",
        actionLabel: "Đóng lại",
        historyLabel: "Rút trúng thông điệp: 26+ THPTQG"
      },
      {
        id: "draw-2",
        stepLabel: "Rút thăm 2027",
        title: "Thông điệp 2027",
        subtitle: "",
        body: "Đạt được điểm trong kỳ vọng ở kỳ thi đánh giá năng lực của Đại học Sư phạm Hà Nội tổ chức (SPT).",
        actionLabel: "Đóng lại",
        historyLabel: "Rút trúng thông điệp: Kỳ thi SPT"
      },
      {
        id: "draw-3",
        stepLabel: "Rút thăm 2027",
        title: "Thông điệp 2027",
        subtitle: "",
        body: "Đỗ nguyện vọng 1 và học được ngành bản thân yêu thích.",
        actionLabel: "Đóng lại",
        historyLabel: "Rút trúng thông điệp: Đỗ NV1"
      },
      {
        id: "draw-4",
        stepLabel: "Rút thăm 2027",
        title: "Thông điệp 2027",
        subtitle: "",
        body: "Thông điệp này...hơi ấy, có được người xuất sắc như toii. Hì.",
        actionLabel: "Đóng lại",
        historyLabel: "Rút trúng thông điệp đặc biệt"
      }
    ]
  };

  window.APP_DATA = deepFreeze(APP_DATA);
})();
