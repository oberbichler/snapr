<p align="center">
  <img src="design/icon-256.png" width="128" height="128" alt="Snapr icon">
</p>

<h1 align="center">Snapr</h1>

<p align="center">
  Capture, annotate and share screenshots – in seconds.
</p>

<p align="center">
  <a href="https://github.com/oberbichler/snapr/releases/latest"><img src="https://img.shields.io/github/v/release/oberbichler/snapr?color=e6286e&label=release" alt="Release"></a>
  <a href="https://github.com/oberbichler/snapr/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/oberbichler/snapr/ci.yml?branch=main&label=CI" alt="CI"></a>
  <img src="https://img.shields.io/badge/macOS-13%2B-000?logo=apple" alt="macOS 13+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-ISC-blue" alt="License: ISC"></a>
</p>

<p align="center">
  <img src="design/screenshot.png" width="860" alt="Snapr editor with annotations">
</p>

---

Press **⌘⇧2**, drag a region, mark it up, hit **⌘C** – and paste it into Slack, Jira or your docs.
Inspired by Skitch, Napkin, Shottr and CleanShot.

## Features

- **Arrows** – clean or tapered, straight or curved
- **Text, rectangles, pen, highlighter** in a calm, modern style
- **Redact & pixelate** sensitive details
- **Call-outs** (circle or pill) and a **magnifier** with a separate source
- **Stamps & steps** ✓ ✕ ? ! 1 2 3 – like Skitch
- **Spotlight** – dim everything but what matters
- **Backgrounds** – gradients, blur, solid colors, paper
- **Export** to the clipboard or as PNG/JPEG with a custom file name template
- Available in **8 languages**, light and dark

## Installation

```sh
brew install --cask oberbichler/tap/snapr
```

Or download the `.dmg` from the [releases page](https://github.com/oberbichler/snapr/releases).

On the first screenshot macOS asks for the **Screen Recording** permission – allow it once, restart Snapr, done.

## Shortcuts

| | |
|---|---|
| **⌘⇧2** | Screenshot (anywhere) |
| **⌘C** · **⌘S** | Copy · Save |
| **A R T P E H X C S F L** | Arrow · Rectangle · Text · Pen · Marker · Highlighter · Pixelate · Call-out · Stamp · Spotlight · Magnifier |
| **1–6** · **[ ]** | Color · Size |
| **⌘Z** · **⌫** | Undo · Delete |

## Building from source

```sh
npm install && npm run build
cd src-tauri && cargo run
```

`npm run check` runs type checks, tests, `rustfmt` and `clippy`; `npm run release` builds the `.app` and `.dmg`.

## License

[ISC](LICENSE)
