# Codex CLI (modo Segunda opinión)

Repo: https://github.com/openai/codex · commit `d138398` · Licencia **Apache-2.0** (tiene `NOTICE`: incluirlo si se copia código) · Instalado: codex-cli 0.163.0 en `~/.local/bin` (`npm install -g --prefix ~/.local @openai/codex`).

## Respuestas (detalle y fuentes en `verified.md`)
- Config: `CODEX_HOME` (default `~/.codex`). La app puede usar su propio `CODEX_HOME` solo si hace falta aislar; por defecto usar el del usuario para que valga su login de ChatGPT. No ubicarlo bajo `/tmp`: Codex se niega a crear helpers ahí.
- Login sin leer tokens: `codex login status` (exit 0/1).
- Salida estructurada: `codex exec --json` (eventos JSONL) + `-o <archivo>` para el mensaje final + `-C <worktree>` + `-s read-only|workspace-write`.
- Continuar: `codex exec resume <id> "<prompt>"` o `--last`.
- Aprobaciones en vivo: solo con `codex app-server` (JSON-RPC, experimental), como Vibe Kanban.

## Decisión para v1
- Segunda opinión = `codex exec --json -C <worktree> -s read-only` para revisar y auditar (no edita), y `-s workspace-write` cuando la receta le pide construir. Chat nativo a partir de los eventos JSONL. Si el formato no alcanza, caer a terminal embebida con `codex` interactivo.
- Entorno: sin `OPENAI_API_KEY` ni otras keys (ver `buildChildEnv`).
- No se probó una ejecución real: Codex no está logueado en esta máquina (`codex login status` → Not logged in). Pendiente en el onboarding de la PARTE B.
