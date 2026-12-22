# Shixi (时习)

> *To learn and practice it in time — is that not a joy?* (Analects)

**Shixi** is a single-file, offline-first quiz / practice app: open one HTML file and start studying.
It ships with spaced repetition (FSRS), a knowledge-tree unlock map, full-paper mock exams, a mistake notebook,
memory cards, study reports, and progress import/export.

- **Single file, zero runtime dependencies**: double-click `index.html` (all CSS / JS / fonts / GSAP inlined, no network requests).
- **Mobile build**: `shixi-mobile.html` inlines the bank and images into one file — copy it to your phone and open in a browser.
- **Scope of this public repository**: code + build toolchain + **minimal sample data** (`sample/`, self-authored demo questions, not real exam papers).
  Real question banks and textbook materials are not distributed here for copyright reasons.
- **Live demo**: <https://1273984347.github.io/shixi/> (GitHub Pages, running on `sample/`)

## Screenshots

| Home (study map · daily plan) | Quiz with instant feedback |
|---|---|
| ![Home](assets/screenshots/home-desktop.png) | ![Quiz feedback](assets/screenshots/quiz-feedback.png) |

| Mobile home | Mobile quiz |
|---|---|
| ![Mobile home](assets/screenshots/mobile-home.png) | ![Mobile quiz](assets/screenshots/mobile-quiz.png) |

> `index.html` / `shixi-mobile.html` in this repository are demo builds from the self-authored `sample/` data
> (covering courses 15043 / 15044 / 15040 / 101 / 201 plus 808 & 00504 lecture cards, with single-choice, multiple-choice,
> matching, cloze and essay questions). See [DEVELOPMENT.md](DEVELOPMENT.md) for wiring your own question bank.

## Features

- **Learn**: knowledge tree / year-paper tree, full mock exams (assembled per subject structure, timed and scored), memory card decks (key-point cards, lecture cards, current-affairs cards, etc.).
- **Practice**: node quizzes with resume support, pre-exam sprint, multiple-choice / matching / fill-in / essay question types.
- **Review**: mistake notebook with FSRS scheduling (graduates when stability is reached), pre-exam sweep, analytics dashboard (mastery heatmap / weak points).
- **Progress**: practice heatmap, daily quotas, exam countdown, multi-exam-period management, weekly / monthly / yearly reports, backup export & import.

## Quick Start

```bash
# Option 1: open the demo artifacts already committed
#   open index.html in a browser (desktop), or send shixi-mobile.html to your phone

# Option 2: rebuild / develop locally
npm install
npx playwright install chromium   # only needed for tests
npm run build                     # rebuild all generated artifacts from sample/
npm test                          # regression suites + gates
```

## Repository Layout

| Path | Description |
|---|---|
| `src/` | App source (HTML template, CSS, JS, data, font styles, vendor) |
| `scripts/` | Build & packaging scripts (assemble `index.html`, inline mobile build, icons/fonts/assets helpers, public export & release tools) |
| `lib/` | Question-bank pipeline modules (single source of paths, parsers, dedupe, frequency, etc.) |
| `tests/`, `tools/` | Regression suites and diagnostic / probe tools |
| `sample/` | Minimal public sample data (self-authored, not real exams) |
| `assets/`, `fonts/` | UI assets and font license texts |
| `packages/shixi-core/` | Pure-function core package extracted from the app kernel (generated; require-able from Node) |
| `data/` | Node definitions and per-subject rule tables |

## Documentation

- [README.md](README.md) — 简体中文说明
- [DEVELOPMENT.md](DEVELOPMENT.md) — environment, data root, build/test commands, optional Python dependencies
- [CONTRIBUTING.md](CONTRIBUTING.md) — contribution guidelines
- [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) — third-party components and font licenses
- [LICENSE](LICENSE) — MIT (covers project-owned code and self-authored content only)

## Disclaimer

- This is a personal open-source project, **not affiliated with any exam authority, university, publisher, or commercial training organization**.
- Gamified learning UI patterns are inspired by common study products; no affiliation or partnership is implied.
- `sample/` contains self-authored demo data and does not represent any real exam; this repository does not include past exam papers or textbook excerpts.
