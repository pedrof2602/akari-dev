# Verificado (VERIFICAR del PROMPT)

Fecha: 2026-10-21 · Máquina: Fedora 44, kernel 7.2, x86_64.
Versiones: Claude Code 2.1.306 · codex-cli 0.163.0 · gh 2.97.0 · git 2.56.0 · Node 22.23.1 · pnpm 12.14.0 · Docker 29.9.1.

Cada fila dice qué se confirmó y con qué fuente. "help" = salida de `--help` en esta máquina.

## Claude Code

| Tema | Resultado | Fuente |
|---|---|---|
| Settings por sesión sin tocar `~/.claude/settings.json` | `--settings <file-or-json>`: ruta a un JSON o un string JSON con settings adicionales. Sirve para pasar `hooks` generados por la app. | help |
| Eventos de hook | `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PermissionRequest`, `PermissionDenied`, `PostToolUse`, `PostToolUseFailure`, `Notification`, `Stop`, `StopFailure`, `SubagentStart/Stop`, `SessionEnd`, `PreCompact/PostCompact`, entre otros. | code.claude.com/docs/en/hooks |
| Entrada del hook | JSON por stdin con `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name` + campos del evento (`tool_name`, `tool_input` en tools; `last_assistant_message` en `Stop`). | docs hooks |
| "Pide permiso" | `PermissionRequest` (matcher = nombre de tool). También `Notification` con matcher `permission_prompt`. | docs hooks |
| "Terminó de responder" | `Stop`. `Notification` `idle_prompt` cuando queda esperando. | docs hooks |
| "Sesión terminó" | `SessionEnd` (matchers `clear`, `resume`, `logout`, `prompt_input_exit`, `other`; presupuesto por defecto 1,5 s; no bloquea). | docs hooks |
| Cupo agotado | `StopFailure` con matcher `rate_limit` (otros: `overloaded`, `billing_error`, `authentication_failed`). Notificaciones `quota_auto_resume_*` relacionadas. No hay evento "usage" dedicado. | docs hooks |
| Salida estructurada | `-p/--print` + `--output-format stream-json` (requiere `--verbose` en la práctica, ver Vibe Kanban) + `--include-partial-messages`. Entrada `--input-format stream-json` para conversación continua. | help, refs/vibe-kanban `crates/executors/src/executors/claude.rs:189` |
| Continuar | `-c/--continue` (última del directorio), `-r/--resume <id>`, `--session-id <uuid>` para fijar el id desde la app, `--fork-session`. | help |
| Permisos en modo `-p` | `--permission-mode` (`acceptEdits`, `auto`, `bypassPermissions`, `manual`, `dontAsk`, `plan`); `--permission-prompts host|none` (con `-p`: "host" = el host SDK o `--permission-prompt-tool` responde). `--permission-prompt-tool` no figura en help 2.1.306 pero lo usa Vibe Kanban (`=stdio`). **Pendiente probar en PARTE B** con un perfil de API. | help, refs/vibe-kanban |
| Login sin leer tokens | `claude auth status` → JSON (`loggedIn`, `authMethod`, `apiProvider`, `configDirectory`…), exit 0 si está logueado y 1 si no. Respeta `CLAUDE_CONFIG_DIR`. La app solo debe leer `loggedIn`/`authMethod`; el resto (email, org) no se guarda ni se loguea. | probado |
| Config dir aislado | `CLAUDE_CONFIG_DIR=<dir>` | docs authentication |
| Precedencia de credenciales | Si `ANTHROPIC_API_KEY` existe, Claude Code la puede preferir al login. Por eso Calidad elimina `ANTHROPIC_*`. `CLAUDE_CODE_OAUTH_TOKEN` también se elimina en Calidad (nunca lo setea la app). | docs authentication/errors |
| `/status` | Muestra el método de auth activo; criterio de aceptación de Calidad. | docs OpenRouter |

## OpenRouter (modo Económico)

