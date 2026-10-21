# UX

Una acción principal por pantalla. Todos los textos viven en `src/shared/locales/{es,en}.json` (la tabla muestra los principales).

| Pantalla | Vacío | Cargando | Error | Normal | Acción principal |
|---|---|---|---|---|---|
| Primer uso (5 pasos) | — | "Verificando cuentas…" | Herramienta faltante con comando exacto + "Volver a verificar" | Pasos resueltos con ✓ (Experto los saltea con "Siguiente") | Siguiente / Elegir carpeta |
| Principal | "Elegí una carpeta para empezar" + botón | Spinner de arranque | Aviso con "Reintentar" | Caja "¿Qué querés construir?" + modo recomendado + lista | Empezar |
| Lista (Activas / Para revisar / Historial) | Frase + botón por vista | — | — | Filas: punto de modo, título, estado en palabras, tiempo | Abrir tarea |
| Detalle (Calidad) | — | "Preparando" | Banner con salida y "Reintentar / Pedirle al agente / Volver al estado anterior" | Terminal sin marcos + "Cambios" en vivo; franja con comando y riesgo al pedir permiso | Aprobar en la terminal / Revisar cambios |
| Detalle (Económico, Segunda opinión) | — | "Trabajando" | Igual que Calidad | Chat nativo, pasos colapsables, tarjeta de permiso | Permitir / Revisar cambios |
| Revisión | "Esta tarea no tiene cambios" + Cerrar | "Preparando la revisión…" | "No pude armar la revisión" + Reintentar | Resumen 3–6 viñetas + diff por archivo | Aceptar (→ Integrar / Abrir PR) |
| Recetas | Galería con plantillas incluidas | — | — | Tarjetas con pasos y modos; editor con canvas | Usar receta |
| Habilidades | "Todavía no instalaste habilidades" | "Buscando…" | Catálogo caído → "Agregar desde GitHub" | Tarjetas, búsqueda, pestaña Instaladas | Agregar |
| Ajustes | — | — | Ajustes corruptos recuperados | Generales, Cuentas, Modelos, Presupuesto y uso, Avanzados | — |

## Textos principales (ES / EN)
| Clave | ES | EN |
|---|---|---|
| composer.placeholder | ¿Qué querés construir? | What do you want to build? |
| composer.recommended | Recomendado: {{mode}} · porque es un cambio chico | Recommended: {{mode}} · because it's a small change |
| status.* | Preparando · Trabajando · Necesita tu aprobación · Esperando tu respuesta · Listo para revisar · Sin cupo · Interrumpida · Falló · Integrada · PR abierto · Descartada | Preparing · Working · Needs your approval · Waiting for you · Ready to review · Out of quota · Interrupted · Failed · Merged · PR open · Discarded |
| review.acceptTitle | ¿Cómo querés aceptar los cambios? | How do you want to accept the changes? |
| review.mergeTitle / prTitle | Integrar en mi rama actual / Abrir un pull request | Merge into my current branch / Open a pull request |
| detail.discardBody | Se van a perder N archivos cambiados. No se puede deshacer. | N changed files will be lost. This can't be undone. |
| review.conflictTitle | Hay conflictos en N archivos | There are conflicts in N files |
| quit.message | Hay N tareas trabajando. Si cerrás, se detienen. | N tasks are working. If you close, they stop. |

## Niveles de guía
- **Guiado**: "¿Qué es esto?" visible con texto; explicación de riesgo en cada permiso; pista bajo la caja de tarea; errores sin volcado técnico salvo salidas de comandos.
- **Estándar**: ícono "?" discreto; explicación de riesgo en permisos; atajos visibles.
- **Experto**: sin ayudas; rama, ruta del worktree y comando exacto en detalle, revisión y aceptar; "Más opciones" abierto por defecto en la caja; detalle técnico en los avisos de error.
Las confirmaciones (descartar, push, borrar datos, commitear sin hooks) existen en los tres.

## Teclado
Ctrl+K paleta · Ctrl+N nueva tarea · Ctrl+, ajustes · Ctrl+Enter empezar · ↑/↓ en listas · Ctrl+Shift+C/V en la terminal · Escape cierra diálogos.
