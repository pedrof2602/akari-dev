# UX

Una acción principal por pantalla. Todos los textos viven en `src/shared/locales/{es,en}.json` (la tabla muestra los principales).

| Pantalla | Vacío | Cargando | Error | Normal | Acción principal |
|---|---|---|---|---|---|
| Primer uso (5 pasos) | — | "Verificando cuentas…" | Herramienta faltante con comando exacto + "Volver a verificar" | Pasos resueltos con ✓ (Experto los saltea con "Siguiente") | Siguiente / Elegir carpeta |
| Principal | "Elegí una carpeta para empezar" + botón | Spinner de arranque | Aviso con "Reintentar" | Caja "¿Qué querés construir?" + selector de modelo y esfuerzo (arranca con el último usado) + lista | Empezar |
| Lista (Activas / Para revisar / Historial) | Frase + botón por vista | — | — | Filas: punto del proveedor, título, estado en palabras, tiempo | Abrir tarea |
| Detalle (Claude con suscripción) | — | "Preparando" | Banner con salida y "Reintentar / Pedirle al agente / Volver al estado anterior" | Terminal sin marcos + "Cambios" en vivo; franja con comando y riesgo al pedir permiso | Aprobar en la terminal / Revisar cambios |
| Detalle (OpenRouter, Anthropic API, Codex) | — | "Trabajando" | Igual que Claude | Chat nativo, pasos colapsables, tarjeta de permiso | Permitir / Revisar cambios |
| Revisión | "Esta tarea no tiene cambios" + Cerrar | "Preparando la revisión…" | "No pude armar la revisión" + Reintentar | Resumen 3–6 viñetas + diff por archivo | Aceptar (→ Integrar / Abrir PR) |
| Recetas | Galería con plantillas incluidas | — | — | Tarjetas con pasos y modelos; editor con canvas | Usar receta |
| Habilidades | "Todavía no instalaste habilidades" | "Buscando…" | Catálogo caído → "Agregar desde GitHub" | Tarjetas, búsqueda, pestaña Instaladas | Agregar |
| Ajustes | — | — | Ajustes corruptos recuperados | Generales, Cuentas, Modelos, Presupuesto y uso, Avanzados | — |

## Textos principales (ES / EN)
| Clave | ES | EN |
|---|---|---|
| composer.placeholder | ¿Qué querés construir? | What do you want to build? |
| models.section.* | Claude · tu suscripción · ChatGPT · tu cuenta · OpenRouter · pagás por uso · Claude · API key, pagás por uso | Claude · your subscription · ChatGPT · your account · OpenRouter · pay per use · Claude · API key, pay per use |
| models.tier.* | Caros · Intermedios · Baratos | Premium · Mid-range · Cheap |
| status.* | Preparando · Trabajando · Necesita tu aprobación · Esperando tu respuesta · Listo para revisar · Sin cupo · Interrumpida · Falló · Integrada · PR abierto · Descartada | Preparing · Working · Needs your approval · Waiting for you · Ready to review · Out of quota · Interrupted · Failed · Merged · PR open · Discarded |
| review.acceptTitle | ¿Cómo querés aceptar los cambios? | How do you want to accept the changes? |
| review.mergeTitle / prTitle | Integrar en mi rama actual / Abrir un pull request | Merge into my current branch / Open a pull request |
| detail.discardBody | Se van a perder N archivos cambiados. No se puede deshacer. | N changed files will be lost. This can't be undone. |
| review.conflictTitle | Hay conflictos en N archivos | There are conflicts in N files |
| quit.message | Hay N tareas trabajando. Si cerrás, se detienen. | N tasks are working. If you close, they stop. |

## Selector de modelo
Botón con el punto del proveedor, el modelo y el esfuerzo; abre un panel con búsqueda:
1. **Claude · tu suscripción**: predeterminado de Claude Code, Fable, Opus, Sonnet, Haiku (alias de `claude --model`, siempre el último de cada familia).
2. **ChatGPT · tu cuenta**: el catálogo real de `codex debug models` (solo los visibles). Solo aparece con Codex logueado.
3. **Claude · API key**: solo con el modo API activado y la key cargada.
4. **OpenRouter · pagás por uso**: modelos con herramientas, ordenados por el puntaje de programación de OpenRouter, en tres grupos por precio de salida (Caros ≥ US$15/M, Intermedios ≥ US$2/M, Baratos), 5 por grupo; la búsqueda recorre todos. Precio entrada/salida por millón en cada fila. Sin key: un enlace a Cuentas (no se consulta OpenRouter).

Debajo, **Esfuerzo**: Auto + los niveles que soporta el modelo elegido (Claude: low…max; Codex y OpenRouter: los que informa cada modelo). El pie dice dónde corre y quién factura. El panel usa posición fija y abre hacia donde haya lugar.

## Niveles de guía
- **Guiado**: "¿Qué es esto?" visible con texto; explicación de riesgo en cada permiso; pista bajo la caja de tarea; errores sin volcado técnico salvo salidas de comandos.
- **Estándar**: ícono "?" discreto; explicación de riesgo en permisos; atajos visibles.
- **Experto**: sin ayudas; rama, ruta del worktree y comando exacto en detalle, revisión y aceptar; "Más opciones" abierto por defecto en la caja; detalle técnico en los avisos de error.
Las confirmaciones (descartar, push, borrar datos, commitear sin hooks) existen en los tres.

## Teclado
Ctrl+K paleta · Ctrl+N nueva tarea · Ctrl+, ajustes · Ctrl+Enter empezar · ↑/↓ en listas · Ctrl+Shift+C/V en la terminal · Escape cierra diálogos.
