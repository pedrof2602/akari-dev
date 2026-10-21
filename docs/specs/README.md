# Especificaciones de comportamiento (PARTE A → PARTE B)

Escritas en palabras propias. Describen qué hace el sistema y cómo se comporta, no cómo está hecho en ninguna app de referencia. Formato: historias de usuario y requisitos `FR-###` / criterios `SC-###` al estilo Spec Kit, más las secciones que pide el PROMPT (objetivo, comportamiento, estados, casos borde, errores, criterios).

| Archivo | Área | Fase |
|---|---|---|
| [tareas-y-worktrees.md](tareas-y-worktrees.md) | Ciclo de vida de la tarea y su worktree: crear, preparar, eliminar, recuperar | 1 |
| [lanzamiento-de-agentes.md](lanzamiento-de-agentes.md) | Entorno por modo (`buildChildEnv`), login shell, comandos de lanzamiento | 1 |
| [procesos-y-terminales.md](procesos-y-terminales.md) | pty, tamaño, buffer, cierre, huérfanos, cuelgues, reanudar | 1 |
| [estado-del-agente.md](estado-del-agente.md) | Señales de estado por modo, hooks por sesión, permisos, Sin cupo, avisos | 1, 4, 7 |
| [revision-y-git.md](revision-y-git.md) | Cambios en vivo, resumen, diff, integrar, PR, conflictos | 1 |
| [datos-locales.md](datos-locales.md) | Qué se guarda, dónde, durabilidad, privacidad | 1 |
| [plataforma-linux.md](plataforma-linux.md) | XDG, llavero, PATH, ventana, notificaciones, inotify, AppImage | transversal |
| [AUDITORIA.md](AUDITORIA.md) | Auditoría de sala limpia de esta carpeta | — |

Lo que el PROMPT ya define con detalle (Habilidades, Recetas, Gasto, onboarding, pantallas) no se repite acá: la PARTE B lo toma del PROMPT y lo formaliza con Spec Kit.

Datos verificados de herramientas (flags, eventos, endpoints): `docs/research/verified.md`.
