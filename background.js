const KEY = "gas_auto_enabled";

function updateBadge(enabled) {
  chrome.action.setBadgeText({ text: enabled ? "ON" : "OFF" });
  chrome.action.setBadgeBackgroundColor({
    color: enabled ? "#188038" : "#5f6368",
  });
  chrome.action.setTitle({
    title: enabled
      ? "Gemini Auto Speak: ĐANG BẬT (Bấm để tắt)"
      : "Gemini Auto Speak: ĐANG TẮT (Bấm để bật)",
  });
}

// Khởi tạo nhãn khi cài hoặc mở lại trình duyệt
async function syncBadge() {
  const data = await chrome.storage.local.get(KEY);
  const enabled = data[KEY] !== false;
  updateBadge(enabled);
}

chrome.runtime.onInstalled.addListener(syncBadge);
chrome.runtime.onStartup.addListener(syncBadge);

// Click chuột trái vào icon G -> Đảo trạng thái Bật / Tắt
chrome.action.onClicked.addListener(async () => {
  const data = await chrome.storage.local.get(KEY);
  const next = data[KEY] === false; // đang tắt thì bật, đang bật thì tắt
  await chrome.storage.local.set({ [KEY]: next });
  updateBadge(next);
});

// Đồng bộ nếu trạng thái được đổi từ phím tắt Alt+Shift+S trong trang
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[KEY]) {
    updateBadge(changes[KEY].newValue !== false);
  }
});

// Hẹn giờ hộ content script khi tab Gemini bị ẩn (setTimeout của tab ẩn bị trình duyệt bóp)
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "gas-sleep") return;
  setTimeout(sendResponse, msg.ms);
  return true; // trả lời sau
});
