// Text Resizer — service worker: keyboard shortcuts and the toolbar badge.

// Send a message to the page; inject the content script first if the tab was
// opened before the extension was installed or reloaded.
async function sendToTab(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    return chrome.tabs.sendMessage(tabId, msg);
  }
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (!tab?.id) return;
  const msg =
    command === "reset" ? { type: "set", scale: 1 } : { type: "step", dir: command === "increase" ? 1 : -1 };
  try {
    await sendToTab(tab.id, msg);
  } catch {
    // Pages Chrome does not allow extensions on (chrome://, Web Store, PDF viewer).
  }
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type !== "badge" || !sender.tab?.id) return;
  const text = msg.scale === 1 ? "" : String(Math.round(msg.scale * 100));
  chrome.action.setBadgeText({ tabId: sender.tab.id, text });
  chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color: "#2563eb" });
});
