# Herramientas (inventario PARTE B)

Sesión B, 2026-10-21, Fedora 44 (Wayland), x86_64.

## Entorno
| Herramienta | Versión | Estado |
|---|---|---|
| Node | 22.23.1 | OK |
| pnpm | 12.14.0 | OK. Exige aprobar scripts de build (`allowBuilds` en `pnpm-workspace.yaml`): aprobados `electron`, `esbuild`, `node-pty`, `better-sqlite3`; denegado `electron-winstaller`. |
| git / gh | 2.56.0 / 2.97.0 (logueado) | OK |
| claude | 2.1.306 (logueado) | OK |
| codex | 0.163.0 | Instalado, **sin login** (`codex login status` → exit 1). |
| `code` | — | No está en el PATH. La app lo detecta y ofrece otro editor. |
| gcc, make, python3 | sistema | OK para recompilar `node-pty` y `better-sqlite3`. |
| ImageMagick, Pillow | sistema | Usados solo para generar `resources/icon.png`. |

Versiones del stack elegidas: Electron 44.9.1 (la 45 estable aún no la resolvía pnpm: instalaba un beta), electron-vite 6, Vite 8, React 19.3, TypeScript **6.0.3** (TS 7 rompe typescript-eslint 8), vitest 5, Playwright 1.64, node-pty 1.1, better-sqlite3 13, xterm 6, @xyflow/react 12, i18next 26, zod 4.

## Herramientas de Claude Code
| Nombre | Qué hace (según su descripción) | Fase donde conviene |
|---|---|---|
| Ponytail 5.3.2 (plugin `ponytail@ponytail`) | "Lazy senior dev": la solución completa más chica; skills `ponytail`, `ponytail-review`, `ponytail-audit`, `ponytail-debt`. Se activa por hook al iniciar la sesión. | Todas (implementación y revisión de cierre). |
| Spec Kit (`specify`, CLI en `~/.local/bin`) | Scaffold de SDD: `specify init` instala comandos `speckit-*` (constitution, specify, plan, tasks, implement…). | B: forma de las specs y del plan por fase. |
| Context7 (MCP) | Docs actualizadas de librerías. | B: electron-vite, hooks de Claude Code. |
| REA (MCP `rea` + skill) | Análisis de apps instaladas, Electron, web. | Solo si el código no alcanza. |
| Skills `engineering:*`, `design:*`, `code-review`, `security-review`, `run` | Arquitectura, testing, revisión, accesibilidad, copy, lanzar la app. | B: cierre de fases. |
| MCP de claude.ai (Gmail, Drive, Canva, Calendar, etc.) | Fuera de alcance. | — |

## Uso por fase
- **Fase 1–2**: Context7 (config de electron-vite 6 y esquema de hooks `StopFailure`/`Notification`) aportó: confirmó campos `error` y `notification_type`. Ponytail activo por hook: mantuvo el código sin dependencias de más (sin router, sin store externo, sin librería de diff de UI). Spec Kit: no se corrió `specify init` en el repo (instalaría skills y `.specify/` sin aportar más que las specs que ya están en su formato); se siguió su estructura (historias, FR, SC) para ARCHITECTURE/UX y el plan por fases. REA no hizo falta. Playwright (`_electron`) fue la herramienta más útil: encontró un bug real de ajustes (ver ASSUMPTIONS).
- **Fase 3**: Ponytail-review al cierre de la fase 1 encontró 2 bugs reales (squash que borraba cambios locales, reconciliación que pisaba tareas vivas) y 8 mejoras; todo corregido con tests de regresión. Playwright con binarios simulados (`gh`, `code`) cubre issue → tarea y abrir en el editor; se confirmaron los flags de `gh` con su `--help`.
- **Selector de modelo**: Context7 (docs de OpenRouter) confirmó `GET /api/v1/models` con `sort=coding-high-to-low`, `supported_parameters` y `reasoning.supported_efforts`; `claude --help` y `codex debug models` dieron el resto. Playwright verificó con los binarios simulados que el modelo y el esfuerzo llegan como argumentos.
- **Fase 4**: Playwright con acceso al proceso principal (`app.evaluate`) para disparar el clic de una notificación real y comprobar el contador del título; la regla de cuándo avisar quedó como función pura con test en vitest.
- **Fase 5**: `gh api` para verificar que las habilidades del índice local existen; curl para el formato real de claudeskills.info; vitest con un repo bare local detrás de un `insteadOf` (sin red) para el flujo completo; Playwright con el mismo truco y `CLAUDE_CONFIG_DIR` temporal para no tocar `~/.claude`.
- **Fase 6**: Context7 para la API de @xyflow/react 12 y el input del hook `Stop` de Claude Code. El e2e de recetas encontró un bug real (el "exit" tardío de una sesión vieja desconectaba la nueva al cambiar de modelo), con test de regresión que falla sin el arreglo.
- **Fase 7**: Context7 para la barra de estado de Claude Code (`rate_limits`), el protocolo de `codex app-server` y `GET /api/v1/key` de OpenRouter; `codex app-server generate-json-schema` para los nombres exactos de los campos y una prueba real del handshake. Los tests encontraron dos carreras en el arranque de sesiones (ver ASSUMPTIONS).
- **Rutinas (Grok Bot)**: REA no aplicó. Grok Bot es un servicio en la nube, sin binario, bundle ni app local que analizar; se investigó con búsqueda web y lectura de artículos (`docs/research/grokbot.md`). Ponytail sí: sin dependencias nuevas (el reloj es un `setInterval` de 60 s).
