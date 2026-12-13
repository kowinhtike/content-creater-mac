<p align="center">
  <img src="assets/logo.svg" width="120" alt="Content Creater logo" />
</p>

# Content Creater for Mac

Turn LLM-generated Markdown into clean, copy-ready plain text for Facebook, Telegram and TikTok. The app is a small native macOS shell (AppKit + WKWebView) around a dependency-free web converter, so the output is identical to the browser version.

[Download the latest release](../../releases/latest) · [Buy the developer a coffee](https://donate-win.netlify.app/)

## Features

- Strips headings, bold/italic, blockquotes, tables, code fences, task markers and list syntax.
- Converts every link form to a single bare URL — no `[](...)` leftovers.
- Toggleable rules for images, lists, code, tables and blank-line collapsing, saved locally.
- Live conversion with a 140 ms debounce, plus `⌘/Ctrl + Enter`.
- Native clipboard, Open panel, Save panel and file drag-and-drop on macOS.
- Light, dark and system themes.
- Burmese-language UI with a built-in sample.
- No backend, no account, no network calls. Your text stays on your Mac.

## Build from source

Requires Xcode command line tools (`swiftc`).

```bash
git clone https://github.com/kowinhtike/content-creater-mac.git
cd content-creater-mac
./build-debug.sh
open "build/Debug/Content Creater.app"
```

The build script compiles `main.swift`, copies the web assets from `WebApp/` and the app icon into the bundle. Output: `build/Debug/Content Creater.app`.

## Release builds

The attached release asset is an unsigned debug build. If macOS blocks it, right-click the app and choose **Open**, or remove the quarantine attribute:

```bash
xattr -cr "Content Creater.app"
```

## Developer

**Ko Win Htike** — [donate-win.netlify.app](https://donate-win.netlify.app/)

## License

MIT. See [LICENSE](LICENSE).
