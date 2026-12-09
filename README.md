# Text Resizer

Chrome extension (Manifest V3) that makes text bigger or smaller on any website,
without zooming the whole page. The size is remembered per site.

## Features

- **Floating button** on every page: click **Aa** for a size slider (50–300%, 5% steps), **a / A** buttons (−/+ 10% per click) and reset, drag it anywhere
  (position is remembered), × hides it. In the toolbar popup choose **All sites** (with a
  per-site exception), **Only this site** or **Off**.
  It lives in a closed Shadow DOM, so site CSS can't restyle it.
- Popup with the same slider, a / A buttons and Reset; the slider changes text live and saves on release
- Keyboard shortcuts: `Alt+Shift+↑` bigger · `Alt+Shift+↓` smaller · `Alt+Shift+0` reset
  (change them at `chrome://extensions/shortcuts`)
- Remembered per site (hostname); other open tabs of the same site follow along
- Works on content loaded later (infinite scroll, SPA navigation, chat)
- Toolbar badge shows the current size when it isn't 100%

## Install (development)

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. **Load unpacked** → select this folder
4. After editing code, click the reload icon on the extension card, then reload the web page

## How it works

Most sites set font sizes in `px`, so changing the root font size only affects
`rem`-based sites. Instead, `content.js` records each element's original computed
font size and sets `font-size: original × scale !important` inline. For elements
added later, it briefly lifts its own overrides from the ancestor chain to measure
the site's original size, then reapplies — all before the next paint.

| File | Role |
|---|---|
| `manifest.json` | Permissions, content script, shortcuts |
| `content.js` | Measures and scales text on the page; floating button |
| `background.js` | Keyboard shortcuts, toolbar badge |
| `popup.html/css/js` | Toolbar popup |

## Known limits

- Chrome blocks extensions on `chrome://` pages, the Chrome Web Store and the PDF viewer
- Text inside images, `<canvas>`, iframes and Shadow DOM is not scaled
- Things sized in `em` (icons, padding) grow with the text
- If a site changes an element's font size later via class change, the old size is kept
  until you change the scale off and on again

## Ideas for later

- Options page: default size for all sites, list/reset saved sites
- Line-height / letter-spacing controls
- Shadow DOM and same-origin iframe support
