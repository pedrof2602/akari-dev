# Herramientas (inventario PARTE A)

Sesión A, 2026-10-21. La PARTE B rehace este inventario en `docs/TOOLS.md`.

## Entorno
| Herramienta | Estado |
|---|---|
| Node 22.23.1 | OK (REA pide 22.19+). |
| pnpm 12.14.0, npm 10.9.8 | OK |
| git 2.56.0, gh 2.97.0 (logueado) | OK |
| claude 2.1.306 (logueado con claude.ai) | OK |
| codex-cli 0.163.0 | **Faltaba**: instalado en `~/.local/bin` sin sudo. Sin login todavía. |
| Docker 29.9.1 | OK |
| `code` (VS Code) | **No está en el PATH**. "Abrir en mi editor" debe detectarlo y ofrecer configurar otro. |
| bun 1.4.3 | Instalado en `~/.local/bin` solo para intentar levantar Superset. La PARTE B no lo usa. |
| specify (GitHub Spec Kit) | Instalado (`~/.local/bin/specify`). |

## Herramientas de Claude Code
| Nombre | Qué hace (según su descripción) | Fase donde conviene |
|---|---|---|
| Spec Kit (`specify`) — la herramienta SDD | `specify init --here --integration claude` instala skills `speckit-constitution`, `-specify`, `-clarify`, `-plan`, `-tasks`, `-analyze`, `-implement`, `-checklist`, `-converge`, y carpeta `.specify/` con plantillas. | A: formato de las specs (historias, `FR-###`, `SC-###`). B: constitución, plan, tareas e implementación por fase. |
| Ponytail 5.3.2 (plugin) | Modo "lazy senior dev": la solución completa más chica, reutilizar antes de escribir. Skills: `ponytail`, `ponytail-review`, `ponytail-audit`, `ponytail-debt`, `ponytail-help`. Se activa por hook al iniciar sesión (nivel full). | B: invocar `/ponytail` al implementar cada fase y `/ponytail-review` al cerrarla. No recorta UX, a11y, i18n ni manejo de errores (lo dice el prompt). |
| REA (servidor MCP `rea`, skill `reverse-engineer-anything`) | Análisis de binarios, apps Electron (`capture_electron_scenario`, `inspect_electron_page`), web y procesos. CLI `rea-agents` no está cacheado (sería `npx rea-agents@latest`). | A/B: solo si el código no alcanza para entender un comportamiento en ejecución de Nimbalyst o Vibe Kanban. No hizo falta en A. |
| Context7 (MCP) | Docs actualizadas de librerías. | B: Electron, node-pty, xterm, @xyflow/react, i18next, better-sqlite3. |
| Skills `engineering:*` | architecture (ADR), system-design, testing-strategy, code-review, debug, documentation. | B: ARCHITECTURE.md, estrategia de tests, revisiones de fin de fase. |
| Skills `design:*` | accessibility-review, design-critique, ux-copy, design-system. | B: UX.md, textos ES/EN, pasada de pulido y a11y. |
| `run`, `claude-in-chrome` | Lanzar y manejar la app; navegador. | B: probar flujos a mano. |
| `security-review`, `code-review` | Revisión de cambios. | B: al cerrar fases con secretos o IPC. |
| Servidores MCP de claude.ai (Gmail, Drive, Canva, etc.) | Fuera de alcance para este proyecto. | — |

## Uso en la PARTE A
- Spec Kit: se usó su plantilla de spec (inicializada en el scratchpad, no en el repo) para dar forma a `docs/specs/`. Aportó estructura verificable (criterios `SC-###`).
- Context7 y WebFetch: hooks de Claude Code, OpenRouter, catálogos de skills. Aportaron.
- REA: no hizo falta (el código fuente alcanzó).
- Ponytail: activo por hook. En una fase sin código solo ayudó a mantener las notas cortas.
