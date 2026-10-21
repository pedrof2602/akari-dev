# Spec: Lanzamiento de agentes y entorno por modo

**Estado**: Borrador · **Prioridad**: Fase 1 · Implementa las REGLAS DURAS 1, 2, 3, 4 y 5.

## Objetivo
Cada modo arranca su agente con exactamente lo que necesita: binario, argumentos, directorio y entorno. Las variables de un modo nunca contaminan otro modo, la app ni el shell del usuario. La suscripción de Claude se usa solo de forma interactiva y visible.

## Historias de usuario

### H1 — Calidad usa mi suscripción (P1)
**Escenario**: dado que tengo `ANTHROPIC_API_KEY` exportada en mi shell, cuando lanzo una tarea en Calidad, entonces `claude` arranca sin esa variable y `/status` muestra mi login de claude.ai.

### H2 — Tres modos a la vez sin interferencia (P1)
**Escenario**: dadas tareas en Calidad, Económico y Segunda opinión al mismo tiempo, cada proceso tiene su propio entorno y ninguno ve las variables del otro (verificable leyendo `/proc/<pid>/environ` en un test de integración).

### H3 — El agente encuentra mis herramientas (P1)
**Escenario**: dado que instalé `claude` con un gestor de versiones que solo agrega su ruta en `~/.bashrc` o `~/.zshrc`, cuando lanzo la app desde el menú del escritorio (sin terminal), entonces igual encuentra `claude`, `codex`, `git`, `gh`, `node` y `pnpm`.

## Comportamiento esperado

### Entorno base
- **FR-001** Al arrancar, la app obtiene el entorno del login shell del usuario: ejecuta su `$SHELL` (fallback `/bin/bash`) como shell de login interactivo con un comando que imprime el entorno separado por NUL (`env -0`), con timeout de 10 s (configurable). Esto corre en segundo plano y no demora la ventana; el primer lanzamiento de agente lo espera.
- **FR-002** Si el shell falla o tarda más que el timeout, se usa el entorno con que arrancó la app y se muestra una advertencia en Ajustes avanzados ("No pude leer el entorno de tu shell: puede faltar algo en PATH"). Nunca se bloquea el lanzamiento.
- **FR-003** Shells no POSIX (fish, nushell): para leer el entorno se usan sus flags equivalentes; los agentes y scripts se lanzan siempre con `/bin/sh` o `bash`, nunca con el shell del usuario.
- **FR-004** El resultado es un mapa inmutable en memoria. **Nunca** se escribe en `process.env`, ni en `~/.bashrc`, `~/.zshrc`, `~/.profile` u otro archivo de shell.

### `buildChildEnv(modo, secretos, entornoBase)` (función pura)
- **FR-010** Entrada: el modo (con su perfil), los secretos ya descifrados que el modo necesita y el entorno base de FR-001. Salida: un mapa nuevo. No lee ni muta `process.env`, no hace IO y no loguea.
- **FR-011** Lista blanca desde la base: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_*`, `TERM`, `TMPDIR`, `XDG_*`, `DISPLAY`, `WAYLAND_DISPLAY`, `DBUS_SESSION_BUS_ADDRESS`, `SSH_AUTH_SOCK`, `GPG_AGENT_INFO`, `EDITOR`, `VISUAL`, `NVM_DIR`, `VOLTA_HOME`, `PNPM_HOME`, `BUN_INSTALL`, `GOPATH`, `CARGO_HOME`, `RUSTUP_HOME`, `JAVA_HOME`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `NODE_EXTRA_CA_CERTS`, `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` (y minúsculas). Todo lo demás se descarta, incluidas las variables propias de Electron (`ELECTRON_*`, `NODE_OPTIONS`, `npm_*`, `VITE_*`). La lista es configurable en Ajustes avanzados (agregar nombres, nunca valores secretos).
- **FR-012** Valores fijos para terminales: `TERM=xterm-256color`, `COLORTERM=truecolor`, `LANG` con UTF-8 (orden: `LC_ALL` con UTF-8 > `LANG` con UTF-8 > `en_US.UTF-8`), y una pista de tema claro/oscuro (`COLORFGBG`) según el tema de la app.
- **FR-013** Variables propias de la sesión: el canal de eventos del hook (`AKARI_HOOK_SOCKET`, `AKARI_HOOK_TOKEN`) y el id de la tarea. El token es aleatorio (32 bytes) por sesión y no es un secreto de usuario.
- **FR-014** Calidad (`claude` con suscripción): se eliminan explícitamente TODAS las variables que empiezan con `ANTHROPIC_` o `OPENAI_`, y además `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX` y `CLAUDE_CONFIG_DIR` (usa el directorio por defecto del usuario, donde hizo `/login`). Se eliminan aunque la lista blanca cambie.
- **FR-015** Económico (`claude` vía OpenRouter): `ANTHROPIC_BASE_URL=https://openrouter.ai/api`, `ANTHROPIC_AUTH_TOKEN=<key OpenRouter>`, `ANTHROPIC_API_KEY=""` (presente y vacía), `CLAUDE_CONFIG_DIR=<dir de datos de la app>/profiles/economico`, y cada slot de modelo (`ANTHROPIC_DEFAULT_OPUS_MODEL`, `_SONNET_`, `_HAIKU_`, `CLAUDE_CODE_SUBAGENT_MODEL`) solo si tiene valor. Ninguna `OPENAI_*`.
- **FR-016** Segunda opinión (`codex` con ChatGPT): sin `OPENAI_API_KEY` ni ninguna `OPENAI_*`, sin `ANTHROPIC_*`. `CODEX_HOME` solo si el perfil lo define (por defecto se respeta el del usuario).
- **FR-017** API Anthropic (avanzado): `ANTHROPIC_API_KEY=<key>`, `CLAUDE_CONFIG_DIR` propio, sin `ANTHROPIC_AUTH_TOKEN` ni `ANTHROPIC_BASE_URL`.
- **FR-018** Orden de aplicación: base filtrada → fijos → del modo → eliminaciones obligatorias del modo. Las eliminaciones van al final para que nada las pise (ningún merge posterior puede reintroducir una key eliminada).
- **FR-019** Secretos: los valores secretos nunca se loguean. Cualquier log del entorno (nivel Experto o diagnóstico) muestra las keys y, para valores secretos o con nombre que contenga `KEY`, `TOKEN`, `SECRET` o `PASSWORD`, `••••`.

