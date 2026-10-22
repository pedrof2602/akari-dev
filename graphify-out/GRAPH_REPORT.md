# Graph Report - graphify-quiero-que-armes-el-grafico-del  (2026-10-22)

## Corpus Check
- 146 files · ~111,262 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 3 file(s) not represented in the graph (top: (none) 2, .css 1)

## Summary
- 1277 nodes · 3809 edges · 75 communities (55 shown, 20 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 184 edges (avg confidence: 0.82)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Renderer API y UI React
- Referencias externas y verificado
- Launcher y comandos de proyecto
- Arquitectura (flujo de tarea)
- Git y exec de procesos
- Reglas duras y hooks de Claude
- Config de build y package
- Entorno del hijo (childEnv)
- Sesiones Google y quality
- Parser y sesión Codex
- GitHub, editor y commits
- Reglas del proyecto (CLAUDE.md)
- Avisos, ajustes y supuestos
- Recetas y rutinas (Grok Bot)
- Skills y slash commands
- Store SQLite
- Arranque main e IPC
- Rutinas y settings
- tsconfig
- Tests y stack fijo
- Dependencias runtime
- Dependencias de desarrollo
- Tests de GitHub y helpers
- Tareas y señales de agente
- Secretos (safeStorage)
- App, handlers e i18n main
- createApp y ciclo de vida
- Catálogo de modelos
- Uso y gasto (usage)
- UX y onboarding
- Recetas builtin
- Instalación de skills
- Tipos compartidos
- Diseño visual Liquid Glass
- Inventario de herramientas
- Detección de herramientas y editores
- Revisión de cambios
- Adjuntos
- Investigación Codex
- Base de datos y migraciones
- Config de proyecto y zod
- Skills y seguridad de instalación
- Scheduler de rutinas
- HookServer
- Logger
- Árbol de procesos
- Tests e2e de flujos
- Scripts de package.json
- AgentSession
- AppContext y ventana
- Clasificación de riesgo
- Terminales pty
- Preload y canales IPC
- DiffView y resaltado
- Proveedor, modelo y esfuerzo
- Integración GitHub y Linux
- Entrada del renderer y estilos
- akari-hook.cjs
- Notices
- Gasto por proveedor
- Ícono de la app
- Migraciones futuras
- Estado previo de tarea
- Recetas (store)
- Playwright config
- install-desktop.sh
- fakebin
- Decisión: sin daemon
- Propósito del proyecto
- OmniRoute
- Referencias visuales
- UX centrada en tarea
- Visión Things 3

## God Nodes (most connected - your core abstractions)
1. `createApp()` - 98 edges
2. `TaskManager` - 65 edges
3. `call()` - 61 edges
4. `Store` - 56 edges
5. `useStore()` - 52 edges
6. `attempt()` - 46 edges
7. `setState()` - 45 edges
8. `Button()` - 44 edges
9. `Task` - 42 edges
10. `git()` - 35 edges

## Surprising Connections (you probably didn't know these)
- `Grok permissions: approval for local commands` --semantically_similar_to--> `Regla dura 2: Subscription use only interactive; no claude -p with subscription`  [INFERRED] [semantically similar]
  docs/research/grokbot.md → PROMPT.md
- `SQLite data model: projects, tasks, messages, transcripts, events, spend, recipes, recipe_runs, skills` --semantically_similar_to--> `Data model: Proyecto, Tarea, Modo, Receta, Habilidad`  [INFERRED] [semantically similar]
  docs/ARCHITECTURE.md → PROMPT.md
- `Grok Bot: named role with memory, tools and cloud computer` --semantically_similar_to--> `Receta (sequence of steps, each with a mode)`  [INFERRED] [semantically similar]
  docs/research/grokbot.md → PROMPT.md
- `Module provenance table (all own code, ideas from MIT/Apache)` --semantically_similar_to--> `No copied third-party code; ideas reimplemented`  [INFERRED] [semantically similar]
  docs/research/decisiones-origen.md → THIRD_PARTY_NOTICES.md
- `macOS 27 Golden Gate UI: frameless window, Liquid Glass, three columns` --semantically_similar_to--> `Visual style: tokens, Inter/JetBrains Mono, lucide, WCAG AA, i18n es/en`  [INFERRED] [semantically similar]
  docs/ASSUMPTIONS.md → PROMPT.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **7 hard rules** — prompt_regla_dura_1, prompt_regla_dura_2, prompt_regla_dura_3, prompt_regla_dura_4, prompt_regla_dura_5, prompt_regla_dura_6, prompt_regla_dura_7 [EXTRACTED 1.00]
- **Four execution modes** — prompt_modo_calidad, prompt_modo_economico, prompt_modo_segunda_opinion, prompt_modo_avanzado [EXTRACTED 1.00]
- **Task lifecycle modules** — docs_architecture_mod_tasks, docs_architecture_mod_git, docs_architecture_mod_launcher, docs_architecture_mod_review, docs_architecture_mod_db [INFERRED 0.85]
- **Aislamiento de entorno por modo** — docs_specs_lanzamiento_de_agentes_buildchildenv, docs_specs_lanzamiento_de_agentes_modo_calidad, docs_specs_lanzamiento_de_agentes_modo_economico, docs_specs_lanzamiento_de_agentes_modo_segunda_opinion, docs_specs_lanzamiento_de_agentes_modo_api_anthropic [EXTRACTED 1.00]
- **Flujo de eliminacion de tarea** — docs_specs_tareas_y_worktrees_worktree_removal_sequence, docs_specs_procesos_y_terminales_graceful_shutdown_escalation, docs_specs_procesos_y_terminales_orphan_processes, docs_specs_tareas_y_worktrees_startup_reconciliation [INFERRED 0.85]
- **Pipeline de estado del agente por hooks** — docs_specs_estado_del_agente_session_settings, docs_specs_estado_del_agente_hook_script, docs_specs_estado_del_agente_hook_socket, docs_specs_estado_del_agente_estados_visibles [EXTRACTED 1.00]

## Communities (75 total, 20 thin omitted)

### Community 0 - "Renderer API y UI React"
Cohesion: 0.05
Nodes (177): i18next, lucide-react, react, react-i18next, ApiError, call(), invoke(), on() (+169 more)

### Community 1 - "Referencias externas y verificado"
Cohesion: 0.05
Nodes (75): Otras referencias, App de Codex / Claude Code Desktop (referencia visual), OmniRoute (futuro modo router), Things 3 / Linear (inspiracion UX), Warp (AGPL v3, no clonado), Verificado (VERIFICAR del PROMPT), Antigravity CLI (agy) para Google, claude auth status / codex login status / gh auth status (+67 more)

### Community 2 - "Launcher y comandos de proyecto"
Cohesion: 0.10
Nodes (9): aheadCount(), commandsHash(), ProjectCommands, runCommands(), Launcher, TaskEvents, TaskManager, TaskManagerDeps (+1 more)

### Community 3 - "Arquitectura (flujo de tarea)"
Cohesion: 0.08
Nodes (35): Task end-to-end flow: create, prepare, signals, review, accept, IPC channels with zod schemas, sender validation (src/shared/ipc.ts), childEnv.ts buildChildEnv, db.ts SQLite WAL migrations, git.ts worktrees and diff, launcher.ts binary/args/env per provider, logger.ts rotated logs with secret filter, paths.ts XDG paths (+27 more)

### Community 4 - "Git y exec de procesos"
Cohesion: 0.13
Nodes (31): KeyedLock, run(), RunOptions, RunResult, addWorktree(), blobSize(), branchExists(), changedFiles() (+23 more)

### Community 5 - "Reglas duras y hooks de Claude"
Cohesion: 0.11
Nodes (30): 7 Reglas Duras override skills/plugins, Decision: hook script runs with Electron binary (ELECTRON_RUN_AS_NODE), hooks.ts + akari-hook.cjs Unix socket, agents/quality.ts claude in pty, agents/streamJson.ts claude -p stream-json, Switch model: resume same session or new session with context summary, Subscription Claude approvals done in TUI; app does not simulate keys, Out-of-quota fallback: wait and ask (default) or continue with fallback model (+22 more)

### Community 6 - "Config de build y package"
Cohesion: 0.07
Nodes (26): author, description, license, main, name, private, productName, type (+18 more)

### Community 7 - "Entorno del hijo (childEnv)"
Cohesion: 0.13
Nodes (24): ALLOW, ALLOW_PREFIX, buildChildEnv(), describeEnv(), ModeEnvInput, ModeSecrets, QUALITY_DROP, utf8Lang() (+16 more)

### Community 8 - "Sesiones Google y quality"
Cohesion: 0.16
Nodes (13): node-pty, createGoogleSession(), googleArgs(), QUIET_MS, createQualitySession(), qualityArgs(), RingBuffer, streamJsonArgs() (+5 more)

### Community 9 - "Parser y sesión Codex"
Cohesion: 0.16
Nodes (13): codexArgs(), CodexParser, createCodexSession(), Json, createStreamJsonSession(), Json, StreamJsonParser, toolAction() (+5 more)

### Community 10 - "GitHub, editor y commits"
Cohesion: 0.14
Nodes (9): openEditor(), commitAll(), currentBranch(), checkout(), cloneRepo(), fail(), GhClient, TaskError (+1 more)

### Community 11 - "Reglas del proyecto (CLAUDE.md)"
Cohesion: 0.13
Nodes (18): Cloud session limits: no GUI app testing, Two-session workflow PARTE A / PARTE B, Sala limpia (clean-room) rule, Stack: Electron + TS strict + React, pnpm, Vite, VERIFICAR items confirmed in verified.md, Superset copies quarantined unopened to ../akari-dev-superset-cuarentena, Tool use in PARTE A: Spec Kit, Context7, REA not needed, Acceptance criteria (+10 more)

### Community 12 - "Avisos, ajustes y supuestos"
Cohesion: 0.11
Nodes (20): notices.ts when to alert, settings.ts atomic JSON + zod, usage.ts quota and spend, Behavior assumptions: akari.json, temp git index for changes, approvals, Notice rules: sound+notification except for task being viewed; badge fallback to title, Bug fixed: single-instance lock per data dir, Bugs fixed: starting sessions not registered as alive; retry resumed empty session, Bug fixed: zod 4 .default() inside .partial() reset settings (+12 more)

### Community 13 - "Recetas y rutinas (Grok Bot)"
Cohesion: 0.15
Nodes (20): recipes.ts recipe runner, Recipe always waits Aprobar y continuar before subscription Claude step, Recipes run on one task/worktree; steps with model, template, auto/approval, Akari Routine = recipe + project + objective + trigger, Grok Bot: named role with memory, tools and cloud computer, Event triggers Slack/GitHub/Teams (out of scope), Sources: third-party articles, no official xAI docs, Cloud computer kept running (not copied) (+12 more)

### Community 14 - "Skills y slash commands"
Cohesion: 0.12
Nodes (19): Env, localIndex(), frontmatter(), GitHubSource, InstallResult, listSlashCommands(), originOf(), PACKAGE_MANAGERS (+11 more)

### Community 16 - "Arranque main e IPC"
Cohesion: 0.13
Nodes (14): here, paths, ensurePaths(), resolvePaths(), Window, id, images, INVOKE_CHANNELS (+6 more)

### Community 17 - "Rutinas y settings"
Cohesion: 0.17
Nodes (11): waitsForApproval(), createRoutines(), defaultSettings(), settingsSchema, RecipeNode, mockLauncher(), setup(), harness() (+3 more)

### Community 18 - "tsconfig"
Cohesion: 0.11
Nodes (17): compilerOptions, esModuleInterop, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+9 more)

