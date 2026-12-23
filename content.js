(() => {
  // ===== Cấu hình =====
  const CHECK_MS = 250; // nhịp kiểm tra khi trang thay đổi
  const SETTLE_MS = 800; // câu trả lời xong và đứng yên bao lâu thì đọc
  const GIVE_UP_MS = 30000; // không thấy câu trả lời hoàn chỉnh thì thôi chờ
  const MENU_WAIT_MS = 3000;
  const MAX_ATTEMPTS = 3;
  const STORAGE_KEY = "gas_auto_enabled";

  const RESPONSE_SELECTORS = ["model-response", ".response-container"];
  // Nút nằm trong nội dung (bảng, khối code, ảnh...) không phải nút ⋮ của tin nhắn
  const CONTENT_SELECTOR =
    "message-content, .model-response-text, table-block, code-block, .table-footer, .code-block, model-thoughts";
  const MENU_ITEM_SELECTOR =
    '[role="menu"] [role="menuitem"], [role="menu"] button, .cdk-overlay-container [role="menuitem"], .cdk-overlay-container button';

  let autoEnabled = true;
  let pending = null; // câu trả lời đang chờ đọc: { baseline, text, changedAt }
  let wasGenerating = false;
  let lastPath = location.pathname;
  let checkScheduled = false;
  let busy = false;

  function toast(msg) {
    let el = document.getElementById("gas-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "gas-toast";
      el.style.cssText =
        "position:fixed;bottom:20px;right:20px;z-index:2147483647;background:#202124;color:#fff;" +
        "padding:8px 14px;border-radius:8px;font:13px sans-serif;opacity:0;transition:opacity .2s;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.35)";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = "1";
    clearTimeout(el._t);
    el._t = setTimeout(() => (el.style.opacity = "0"), 1800);
  }

  // Trình duyệt bóp setTimeout của tab ẩn (1 giây, sau 5 phút có thể tới 1 phút/lần),
  // nên khi tab ẩn thì nhờ service worker hẹn giờ hộ. Cái nào tới trước thì dùng.
  function sleep(ms) {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
      if (!document.hidden) return;
      try {
        chrome.runtime.sendMessage({ type: "gas-sleep", ms }).then(resolve, () => {});
      } catch {
        // Extension vừa được tải lại: còn setTimeout ở trên
      }
    });
  }

  // ===== Đọc trạng thái trang =====
  function getLastResponseNode() {
    for (const sel of RESPONSE_SELECTORS) {
      const nodes = document.querySelectorAll(sel);
      if (nodes.length) return nodes[nodes.length - 1];
    }
    return null;
  }

  function getText(node) {
    const parts = node.querySelectorAll("message-content, .model-response-text");
    return (parts.length ? Array.from(parts) : [node])
      .map((el) => el.textContent)
      .join("\n")
      .trim();
  }

  function getLabel(el) {
    return (
      el.getAttribute("aria-label") ||
      el.getAttribute("title") ||
      el.getAttribute("mattooltip") ||
      ""
    )
      .trim()
      .toLowerCase();
  }

  function isVisible(el) {
    return el.getClientRects().length > 0;
  }

  // Nút gửi đổi thành nút dừng trong lúc Gemini đang trả lời
  function isGenerating() {
    return Array.from(document.querySelectorAll(".send-button, .send-button-container button")).some(
      (el) => el.classList.contains("stop") || /^(stop|dừng|ngừng)/.test(getLabel(el))
    );
  }

  function hasConversation(path) {
    return /\/app\/[^/]+|\/gem\/[^/]+\/[^/]+/.test(path);
  }

  // Nút ⋮ của tin nhắn. Gemini chỉ hiện nút này khi đã trả lời xong.
  function findMoreButton(node) {
    const outsideContent = (el) => {
      const content = el.closest(CONTENT_SELECTOR);
      return !content || !node.contains(content);
    };
    const known = Array.from(node.querySelectorAll('[data-test-id="more-menu-button"]')).find(outsideContent);
    if (known) return known.querySelector("button") || known;

    return Array.from(node.querySelectorAll("button"))
      .filter(outsideContent)
      .find((btn) => /more|option|tùy chọn|tuỳ chọn|thêm/.test(getLabel(btn)));
  }

  function findDirectListenButton(node) {
    return Array.from(node.querySelectorAll("button")).find((btn) => /^(listen|nghe)(\s|$)/.test(getLabel(btn)));
  }

  function findListenMenuItem() {
    const known = Array.from(document.querySelectorAll('[data-test-id="tts-button"]')).find(isVisible);
    if (known) return known;
    return Array.from(document.querySelectorAll(MENU_ITEM_SELECTOR))
      .filter(isVisible)
      .find((item) => /(^|\s)(listen|nghe)(\s|$)/.test((item.innerText || getLabel(item)).trim().toLowerCase()));
  }

  // ===== Bấm Listen =====
  async function clickListenOnce(node) {
    const directBtn = findDirectListenButton(node);
    if (directBtn) {
      directBtn.click();
      return true;
    }

    let item = findListenMenuItem(); // menu có thể đang được mở sẵn
    if (!item) {
      const moreBtn = findMoreButton(node);
      if (!moreBtn) return false;
      moreBtn.click();
      const deadline = Date.now() + MENU_WAIT_MS;
      while (!(item = findListenMenuItem()) && Date.now() < deadline) await sleep(80);
    }
    if (item) {
      item.click();
      return true;
    }
    document.body.click(); // đóng menu
    return false;
  }

  async function speak(node, manual) {
    if (busy) return;
    busy = true;
    const focused = document.activeElement;
    try {
      for (let i = 0; i < (manual ? 1 : MAX_ATTEMPTS); i++) {
        if (i) await sleep(1000);
        // Người dùng đã hỏi câu mới hoặc rời cuộc trò chuyện
        if (!manual && (pending || !node.isConnected)) return;
        // Chỉ thử lại khi CHƯA bấm được: bấm Listen lần hai sẽ thành tạm dừng
        if (await clickListenOnce(node)) {
          toast("🔊 Đã bấm Listen");
          return;
        }
      }
      toast("⚠️ Không tìm thấy nút Listen của tin nhắn này");
    } finally {
      busy = false;
      // Mở menu làm mất con trỏ ở ô nhập, trả lại để không gián đoạn việc gõ
      if (focused && focused !== document.body && focused.isConnected && document.activeElement !== focused) {
        focused.focus({ preventScroll: true });
      }
    }
  }

  // ===== Theo dõi câu trả lời mới =====
  // Chỉ gọi khi có câu hỏi mới, nên mở lại chat cũ sẽ không bị đọc.
  function expectResponse() {
    if (pending) return;
    const node = getLastResponseNode();
    pending = {
      // Tin nhắn cũ đã xong từ trước: không đọc lại
      baseline: node && findMoreButton(node) ? { node, text: getText(node) } : null,
      text: "",
      changedAt: Date.now(),
    };
    scheduleCheck();
  }

  function check() {
    if (location.pathname !== lastPath) {
      // Chat mới đổi URL từ /app sang /app/<id> ngay giữa lúc trả lời: vẫn phải chờ đọc
      const sameChat = !hasConversation(lastPath) && hasConversation(location.pathname);
      lastPath = location.pathname;
      if (!sameChat) pending = null;
    }

    const generating = isGenerating();
    if (generating && !wasGenerating) expectResponse();
    wasGenerating = generating;
    if (!pending) return;

    const node = getLastResponseNode();
    const text = node ? getText(node) : "";
    const complete = !!node && !!findMoreButton(node);
    if (node && !complete) pending.baseline = null; // đang được viết (lại)

    const now = Date.now();
    if (generating || text !== pending.text) {
      pending.text = text;
      pending.changedAt = now;
      return;
    }

    const { baseline, changedAt } = pending;
    const isNew = !!text && (!baseline || node !== baseline.node || text !== baseline.text);
    if (isNew && complete && !busy && now - changedAt >= SETTLE_MS) {
      pending = null;
      if (autoEnabled) speak(node, false);
    } else if (now - changedAt >= GIVE_UP_MS) {
      pending = null;
      if (autoEnabled && isNew) toast("⚠️ Không tìm thấy nút Listen của tin nhắn này");
    }
  }

  async function scheduleCheck() {
    if (checkScheduled) return;
    checkScheduled = true;
    await sleep(CHECK_MS);
    checkScheduled = false;
    try {
      check();
    } finally {
      if (pending) scheduleCheck();
    }
  }

  new MutationObserver(scheduleCheck).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["class", "aria-label"],
  });
  scheduleCheck();

  // ===== Bật / tắt =====
  chrome.storage.local.get(STORAGE_KEY, (data) => {
    autoEnabled = data[STORAGE_KEY] !== false;
  });

  // Bấm icon trên thanh công cụ hoặc phím tắt đều đi qua đây
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[STORAGE_KEY]) {
      autoEnabled = changes[STORAGE_KEY].newValue !== false;
      toast(autoEnabled ? "🔊 Tự động đọc: BẬT" : "🔇 Tự động đọc: TẮT");
    }
  });

  // ===== Phím tắt & gửi câu hỏi =====
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.repeat) {
        if (e.code === "KeyL") {
          // Alt + Shift + L: đọc tin nhắn cuối
          e.preventDefault();
          e.stopPropagation();
          const node = getLastResponseNode();
          if (node) speak(node, true);
          else toast("Không tìm thấy tin nhắn của Gemini");
        } else if (e.code === "KeyS") {
          // Alt + Shift + S: bật / tắt
          e.preventDefault();
          e.stopPropagation();
          chrome.storage.local.set({ [STORAGE_KEY]: !autoEnabled });
        }
        return;
      }

      // isComposing: Enter để chốt chữ của bộ gõ, chưa phải gửi
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        const box = e.target.closest?.('rich-textarea, [contenteditable="true"], textarea');
        if (box && (box.value || box.textContent || "").trim()) expectResponse();
      }
    },
    true
  );

  document.addEventListener(
    "click",
    (e) => {
      if (e.target.closest?.(".send-button") && !isGenerating()) expectResponse();
    },
    true
  );
})();
