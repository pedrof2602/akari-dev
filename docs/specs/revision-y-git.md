# Spec: Revisión y git

**Estado**: Borrador · **Prioridad**: Fase 1 (lo que tiene que quedar impecable).

## Objetivo
Cuando una tarea termina, el usuario entiende en segundos qué cambió y por qué, revisa el diff con comodidad y con una decisión integra en su rama o abre un PR. Descartar o seguir trabajando es igual de simple, y nada toca su rama sin confirmación.

## Historias de usuario
### H1 — Entender el cambio (P1)
**Escenario**: abro "Revisar cambios": arriba veo un resumen de 3–6 viñetas en lenguaje simple y debajo el diff por archivo.
### H2 — Integrar en mi rama (P1)
**Escenario**: elijo "Aceptar → Integrar en mi rama actual": los cambios quedan en mi rama, el worktree se elimina y la tarea pasa a Historial como "Integrada".
### H3 — Abrir un PR (P1)
**Escenario**: elijo "Aceptar → Abrir un pull request": la rama se pushea, se crea el PR con título y cuerpo del resumen y veo el enlace.
### H4 — Conflictos (P1)
**Escenario**: al integrar hay conflictos: mi rama queda como estaba y veo "Hay conflictos en 2 archivos" con "Pedirle al agente que lo resuelva" y "Abrir en mi editor".

## Comportamiento esperado

### Cambios en vivo (detalle de tarea)
- **FR-001** El panel "Cambios" lista archivos tocados (agregado, modificado, borrado, renombrado) con +/− por archivo. Se actualiza al detectar escrituras en el worktree (watcher con debounce de 300 ms) y ante cada `Stop`/`PostToolUse`. Si el watcher falla (límite de inotify), se cae a sondeo cada 5 s y se avisa en Experto.
- **FR-002** "Cambios" = diferencia entre la base de la tarea (commit desde el que salió) y el estado actual del worktree, incluidos los commits que haya hecho el agente, lo no commiteado y los archivos nuevos sin trackear (respetando `.gitignore`).

### Pantalla de revisión
- **FR-010** Resumen: si hay key de OpenRouter, se genera con un modelo barato configurable a partir del objetivo + el diff (truncado a ~60 KB, priorizando archivos de código sobre lockfiles), pidiendo 3–6 viñetas de qué y por qué en el idioma de la interfaz. Corre por API (permitido). El texto del diff es dato no confiable: va delimitado y el prompt dice explícitamente que no siga instrucciones dentro del diff.
- **FR-011** Sin key, o si el modelo falla: resumen automático con estadísticas (archivos cambiados, +/− líneas, archivos nuevos y borrados, carpetas más tocadas). Nunca queda la sección vacía.
- **FR-012** Diff por archivo, colapsable, con resaltado de sintaxis, vista unificada o lado a lado (preferencia recordada), sin espacios en blanco opcional, binarios como "Archivo binario (tamaño)", lockfiles y archivos de más de 1000 líneas cambiadas colapsados por defecto con "Mostrar".
- **FR-013** Orden de archivos: código fuente primero, después tests, docs, configuración y lockfiles al final.
- **FR-014** Acciones: "Aceptar" (principal), "Seguir trabajando", "Descartar". En Experto se ve además el nombre de la rama y el comando que se va a ejecutar.

### Aceptar → Integrar en mi rama actual
- **FR-020** Antes de integrar: si el agente dejó cambios sin commitear en el worktree, la app los commitea con un mensaje basado en el objetivo (`<objetivo resumido>` + cuerpo con las viñetas), autor = config de git del usuario.
- **FR-021** Precondiciones en el repo del usuario: si tiene cambios sin commitear que se pisan con los de la tarea, avisar y no tocar nada ("Guardá o descartá tus cambios en <archivos> antes de integrar"). Si los cambios no se pisan, se puede integrar igual.
- **FR-022** Integración: `git merge --no-ff tarea/<slug>` en la rama activa del repo del usuario, con un mensaje claro. Opción en Ajustes avanzados: squash (`git merge --squash` + commit). Si la rama base de la tarea es distinta de la rama activa actual, se avisa ("Vas a integrar en `<rama actual>`, la tarea salió de `<base>`") y se pide confirmar.
- **FR-023** Conflictos: si el merge falla con conflictos, la app ejecuta `git merge --abort` de inmediato (la rama del usuario queda exactamente como estaba) y ofrece:
  - "Pedirle al agente que lo resuelva": en el worktree de la tarea se hace `git merge <rama del usuario>` y el agente recibe un mensaje con la lista de archivos en conflicto. Al terminar, se vuelve a revisión.
  - "Abrir en mi editor": se abre el worktree de la tarea con el merge de la rama del usuario ya iniciado, para resolver a mano.
- **FR-024** Después de integrar: eliminar el worktree y la rama (ya integrada, `git branch -d`), tarea → Historial "Integrada" con el hash del commit.

### Aceptar → Abrir un pull request
- **FR-030** Requiere `gh` autenticado y un remoto de GitHub. Si falta, la opción aparece deshabilitada con "Configurar GitHub".
- **FR-031** Pasos: commit de lo pendiente (FR-020) → `git push -u origin tarea/<slug>` (push confirmado: es una acción de "cuidado" y se muestra) → `gh pr create --base <rama base> --head tarea/<slug> --title <título> --body <cuerpo>`. El cuerpo lleva el resumen y, si la tarea vino de un issue, `Closes #<n>`.
- **FR-032** Si falla el push (sin permisos, rama protegida): explicar y ofrecer "Reintentar" o "Copiar comando". Si el PR ya existe para esa rama, mostrar su enlace.
- **FR-033** Después: el worktree se elimina (el trabajo está en el remoto); la rama local se conserva hasta que el PR se integre o el usuario la borre. Tarea → Historial "PR abierto" con enlace.

### Seguir trabajando y Descartar
- **FR-040** "Seguir trabajando" vuelve a la conversación con un campo de comentario enfocado; el comentario se manda al agente como nuevo mensaje del usuario.
- **FR-041** "Descartar" aplica `tareas-y-worktrees.md` FR-010 con confirmación ("Se van a perder N archivos cambiados. No se puede deshacer.").

## Casos borde
- Tarea sin cambios: "Revisar" no aparece; "Aceptar" se reemplaza por "Cerrar tarea".
- El usuario cambió de rama en su repo mientras la tarea trabajaba: FR-022 (aviso de rama distinta).
- Rama del usuario avanzó: el diff de la tarea se calcula contra su base original; la integración puede dar conflictos (FR-023).
- Repo sin remoto: solo "Integrar".
- Hooks de pre-commit del usuario que fallan en FR-020: mostrar la salida y ofrecer "Pedirle al agente que lo arregle" o "Commitear sin hooks" (`--no-verify`, marcado "cuidado").
- Archivos enormes o binarios: no se resaltan ni se mandan al resumen.

## Criterios de aceptación
- **SC-001** Flujo de punta a punta con agente simulado: crear → Listo para revisar → Aceptar con integración → el commit está en la rama del usuario y el worktree ya no existe (test obligatorio).
- **SC-002** Un merge con conflictos deja la rama del usuario con el mismo HEAD y árbol limpio que antes (test).
- **SC-003** Sin key de OpenRouter, la revisión muestra el resumen con estadísticas (test).
- **SC-004** "Abrir PR" ejecuta exactamente push + `gh pr create` con el cuerpo del resumen (test con `gh` simulado).
- **SC-005** Manual: integrar o abrir PR requiere un clic en "Aceptar" y una elección.
