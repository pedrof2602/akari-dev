# Arquitectura

Electron + TypeScript strict + React. Un proceso principal (Node) que hace todo el trabajo con git, agentes y disco, una interfaz React sin acceso a Node, y un preload que solo reenvía canales conocidos.

## Procesos

```
┌──────────────── Electron main ────────────────┐      ┌── renderer (React) ──┐
│ index.ts   ventana, instancia única, cierre   │ IPC  │ App / screens /       │
│ app.ts     servicios + handlers IPC (zod)     │◀────▶│ components            │
│ tasks.ts   ciclo de vida de tareas            │      │ store.ts (estado)     │
│ agents/*   sesiones de agente por proveedor   │      └───────────────────────┘
│ hooks.ts   socket Unix para hooks de Claude   │◀── akari-hook.cjs (lo lanza claude)
└──────┬──────────────┬─────────────────────────┘
       │ node-pty     │ child_process (pipes)
   claude (suscripción)   claude -p (OpenRouter / Anthropic API) · codex exec --json (ChatGPT) · git · gh
```

## Módulos (`src/main`) y qué especificación implementan

| Módulo | Qué hace | Spec |
|---|---|---|
| `paths.ts` | Rutas XDG + `AKARI_DATA_DIR` | plataforma-linux FR-001..006 |
| `db.ts` | SQLite (WAL, FK, migraciones con backup) | datos-locales |
| `settings.ts` | JSON atómico validado con zod, recuperación de corruptos | datos-locales FR-004 |
| `secrets.ts` | Keys con `safeStorage`; sin llavero real → solo memoria | plataforma-linux FR-010/011 |
| `logger.ts` | Logs locales rotados con filtro de secretos | datos-locales FR-006 |
| `shellEnv.ts` | Entorno del login shell (`env -0`, timeout) | lanzamiento FR-001..004 |
| `childEnv.ts` | `buildChildEnv` puro: lista blanca + proveedor + eliminaciones finales | lanzamiento FR-010..019 |
| `launcher.ts` | Binario, args (`--model`/`--effort`, `-m`/`model_reasoning_effort`), entorno y settings de sesión por proveedor | lanzamiento FR-020..024 |
| `agents/quality.ts` | `claude` en pty; estados por hooks | estado-del-agente FR-004 |
| `agents/streamJson.ts` | `claude -p` stream-json + protocolo de control (permisos) | estado-del-agente FR-006 |
| `agents/codex.ts` | `codex exec --json` / `exec resume` | lanzamiento FR-022 |
| `hooks.ts` + `resources/hook/akari-hook.cjs` | Socket 0600 con token por sesión; script que siempre sale 0 | estado-del-agente FR-001..003 |
| `procTree.ts` | Árbol de procesos por `/proc`, cierre SIGHUP→TERM→KILL, huérfanos | procesos-y-terminales FR-006/007 |
| `git.ts` | worktrees, slug, diff vs base con índice temporal, init | tareas-y-worktrees, revision-y-git |
| `tasks.ts` | Crear (transacción), preparar, estados, aceptar (merge/PR), descartar, reconciliar | tareas-y-worktrees, estado-del-agente, revision-y-git |
| `review.ts` | Orden y categoría de archivos, estadísticas, resumen con OpenRouter | revision-y-git FR-010..013 |
| `projectConfig.ts` | `akari.json` + override local; comandos de preparación/limpieza | tareas-y-worktrees FR-008 |
| `risk.ts` | Riesgo de comandos | estado-del-agente FR-007 |
| `models.ts` | Catálogo del selector: alias de Claude, `codex debug models`, OpenRouter `/api/v1/models` por puntaje de programación, con caché | decisión de PARTE B (ver abajo) |
| `github.ts` / `tools.ts` | `gh` (issues, PR), detección de herramientas y login sin leer tokens | PROMPT §7, onboarding |
| `skills.ts` (+ `skills-index.json`) | Catálogo (claudeskills.info, índice local de respaldo), vista previa desde GitHub con clon parcial, chequeo por reglas, instalar/activar/desinstalar con un adaptador de destino (`SkillTarget`, v1 Claude Code) | PROMPT §6 |
| `notices.ts` | Cuándo avisar (sonido, notificación) | estado-del-agente FR-011, plataforma-linux FR-040..042 |
| `recipes.ts` | Recetas incluidas y propias, texto de cada paso con variables, modelo por paso (o el de tareas nuevas), avance y "Aprobar y continuar" | PROMPT §5 |
| `usage.ts` | Cupo de las suscripciones (Claude por su barra de estado, Codex por `codex app-server`) y gasto de OpenRouter (`/api/v1/key`); tope mensual | PROMPT §9 |