### Community 19 - "Tests y stack fijo"
Cohesion: 0.12
Nodes (17): Tests: vitest on Electron's Node, Playwright with fake claude/codex binaries, AKARI_E2E env switches for tests, Pinned versions: Electron 44.9.1, TS 6.0.3, vitest on Electron Node, Playwright _electron e2e (most useful tool), Fixed stack (Electron, TS, React, node-pty, xterm, xyflow, SQLite, safeStorage, i18next, vitest), Mandatory tests: buildChildEnv, e2e task flow, discard, better-sqlite3 (MIT), diff (BSD-3) (+9 more)

### Community 20 - "Dependencias runtime"
Cohesion: 0.12
Nodes (17): dependencies, better-sqlite3, diff, @fontsource-variable/inter, @fontsource-variable/jetbrains-mono, highlight.js, i18next, lucide-react (+9 more)

### Community 21 - "Dependencias de desarrollo"
Cohesion: 0.12
Nodes (17): devDependencies, electron, electron-builder, @electron/rebuild, electron-vite, eslint, eslint-plugin-react-hooks, @playwright/test (+9 more)

### Community 22 - "Tests de GitHub y helpers"
Cohesion: 0.29
Nodes (9): claudeTarget(), repoWithGithubRemote(), makeRepo(), MockScript, OR, sh(), tmp(), waitFor() (+1 more)