| Tema | Resultado | Fuente |
|---|---|---|
| Variables | `ANTHROPIC_BASE_URL=https://openrouter.ai/api`, `ANTHROPIC_AUTH_TOKEN=<key OpenRouter>`, `ANTHROPIC_API_KEY=""` (explícitamente vacía). | openrouter.ai/docs/cookbook/coding-agents/claude-code-integration.md |
| Slots de modelo | `ANTHROPIC_DEFAULT_OPUS_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL`, `ANTHROPIC_DEFAULT_HAIKU_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL`; también `ANTHROPIC_DEFAULT_FABLE_MODEL`. Sufijo `[1m]` para ventana de 1M. | idem |
| Caveat | Si hubo un login de Anthropic en ese config dir, puede dar model-not-found: por eso Económico usa su propio `CLAUDE_CONFIG_DIR` limpio. | idem |
| Uso y créditos | `GET https://openrouter.ai/api/v1/key` → `data.usage`, `usage_daily/weekly/monthly`, `limit`, `limit_remaining`, `limit_reset`. | openrouter.ai/docs/api-reference/limits |
| Gasto por tarea | No hay campo por request en esa página. Estrategia: diferencia de `usage` antes/después de la tarea (aproximado si hay tareas en paralelo) o el costo del mensaje `result` de stream-json. **Verificar en PARTE B** qué trae `result` vía OpenRouter. | — |

## Codex CLI

| Tema | Resultado | Fuente |
|---|---|---|
| Instalación | `npm install -g --prefix ~/.local @openai/codex` (sin sudo). | probado |
| Config dir | `CODEX_HOME` (default `~/.codex`); `--profile` lee `$CODEX_HOME/<name>.config.toml`. Codex se niega a crear helpers si `CODEX_HOME` está bajo `/tmp`. | help, probado |
| Login sin leer tokens | `codex login status` → "Not logged in", exit 1; exit 0 logueado. | probado |
| Salida estructurada | `codex exec --json` (JSONL), `-o/--output-last-message <file>`, `--output-schema`, `-C/--cd <dir>`, `-s/--sandbox`, `--skip-git-repo-check`, `--ephemeral`. | help |
| Continuar | `codex exec resume [SESSION_ID] [PROMPT]` o `--last`. | help |
| Aprobaciones con UI propia | `codex exec` no permite aprobar en vivo. `codex app-server` (experimental, JSON-RPC por stdio) sí: lo usa Vibe Kanban. Para Segunda opinión v1 alcanza `exec --json` con sandbox `read-only` (revisión) o `workspace-write`. | help, refs/vibe-kanban `executors/codex.rs:453` |
| Login ChatGPT | Sin `OPENAI_API_KEY` en el entorno; `codex login` abre el flujo de ChatGPT. | README Codex |

## GitHub CLI
| Tema | Resultado | Fuente |
|---|---|---|
| Estado | `gh auth status` exit 0/≠0. | probado |

## Catálogo de skills
| Sitio | API/CLI | Términos | Decisión |
|---|---|---|---|
| claudeskills.info | HTTP JSON público: `GET /api/v1/search?q=&type=skill`, `GET /api/v1/meta`; cada resultado trae `source.repo` y `source.url` de GitHub. Probado. | Permite "lawful automated access" respetando controles de crawler y capacidad; sin licencia de API explícita. | **Elegido** para v1, con poco tráfico y la instalación vía GitHub. Fallback: índice JSON local curado. |
| skills-hub.ai | Solo CLI (`npx @skills-hub-ai/cli`), sin API documentada. | /terms | No (ejecutar su CLI = código de terceros). |
| mdskills.ai | Sin API documentada. | /terms | No. |
| tomevault.io | "TomeVault is paused". | — | No. |

## PARTE B (2026-10-21)