## IPC
`src/shared/ipc.ts` define cada canal con su esquema zod. El principal valida toda entrada, rechaza remitentes que no sean la ventana propia y devuelve `{ok, data} | {ok:false, code, detail}`; la interfaz traduce `code` con `errors.<code>`. Eventos del principal: `task:changed`, `task:entry`, `task:changes`, `task:stale`, `term:data`, `term:exit`, `nav:openTask`, `app:sound`, `app:envReady`.

## Modelo de datos (SQLite)
`projects` · `tasks` (estado, rama, worktree, commit base, sesión del agente, receta, issue, resultado) · `messages` (chat normalizado) · `transcripts` (terminal de Claude, sin ANSI, ≤1 MB) · `events` (transiciones, para "Uso") · `spend` · `recipes` (grafo nodos + aristas) · `recipe_runs` · `skills`.

## Una tarea de punta a punta
1. `task:create` (id generado en la interfaz → idempotente). Bajo el lock del repo: slug único → `git worktree add -b tarea/<slug>` en `$XDG_DATA_HOME/akari-dev/worktrees/<proyecto>/<slug>` → insert en la base (si falla, se deshace el worktree).
2. Preparación (`akari.json`, aprobada por hash) → lanzamiento del agente del proveedor, con el modelo y esfuerzo de la tarea, con `buildChildEnv`.
3. Señales (hooks en la terminal de Claude, stream-json con OpenRouter/API, JSONL en Codex) → `working` / `needs_approval` / `ready` | `waiting` (según haya cambios) / `failed` / `no_quota`. Cambios en vivo con `fs.watch` recursivo (fallback a sondeo).
4. Revisión: diff base → árbol actual (índice temporal), resumen (OpenRouter o estadísticas).
5. Aceptar: commit de lo pendiente → `git merge --no-ff` (abort inmediato si hay conflictos) o push + `gh pr create` → limpieza (procesos, worktree, rama) → Historial.

## Decisiones
- **Proveedor + modelo + esfuerzo en lugar de "modos"** (pedido del usuario, 2026-10-21). Cada tarea guarda `provider` (`claude` | `codex` | `openrouter` | `anthropic`), `model` y `effort`. El proveedor decide cómo corre: `claude` con la suscripción solo en terminal interactiva (REGLA DURA 2), los perfiles por API con `-p` y tarjetas de permiso, Codex con `exec --json`. La migración v2 de la base convierte las tareas viejas (`quality`→`claude`, `economic`→`openrouter` con su modelo principal de antes, `second`→`codex`, `api`→`anthropic`). Se quitó la recomendación automática: la tarea nueva arranca con el último modelo usado.
- Sin daemon en la v1: los agentes son hijos de la app (procesos-y-terminales FR-008).
- El script de hook corre con el propio binario de Electron (`ELECTRON_RUN_AS_NODE=1`): no depende de que el usuario tenga Node.
- Tests: vitest corre con el Node de Electron para usar los módulos nativos compilados para Electron; Playwright usa binarios `claude`/`codex` simulados en `tests/e2e/fakebin`.
