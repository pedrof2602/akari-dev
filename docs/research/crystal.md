# Crystal

Repo: https://github.com/stravu/crystal · commit `1e18e0b` · Licencia **MIT** · Deprecado (lo reemplaza Nimbalyst). No usar como dependencia.

## Qué hay
- `main/src/utils/shellPath.ts` (470 líneas): arma el PATH real ejecutando el shell del usuario, con cache y rutas extra configurables. Útil como referencia para resolver PATH del login shell en Linux, aunque en Linux `runCommandManager.ts:62` usa `process.env.PATH` directo.
- `main/src/services/worktreeManager.ts`, `worktreeNameGenerator.ts`: crear y limpiar worktrees, nombres.
- `main/src/services/runCommandManager.ts:102`: `pty.spawn` para scripts de proyecto.
- `main/src/services/{mcpPermissionBridge,mcpPermissionServer,permissionIpcServer}.ts`: aprobaciones vía un servidor MCP local que el agente consulta. Es un camino alternativo a `--permission-prompt-tool`. Más piezas, pero bien documentado.
- `main/src/services/gitDiffManager.ts`, `commitManager.ts`: diff y commits.
- `main/src/services/panels/codex/CODEX_CONFIG.md`: Codex con `workspace-write` y `on-request` por defecto. Asume `OPENAI_API_KEY`, que en Akari NO se pasa (Segunda opinión usa login de ChatGPT).

## Decisión
Preferir Nimbalyst para worktrees y pty. Mirar Crystal solo para el puente de permisos por MCP si `--permission-prompt-tool` no funciona en la PARTE B.

## Probado en uso
No (opcional).