| Tema | Resultado | Fuente |
|---|---|---|
| Permisos en `-p` | `--permission-prompts host` figura en `claude --help` 2.1.306 ("the SDK host or --permission-prompt-tool"). Akari lo usa junto con `--input-format stream-json` y responde `control_request` `can_use_tool` con `control_response` `{behavior: allow, updatedInput}` / `{behavior: deny, message}`. **Sin probar contra OpenRouter real** (sin key en la máquina); probado con agente simulado. | help, refs/vibe-kanban `claude/types.rs` (formato) |
| Inicialización del protocolo | Se envía `control_request` `{subtype: initialize}` al arrancar. | refs/vibe-kanban `claude/protocol.rs` |
| Hook `StopFailure` | Campo `error` (`rate_limit`, `overloaded`, `authentication_failed`, `oauth_org_not_allowed`, `billing_error`, `invalid_request`, `model_not_found`, `server_error`, `max_output_tokens`, `unknown`), `error_details`, `last_assistant_message`. | Context7 (docs oficiales de hooks) |
| Hook `Notification` | Campo `notification_type` (`permission_prompt`, `idle_prompt`, …) y `message`. | Context7 (docs del Agent SDK) |
| `codex exec --json` | Eventos `thread.started{thread_id}`, `turn.started`, `item.started/updated/completed{item}`, `turn.completed{usage}`, `turn.failed{error}`, `error{message}`; items `agent_message`, `reasoning`, `command_execution`, `file_change`, `mcp_tool_call`, `web_search`, `todo_list`, `error`. | refs/codex `sdk/typescript/src/events.ts`, `items.ts` (commit d138398) |
| `codex exec resume` | `codex exec resume --help` no lista `--json`/`-C`: Akari pasa esas opciones antes del subcomando (`codex exec --json -C <wt> -s <sandbox> resume <id> <prompt>`). **Pendiente probar** con Codex logueado. | help |
| Login de Claude en Calidad | `/status` con la suscripción: **pendiente manual** (criterio de aceptación SC-006). | — |
| Hooks reales de Claude con `--settings` | Pendiente manual con el Claude real (los tests usan un Claude simulado que lee el mismo archivo de settings y ejecuta los comandos de hook). | — |
| safeStorage en Linux | `safeStorage.getSelectedStorageBackend()` devuelve `basic_text` sin llavero; Akari no persiste en ese caso. | Electron docs |
| `gh` para issues y PR | `gh issue list --state open --limit 50 --json number,title,url,labels`, `gh issue view <n> --json title,body,url`, `gh pr create --base --head --title --body`, `gh pr view <rama> --json url -q .url` (si el PR ya existe). Formato JSON de `issue list` confirmado contra un repo público. | `gh … --help` 2.97.0, probado |
| Remoto de GitHub | Se decide con `git config --get remote.origin.url` (URL configurada); `git remote get-url` aplica reescrituras `insteadOf` y puede devolver otra cosa. | probado (test con remoto reescrito) |
| `claude --model` / `--effort` | `--model <alias o nombre completo>` (alias `fable`, `opus`, `sonnet`) y `--effort <low, medium, high, xhigh, max>` figuran en `claude --help` 2.1.306. Akari los pasa en la terminal interactiva y en `-p`. **Pendiente manual**: confirmar con `/status` dentro de la tarea que tomó el modelo, y si `--effort` llega a modelos que no son de Anthropic por OpenRouter. | help |
| Catálogo de Codex | `codex debug models` imprime `{models:[{slug, display_name, visibility, priority, default_reasoning_level, supported_reasoning_levels:[{effort}]}]}`; funciona sin login. Akari solo lo corre con Codex logueado y muestra los `visibility: list`. Modelo y esfuerzo: `codex exec -m <slug> -c model_reasoning_effort="<nivel>"` (`-m` y `-c` en `codex exec --help` 0.163.0). **Pendiente** probar una tarea real con Codex logueado. | help, probado |
| Lista de OpenRouter | `GET /api/v1/models?sort=coding-high-to-low&supported_parameters=tools` (público, sin key): `pricing.prompt/completion` en US$ por token, `reasoning.supported_efforts` y `default_effort` por modelo. 375 modelos el 2026-10-21. Con la API de Anthropic, OpenRouter traduce `output_config.effort` al `reasoning` unificado para todos los modelos que razonan. | Context7 (docs de OpenRouter), probado |
| claudeskills.info en la PARTE B | `GET /api/v1/search?q=test&type=skill` → `{total, limit, offset, results:[{slug, name, description, category, type, stars, source:{repo, url}}]}`; `source.url` es una URL `github.com/<repo>/tree/HEAD/<carpeta>`. Probado el 2026-10-21. | probado |
| Clon parcial para habilidades | `git clone --depth 1 --filter=blob:none --no-checkout` + `git ls-tree -r -z --name-only HEAD` + `git checkout HEAD -- <carpeta>` contra github.com/obra/superpowers: 15 `SKILL.md` listados, 276 KB en `.git`, 7 s. | probado |
| Invocar habilidades a mano | `/nombre [argumentos]` al principio del mensaje; se pueden encadenar (`/a /b texto`); `user-invocable: false` las oculta del menú; `argument-hint` es la pista de argumentos; funciona en `-p` (`claude -p "/x"`). **Pendiente manual**: confirmar que `/x` como primer mensaje por stream-json (OpenRouter) y como prompt inicial de la terminal se expande igual. | Context7 (docs de Claude Code: slash-commands, agent-sdk/skills) |
| Hook `Stop`: `last_assistant_message` | El input del hook `Stop` trae `last_assistant_message` con el texto de la respuesta final (y `stop_hook_active`, `background_tasks`, `session_crons`). Akari lo usa como resultado del paso en la terminal. **Pendiente manual** con el Claude real. | Context7 (docs de hooks) |
| @xyflow/react 12 | `ReactFlow` con `nodeTypes` definido fuera del componente, `Handle` + `Position`, `nodesDraggable`/`nodesConnectable` en false, `fitView`, `colorMode`, estilos desde `@xyflow/react/dist/style.css`. | Context7 (reactflow.dev) |
| Cupo de Claude | Barra de estado de Claude Code: `rate_limits.five_hour` y `seven_day` con `used_percentage` (0–100) y `resets_at` (epoch s); solo para suscriptores Pro/Max y después de la primera respuesta. Se configura con `statusLine: {type: "command", command}` en settings (Akari: en el `--settings` de la sesión). **Pendiente manual** con el Claude real. | Context7 (docs de statusline) |
| Cupo de Codex | `codex app-server` (experimental) por stdio: `initialize {clientInfo}` → `initialized` → `account/rateLimits/read` → `{rateLimits: {primary, secondary: {usedPercent, windowDurationMins, resetsAt}, planType, credits}}`. Sin login responde `-32600 "codex account authentication required to read rate limits"`. Esquema sacado con `codex app-server generate-json-schema` (0.163.0); handshake probado. **Pendiente** con Codex logueado. | Context7 (repo de Codex), esquema, probado |
| Gasto de OpenRouter | `GET /api/v1/key` → `data.{usage, usage_daily, usage_weekly, usage_monthly, limit, limit_remaining, is_free_tier}`; `GET /api/v1/credits` (saldo de la cuenta) pide una key de administración. **Pendiente** con una key real. | Context7 (docs de OpenRouter) |
| Diseño macOS Golden Gate | HIG (materials, windows, toolbars, sidebars, split-views, color, typography, buttons, segmented-controls) en JSON, extraídas con un script propio; tabla de estilos de texto de macOS y colores del sistema (texto alternativo de las muestras). Cambios de Golden Gate: MacRumors (2026-06-09) y Six Colors (primera mirada a la beta pública). | HIG, prensa |
| REA sobre referencias MIT | `capture_browser_scenario` (Chromium 153, sin interfaz) sobre `liquid-glass.maxrovensky.com` (Evidence `ev_b858372a…d5b7`: capa con `backdrop-filter: blur(20px) saturate(140%)` + filtro SVG `feImage`/desplazamiento y bordes de 1,5 px con `mix-blend-mode` screen/overlay) y `macos.vercel.app` (Evidence `ev_383f1aaf…dab6`: captura con la ventana y los semáforos). | REA, observado |
| Imágenes en los agentes | Claude Code: la herramienta Read devuelve PNG/JPG como contenido visual (docs "Tools reference"), `--add-dir` habilita carpetas extra (`claude --help`). Codex: `codex exec -i, --image <FILE>...` y `codex exec resume -i <FILE>` (`--help` 0.163.0). **Pendiente manual** con los agentes reales. | docs, help |
| Grok Bot (rutinas) | Sin documentación oficial de xAI a la vista: los artículos de terceros coinciden en que una rutina asigna un flujo a un bot y lo corre en un horario o ante un evento (Slack, GitHub, Teams), en la nube, y que los bots se pasan trabajo entre sí. Detalle en `docs/research/grokbot.md`. **Pendiente**: contrastar con las páginas oficiales (precio y límites cambian rápido). | web (terceros) |
| Google: `agy` (Antigravity CLI 1.4.4) | Binario oficial de terminal (`agy --help`): `--model`, `--effort`, `--add-dir` (repetible), `--continue`/`-c`, `--conversation <id>`, `--prompt-interactive <texto>` (prompt inicial y sigue en la TUI), `-p/--print` (no lo usa Akari), subcomando `models`. Akari lo lanza en un pty con tu HOME (la sesión queda en `~/.gemini`, que Akari no abre) y sin `GEMINI_*`/`GOOGLE_*`/`ANTHROPIC_*`/`OPENAI_*`. La TUI muestra el plan de la cuenta ("Google AI Plus"). Probado en un pty. | `agy --help`, probado |
| Google: inicio de sesión y confianza | No hay `agy login`: arrancado sin sesión dice "You are currently not signed in", y al abrir una carpeta nueva pregunta "Do you trust the contents of this project?". Ambas cosas se resuelven en la terminal embebida. | probado |
| Google: catálogo | `agy models` imprime `Fetching available models...` y una línea `id<TAB>nombre` por modelo (el esfuerzo viene en el id: `gemini-3.8-flash-high/medium/low`; también aparecen modelos de Claude y GPT-OSS). Akari lo toma como "hay sesión" y como lista del selector. **Pendiente**: ver qué imprime sin sesión (se asume lista vacía) y con red caída. | probado (con sesión) |
| Google: estado de la tarea | **OSC 7501 no es un aviso de estado**: `agy` lo manda como consulta (`ESC ] 7501 ; ? BEL`, junto a OSC 11 de color de fondo). No hay hooks por sesión (los hooks de `agy` viven en plugins instalados en `~/.gemini`, que Akari no toca). El estado se deduce de la actividad: tras un mensaje, "Trabajando" mientras haya salida y "Esperando" tras 5 s de silencio; en reposo la TUI no emite nada (medido 15 s). Una aprobación pendiente se ve igual que "esperando": se atiende en la terminal. | probado |
| Google: retomar | `~/.gemini/antigravity-cli/cache/last_conversations.json` indexa la última conversación **por carpeta**, por eso `--continue` (con el worktree propio de cada tarea) retoma la de la tarea. Akari no lee ese archivo. **Pendiente manual**: confirmar con una tarea real cerrada y reabierta, y qué hace `--continue` en una carpeta sin conversación. | estructura del cache, sin probar |
| Google: cupo | `agy` no ofrece comando ni canal oficial para el cupo: Akari no muestra barra de cupo para Google. | `agy --help` |
| Google: términos | **Pendiente de decisión del usuario**: Akari solo envuelve `agy` (interactivo, visible, sin `-p`, sin tocar `~/.gemini`, sin interceptar tráfico). Revisar los términos de Google AI antes de uso intensivo; no hay garantía. | — |
| `pnpm start` | `electron-vite preview` compila antes de abrir (`--skipBuild` lo evita, según `electron-vite preview --help`); probado: construye `out/` y recién después busca Electron. Sirve de `Exec` del acceso directo (`scripts/install-desktop.sh`, validado con `desktop-file-validate`). **Pendiente manual**: abrir «Akari Dev» desde Actividades y fijarla en el dock. | help, probado |
