# Nimbalyst

Repo: https://github.com/nimbalyst/nimbalyst · commit `6b8845e` · Licencia **MIT** en todo el repo (`LICENSE`, `LICENSING.md`). El servidor de colaboración vive en otro repo y no nos interesa.
Rol: principal fuente de código reutilizable (Electron + TS, pnpm, better-sqlite3 + PGLite, Jotai, Monaco, Lexical).

## Qué sirve y dónde está
- **Worktrees**: `packages/electron/src/main/services/GitWorktreeService.ts` (2661 líneas, `simple-git`). Lock central contra operaciones concurrentes; nombres adjetivo-sustantivo con sufijo incremental; rama `worktree/<nombre>`; status con cambios sin commitear, ahead/behind contra base, `isMerged`; `validateWorktree` (carpeta existe, `.git` es archivo, rama esperada). Diseño: `docs/WORKTREES.md`.
  - Ubicación `../<proyecto>_worktrees/` (al lado del repo). **No la copiamos**: Akari los pone en su directorio de datos (regla del prompt).
  - Neutraliza `GIT_DIR` heredado antes de `worktree add/remove` y `branch -D` (si no, actúa sobre el repo equivocado cuando corre desde un hook). Copiar esa idea.
- **Lecciones de confiabilidad**: `docs/WORKTREE_RELIABILITY_IMPROVEMENTS.md`. Crear worktree y después insertar en la base deja huérfanos si falla el insert; archivar en varios pasos necesita chequeo de consistencia al arrancar; backup antes de operaciones que reescriben historia. Entra en `docs/specs/tareas-y-worktrees.md`.
- **Entorno del hijo**: `packages/runtime/src/ai/server/providerApiKeyScrub.ts` (42 líneas, copiable). Lista de keys que nunca llegan al hijo y la regla clave: limpiar el mapa FINAL que recibe `spawn`, después de todo merge. Encaja con nuestro `buildChildEnv`.
- **Terminal**: `packages/electron/src/main/services/TerminalSessionManager.ts` (node-pty, scrollback limitado a 500 KB, persistencia de cols/rows).
- **Diff y aprobación**: `packages/electron/src/renderer/components/{DiffPreview,MonacoDiffApprovalBar,UnifiedDiffHeader}`. Monaco es pesado. Para Akari evaluar un renderer liviano (ver decisiones en PARTE B).
- **Permisos interactivos**: `docs/AGENT_PERMISSIONS.md`, `docs/INTERACTIVE_PROMPTS.md`.
- **Linux**: `docs/LINUX_INSTALL.md`. .deb recomendado; AppImage en Ubuntu 24.04+ necesita perfil AppArmor por `apparmor_restrict_unprivileged_userns`. Entra en `docs/specs/plataforma-linux.md`.
- **IPC**: `safeHandle`/`safeOn` en vez de `ipcMain` crudo (`packages/electron/src/main/ipc/`).

## Qué NO reutilizar
- `packages/runtime/src/ai/server/providers/claudeCode/claudeKeychain/` y `.../cloudflareSandbox/claudeCredentialExport.ts`: leen y exportan credenciales de Claude. **Violan la REGLA DURA 1.**
- El proveedor `claude-code` usa `@anthropic-ai/claude-agent-sdk` con el login del usuario. En Akari, Calidad = binario `claude` en un pty, nada más.
- Telemetría PostHog y sync en la nube.

## Probado en uso
Pendiente. No se instaló el AppImage en esta sesión. En Fedora no hace falta AppArmor (Fedora usa SELinux). Probar: crear 2–3 sesiones en worktree en un repo de prueba y anotar fricciones contra nuestros PRINCIPIOS DE DISEÑO.
