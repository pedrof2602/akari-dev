# Spec: Estado del agente

**Estado**: Borrador · **Prioridad**: Fase 1 (estados), Fase 4 (avisos), Fase 7 (Sin cupo).

## Objetivo
La app sabe en todo momento si cada tarea está trabajando, esperando aprobación, lista o con un error, y lo dice en palabras. Usa señales oficiales del agente, sin interceptar su tráfico ni leer sus credenciales, y es honesta cuando no está segura.

## Historias de usuario
### H1 — Saber cuándo me necesita (P1)
**Escenario**: una tarea de Calidad pide permiso para `npm install`: en menos de 1 s la fila muestra "Necesita tu aprobación", el contador de la barra lateral sube y (Fase 4) llega una notificación con sonido. Al aprobar en la TUI, vuelve a "Trabajando".
### H2 — Saber cuándo terminó (P1)
**Escenario**: el agente termina de responder y hay cambios en el worktree: la tarea pasa a "Listo para revisar". Si terminó sin cambios, pasa a "Esperando tu respuesta" (no hay nada que revisar).
### H3 — Sin cupo (P2)
**Escenario**: la suscripción de Claude se queda sin cupo a mitad de la tarea: pasa a "Sin cupo" con "Continuar en modo Económico" y "Esperar".

## Fuentes de señal por modo
| Modo | Señal | Confiabilidad |
|---|---|---|
| Calidad | Hooks oficiales de Claude Code pasados por sesión con `--settings` | Alta para trabajando/aprobación/terminó. El permiso se aprueba en la TUI. |
| Económico / API | Mensajes de `stream-json` (system/init, assistant, tool_use, pedidos de permiso, result) | Alta: el protocolo es la fuente de verdad. |
| Segunda opinión | Eventos JSONL de `codex exec --json` y el código de salida | Alta para trabajando/terminó; no hay "pide aprobación" en `exec`. |
| Terminal de respaldo (cualquier agente sin estructura) | Actividad de salida del pty + salida del proceso | Baja: solo "Trabajando"/"Terminó". La UI lo indica ("Estado aproximado"). |

## Comportamiento esperado
- **FR-001** Canal de eventos: socket Unix local en el directorio de runtime del usuario (`$XDG_RUNTIME_DIR/akari-dev/hooks.sock`, permisos 0600; fallback en el dir de datos). Cada sesión tiene un token aleatorio. El script del hook manda `{token, evento, payload}` y la app descarta todo mensaje con un token desconocido o de una sesión cerrada.
- **FR-002** Script del hook: un ejecutable chico que distribuye la app (sin dependencias raras: Node o `sh` + `nc`/`socat` según lo disponible; decisión de la PARTE B). Lee el JSON de stdin, lo reenvía con timeout de 2 s y **siempre termina con código 0 sin escribir en stdout**, para no alterar el comportamiento de Claude (no bloquea, no decide permisos). Si `AKARI_HOOK_SOCKET` no está en su entorno, sale enseguida.
- **FR-003** Registro por sesión: los hooks se declaran solo en el archivo de settings de la sesión (`--settings`). Nada se escribe en la configuración global ni en `.claude/` del repo del usuario.
- **FR-004** Eventos de Claude a escuchar y su efecto:
  | Evento | Efecto |
  |---|---|
  | `SessionStart` | sesión enlazada (no implica "Trabajando") |
  | `UserPromptSubmit`, `PostToolUse`, `PostToolUseFailure` | Trabajando |
  | `PermissionRequest`, `Notification` con `permission_prompt` | Necesita tu aprobación (guardar tool y comando para mostrarlos) |
  | `Notification` con `idle_prompt` | Esperando tu respuesta |
  | `Stop` | Terminó el turno → Listo para revisar (si hay cambios) o Esperando tu respuesta |
  | `StopFailure` con `rate_limit` | Sin cupo |
  | `StopFailure` con `billing_error` / `authentication_failed` | Falló (con la acción correspondiente: "Iniciar sesión") |
  | `StopFailure` otros (`overloaded`, etc.) | Falló · "Reintentar" |
  | `SessionEnd` | sesión cerrada; si no hubo `Stop` previo → Interrumpida |
