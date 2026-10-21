# Spec: Procesos y terminales

**Estado**: Borrador · **Prioridad**: Fase 1.

## Objetivo
Los agentes interactivos corren en un pty que se ve como parte de la app (terminal "sin marcos"). Los procesos se controlan de punta a punta: tamaño, salida, cierre, cuelgues y procesos huérfanos. El usuario siempre sabe qué está pasando.

## Historias de usuario
### H1 — Terminal que parece parte de la app (P1)
**Escenario**: en una tarea de Calidad veo la TUI de Claude con la tipografía y los colores de la app, sin bordes ni barras técnicas; al redimensionar la ventana o plegar el panel de cambios, la TUI se reacomoda sin cortes.
### H2 — Volver a una tarea (P1)
**Escenario**: cambio a otra tarea y vuelvo: veo la salida reciente intacta y el proceso siguió corriendo mientras tanto.
### H3 — Cerrar la app (P1)
**Escenario**: cierro la app con tareas trabajando: la app avisa "Hay 2 tareas trabajando. Si cerrás, se detienen." con "Cerrar igual" y "Cancelar". Al reabrir, esas tareas aparecen como "Interrumpida" con "Reanudar".

## Comportamiento esperado
- **FR-001** Un pty por sesión de agente interactivo (node-pty), lanzado según `lanzamiento-de-agentes.md`. Los modos con salida estructurada usan pipes, no pty.
- **FR-002** Tamaño: la vista calcula cols/rows con el addon fit al montar, al redimensionar y al plegar paneles, y los manda al pty con debounce de 50 ms. Si la vista no está visible, el pty conserva el último tamaño.
- **FR-003** Buffer en el proceso principal: la salida se acumula en un buffer circular por sesión (tope 2 MB) además de enviarse a la vista. Al volver a mostrar una tarea, la vista se reconstruye desde ese buffer. La salida se guarda en disco solo en forma de transcript resumido (ver `datos-locales.md`), nunca con secuencias de control.
- **FR-004** Contrapresión: si la vista no consume (pestaña oculta, renderer ocupado), el principal sigue llenando el buffer circular; nunca bloquea al pty ni crece sin límite.
- **FR-005** Entrada: el teclado va al pty solo cuando la terminal tiene foco. Atajos de la app (Ctrl+K, Ctrl+Shift+…) no llegan al agente. Copiar con Ctrl+Shift+C y pegar con Ctrl+Shift+V; Ctrl+C se envía al agente.
- **FR-006** Cierre ordenado de una sesión: SIGHUP al grupo de procesos del pty; si a los 2 s queda alguno vivo, SIGTERM; a los 2 s más, SIGKILL a todo el árbol (grupo de procesos y descendientes encontrados por `/proc`). Nunca se mandan señales al grupo de la propia app ni a sus ancestros.
- **FR-007** Huérfanos: al cerrar una tarea se verifica que no quede ningún proceso con cwd dentro del worktree. Si queda alguno (por ejemplo un dev server que se desprendió), se lista con "Detener" y "Dejar corriendo".
- **FR-008** Cerrar la app (v1): los procesos de las tareas son hijos de la app y terminan con ella, según H3. Mantener agentes vivos con la app cerrada (daemon aparte) queda fuera de la v1 y anotado como mejora futura.
- **FR-009** Reanudar: una tarea "Interrumpida" de Calidad se reanuda con `claude --resume <session-id>` en el mismo worktree; Económico con `--resume` en `-p`; Segunda opinión con `codex exec resume <id>`. Si el id no existe, se ofrece "Empezar de nuevo con un resumen" (el resumen sale del transcript guardado).
- **FR-010** Cuelgue: si una sesión en "Trabajando" no produce salida ni eventos de hook durante 10 minutos (configurable), la tarea muestra un aviso discreto "Sin actividad hace 10 min" con "Ver terminal", "Detener" y "Seguir esperando". Nunca se mata sola.
- **FR-011** Salida del proceso: código 0 tras `Stop` → estado según `estado-del-agente.md`. Salida inesperada (código ≠ 0 o señal sin pedido del usuario) → "Falló" con las últimas 30 líneas visibles y "Reanudar" / "Volver al estado anterior".
- **FR-012** Shell de comandos de preparación y limpieza: `/bin/sh -c` en pty propio, sin interacción, con timeout configurable (por defecto 10 min para preparar y 60 s para limpiar); la salida se guarda para "Ver salida".

## Estados de una sesión de proceso
`Lanzando → Viva → (Saliendo) → Terminada(código|señal)`; `Viva → Sin actividad (aviso) → Viva`; `Terminada` inesperada → tarea "Falló" o "Interrumpida".

## Casos borde
- El agente cambia a pantalla alternativa (TUI): el redimensionado debe repintar sin perder líneas.
- Ráfagas de salida grandes (por ejemplo un `npm install` verboso): la vista agrupa escrituras por frame (requestAnimationFrame).
- Teclas Unicode, IME y emojis: xterm con fuente monoespaciada que los soporte (JetBrains Mono más fallback).
- Muchas tareas abiertas: solo las vistas visibles montan xterm; las demás guardan en buffer.

## Errores
| Error | Mensaje | Acciones |
|---|---|---|
| No se pudo crear el pty | "No pude abrir la terminal del agente" + detalle en Experto | Reintentar · Copiar diagnóstico |
| Proceso sobreviviente al cerrar | "Quedó un proceso corriendo en esta tarea" | Detener · Dejar corriendo |

## Criterios de aceptación
- **SC-001** Redimensionar la ventana repinta la TUI sin texto cortado (prueba manual + test que verifica el resize enviado al pty).
- **SC-002** Volver a una tarea muestra al menos las últimas 1000 líneas.
- **SC-003** Cerrar una tarea con un proceso hijo que ignora SIGHUP termina igual en menos de 5 s (test con un script `trap '' HUP`).
- **SC-004** Ninguna señal alcanza a procesos fuera del árbol de la sesión (test).