### Community 23 - "Tareas y señales de agente"
Cohesion: 0.15
Nodes (12): AgentSignal, PermissionDecision, processesInDir(), diffForSummary(), diffStats(), AcceptResult, ACTIVE, check() (+4 more)

### Community 24 - "Secretos (safeStorage)"
Cohesion: 0.22
Nodes (3): Cipher, SecretName, SecretStore

### Community 25 - "App, handlers e i18n main"
Cohesion: 0.18
Nodes (9): Handlers, createGh(), goalFromIssue(), Dict, resolveLang(), argsFor(), parseEnv0(), readLoginShellEnv() (+1 more)

### Community 26 - "createApp y ciclo de vida"
Cohesion: 0.21
Nodes (9): createApp(), loadShellEnv(), shutdown(), setGitBaseEnv(), SettingsFile, Bootstrap, AppState, Settings (+1 more)

### Community 27 - "Catálogo de modelos"
Cohesion: 0.17
Nodes (14): byEffort(), CatalogDeps, CLAUDE_EFFORTS, createModelCatalog(), codexList(), openrouter(), readCache(), EFFORT_ORDER (+6 more)

### Community 28 - "Uso y gasto (usage)"
Cohesion: 0.14
Nodes (14): createUsage(), openrouterUsage(), Json, monthOf(), OpenRouterKeyInfo, parseClaudeLimits(), parseCodexLimits(), parseOpenRouterKey() (+6 more)

