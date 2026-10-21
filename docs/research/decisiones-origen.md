# Origen de cada módulo

Ningún archivo copia código de terceros. Donde se tomó una idea de un repo MIT/Apache, se indica. Superset no se consultó en la PARTE B (sala limpia).

| Módulo | Origen |
|---|---|
| `src/main/childEnv.ts` | Propio desde `docs/specs/lanzamiento-de-agentes.md`. Idea de "limpiar el mapa final después de todo merge" de Nimbalyst (MIT), reescrita: lista blanca en vez de lista negra. |
| `src/main/git.ts` | Propio. Idea de neutralizar `GIT_DIR`/`GIT_WORK_TREE` heredados: Nimbalyst (MIT, `GitWorktreeService.ts`), reimplementada en 5 líneas. |
| `src/main/tasks.ts` | Propio desde `tareas-y-worktrees.md`, `estado-del-agente.md`, `revision-y-git.md`. Transacción worktree→base y reconciliación al arrancar inspiradas en `docs/WORKTREE_RELIABILITY_IMPROVEMENTS.md` de Nimbalyst (MIT), sin código copiado. |
| `src/main/agents/streamJson.ts` | Propio. Formato del protocolo de control (`control_request`/`can_use_tool`/`control_response` con `behavior`) leído en Vibe Kanban (Apache-2.0, `crates/executors/src/executors/claude/types.rs`); el código es TypeScript nuevo. |
| `src/main/agents/codex.ts` | Propio. Tipos de eventos JSONL tomados del SDK TypeScript de Codex (Apache-2.0, `sdk/typescript/src/events.ts`, `items.ts`) como referencia de formato; no se copió código. |
| `src/renderer/src/components/ChatView.tsx` | Propio. Modelo de "entradas normalizadas" (mensaje, herramienta con acción y estado) inspirado en Vibe Kanban (Apache-2.0, `crates/executors/src/logs/mod.rs`), reducido a lo que usa la app. |
| `src/main/procTree.ts`, `hooks.ts`, `shellEnv.ts`, `review.ts`, `risk.ts`, `recommend.ts`, `secrets.ts`, `settings.ts`, `db.ts`, `skills.ts`, `recipes.ts`, `spend.ts` | Propios desde las specs y el PROMPT. |
| Interfaz (`src/renderer`) | Propia. Referencia visual de Things 3 y Linear (solo capturas públicas). |
| `resources/icon.png` | Propio (generado). |
