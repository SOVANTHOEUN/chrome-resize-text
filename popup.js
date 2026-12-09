// Text Resizer — popup.
const $ = (id) => document.getElementById(id);

let tabId;

async function sendToTab(msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    // Tab was opened before the extension was installed: inject now.
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    return chrome.tabs.sendMessage(tabId, msg);
  }
}

function render(state) {
  $("host").textContent = state.host;
  const pct = Math.round(state.scale * 100);
  $("value").textContent = pct + "%";
  $("range").value = String(pct);
  $("reset").disabled = state.scale === 1;
  $("dec").disabled = pct <= 50;
  $("inc").disabled = pct >= 300;
}

function showUnsupported(url) {
  $("host").textContent = url ? new URL(url).protocol.replace(":", "") + " page" : "This page";
  $("value").hidden = true;
  $("controls").hidden = true;
  $("reset").hidden = true;
  $("floating").hidden = true;
  $("unsupported").hidden = false;
}

// Floating button settings (pages follow storage changes, so writing is enough):
//   widget:mode         "all" (default) | "only" | "off"
//   widget:only         the host shown in "only" mode
//   widget:hidden:<host> × on the button, in "all" mode
//   widget:enabled      v0.1 setting (false = off), migrated to widget:mode here
async function setupFloating(host) {
  const MODE = "widget:mode";
  const ONLY = "widget:only";
  const ENABLED = "widget:enabled";
  const HIDDEN = "widget:hidden:" + host;
  const r = await chrome.storage.local.get([MODE, ONLY, ENABLED, HIDDEN]);
  let mode = r[MODE] ?? (r[ENABLED] === false ? "off" : "all");
  let only = r[ONLY] ?? "";
  // "Only this site" is checked only when this is that site.
  const shownMode = mode === "only" && only !== host ? null : mode;

  const radios = [...document.querySelectorAll('input[name="wMode"]')];
  const site = $("wSite");
  const note = $("wOnlyNote");
  radios.forEach((el) => (el.checked = el.value === shownMode));
  site.checked = r[HIDDEN] !== true;

  function refresh() {
    site.disabled = mode !== "all";
    note.hidden = !(mode === "only" && only !== host);
    note.textContent = "Now showing only on " + only;
  }
  refresh();

  radios.forEach((radio) =>
    radio.addEventListener("change", async () => {
      mode = radio.value;
      if (mode === "only") {
        only = host;
        await chrome.storage.local.set({ [MODE]: "only", [ONLY]: host });
      } else {
        await chrome.storage.local.set({ [MODE]: mode });
      }
      await chrome.storage.local.remove(ENABLED);
      refresh();
    })
  );
  site.addEventListener("change", () => {
    site.checked ? chrome.storage.local.remove(HIDDEN) : chrome.storage.local.set({ [HIDDEN]: true });
  });
}

async function act(msg) {
  try {
    render(await sendToTab(msg));
  } catch {
    showUnsupported();
  }
}

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;
  if (!tabId) return showUnsupported();
  let state;
  try {
    state = await sendToTab({ type: "get" });
    render(state);
  } catch {
    return showUnsupported(tab.url);
  }
  setupFloating(state.host);
  // Live while dragging (not saved), at most one message per frame so heavy
  // pages don't fall behind; saved on release.
  const range = $("range");
  let pending = null;
  range.addEventListener("input", () => {
    $("value").textContent = range.value + "%";
    if (pending === null) {
      requestAnimationFrame(() => {
        const v = pending;
        pending = null;
        chrome.tabs.sendMessage(tabId, { type: "preview", scale: v / 100 }).catch(() => {});
      });
    }
    pending = range.valueAsNumber;
  });
  $("dec").addEventListener("click", () => act({ type: "nudge", dir: -1 }));
  $("inc").addEventListener("click", () => act({ type: "nudge", dir: 1 }));
  range.addEventListener("change", () => act({ type: "set", scale: range.valueAsNumber / 100 }));
  $("reset").addEventListener("click", () => act({ type: "set", scale: 1 }));
})();
