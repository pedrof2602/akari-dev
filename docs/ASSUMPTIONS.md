# Suposiciones y decisiones propias (PARTE B)

Cada punto es una decisión razonable tomada sin preguntar (PROMPT, PARTE B paso 7). Se puede revisar.

## Sala limpia
- La carpeta de construcción tenía `refs/superset`, `refs/superwin` y `research-superset/` (copiados por error para la PARTE B). Se movieron sin abrirlos a `../akari-dev-superset-cuarentena/`. Antes de moverlos, un `ls` de inventario mostró solo los nombres de archivos de primer nivel y el encabezado de su licencia; no se leyó código ni notas. `refs/` queda solo con repos MIT/Apache-2.0 (codex, crystal, nimbalyst, OmniRoute, vibe-kanban).

## Stack
- Electron 44.9.1 en lugar de 45 (pnpm resolvía un beta de la 45). TypeScript 6.0.3 porque typescript-eslint 8 no soporta TS 7.
- vitest corre con el Node de Electron (`ELECTRON_RUN_AS_NODE=1 electron vitest.mjs`): así los tests usan los mismos binarios nativos (`better-sqlite3`, `node-pty`) compilados para Electron, sin recompilar dos veces.
- Sin librería de estado ni router: un store de 60 líneas con `useSyncExternalStore` alcanza.
- Diff propio (parser de unified diff + highlight.js `common`) en lugar de Monaco: mucho más liviano.
- Sonido generado con Web Audio (dos notas suaves) en lugar de un archivo incluido: mismo efecto, sin assets ni dependencias.

## Comportamiento
- Comandos de preparación: archivo versionable `akari.json` en la raíz del repo (`{"setup":[], "teardown":[], "run":[]}`) y override local en `$XDG_DATA_HOME/akari-dev/projects/<id>.json`. Se aprueban por hash la primera vez y cada vez que cambian. Corren con `/bin/sh -c` sin pty (sin interacción), con la salida guardada en el transcript.
- "Cambios" se calcula contra un árbol escrito con un índice temporal (`GIT_INDEX_FILE` en `.git/worktrees/<x>/akari-index`) para incluir lo no commiteado y archivos nuevos sin tocar el índice del agente.
- "Cerrar tarea" (sin cambios) usa el mismo camino que descartar y deja el resultado "Descartada".
- "Volver al estado anterior" ante un fallo abre la confirmación de descarte (la rama del usuario nunca cambió).
- "Cambiar de modelo" (y "Seguir con otro modelo" ante Sin cupo) reutiliza la misma tarea y worktree. Con el mismo proveedor (salvo Codex) reanuda la misma sesión con el modelo nuevo; con otro proveedor arranca una sesión nueva con un resumen del contexto (objetivo, archivos cambiados, últimos mensajes delimitados como contexto).
- Con Claude por suscripción, "Aprobar" enfoca la terminal: la aprobación se hace en la TUI de Claude (la app no simula teclas). La franja superior muestra el comando exacto y su riesgo.
- Sin cupo con Claude por suscripción: solo cuenta el hook `StopFailure(rate_limit)`. No se agregó detección por texto de la terminal porque el patrón no se pudo validar contra el Claude real sin gastar cupo.
- Codex usa sandbox `read-only` por defecto; las recetas pueden pedir `workspace-write` para un paso "construir".
- OpenRouter: permisos por `--permission-prompts host` (flag listado en `claude --help` 2.1.306) y el protocolo de control por stdin. Sin probar contra OpenRouter real (no hay key en esta máquina): verificado con el agente simulado de `tests/e2e/fakebin/claude`.
- Modelos: el usuario pidió reemplazar los modos por un selector de modelo y esfuerzo (2026-10-21). Con OpenRouter, el modelo elegido va en `--model` y en `ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_{OPUS,SONNET,HAIKU}_MODEL` y `CLAUDE_CODE_SUBAGENT_MODEL`, para que las tareas de fondo de Claude Code no caigan en un modelo de Anthropic facturado en OpenRouter. Resumen de la revisión: `deepseek/deepseek-v4-flash` por defecto, editable con sugerencias de los modelos baratos.
- Grupos de precio por precio de salida (lo que más pesa en tareas de código): Caros ≥ US$15/M, Intermedios ≥ US$2/M, Baratos el resto. Se saltean las variantes `:batch` (procesamiento en lote, no sirven para una sesión interactiva).
- La lista de OpenRouter se pide solo si hay key cargada (quien no usa OpenRouter no le manda ninguna petición), se guarda 6 h en `cache/openrouter-models.json` y sin red se usa la última guardada.
- Haiku se muestra sin selector de esfuerzo: no está confirmado que lo acepte.
- El modelo y el esfuerzo llegan al CLI como argumentos: el IPC exige que empiecen con letra o número (`^[A-Za-z0-9][A-Za-z0-9._:/@-]*$`, esfuerzo `^[a-z]+$`), así no se pueden colar flags como `--dangerously-skip-permissions`. Test en `tests/models.test.ts`.
- La carpeta de perfil de OpenRouter sigue llamándose `profiles/economico` para no perder la configuración ya creada.
- Hook de Claude: script Node (`resources/hook/akari-hook.cjs`) ejecutado con el binario de la propia app (`ELECTRON_RUN_AS_NODE=1`), así no depende de que el usuario tenga `node`, `nc` o `socat`.
- WM_CLASS: `--class=akari-dev` y `StartupWMClass=akari-dev` en el `.desktop`. En Wayland el `app_id` sale del nombre del ejecutable (`akari-dev`).
- Tests e2e: la variable `AKARI_E2E=1` (solo tests) hace que el selector de carpeta devuelva `AKARI_E2E_PICK`, que la key de OpenRouter no se valide contra la red que Chromium use `--password-store=basic` para no escribir en el llavero real y, con `AKARI_E2E_MODELS`, que la lista de OpenRouter salga de un archivo fijo en lugar de la red.
- Bug encontrado y corregido: zod 4 aplica `.default()` aun dentro de `.partial()`, por lo que un cambio de un ajuste reseteaba los demás (volvía al primer uso). El canal `settings:update` ahora valida el objeto fusionado completo en el principal (test de regresión en `tests/rules.test.ts` y en e2e).
- Avisos (fase 4): se avisa con sonido y notificación cuando una tarea pasa a necesitar aprobación, lista para revisar, falló, falló la preparación o se quedó sin cupo; nunca de la tarea que estás mirando con la ventana enfocada. "Mirando" solo cuenta en Tareas activas, Para revisar o Historial: con Ajustes, Recetas o Habilidades abiertas, la tarea seleccionada no se ve. La regla está en `src/main/notices.ts` con su test.
- Las notificaciones se retienen en memoria hasta que se cierran o se hace clic: en Linux, si el recolector de basura se lleva el objeto, el clic deja de llegar.
- Contador: `app.setBadgeCount` solo se ve en escritorios con lanzador compatible (Unity/KDE con la extensión correspondiente). En GNOME no hay contador en el ícono, así que el número también va en el título de la ventana ("(2) Akari Dev") y en la barra lateral por proyecto.
- La "recomendación de modo" de la fase 4 se quitó por decisión del usuario (ver selector de modelo).
- Habilidades (fase 5):
  - Catálogo: claudeskills.info (`GET /api/v1/search?q=&type=skill&limit=24`, elegido en la parte A). Se consulta solo al abrir Habilidades o buscar. Si no responde, se usa `src/main/skills-index.json`: 10 habilidades verificadas con `gh api` el 2026-10-21 (anthropics/skills, obra/superpowers, mattpocock/skills); solo enlaces y descripciones propias, sin contenido copiado.
  - Instalar desde una URL: solo `https://github.com/<dueño>/<repo>[/tree|blob/<rama>/<carpeta>]`. Clon `--depth 1 --filter=blob:none --no-checkout` en `cache/skill-previews/<id>`, listado de `SKILL.md` con `ls-tree -z` y `checkout` de una sola carpeta: no se baja el repo entero. Con varias habilidades en el repo, se elige una de la lista. Solo vale la última vista previa; la carpeta temporal se borra al instalar, al pedir otra y al arrancar la app.
  - Límites: 200 archivos o 5 MB por habilidad. Los enlaces simbólicos hacen fallar la vista previa (podrían apuntar fuera de la carpeta, por ejemplo a `~/.ssh`).
  - Nombre: `name:` del frontmatter o el nombre de la carpeta, solo `[A-Za-z0-9._-]` (no puede escapar de la carpeta de skills).
  - Chequeo por reglas (`scanSkill`), con archivo, línea y una explicación simple: pedir ignorar instrucciones o actuar sin preguntar, `curl | sh`, menciones de credenciales, enviar secretos y caracteres invisibles son "peligro"; red, comandos destructivos y código ofuscado son "atención". Con algún "peligro" el botón de instalar pide marcar "Leí los avisos". Es una ayuda para leer, no una garantía, y la app lo dice.
  - Instalar copia la carpeta (sin `.git`) a `<CLAUDE_CONFIG_DIR o ~/.claude>/skills/<nombre>` con una carpeta temporal y un rename. Nunca ejecuta nada. Nunca pisa una carpeta que la app no instaló; las instaladas a mano se muestran como "Instalada a mano" y no se pueden desactivar ni borrar desde la app.
  - Desactivar mueve la carpeta a `$XDG_DATA_HOME/akari-dev/skills-disabled/claude/`; activar la devuelve. Desinstalar borra la carpeta y el registro.
