# Spec: Datos locales

**Estado**: Borrador · **Prioridad**: Fase 1.

## Objetivo
Todo lo que la app necesita recordar vive en la máquina del usuario: proyectos, tareas, historial, gasto y ajustes. Nada depende de una cuenta ni de la nube. Los datos sobreviven a cierres inesperados y se pueden borrar sin dejar restos.

## Qué se guarda y dónde
| Dato | Dónde | Notas |
|---|---|---|
| Proyectos | SQLite | ruta absoluta, nombre, rama por defecto detectada, fecha de alta, comandos de preparación aprobados (hash del contenido aprobado) |
| Tareas | SQLite | id (UUID generado en cliente), proyecto, objetivo, modo, perfil usado, estado, rama, ruta del worktree, commit base, receta y paso actual (opcional), issue de GitHub (opcional), ids de sesión del agente, timestamps, resultado (integrada + hash / PR + URL / descartada), resumen final |
| Mensajes / transcript | SQLite | por tarea: mensajes normalizados del chat nativo; para Calidad, el texto de la terminal sin secuencias de control, truncado a 1 MB por tarea |
| Eventos de estado | SQLite | historial de transiciones (para depurar y para "Uso": tiempo por modo) |
| Gasto | SQLite | por tarea y por día: modo, costo estimado (OpenRouter), tokens si se conocen |
| Recetas | SQLite | definición (pasos con modo, plantilla, ejecución); modelo de grafo (nodos + aristas) aunque v1 solo use secuencias |
| Habilidades instaladas | SQLite + disco | origen (catálogo/URL + commit), destino, activa/inactiva, hash del contenido aprobado |
| Ajustes | JSON en config | nivel de guía, idioma, tema, sonido, editor, presupuesto, modelos, perfiles (sin secretos) |
| Secretos | archivo cifrado 0600 | ver `plataforma-linux.md` FR-010/011 |

## Comportamiento esperado
- **FR-001** SQLite en modo WAL, con `foreign_keys` activo y migraciones versionadas al arrancar. Antes de migrar, copia de seguridad del archivo (`.bak` con la versión).
- **FR-002** Escrituras desde el proceso principal únicamente; el renderer pide y recibe datos por IPC validado.
- **FR-003** Las transiciones de estado se escriben antes de ejecutar acciones destructivas (marca de intención), para que la reconciliación al arrancar (`tareas-y-worktrees.md` FR-011) sepa qué terminar.
- **FR-004** Ajustes en JSON con escritura atómica (archivo temporal + rename) y esquema validado (zod). Si el JSON está corrupto, se renombra a `.corrupto-<fecha>` y se arranca con valores por defecto, avisando.
- **FR-005** Exportar/borrar: en Ajustes avanzados, "Abrir carpeta de datos" y "Borrar todos los datos" (con confirmación por texto). Desinstalar la app no borra datos sin preguntar.
- **FR-006** Nada sale de la máquina: sin telemetría, sin crash reports remotos. Los logs locales rotan (5 × 5 MB) y pasan por el filtro de secretos.
- **FR-007** Contenido de terceros guardado (salida del agente, cuerpos de issues, SKILL.md) se guarda como texto y se muestra escapado, nunca como HTML ni como instrucciones para la app.

## Casos borde
- Corte de luz con escritura a medias: WAL + transiciones idempotentes.
- Base bloqueada por otra instancia: imposible con instancia única (`plataforma-linux.md` FR-032).
- Base de una versión futura (downgrade): no tocarla; mensaje "Estos datos son de una versión más nueva de Akari Dev".

## Criterios de aceptación
- **SC-001** Matar la app (`kill -9`) durante una tarea y reabrir: la tarea aparece como "Interrumpida", con el transcript hasta ese momento.
- **SC-002** Ningún valor secreto aparece en la base, en los JSON ni en los logs (test que busca valores conocidos en todos los archivos de datos después de un flujo completo).
- **SC-003** Migración de una base de la versión N-1 conserva todas las tareas (test con fixture).
