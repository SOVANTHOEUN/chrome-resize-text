// Text Resizer — content script.
// Scales the text of the page without touching page zoom, and shows a
// floating control on the page.
//
// Why not just change <html> font-size? Most sites set font sizes in px, so
// that only affects rem-based sites. Instead every element gets an inline
// `font-size: <original px * scale> !important`, where "original" is the
// size the site's own CSS produced. Font size depends only on the parent
// chain (em / % / inherit) and the root (rem), so the original size of a new
// element is measured by briefly lifting our overrides from its ancestors.
(() => {
  if (window.__textResizerLoaded) return;
  window.__textResizerLoaded = true;

  const LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  const host = location.hostname || "local-files";
  const KEY = "scale:" + host;
  const W_MODE = "widget:mode"; // "all" (default) | "only" | "off"
  const W_ONLY = "widget:only"; // the one host shown in "only" mode
  const W_ENABLED = "widget:enabled"; // v0.1 setting: false = off (read for old installs)
  const W_HIDDEN = "widget:hidden:" + host; // × on the button, in "all" mode
  const W_POS = "widget:pos"; // { right, bottom } in px
  const SKIP = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "TITLE",
    "BR", "IMG", "PICTURE", "VIDEO", "AUDIO", "CANVAS", "IFRAME", "OBJECT", "EMBED",
    "TEXT-RESIZER-WIDGET",
  ]);

  // element -> { orig: px, value: site's inline font-size, priority }
  const saved = new Map();
  let scale = 1;

  const isSkipped = (el) => SKIP.has(el.tagName) || el instanceof SVGElement;

  // ---------------------------------------------------------------- scaling

  // Gather unrecorded elements in `root`'s subtree into the Set `out`.
  // <html> is never overridden: it keeps `rem` at the site's own value, so
  // rem-sized content (Tailwind sites such as ChatGPT) measures correctly
  // without touching the root, which would restyle the whole page.
  function collect(root, out) {
    if (root.nodeType !== 1 || isSkipped(root)) return;
    if (!saved.has(root) && root !== document.documentElement) out.add(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode: (n) => (isSkipped(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!saved.has(n)) out.add(n);
    }
  }

  function restoreInline(el) {
    const s = saved.get(el);
    if (!s) return;
    if (s.value) el.style.setProperty("font-size", s.value, s.priority);
    else el.style.removeProperty("font-size");
  }

  function applyOne(el) {
    const s = saved.get(el);
    if (!s) return;
    if (scale === 1) restoreInline(el);
    else el.style.setProperty("font-size", s.orig * scale + "px", "important");
  }

  // Record the site's own font size for each element in `els`.
  // A new element's size depends only on its parent (em / % / inherit), the
  // root (rem — never overridden) or nothing (px / vw). So it is enough to
  // put the nearest recorded ancestor back to its original px while reading:
  // one small write per batch instead of restyling the whole ancestor chain,
  // which made streaming pages (ChatGPT) stutter.
  function measure(els) {
    const anchors = new Set();
    if (scale !== 1) {
      for (const el of els) {
        for (let p = el.parentElement; p; p = p.parentElement) {
          if (saved.has(p)) {
            anchors.add(p);
            break;
          }
        }
      }
    }
    for (const a of anchors) a.style.setProperty("font-size", saved.get(a).orig + "px", "important");
    const list = [...els];
    const sizes = list.map((el) => parseFloat(getComputedStyle(el).fontSize) || 0);
    list.forEach((el, i) => {
      saved.set(el, {
        orig: sizes[i],
        value: el.style.getPropertyValue("font-size"),
        priority: el.style.getPropertyPriority("font-size"),
      });
    });
    anchors.forEach(applyOne);
  }

  // New content (infinite scroll, SPA navigation, chat messages...).
  const pending = new Set();
  let scheduled = false;
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const n of m.addedNodes) if (n.nodeType === 1) pending.add(n);
    }
    if (pending.size && !scheduled) {
      scheduled = true;
      requestAnimationFrame(flush); // before the next paint, so no flicker
    }
  });

  function flush() {
    scheduled = false;
    if (scale === 1) return pending.clear();
    const els = new Set();
    for (const n of pending) if (n.isConnected) collect(n, els);
    pending.clear();
    if (!els.size) return;
    measure(els);
    els.forEach(applyOne);
    // Chat apps replace nodes constantly; drop removed ones now and then.
    if (++flushes % 300 === 0) {
      for (const el of saved.keys()) if (!el.isConnected) saved.delete(el);
    }
  }
  let flushes = 0;

  function setScale(next) {
    next = Math.min(LEVELS[LEVELS.length - 1], Math.max(LEVELS[0], Number(next) || 1));
    if (next === scale) return;
    scale = next;

    if (scale === 1) {
      observer.disconnect();
      pending.clear();
      saved.forEach((_, el) => restoreInline(el));
      saved.clear();
    } else {
      if (saved.size === 0) {
        const all = new Set();
        collect(document.documentElement, all);
        measure(all);
        observer.observe(document.documentElement, { childList: true, subtree: true });
      }
      for (const el of saved.keys()) {
        if (el.isConnected) applyOne(el);
        else saved.delete(el);
      }
    }

    widget.update();
    if (window === window.top) {
      chrome.runtime.sendMessage({ type: "badge", scale }).catch(() => {});
    }
  }

  function nextLevel(dir) {
    if (dir > 0) return LEVELS.find((l) => l > scale + 1e-6) ?? LEVELS[LEVELS.length - 1];
    return [...LEVELS].reverse().find((l) => l < scale - 1e-6) ?? LEVELS[0];
  }

  // One 10% step (the a / A buttons), kept on the slider's 5% grid.
  function nudge(dir) {
    return change((Math.round(scale * 20) * 5 + dir * 10) / 100);
  }

  // Change the scale and remember it for this site.
  function change(next) {
    setScale(next);
    return scale === 1
      ? chrome.storage.local.remove(KEY)
      : chrome.storage.local.set({ [KEY]: scale });
  }

  // ---------------------------------------------------------- floating widget
  // Lives in a closed Shadow DOM so the page's CSS can't restyle it and the
  // scaler above never touches it. Top frame only.

  const widget = (() => {
    if (window !== window.top) return { update() {}, setVisible() {}, setPos() {} };

    const el = document.createElement("text-resizer-widget");
    // Not `all: initial !important` — that would also wipe right/bottom.
    el.style.cssText =
      "display: block !important; position: fixed !important; z-index: 2147483647 !important;" +
      "margin: 0 !important; padding: 0 !important; border: 0 !important; transform: none !important;" +
      "width: auto !important; height: auto !important; font-size: 13px !important;" +
      "right: 16px !important; bottom: 16px !important;";
    const root = el.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        .w { display: flex; flex-direction: row-reverse; align-items: center; gap: 6px;
             font: 13px/1 system-ui, -apple-system, "Segoe UI", sans-serif; }
        .fab { position: relative; width: 40px; height: 40px; border: 0; border-radius: 50%;
               background: #2563eb; color: #fff; font: 600 15px/40px system-ui, -apple-system, "Segoe UI", sans-serif;
               cursor: grab; opacity: .8; touch-action: none; user-select: none;
               box-shadow: 0 2px 8px rgba(0,0,0,.25); padding: 0; }
        .fab:hover, .open .fab { opacity: 1; }
        .fab.dragging { cursor: grabbing; }
        .badge { position: absolute; top: -6px; right: -8px; padding: 0 4px; border-radius: 8px;
                 background: #fff; color: #2563eb; border: 1px solid #2563eb;
                 font: 600 10px/14px system-ui, -apple-system, "Segoe UI", sans-serif; }
        .badge:empty { display: none; }
        .bar { display: none; align-items: center; gap: 2px; padding: 4px; border-radius: 22px;
               background: #fff; border: 1px solid #d1d5db; box-shadow: 0 2px 8px rgba(0,0,0,.18); }
        .open .bar { display: flex; }
        .bar button { width: 34px; height: 34px; padding: 0; border: 0; border-radius: 17px;
                      background: transparent; color: #1f2937; cursor: pointer;
                      font: 600 13px/34px system-ui, -apple-system, "Segoe UI", sans-serif; }
        .bar button:hover:not(:disabled) { background: #f3f4f6; }
        .bar button:disabled { opacity: .35; cursor: default; }
        .bar .close { color: #6b7280; }
        .bar button.a { width: 30px; color: #4b5563; font: 600 12px/34px Georgia, serif; user-select: none; }
        .bar button.a.big { font-size: 19px; }
        input[type=range] { width: 140px; height: 34px; margin: 0; accent-color: #2563eb; cursor: pointer; }
        .val { min-width: 46px; text-align: center; color: #2563eb;
               font: 600 14px/34px system-ui, -apple-system, "Segoe UI", sans-serif; font-variant-numeric: tabular-nums; }
        .sep { width: 1px; height: 20px; background: #e5e7eb; margin: 0 2px; }
      </style>
      <div class="w">
        <button class="fab" title="Text size (drag to move)" aria-label="Text size">Aa<span class="badge"></span></button>
        <div class="bar" role="toolbar" aria-label="Text size">
          <button class="a" data-a="dec" title="Smaller 10% (Alt+Shift+↓)" aria-label="Smaller text">A</button>
          <input type="range" min="50" max="300" step="5" value="100" aria-label="Text size">
          <button class="a big" data-a="inc" title="Bigger 10% (Alt+Shift+↑)" aria-label="Bigger text">A</button>
          <span class="val">100%</span>
          <button data-a="reset" title="Reset to 100% (Alt+Shift+0)" aria-label="Reset">↺</button>
          <span class="sep"></span>
          <button data-a="hide" class="close" title="Hide (turn back on in the toolbar popup)" aria-label="Hide floating button">×</button>
        </div>
      </div>`;

    const $ = (s) => root.querySelector(s);
    const wrap = $(".w");
    const fab = $(".fab");
    const range = $("input[type=range]");

    function update() {
      const pct = Math.round(scale * 100);
      $(".val").textContent = pct + "%";
      $(".badge").textContent = scale === 1 ? "" : String(pct);
      range.value = String(pct);
      $('[data-a="reset"]').disabled = scale === 1;
      $('[data-a="dec"]').disabled = scale <= LEVELS[0];
      $('[data-a="inc"]').disabled = scale >= LEVELS[LEVELS.length - 1];
    }

    // Live while dragging, at most once per frame: on heavy pages one resize
    // can take longer than the slider fires events. Saved on release.
    let pendingPct = null;
    range.addEventListener("input", () => {
      $(".val").textContent = range.value + "%";
      if (pendingPct === null) {
        requestAnimationFrame(() => {
          const v = pendingPct;
          pendingPct = null;
          setScale(v / 100);
        });
      }
      pendingPct = range.valueAsNumber;
    });
    range.addEventListener("change", () => change(range.valueAsNumber / 100));

    function setOpen(open) {
      wrap.classList.toggle("open", open);
    }

    function setVisible(show) {
      if (show && !el.isConnected) document.documentElement.appendChild(el);
      else if (!show && el.isConnected) el.remove();
    }

    function clampPos(p) {
      return {
        right: Math.min(Math.max(p.right, 4), window.innerWidth - 48),
        bottom: Math.min(Math.max(p.bottom, 4), window.innerHeight - 48),
      };
    }

    function setPos(p) {
      if (!p) return;
      const c = clampPos(p);
      el.style.setProperty("right", c.right + "px", "important");
      el.style.setProperty("bottom", c.bottom + "px", "important");
    }

    root.addEventListener("click", (e) => {
      const a = e.target.closest?.("[data-a]")?.dataset.a;
      if (a === "reset") change(1);
      else if (a === "dec") nudge(-1);
      else if (a === "inc") nudge(1);
      else if (a === "hide") {
        // In "only this site" mode, × means turn the button off entirely.
        if (widgetState.mode === "only") chrome.storage.local.set({ [W_MODE]: "off" });
        else chrome.storage.local.set({ [W_HIDDEN]: true });
      }
    });

    // Drag the round button to move; a click without moving opens/closes.
    let drag = null;
    fab.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const r = el.getBoundingClientRect();
      drag = {
        x: e.clientX, y: e.clientY, moved: false,
        right: window.innerWidth - r.right, bottom: window.innerHeight - r.bottom,
      };
      fab.setPointerCapture(e.pointerId);
    });
    fab.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      fab.classList.add("dragging");
      setPos({ right: drag.right - dx, bottom: drag.bottom - dy });
    });
    fab.addEventListener("pointerup", () => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      fab.classList.remove("dragging");
      if (moved) {
        chrome.storage.local.set({
          [W_POS]: { right: parseFloat(el.style.right), bottom: parseFloat(el.style.bottom) },
        });
      } else {
        setOpen(!wrap.classList.contains("open"));
      }
    });
    fab.addEventListener("pointercancel", () => {
      drag = null;
      fab.classList.remove("dragging");
    });

    // Close on outside click or Escape.
    document.addEventListener("pointerdown", (e) => {
      if (!e.composedPath().includes(el)) setOpen(false);
    }, true);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") setOpen(false);
    }, true);
    window.addEventListener("resize", () => {
      if (el.style.right) setPos({ right: parseFloat(el.style.right), bottom: parseFloat(el.style.bottom) });
    });

    update();
    return { update, setVisible, setPos };
  })();

  const widgetState = { mode: "all", only: "", hidden: false };
  const readMode = (mode, enabled) => mode ?? (enabled === false ? "off" : "all");
  const applyWidgetVisibility = () => {
    const s = widgetState;
    widget.setVisible(s.mode === "only" ? s.only === host : s.mode === "all" && !s.hidden);
  };

  // ------------------------------------------------------------------ wiring

  const WIDGET_KEYS = [W_MODE, W_ONLY, W_ENABLED, W_HIDDEN];
  function loadWidgetState(r) {
    widgetState.mode = readMode(r[W_MODE], r[W_ENABLED]);
    widgetState.only = r[W_ONLY] ?? "";
    widgetState.hidden = r[W_HIDDEN] === true;
    applyWidgetVisibility();
  }

  const ready = chrome.storage.local.get([KEY, W_POS, ...WIDGET_KEYS]).then((r) => {
    widget.setPos(r[W_POS]);
    loadWidgetState(r);
    setScale(r[KEY] ?? 1);
  });

  // Other tabs, the popup and the widget all write to storage; follow along.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[KEY]) setScale(changes[KEY].newValue ?? 1);
    if (changes[W_POS]) widget.setPos(changes[W_POS].newValue);
    if (WIDGET_KEYS.some((k) => k in changes)) {
      chrome.storage.local.get(WIDGET_KEYS).then(loadWidgetState);
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    ready.then(async () => {
      if (msg.type === "step") await change(nextLevel(msg.dir));
      else if (msg.type === "set") await change(msg.scale);
      else if (msg.type === "nudge") await nudge(msg.dir);
      else if (msg.type === "preview") setScale(msg.scale); // popup slider while dragging
      reply({ scale, host });
    });
    return true; // reply asynchronously
  });
})();