- **FR-005** Reglas de transición: un evento viejo nunca pisa uno nuevo (orden por número de secuencia de llegada por sesión). "Necesita tu aprobación" se limpia con el siguiente evento de actividad (`PostToolUse`, `UserPromptSubmit`) o con `Stop`.
- **FR-006** Permisos en modos con chat nativo: cuando el stream pide permiso, la app muestra una tarjeta con el comando o acción exacta, el riesgo (seguro / revisá / cuidado) y, en Guiado y Estándar, una línea de explicación. Botones "Permitir", "Permitir siempre en esta tarea" y "Rechazar". La respuesta vuelve al proceso por el protocolo. Sin respuesta, el agente espera (sin timeout automático).
- **FR-007** Clasificación de riesgo (v1, por reglas): seguro = lecturas, `ls`, `cat`, `git status/diff/log`, tests, `npm/pnpm install`; revisá = escribir archivos, comandos desconocidos, red (`curl`, `wget`); cuidado = `rm`, `git push`, `git reset --hard`, `git rebase`, `--force`, `sudo`, `chmod -R`, escribir fuera del worktree. Sin coincidencia: comando + aviso neutro.
- **FR-008** Detección de cambios para "Listo para revisar": `git status --porcelain` en el worktree + commits nuevos respecto a la base.
- **FR-009** Estado pegado: si el proceso murió sin `SessionEnd` (kill -9), al detectar la salida del pty la tarea pasa a "Interrumpida". En "Más opciones" existe "Reiniciar estado".
- **FR-010** Sin cupo (Calidad): además de `StopFailure(rate_limit)`, si el hook no llega pero la salida del pty muestra el aviso de límite de uso de Claude Code, se marca "Sin cupo (aproximado)". El patrón exacto se valida en la PARTE B; hasta entonces solo cuenta el hook. "Continuar en modo Económico" crea una continuación en el mismo worktree con un resumen (objetivo + diff + últimos mensajes del transcript), nunca con el token de la suscripción.
- **FR-011** Avisos (Fase 4): notificación del sistema + sonido suave cuando la tarea entra en Necesita tu aprobación, Listo para revisar, Falló o Sin cupo. No se notifica si la tarea ya está visible y la ventana tiene foco. Clic en la notificación → abre esa tarea.

## Estados visibles (vocabulario)
Preparando · Trabajando · Necesita tu aprobación · Esperando tu respuesta · Listo para revisar · Sin cupo · Interrumpida · Falló · (finales) Integrada · PR abierto · Descartada.

## Casos borde
- Subagentes: `SubagentStart/Stop` no cambian el estado de la tarea; en Experto se muestran como detalle.
- Dos eventos casi simultáneos (`PermissionRequest` y `PostToolUse` de otra tool): FR-005.
- El usuario escribe directo en la TUI: llega `UserPromptSubmit` → Trabajando.
- Socket borrado por una limpieza de `/run/user`: la app lo recrea al detectar el error y lo reporta en Experto.

## Criterios de aceptación
- **SC-001** Con un agente simulado que emite la secuencia de eventos, la tarea recorre crear → Trabajando → Listo para revisar (test de punta a punta obligatorio).
- **SC-002** Un mensaje con token inválido no cambia ningún estado (test).
- **SC-003** El script del hook siempre sale con 0 y stdout vacío, aun sin app escuchando (test).
- **SC-004** Ningún archivo fuera del dir de datos de la app se crea ni modifica para registrar hooks (test que compara `~/.claude` antes y después).
- **SC-005** La notificación llega en menos de 2 s desde el evento (manual).
