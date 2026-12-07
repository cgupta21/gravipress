<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/brand/logo-horizontal-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="public/brand/logo-horizontal-light.png" />
  <img alt="Gravipress" src="public/brand/logo-horizontal-light.png" width="260" />
</picture>

# Gravipress

**Engineered to be smaller.**

Privacy-first file compression, directly in your browser.

[![Version](https://img.shields.io/badge/production-v1.3.2-ffc93c?labelColor=2b2d21)](https://gravipress.pages.dev/)
[![CI](https://github.com/cgupta21/gravipress/actions/workflows/ci.yml/badge.svg?branch=release/v1.0-non-multimedia)](https://github.com/cgupta21/gravipress/actions/workflows/ci.yml?query=branch%3Arelease%2Fv1.0-non-multimedia)
[![License](https://img.shields.io/badge/license-MIT-d9dadc?labelColor=2b2d21)](LICENSE)
[![Privacy](https://img.shields.io/badge/privacy-local--first-2b2d21?labelColor=1c1e17)](https://gravipress.pages.dev/)
[![Hosting](https://img.shields.io/badge/hosting-Cloudflare%20Pages-ffc93c?labelColor=2b2d21)](https://gravipress.pages.dev/)

[**Launch Gravipress**](https://gravipress.pages.dev/) · [Report an issue](https://github.com/cgupta21/gravipress/issues) · [Source code](https://github.com/cgupta21/gravipress/tree/release/v1.0-non-multimedia)

<br />

<img alt="Gravipress social preview" src="public/social-preview.png" width="720" />

</div>

## Overview

Gravipress is a browser-based file compression toolkit for PDF documents, raster images, native browser audio/video, batch queues, and lossless archives. Its industrial olive (`#2b2d21`), silver (`#d9dadc`), and yellow (`#ffc93c`) hydraulic-press interface connects visual feedback with real compression progress. File processing takes place locally on the user's device, without an application server, account, or remote file storage.

## Features

| Capability         | Production v1.3.2                                                               |
| ------------------ | ------------------------------------------------------------------------------- |
| PDF compression    | Structural optimization and adaptive image-based compression                    |
| Image optimization | Quality controls, aspect-ratio resizing, and target-size optimization           |
| Video compression  | Browser-native WebCodecs VP8 / VP9 WebM compression with Opus audio             |
| Audio compression  | Browser-native WebCodecs Opus (WebM / OGG) and uncompressed PCM WAV conversion  |
| Batch processing   | Up to 20 files (100 MB combined), with progress, cancellation, and retry        |
| ZIP archives       | Files and nested folders with configurable DEFLATE compression levels           |
| GZIP               | Single-file `.gz` stream compression                                            |
| Local processing   | 100% browser-side execution, lazy-loaded engines, and direct local downloads    |

## Supported formats

| Tool   | Supported Input Formats                                                   | Output Formats                                                        |
| ------ | ------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| PDF    | `.pdf`                                                                    | `.pdf`                                                                |
| Images | `.jpg`, `.jpeg`, `.png`, `.webp`, `.avif`                                 | `.jpg`, `.png`, `.webp`, `.avif` (browser-dependent encoding support) |
| Video  | `.mp4`, `.webm`, `.mov`, `.mkv` (`video/*`)                               | `.webm` (VP8 / VP9; browser-dependent WebCodecs support)              |
| Audio  | `.mp3`, `.wav`, `.ogg`, `.m4a`, `.opus`, `.flac` (`audio/*`)              | `.webm` (Opus), `.ogg` (Opus), `.wav` (PCM)                           |
| ZIP    | General files and nested folders                                          | `.zip`                                                                |
| GZIP   | Single file                                                               | `.gz`                                                                 |

Animated image optimization (animated GIF/APNG/animated WebP/AVIF) and H.264, AAC, or MP3 output encoding are not supported. Multimedia files may also be packaged as ordinary files inside ZIP or GZIP archives.

## Compression methods

| Preset   | PDF                                                                                                   | Images                                                                       |
| -------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Light    | Structure-only optimization (`pdf-lib` object streams)                                                | Conservative quality settings (`0.90`); lossless PNG re-encoding (`upng-js`) |
| Balanced | Structural optimization first, then ~144 DPI (`0.75` JPEG) with bounded adaptive fallback when needed | Balanced encoding quality (`0.78`) and PNG palette quantization              |
| Maximum  | Structural optimization first, then ~96 DPI (`0.50` JPEG) with bounded adaptive fallback when needed  | Aggressive quality (`0.55`) and palette reduction                            |

The PDF engine compares valid candidates and retains the original file when no smaller valid output is produced. Image target-size mode uses bounded adaptive search (`6` attempts max) and is best-effort rather than guaranteed. ZIP offers **Store only** (`0`), **Fast** (`1`), **Balanced** (`6`), and **Maximum** (`9`) DEFLATE levels via `fflate`.

## Performance

Selected historical archive benchmarks using Maximum ZIP compression (DEFLATE level 9):

| Test fixture          | Space saved |
| --------------------- | ----------: |
| 1 MB technical text   |       88.6% |
| 5 MB telemetry CSV    |       85.0% |
| 10 MB structured JSON |       94.8% |
| 256 KB random binary  |        0.0% |

These are previously recorded fixture-specific measurements, not guarantees or newly executed benchmarks. Results vary with content, prior compression, device, and browser. Already-compressed files may see little or no size reduction.

### Lighthouse & PageSpeed Insights

Dated laboratory results recorded via Google PageSpeed Insights on **27 November 2026** for [`https://gravipress.pages.dev/`](https://gravipress.pages.dev/):

| Metric / Category | Mobile | Desktop |
| ----------------- | -----: | ------: |
| Performance       |    100 |     100 |
| Accessibility     |    100 |     100 |
| Best Practices    |    100 |     100 |
| SEO               |    100 |     100 |
| Agentic browsing  |    3/3 |     3/3 |
| LCP               |   0.8s |    0.2s |

These are dated laboratory measurements under standardized PageSpeed Insights conditions; real-world field timings vary by device, network, and browser.

## Privacy and architecture

Gravipress processes selected files locally in your browser. Compression does not upload file contents to a remote server, and no uploaded files are persisted in `localStorage` or `IndexedDB`. The application itself is delivered over HTTPS as a static site with a strict Content Security Policy configured in [`public/_headers`](public/_headers).

```mermaid
flowchart TD
    A[Static application on Cloudflare Pages] --> B[Browser interface]
    B --> C[PDF engine]
    B --> D[Image engine]
    B --> E[Archive worker]
    C --> F[Local download]
    D --> F
    E --> F
```

The application uses binary signature validation, bounded processing limits, archive path sanitization, and cancellation controls to reduce avoidable processing risks. No application database or authentication service is required.

## PWA & Offline Mode

Gravipress is an installable Progressive Web App (PWA) with optional, user-triggered offline compression:

- **Installable app:** Use **Install App** in supported Chromium/Edge browsers, or Safari's **Add to Home Screen** (iOS/iPadOS) / **File → Add to Dock…** (macOS). Desktop Firefox does not support native PWA installation.
- **Optional offline preparation (~5.8 MB):** Click **Enable Offline Mode** to download and verify all required static application assets (PDF.js workers, CMaps, standard fonts, image, batch, archive, and native multimedia engines) into browser Cache Storage. Assets are not bulk-downloaded on first visit.
- **Offline compression:** Once **Offline Ready** is shown, PDF, image, batch, ZIP, GZIP, and browser-supported native video (VP8/VP9 WebM) / audio (Opus WebM/OGG, PCM WAV) work without an internet connection. User-selected files and compressed outputs are never cached.
- **Browser & codec notes:** Native multimedia relies on browser-native WebCodecs (`VideoEncoder`/`AudioEncoder`) and `mediabunny` (`MPL-2.0`); H.264, AAC, and MP3 output encoding are not supported, and physical macOS/iOS Safari WebCodecs support has not been hardware-verified.
- **Cache management & updates:** Use **Remove Offline Data** to clear optional offline assets while preserving the core shell. When a new build is detected, a top notification banner (**New version available — Update now**) lets you activate the update once active compression, batch/archive work, or offline preparation finishes (and requires other open Gravipress tabs/windows to be idle or closed). Offline resources may need to be prepared again after updating. Browsers may evict Cache Storage under low disk space; readiness is revalidated on load.

## Technology stack

| Layer                | Technology                                                        |
| -------------------- | ----------------------------------------------------------------- |
| Interface            | HTML, CSS, JavaScript                                             |
| Build tooling        | Vite (`vite` `^6.0.0`)                                            |
| PDF processing       | `pdf-lib` (`^1.17.1`), `pdfjs-dist` (`^6.5.438`)                  |
| Image processing     | HTML5 Canvas API, `upng-js` (`^2.1.0`)                            |
| Audio / Video        | Browser WebCodecs API, `mediabunny` (`1.66.5`, MPL-2.0), Web Workers |
| Archive processing   | `fflate` (`^0.8.3`), Web Workers                                  |
| Testing & formatting | Node.js test runner, Playwright (`^1.65.1`), Prettier (`^3.10.1`) |
| Production hosting   | Cloudflare Pages                                                  |

## Getting started

### Prerequisites

- Node.js 18 or later (Node.js 22 recommended).
- npm and a modern browser with ES modules, HTML5 Canvas, and Web Worker support.

### Local development

```bash
git clone https://github.com/cgupta21/gravipress.git
cd gravipress
git checkout release/v1.0-non-multimedia
npm ci
npm run dev
```

Open the local URL printed by Vite.

### Testing and building

```bash
npm test
npm run format:check
npm run build
npm run preview
```

For browser E2E testing, install Playwright browsers and run the configured suite:

```bash
npx playwright install
npm run test:e2e
```

## Deployment

The production website is hosted on Cloudflare Pages from the `release/v1.0-non-multimedia` branch.

| Setting              | Value                                |
| -------------------- | ------------------------------------ |
| Production branch    | `release/v1.0-non-multimedia`        |
| Framework preset     | Vite (or None)                       |
| Build command        | `npm run build`                      |
| Output directory     | `dist`                               |
| Environment variable | `NODE_VERSION=22`                    |
| Security headers     | [`public/_headers`](public/_headers) |
| Production URL       | https://gravipress.pages.dev/        |

The generated static `dist/` output can also be hosted on any compatible static hosting service.

## Processing limits and compatibility

| Resource                |                                                       Limit |
| ----------------------- | ----------------------------------------------------------: |
| PDF input               | 250 MiB / 200 pages / 8192 px max side / 24 MP rendered page |
| Individual image        |             50 MB / 8192 px max side / 32 MP decoded pixels |
| Native single video     | 500 MiB (524,288,000 B) with OPFS / 100 MiB fallback / 600s / 1920 px max |
| Native audio            |                                    100 MiB / 300s / 1920 px max video side |
| Batch queue             |                                  20 files / 100 MB combined |
| Archive input           |                                 250 files / 100 MB combined |
| Individual archive file |                                                       50 MB |
| Archive folder depth    |                                                   12 levels |

Mobile devices may have lower practical memory capacity. Chromium has been verified up to 495.50 MiB with OPFS streaming; Firefox has been verified on small-video encoding (large-video reliability remains unverified); physical macOS/iOS Safari and mobile hardware remain unverified. Large-video processing uses incremental `BlobSource` reads, temporary browser-local OPFS storage (cleaned on reset/cancellation, though files may survive unexpected browser termination until subsequent orphan recovery), a progress watchdog, and a 30-minute absolute timeout. All non-video limits (Audio 100 MiB, PDF 100 MB, Image 50 MB, Batch 100 MB, Archive 100 MB) remain unchanged.

**Important:** Rasterized PDF compression (`Balanced` / `Maximum` on image-heavy PDFs) can remove searchable text, links, forms, and accessibility structure. Encrypted PDFs are rejected, and processing signed PDFs may invalidate digital signatures. Image re-encoding strips EXIF/IPTC/XMP metadata and normalizes output to sRGB. AVIF output depends on browser-native `canvas.toBlob('image/avif')` support.

## Project structure

```text
gravipress/
├── public/                     # Static assets, icons, _headers, licenses, sitemap.xml
├── src/
│   ├── components/             # Batch, archive, and media workspace UI controllers
│   ├── config/                 # Presets and processing limits
│   ├── engines/                # PDF, image, batch, archive, and native-media engines
│   ├── state/                  # Processing queue state
│   ├── utils/                  # File, image, path, and download helpers
│   ├── workers/                # Web Workers (archive.worker.js, native-media.worker.js)
│   ├── main.js                 # Application orchestration and safe PWA update lifecycle
│   ├── style.css               # Industrial palette and hydraulic press UI
│   └── sw-template.js          # Service worker offline cache and cross-client update guard
├── tests/                      # Node unit tests and Playwright E2E suites
├── index.html                  # Application entry point and SEO metadata
├── LICENSE                     # MIT application license
├── SECURITY.md                 # Vulnerability reporting guidance
├── package.json                # Dependencies and npm scripts
├── playwright.config.js        # Browser test configuration
├── THIRD_PARTY_LICENSES.md     # Third-party dependency notices
└── vite.config.js              # Build and preview server configuration
```

## Roadmap

- Improve accessibility, mobile usability, and browser compatibility.
- Expand documentation, performance testing, and search discoverability.
- Verify WebCodecs multimedia behavior on physical macOS and iOS Safari hardware.

## Contributing

Bug reports, feature suggestions, and pull requests are welcome. For substantial changes, open an issue first to discuss the proposed approach. Include reproduction steps and browser details when reporting bugs, and use non-sensitive test files. See [SECURITY.md](SECURITY.md) for security vulnerability reporting. Run `npm test` and `npm run format:check` before submitting changes.

## License

Gravipress v1.3.2 is licensed under the [MIT License](LICENSE). See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) and `public/licenses/` for third-party copyright notices and license texts.

---

<div align="center">

**Gravipress — Less space. More room.**

[gravipress.pages.dev](https://gravipress.pages.dev/)

</div>