- Perfiles por API (OpenRouter, Anthropic API) y tu configuración de Claude:
  - Siguen con su propia carpeta de Claude Code (`profiles/economico`, `profiles/api`): así el proceso que habla con OpenRouter nunca tiene acceso a la sesión de la suscripción (REGLA DURA 1).
  - Habilidades: antes de cada sesión, `<perfil>/skills/<nombre>` se enlaza a cada carpeta de `<CLAUDE_CONFIG_DIR o ~/.claude>/skills` (la documentación de Claude Code acepta enlaces simbólicos ahí). Se saltean `synced` (habilidades de tu cuenta de claude.ai) y los nombres reservados `anthropic-skills*`. Solo se borran enlaces, nunca carpetas reales del perfil.
  - MCP: con "Usar mis MCP también" (Ajustes > Modelos, apagado por defecto) se copian solo los `mcpServers` de usuario (`~/.claude.json`, o `$CLAUDE_CONFIG_DIR/.claude.json`) a `sessions/<sesión>.mcp.json` (0600) y se pasan con `--mcp-config`; el archivo se borra al terminar la sesión. Lo que devuelvan esos servidores va al modelo de OpenRouter o de la API, y el ajuste lo dice. Los plugins (`enabledPlugins`) no se comparten.
- Paquete de habilidades: "Instalar todas" arma una sola vista previa con hasta 50 habilidades del repo (cada una con su chequeo y su SKILL.md desplegable) y una sola confirmación; con algún aviso de peligro pide marcar "Leí los avisos". Las que ya tenías instaladas a mano no se tocan, y si dos carpetas comparten nombre se instala la primera.
- Bug corregido: el candado de instancia única se pedía antes de mover `userData` a las rutas propias, así que una instancia con `AKARI_DATA_DIR` (desarrollo o tests) chocaba con la app real abierta. Ahora es un candado por carpeta de datos.
