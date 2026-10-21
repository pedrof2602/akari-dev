# Auditoría de sala limpia — `docs/specs/` y `docs/research/`

Fecha: 2026-10-21 · Sesión A. Alcance: todo lo que pasa a la PARTE B (`docs/specs/`, `docs/research/`). `research-superset/` y `refs/` quedan fuera de git (`.gitignore`) y no se copian.

## Chequeos automáticos (grep sobre `docs/specs/*.md` y `docs/research/*.md`)
| Chequeo | Resultado |
|---|---|
| Bloques de código (```) | 1 bloque en `tareas-y-worktrees.md`: diagrama de estados propio en texto. Permitido. |
| Nombre "Superset" y variables `SUPERSET_*` | 0 en specs. En research, solo el nombre del producto (TOOLS.md: por qué se instaló bun; otras-referencias.md: por qué se salteó Warp). Sin código ni rutas. |
| Nombres internos de su arquitectura (host-service, pty-daemon, tRPC, drizzle, turbo, lingui, `.superset/`) | 0 |
| Rutas de su repo (`apps/…`, `packages/…`, `*.ts`) | 0 |
| Identificadores de su código (funciones y clases leídas en la investigación, 11 nombres) | 0 |
| Constantes numéricas copiadas | Revisado. El timeout del login shell coincidía con el de su código: se cambió a un valor propio (10 s). Los demás valores (buffer 2 MB, escalada 2 s + 2 s, debounce, sondeo 5 s, inactividad 10 min) son propios y distintos de los suyos. |

## Revisión manual por spec
| Spec | ¿Admite varias implementaciones? | Notas |
|---|---|---|
| tareas-y-worktrees | Sí | La secuencia de eliminación (marcar → verificar → limpiar → terminar procesos → quitar worktree → rama → historial) es comportamiento observable y una práctica común en herramientas de worktrees (Nimbalyst, MIT, documenta un chequeo de consistencia al arrancar equivalente). No fija estructura de módulos. El "éxito tolerante" ante hooks post-checkout es un caso borde de git, descrito con comandos públicos. |
| lanzamiento-de-agentes | Sí | Basada en reglas del PROMPT, docs oficiales de Claude Code/OpenRouter/Codex y Nimbalyst (MIT). Lista blanca propia (la referencia usa una lista negra). |
| procesos-y-terminales | Sí | Decisión distinta a la referencia: v1 sin daemon separado. |
| estado-del-agente | Sí | Eventos y matchers tomados de la doc oficial de hooks. Registro por sesión con `--settings` (la referencia registra en la config global, lo que acá está prohibido). Canal por socket Unix con token (distinto). |
| revision-y-git | Sí | Flujo propio (resumen + aceptar con dos opciones + abort inmediato ante conflicto). Comandos públicos de git/gh. |
| datos-locales | Sí | Solo local; sin modelo de nube. |
| plataforma-linux | Sí | Problemas de plataforma generales (libfuse2, AppArmor, WM_CLASS, inotify, llavero), descritos como requisitos propios. Fuentes compartidas con Nimbalyst (MIT, `docs/LINUX_INSTALL.md`). |

## Prohibiciones del PROMPT
- Fragmentos de código de Superset: ninguno.
- Pseudocódigo que calque su código: ninguno (no hay pseudocódigo).
- Nombres de funciones, clases, variables o archivos internos: ninguno.
- Estructura de carpetas o módulos: ninguna (las rutas mencionadas son XDG propias de Akari).
- Comentarios copiados: ninguno.

## Resultado
**Apto para la PARTE B.** Corrección aplicada: el timeout del login shell.