### Community 29 - "UX y onboarding"
Cohesion: 0.19
Nodes (14): claude auth status for login check (read loggedIn only), codex login status for login check without tokens, Guide levels behavior table, Screen state table (empty/loading/error/normal), Keyboard shortcuts Ctrl+K, Ctrl+N, Ctrl+,, Akari Dev desktop app (Linux), Phase 2: onboarding and empty states, Guide levels: Guiado / Estandar / Experto (+6 more)

### Community 30 - "Recetas builtin"
Cohesion: 0.20
Nodes (12): stripAnsi(), BUILTIN_RECIPES, createRecipes(), lastResult(), missing(), mustRecipe(), runStep(), save() (+4 more)

### Community 31 - "Instalación de skills"
Cohesion: 0.18
Nodes (12): createSkills(), installedNames(), managed(), readFolder(), readSkill(), revisionOf(), runSetup(), runUndo() (+4 more)

### Community 32 - "Tipos compartidos"
Cohesion: 0.13
Nodes (14): ApiSpend, ATTENTION_STATUSES, BudgetStatus, FileChangeKind, GuideLevel, IssueSummary, RoutineTrigger, SkillBundle (+6 more)

### Community 33 - "Diseño visual Liquid Glass"
Cohesion: 0.19
Nodes (12): Liquid Glass limited to controls/navigation layer with transparency setting, Custom pop-up button replacing native select for dark theme and accessibility, macOS 27 Golden Gate UI: frameless window, Liquid Glass, three columns, UI provenance: Apple HIG, macos_ui, macos-web, liquid-glass-react, Superset not consulted in PARTE B, MIT license across the repo, Main ES/EN strings in locales, Visual style: tokens, Inter/JetBrains Mono, lucide, WCAG AA, i18n es/en (+4 more)

### Community 34 - "Inventario de herramientas"
Cohesion: 0.21
Nodes (12): Part A environment inventory (Docker, bun, specify), Context7 MCP, Environment inventory (Node 22, pnpm 12, claude 2.1.306, codex 0.163), Ponytail 5.3.2 plugin, REA MCP + skill, Routines (Grok Bot) phase: REA not applicable, 60s setInterval, Spec Kit (specify CLI), Tool usage per phase (+4 more)

