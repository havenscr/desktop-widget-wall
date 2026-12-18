# Ridgeline

Ridgeline is a Windows desktop dashboard for a wide strip display. It shows your tasks, meetings, music, home and studio controls on one borderless window, and it is built with Tauri (Rust) and a Vite, React and TypeScript front end.

A full README is coming. Until then:

- **Platform:** Windows 10 or 11, x64 (WebView2 is bundled by the installer).
- **Privacy:** see [PRIVACY.md](PRIVACY.md).
- **Front end docs:** [docs/DEVELOPING.md](docs/DEVELOPING.md).

## Build from source

You need Node.js 22, the Rust stable toolchain and the Visual Studio C++ build tools.

```bash
npm ci                  # the Tauri CLI
npm --prefix wall ci    # front end dependencies
npm run dev             # run in development
npm run build           # build the installers (MSI and NSIS)
```

Checks for the front end run from `wall/` (`npm run typecheck`, `npm test`, `npm run build`). Rust tests run with `cargo test --manifest-path src-tauri/Cargo.toml`, after `npm --prefix wall run build` (the Tauri build reads `wall/dist`).

## Archive

Widget Wall 1, the first version, is retired and gets no updates. Its last source is at https://github.com/havenscr/desktop-widget-wall/tree/widget-wall-1-final . This repository is now only about Ridgeline.

## Licence

MIT, see LICENSE. Third-party notices: THIRD-PARTY-NOTICES.md.
