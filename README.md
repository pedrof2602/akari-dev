# Akari Dev

Desktop app for Linux (Electron + TypeScript + React) that orchestrates AI coding agents around **tasks** (goal → result) instead of terminals. Full spec: [`PROMPT.md`](PROMPT.md).

## Working protocol (single repo, clean-room)

The project is built in two separate Claude Code sessions (see `PROMPT.md`):

1. **PART A, research.** Output goes to `docs/specs/` (behavior specs, written in own words) and `docs/research/` (notes on MIT/Apache/official-doc references). Superset is studied only here; its notes live in `research-superset/` and its clone in `refs/`. **Both folders are git-ignored and must never be committed.**
2. **PART B, build.** A fresh session that reads only `docs/specs/` and `docs/research/`. It must not clone, open, search or download anything from Superset.

Start each part with a new session and the message: `Leé PROMPT.md y ejecutá la PARTE A.` / `Leé PROMPT.md y ejecutá la PARTE B.`

Part A must finish (including `docs/specs/AUDITORIA.md`) and be merged before Part B starts.

## Status

- [ ] PART A: research and specs
- [ ] PART B: build

## Acceso directo (GNOME)

`scripts/install-desktop.sh` agrega «Akari Dev» a las aplicaciones (con su ícono) y abre la app con `pnpm start` desde el código del proyecto. Se corre una vez, desde `~/Proyectos/akari-dev` (o pasándole la ruta del proyecto); si movés la carpeta, volvé a correrlo.