### Community 35 - "Detección de herramientas y editores"
Cohesion: 0.21
Nodes (13): googleList(), parseAgyModels(), missingTool(), toolInstallArgs(), availableEditors(), checkTools(), EDITOR_CANDIDATES, INSTALL_HINTS (+5 more)

### Community 36 - "Revisión de cambios"
Cohesion: 0.23
Nodes (9): categorize(), modelSummary(), ORDER, parseBullets(), sortFiles(), summaryPrompt(), DiffStats, FileChange (+1 more)

### Community 37 - "Adjuntos"
Cohesion: 0.21
Nodes (7): vitest, Attachment, Attachments, createAttachments(), TYPES, png, or

### Community 38 - "Investigación Codex"
Cohesion: 0.24
Nodes (11): agents/codex.ts codex exec --json, Codex quota via codex app-server account/rateLimits/read (experimental), codex app-server (JSON-RPC, experimental) for live approvals, CODEX_HOME config dir; do not place under /tmp, v1: Segunda opinion via exec --json, fallback to interactive terminal, codex exec --json -o -C -s read-only|workspace-write, codex exec resume <id>|--last, Not run for real: Codex not logged in on machine (+3 more)

### Community 39 - "Base de datos y migraciones"
Cohesion: 0.18
Nodes (8): better-sqlite3, MIGRATIONS, RecipeRunState, Row, TASK_COLS, toColumn(), toTask(), FINAL_STATUSES

### Community 40 - "Config de proyecto y zod"
Cohesion: 0.18
Nodes (6): zod, loadProjectCommands(), readJson(), schema, ScriptResult, HOOK

### Community 42 - "Skills y seguridad de instalación"
Cohesion: 0.22
Nodes (11): skills.ts catalog + safe install, Skills phase: claudeskills.info catalog, local fallback index, scanSkill rules, install by copy, no execution, '/' menu offers skills and commands from project and user dirs, Install-all skills bundle with single confirmation, Previous step output wrapped as untrusted context, scanSkill rule-based safety check (peligro / atencion), Bot-to-bot handoff with coordinator and human approval, Phase 5: Habilidades (+3 more)

### Community 44 - "Scheduler de rutinas"
Cohesion: 0.24
Nodes (7): Recipes, due(), MAX_DEPTH, Routines, RoutinesDeps, TICK_MS, Routine

### Community 45 - "HookServer"
Cohesion: 0.27
Nodes (3): HookServer, LauncherDeps, AppPaths

### Community 47 - "Árbol de procesos"
Cohesion: 0.47
Nodes (8): allProcs(), isAlive(), processTree(), ProcInfo, protectedPids(), readStat(), signalTree(), terminateTree()

### Community 48 - "Tests e2e de flujos"
Cohesion: 0.22
Nodes (5): G, git(), launch(), makeRepo(), PNG

### Community 49 - "Scripts de package.json"
Cohesion: 0.22
Nodes (9): scripts, build, dev, dist, lint, rebuild, start, test (+1 more)

### Community 51 - "AppContext y ventana"
Cohesion: 0.31
Nodes (5): AppContext, notify(), t(), createWindow(), EventChannel

### Community 52 - "Clasificación de riesgo"
Cohesion: 0.31
Nodes (8): classifyCommand(), classifyTool(), READ_TOOLS, RiskResult, Rule, RULES, WRITE_TOOLS, Risk

### Community 54 - "Preload y canales IPC"
Cohesion: 0.32
Nodes (6): electron, eventSet, invoke(), on(), EVENT_CHANNELS, INVOKE_NAME

### Community 55 - "DiffView y resaltado"
Cohesion: 0.36
Nodes (7): highlight.js, Code(), DiffView(), EXT_LANG, highlighter(), Line, parsePatch()

### Community 56 - "Proveedor, modelo y esfuerzo"
Cohesion: 0.38
Nodes (7): Decision: provider+model+effort replaces modes (2026-10-21), models.ts model catalog, Bug fixed: late exit of old session killed new one; session generation counter, Setting: remember last model or fixed model for new tasks, OpenRouter env: model in --model and ANTHROPIC_*_MODEL slots; price groups by output price; cached 6h, Model selector: sections Claude/ChatGPT/API/OpenRouter and effort, OpenRouter price tiers by output price

