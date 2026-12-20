(() => {
  // ===== Cấu hình =====
  const SETTLE_MS = 2000;
  const STORAGE_KEY = "gas_auto_enabled";
  const RESPONSE_SELECTORS = ["model-response", ".response-container"];

  const SHORTCUT_LISTEN = { alt: true, shift: true, code: "KeyL" }; // Alt + Shift + L
  const SHORTCUT_TOGGLE = { alt: true, shift: true, code: "KeyS" }; // Alt + Shift + S

  let autoEnabled = true;
  let lastSpokenText = "";
  let lastObservedText = "";
  let timer = null;
  let ready = false;
  let isClicking = false;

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

  function applyEnabled(next, showMsg = true) {
    autoEnabled = next;
    clearTimeout(timer);
    if (autoEnabled) {
      lastSpokenText = getLastResponseText();
      lastObservedText = lastSpokenText;
    }
    if (showMsg) toast(autoEnabled ? "🔊 Tự động đọc: BẬT" : "🔇 Tự động đọc: TẮT");
  }

  // Đọc trạng thái ban đầu từ chrome.storage
  chrome.storage.local.get(STORAGE_KEY, (data) => {
    autoEnabled = data[STORAGE_KEY] !== false;
  });

  // Lắng nghe khi bạn bấm icon G trên thanh công cụ Brave
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[STORAGE_KEY]) {
      applyEnabled(changes[STORAGE_KEY].newValue !== false, true);
    }
  });

  function getLastResponseNode() {
    for (const sel of RESPONSE_SELECTORS) {
      const nodes = document.querySelectorAll(sel);
      if (nodes.length) return nodes[nodes.length - 1];
    }
    return null;
  }

  function getLastResponseText() {
    const node = getLastResponseNode();
    if (!node) return "";
    const content = node.querySelector("message-content, .model-response-text") || node;
    return (content.innerText || "").trim();
  }

  function findListenMenuItem() {
    const items = document.querySelectorAll(
      '.cdk-overlay-container [role="menuitem"], .cdk-overlay-container button, [role="menu"] [role="menuitem"], [role="menu"] button'
    );
    for (const item of items) {
      const txt = (item.innerText || item.getAttribute("aria-label") || "").trim().toLowerCase();
      if (txt === "listen" || txt === "nghe" || txt.includes("listen") || txt.includes("nghe")) {
        return item;
      }
    }
    return null;
  }

  function findMoreButton(container) {
    const buttons = container.querySelectorAll("button");
    for (const btn of buttons) {
      const label = (
        btn.getAttribute("aria-label") ||
        btn.getAttribute("title") ||
        btn.getAttribute("mattooltip") ||
        btn.getAttribute("data-test-id") ||
        ""
      ).toLowerCase();
      if (
        label.includes("more") ||
        label.includes("option") ||
        label.includes("tùy chọn") ||
        label.includes("thêm")
      ) {
        return btn;
      }
    }
    const iconBtns = Array.from(buttons).filter((b) => !b.innerText.trim());
    return iconBtns.length ? iconBtns[iconBtns.length - 1] : null;
  }

  function findDirectListenButton(container) {
    const buttons = container.querySelectorAll("button");
    for (const btn of buttons) {
      const label = (
        btn.getAttribute("aria-label") ||
        btn.getAttribute("title") ||
        btn.getAttribute("mattooltip") ||
        ""
      ).toLowerCase();
      if (label === "listen" || label === "nghe" || label.startsWith("listen")) {
        return btn;
      }
    }
    return null;
  }

  async function triggerGeminiListen(manual = false) {
    if (isClicking) return;
    const node = getLastResponseNode();
    if (!node) {
      if (manual) toast("Không tìm thấy tin nhắn của Gemini");
      return;
    }

    isClicking = true;
    try {
      const directBtn = findDirectListenButton(node);
      if (directBtn) {
        directBtn.click();
        toast("🔊 Đã bấm Listen");
        return;
      }

      const moreBtn = findMoreButton(node);
      if (!moreBtn) {
        if (manual) toast("Không tìm thấy nút menu ⋮");
        return;
      }

      moreBtn.click();

      let menuItem = null;
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 80));
        menuItem = findListenMenuItem();
        if (menuItem) break;
      }

      if (menuItem) {
        menuItem.click();
        toast("🔊 Đã bấm Listen");
      } else {
        document.body.click();
        if (manual) toast("Không thấy mục Listen trong menu");
      }
    } finally {
      isClicking = false;
    }
  }

  function onSettled() {
    if (!ready || !autoEnabled) return;
    const text = getLastResponseText();
    if (text && text !== lastSpokenText) {
      lastSpokenText = text;
      triggerGeminiListen(false);
    }
  }

  const observer = new MutationObserver(() => {
    const text = getLastResponseText();
    if (text && text !== lastObservedText) {
      lastObservedText = text;
      clearTimeout(timer);
      timer = setTimeout(onSettled, SETTLE_MS);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  setTimeout(() => {
    lastSpokenText = getLastResponseText();
    lastObservedText = lastSpokenText;
    ready = true;
  }, 2500);

  let lastUrl = location.href;
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      ready = false;
      clearTimeout(timer);
      setTimeout(() => {
        lastSpokenText = getLastResponseText();
        lastObservedText = lastSpokenText;
        ready = true;
      }, 2500);
    }
  }, 500);

  document.addEventListener(
    "keydown",
    (e) => {
      const matchListen =
        e.altKey === SHORTCUT_LISTEN.alt &&
        e.shiftKey === SHORTCUT_LISTEN.shift &&
        !e.ctrlKey &&
        !e.metaKey &&
        e.code === SHORTCUT_LISTEN.code;

      const matchToggle =
        e.altKey === SHORTCUT_TOGGLE.alt &&
        e.shiftKey === SHORTCUT_TOGGLE.shift &&
        !e.ctrlKey &&
        !e.metaKey &&
        e.code === SHORTCUT_TOGGLE.code;

      if (matchListen) {
        e.preventDefault();
        e.stopPropagation();
        triggerGeminiListen(true);
      } else if (matchToggle) {
        e.preventDefault();
        e.stopPropagation();
        chrome.storage.local.set({ [STORAGE_KEY]: !autoEnabled });
      }
    },
    true
  );
})();