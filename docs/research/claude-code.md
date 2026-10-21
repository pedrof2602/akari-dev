# Claude Code (modos Calidad y Económico)

Cerrado. Solo documentación oficial (code.claude.com/docs) y `--help`. Versión: 2.1.306. Detalle con fuentes en `verified.md`.

## Calidad (suscripción)
- Lanzar `claude "<prompt inicial>"` en un pty, cwd = worktree, con `--settings <archivo generado por la app>` que define los hooks. La app nunca escribe en `~/.claude/settings.json`.
- Sin `-p`, nunca desatendido. El usuario aprueba los permisos en la propia TUI de Claude; la app solo refleja el estado.
- Fijar el id de sesión con `--session-id <uuid>` para poder reanudar después con `--resume <uuid>`.
- Hooks a escuchar: `UserPromptSubmit`/`PostToolUse` → Trabajando; `PermissionRequest` y `Notification(permission_prompt)` → Necesita tu aprobación; `Stop` → Listo (si hubo cambios: Listo para revisar); `StopFailure(rate_limit)` → Sin cupo; `StopFailure(otros)` → Falló; `SessionEnd` → sesión cerrada.
- Entorno: lista blanca + eliminar todas las `ANTHROPIC_*`, `CLAUDE_CODE_OAUTH_TOKEN` y `OPENAI_*`.
- Verificar login: `claude auth status` (solo leer `loggedIn`).

## Económico (OpenRouter, por API)
- `claude -p --verbose --output-format stream-json --input-format stream-json --include-partial-messages` con `CLAUDE_CONFIG_DIR` propio, `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY=""` y los slots de modelo que no estén vacíos.
- Permisos como botones: `--permission-prompts host` y el protocolo de control por stdin. Pendiente probar `--permission-prompt-tool stdio` (ver `verified.md`).
- Seguir la conversación: misma sesión por stdin (stream-json) o `--resume <session_id>`.

## Riesgos anotados
- Algunos flags de `-p` cambian entre versiones: fijar la versión mínima probada y chequearla con `claude --version` en el onboarding.
- `/status` es la prueba de aceptación de que Calidad usa la suscripción.
