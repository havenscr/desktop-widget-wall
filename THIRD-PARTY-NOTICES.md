# Third-party notices

Ridgeline is MIT licensed (see `LICENSE`). It ships with the components below, each under its own licence. The full text of every licence named here, with the copyright lines, is in `THIRD-PARTY-LICENSES.txt`. The installed app carries `LICENSE`, this file and `THIRD-PARTY-LICENSES.txt` in its resources folder.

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

387 crate versions (a crate that appears in two versions counts twice) from `cargo metadata` for the Windows target (x86_64-pc-windows-gnu), grouped by the licence expression each crate declares. An OR expression lets the user choose; an AND expression means every named licence applies, so those are listed by name.

| Licence field (spelling normalised) | Crates | Names |
| --- | --- | --- |
| (MIT OR Apache-2.0) AND Unicode-3.0 | 1 | unicode-ident |
| Apache-2.0 AND ISC | 1 | ring |
| Apache-2.0 AND MIT | 1 | dpi |
| BSD-3-Clause AND MIT | 1 | brotli |
| Apache-2.0 OR MIT | 276 | too many to list |
| MIT | 56 | too many to list |
| Unicode-3.0 | 18 | too many to list |
| MIT OR Unlicense | 6 | aho-corasick, byteorder, memchr, same-file, walkdir, winapi-util |
| BSD-3-Clause | 5 | alloc-no-stdlib, alloc-stdlib, curve25519-dalek, subtle, x25519-dalek |
| MPL-2.0 | 5 | cssparser, cssparser-macros, dtoa-short, option-ext, selectors |
| Apache-2.0 OR MIT OR Zlib | 4 | miniz_oxide, raw-window-handle, tinyvec, tinyvec_macros |
| ISC | 3 | libloading, rustls-webpki, untrusted |
| Apache-2.0 | 2 | cpal, tao |
| CDLA-Permissive-2.0 | 2 | webpki-roots |
| 0BSD OR Apache-2.0 OR MIT | 1 | adler2 |
| Apache-2.0 OR BSD-2-Clause OR MIT | 1 | zerocopy |
| Apache-2.0 OR CC0-1.0 OR MIT-0 | 1 | dunce |
| Apache-2.0 OR ISC OR MIT | 1 | rustls |
| BSD-3-Clause OR MIT | 1 | brotli-decompressor |
| Zlib | 1 | foldhash |

The MPL-2.0 crates are used unmodified and linked as libraries. webpki-roots (CDLA-Permissive-2.0) is a permissive data licence for Mozilla's CA list. Regenerate with `cargo metadata --format-version 1 --manifest-path src-tauri/Cargo.toml --filter-platform x86_64-pc-windows-gnu`.

## Fonts

Both fonts are under the SIL Open Font License 1.1. The licence text is in `wall/src/assets/fonts/OFL.txt`.

- Inter: Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)
- Oxanium: Copyright 2019 The Oxanium Project Authors (https://github.com/sevmeyer/oxanium)

## Map data

The horizon profiles in `wall/src/horizon/terrain/` (`west.json`, `south.json`, `pano.json`) were computed from the Terrain Tiles elevation dataset (Terrarium PNG tiles, zoom 11), hosted in the AWS Open Data Registry (https://registry.opendata.aws/terrain-tiles/) and originally produced by Mapzen. Attribution guidance: https://github.com/tilezen/joerd/blob/master/docs/attribution.md

Terrain Tiles lists USGS 3DEP as its source for the United States (the USGS data is public domain):

- 3DEP data courtesy of the U.S. Geological Survey

The dataset also draws on other sources elsewhere, credited as its guidance asks:

- SRTM data courtesy of the U.S. Geological Survey
- GMTED2010 data courtesy of the U.S. Geological Survey
- Global ETOPO1 terrain data U.S. National Oceanic and Atmospheric Administration

## Trademarks

The Spotify and YouTube glyphs (from Tabler Icons) are trademarks of their owners. Ridgeline is not affiliated with or endorsed by Spotify or YouTube.
