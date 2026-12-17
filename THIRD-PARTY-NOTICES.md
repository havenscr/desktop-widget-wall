# Third-party notices

Ridgeline is MIT licensed (see `LICENSE`). It ships with the components below, each under its own licence. The full licence text of every package is in its own repository or package.

## Front end packages (shipped in the bundle)

| Package | Licence | Copyright |
| --- | --- | --- |
| react | MIT | Copyright (c) Meta Platforms, Inc. and affiliates |
| react-dom | MIT | Copyright (c) Meta Platforms, Inc. and affiliates |
| scheduler | MIT | Copyright (c) Meta Platforms, Inc. and affiliates |
| zustand | MIT | Copyright (c) 2019 Paul Henschel |
| @tabler/icons-react | MIT | Copyright (c) 2020-2026 Paweł Kuna |
| @tauri-apps/api | Apache-2.0 OR MIT | Copyright (c) 2017 - Present Tauri Apps Contributors |

## Rust crates (shipped in the Windows build)

Counted from `cargo metadata` for the Windows target, about 440 crates. Licence fields as the crates declare them:

| Licence | Crates |
| --- | --- |
| MIT, or MIT OR Apache-2.0 (any order or spelling) | about 330 |
| Unicode-3.0 | 18 |
| BSD-3-Clause | alloc-no-stdlib, alloc-stdlib, curve25519-dalek, subtle, x25519-dalek (brotli and brotli-decompressor: BSD-3-Clause with MIT) |
| MPL-2.0 | cssparser, cssparser-macros, dtoa-short, option-ext, selectors |
| ISC | libloading, rustls-webpki, untrusted (ring: Apache-2.0 AND ISC) |
| Apache-2.0 only | cpal, tao |
| Zlib (alone or as one choice) | foldhash, miniz_oxide, tinyvec, tinyvec_macros, raw-window-handle |
| Unlicense OR MIT | aho-corasick, byteorder, memchr, winapi-util, same-file, walkdir |
| CDLA-Permissive-2.0 | webpki-roots (data of Mozilla's CA list) |
| Other permissive choices | adler2 (0BSD OR MIT OR Apache-2.0), dunce (CC0-1.0 OR MIT-0 OR Apache-2.0) |

The MPL-2.0 crates are used unmodified and linked as libraries. webpki-roots is the one licence outside the usual list (CDLA-Permissive-2.0); it is a permissive data licence. Regenerate the list with `cargo metadata --format-version 1 --manifest-path src-tauri/Cargo.toml --filter-platform x86_64-pc-windows-gnu`.

## Fonts

Both fonts are under the SIL Open Font License 1.1. The licence text is in `wall/src/assets/fonts/OFL.txt`.

- Inter: Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)
- Oxanium: Copyright 2019 The Oxanium Project Authors (https://github.com/sevmeyer/oxanium)

## Trademarks

The Spotify and YouTube glyphs (from Tabler Icons) are trademarks of their owners. Ridgeline is not affiliated with or endorsed by Spotify or YouTube.