### Lanzamiento por modo
- **FR-020** Calidad: `claude --session-id <uuid> --settings <archivo-de-sesión> "<prompt>"` en un pty, cwd = worktree. El archivo de sesión es JSON generado por la app (permisos 0600, en el dir de datos) con los hooks de `estado-del-agente.md`. Sin `-p`, sin flags que salteen permisos. El prompt inicial va como argumento; si pasa de 100 KB, se pega en la TUI después de que arranca.
- **FR-021** Económico y API: `claude -p --verbose --output-format stream-json --input-format stream-json --include-partial-messages --session-id <uuid> --settings <archivo>` sin pty (pipes), cwd = worktree, con permisos respondidos por la app (ver `estado-del-agente.md`). Los mensajes siguientes del usuario se mandan por stdin a la misma sesión.
- **FR-022** Segunda opinión: `codex exec --json -C <worktree> -s <read-only|workspace-write> "<prompt>"`; seguimiento con `codex exec resume <id> "<mensaje>"`. Si la versión instalada no soporta `--json`, se cae a terminal embebida con `codex` interactivo.
- **FR-023** Resolución del binario: buscar en el PATH de FR-001; si hay más de una instalación, usar la primera y mostrar las demás en Experto. Guardar la versión detectada (`--version`) en la tarea.
- **FR-024** Prohibido: `claude -p` con un perfil sin key de API (Calidad), lanzamientos programados o en segundo plano con Calidad, y leer o copiar archivos de credenciales de `~/.claude` o `~/.codex`.

## Casos borde
- El usuario tiene `CLAUDE_CONFIG_DIR` exportado para otra cuenta: Calidad lo elimina (FR-014) y avisa una vez en Experto: "Ignoré CLAUDE_CONFIG_DIR de tu shell".
- Key de OpenRouter vacía o revocada: Económico deshabilitado con "Configurar". Si falla en ejecución con 401, la tarea pasa a "Falló" con "Revisar key".
- Proxy corporativo: las variables de proxy pasan (lista blanca).
- PATH muy largo o con entradas duplicadas: se pasa tal cual, sin "arreglarlo".

## Errores
| Error | Mensaje | Acciones |
|---|---|---|
| Binario no encontrado | "No encuentro `claude` en tu PATH" + comando de instalación | Volver a verificar · Elegir ruta |
| No logueado (Calidad) | "Claude Code no tiene sesión iniciada" | Iniciar sesión (abre `claude` y sugiere `/login`) |
| Shell lento | Advertencia no bloqueante en Ajustes avanzados | Reintentar lectura |

## Criterios de aceptación (tests obligatorios del PROMPT)
- **SC-001** Calidad: el mapa resultante no tiene ninguna key `ANTHROPIC_*` ni `OPENAI_*`, aunque la base las traiga.
- **SC-002** Económico: tiene `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` y `ANTHROPIC_API_KEY === ""`.
- **SC-003** Segunda opinión: no tiene `OPENAI_API_KEY`.
- **SC-004** `process.env` es idéntico antes y después de llamar a la función (snapshot profundo).
- **SC-005** Con un logger espía, ningún valor de secreto aparece en ninguna línea emitida durante un lanzamiento completo.
- **SC-006** Manual: con una tarea de cada modo corriendo, `/status` en la de Calidad muestra la suscripción.
