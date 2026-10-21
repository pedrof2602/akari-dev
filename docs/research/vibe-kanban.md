# Vibe Kanban

Repo: https://github.com/BloopAI/vibe-kanban · commit `d5cbb53` · Licencia **Apache-2.0** (incluir su NOTICE si se copia algo; no se encontró archivo NOTICE en la raíz en este commit).
Backend Rust (`crates/`), frontend React/TS (`packages/`). Lo valioso es cómo convierte la salida de cada agente en conversación.

## Chat nativo: el modelo de entradas normalizadas
`crates/executors/src/logs/mod.rs`:
- `NormalizedEntryType`: UserMessage, UserFeedback, AssistantMessage, ToolUse, SystemMessage, ErrorMessage, Thinking, Loading, NextAction, UserAnsweredQuestions.
- Estado de un ToolUse: Created, Success, Failed, Denied, PendingApproval, TimedOut.
- `ActionType`: FileRead, FileEdit (Write/Delete/Rename/Edit), CommandRun, Search, WebFetch, Tool, TaskCreate, PlanPresentation, TodoManagement, AskUserQuestion, Other.
- Esto se traduce directo a nuestras filas colapsables ("Leyó 3 archivos", "Editó auth.ts") y a los botones de permiso. **Adoptar el modelo (reescrito en TS) para Económico y Segunda opinión.**

## Cómo lanza cada agente
- Claude (`crates/executors/src/executors/claude.rs:157-195`): `claude -p --verbose --output-format=stream-json --input-format=stream-json --include-partial-messages --replay-user-messages`. Con aprobaciones: `--permission-prompt-tool=stdio` + `--permission-mode=bypassPermissions`, y responde los pedidos de permiso por stdin con el protocolo de control (`executors/claude/protocol.rs`, `client.rs`). Sin aprobaciones deshabilita `AskUserQuestion`.
  - Para Akari: este patrón SOLO en perfiles por API (Económico, API Anthropic). Nunca con la suscripción (REGLA DURA 2).
- Codex (`executors/codex.rs:453`, `codex/jsonrpc.rs`, `codex/normalize_logs.rs`): usa `codex app-server` (JSON-RPC por stdio), que permite aprobar comandos y parches en vivo. Alternativa más simple: `codex exec --json`.

## Modelo de datos (solo ideas)
Proyecto → Tarea → Intento (attempt) con su workspace/worktree (`crates/db`, `crates/worktree-manager`, `crates/workspace-manager`). Un intento por ejecución permite reintentar una tarea con otro agente sin perder la anterior: idea útil para "Continuar en modo Económico".

## Qué reutilizar
- Ideas y estructura de componentes de conversación del frontend (`packages/`). Ver el componente concreto en la PARTE B.
- No el backend Rust.

## Probado en uso
Pendiente (`npx vibe-kanban`). Probar una tarea con Claude Code y otra con Codex.
