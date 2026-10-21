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
- "Cambiar de modo" y "Continuar en modo Económico" reutilizan la misma tarea y worktree con una sesión nueva y un resumen del contexto (objetivo, archivos cambiados, últimos mensajes delimitados como contexto).
- En Calidad, "Aprobar" enfoca la terminal: la aprobación se hace en la TUI de Claude (la app no simula teclas). La franja superior muestra el comando exacto y su riesgo.
- Sin cupo en Calidad: solo cuenta el hook `StopFailure(rate_limit)`. No se agregó detección por texto de la terminal porque el patrón no se pudo validar contra el Claude real sin gastar cupo.
- Segunda opinión usa sandbox `read-only` por defecto; las recetas pueden pedir `workspace-write` para un paso "construir".
- Economic: permisos por `--permission-prompts host` (flag listado en `claude --help` 2.1.306) y el protocolo de control por stdin. Sin probar contra OpenRouter real (no hay key en esta máquina): verificado con el agente simulado de `tests/e2e/fakebin/claude`.
- Modelos sugeridos para Económico (verificados en `GET https://openrouter.ai/api/v1/models` el 2026-10-21): principal `minimax/minimax-m3`, difícil `deepseek/deepseek-v4-pro`, rápido `deepseek/deepseek-v4-flash`; resumen `deepseek/deepseek-v4-flash`.
- Hook de Claude: script Node (`resources/hook/akari-hook.cjs`) ejecutado con el binario de la propia app (`ELECTRON_RUN_AS_NODE=1`), así no depende de que el usuario tenga `node`, `nc` o `socat`.
- WM_CLASS: `--class=akari-dev` y `StartupWMClass=akari-dev` en el `.desktop`. En Wayland el `app_id` sale del nombre del ejecutable (`akari-dev`).
- Tests e2e: la variable `AKARI_E2E=1` (solo tests) hace que el selector de carpeta devuelva `AKARI_E2E_PICK`, que la key de OpenRouter no se valide contra la red y que Chromium use `--password-store=basic` para no escribir en el llavero real.
- Bug encontrado y corregido: zod 4 aplica `.default()` aun dentro de `.partial()`, por lo que un cambio de un ajuste reseteaba los demás (volvía al primer uso). El canal `settings:update` ahora valida el objeto fusionado completo en el principal (test de regresión en `tests/rules.test.ts` y en e2e).