### Community 57 - "Integración GitHub y Linux"
Cohesion: 0.29
Nodes (7): github.ts / tools.ts gh integration, secrets.ts safeStorage, LINUX_INSTALL.md: .deb recommended, AppArmor for AppImage, 'code' not in PATH: editor detection needed, Phase 3: GitHub issues and open in editor, Integrations: GitHub via gh, open in editor, Regla dura 5: Secrets in safeStorage; gh handles GitHub auth

### Community 58 - "Entrada del renderer y estilos"
Cohesion: 0.29
Nodes (4): @fontsource-variable/inter, @fontsource-variable/jetbrains-mono, react-dom, @xterm/xterm

### Community 60 - "Notices"
Cohesion: 0.50
Nodes (3): NoticeContext, noticeFor(), on

### Community 62 - "Ícono de la app"
Cohesion: 0.67
Nodes (3): Akari app icon (rounded orange square), Sun glyph with rays and soft glow, Warm amber-orange gradient background

## Ambiguous Edges - Review These
- `Cloud computer kept running (not copied)` → `Akari Routine = recipe + project + objective + trigger`  [AMBIGUOUS]
  docs/research/grokbot.md · relation: conceptually_related_to

## Knowledge Gaps
- **63 isolated node(s):** `diff`, `@electron/rebuild`, `@types/better-sqlite3`, `@types/node`, `@types/react` (+58 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 326 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **20 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `createApp()` connect `createApp y ciclo de vida` to `Launcher y comandos de proyecto`, `Git y exec de procesos`, `Entorno del hijo (childEnv)`, `Parser y sesión Codex`, `GitHub, editor y commits`, `Skills y slash commands`, `Store SQLite`, `Arranque main e IPC`, `Rutinas y settings`, `Tests de GitHub y helpers`, `Tareas y señales de agente`, `Secretos (safeStorage)`, `App, handlers e i18n main`, `Catálogo de modelos`, `Uso y gasto (usage)`, `Recetas builtin`, `Instalación de skills`, `Detección de herramientas y editores`, `Revisión de cambios`, `Adjuntos`, `HookServer`, `Logger`, `AppContext y ventana`, `Terminales pty`, `Notices`, `Gasto por proveedor`?**
  _High betweenness centrality (0.048) - this node is a cross-community bridge._
- **Are the 53 inferred relationships involving `createApp()` (e.g. with `.getProject()` and `.getTranscript()`) actually correct?**
  _`createApp()` has 53 INFERRED edges - model-reasoned connections that need verification._
- **What connects `diff`, `@electron/rebuild`, `@types/better-sqlite3` to the rest of the system?**
  _63 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Renderer API y UI React` be split into smaller, more focused modules?**
  _Cohesion score 0.05019525251195647 - nodes in this community are weakly interconnected._
- **Why does `Store` connect `Store SQLite` to `Estado previo de tarea`, `Recetas (store)`, `Launcher y comandos de proyecto`, `Adjuntos`, `Base de datos y migraciones`, `Parser y sesión Codex`, `Scheduler de rutinas`, `Skills y slash commands`, `Rutinas y settings`, `AppContext y ventana`, `Tests de GitHub y helpers`, `Tareas y señales de agente`, `App, handlers e i18n main`, `createApp y ciclo de vida`, `Gasto por proveedor`, `Recetas builtin`, `Migraciones futuras`?**
  _High betweenness centrality (0.046) - this node is a cross-community bridge._
- **Should `Referencias externas y verificado` be split into smaller, more focused modules?**
  _Cohesion score 0.051615051615051616 - nodes in this community are weakly interconnected._

### Low-confidence Hints
_AMBIGUOUS edges — the extractor was unsure. Verify before acting on these._

- **What is the exact relationship between `Cloud computer kept running (not copied)` and `Akari Routine = recipe + project + objective + trigger`?**
  _Edge tagged AMBIGUOUS (relation: conceptually_related_to) - confidence is low._