# Spec: Tareas y worktrees

**Estado**: Borrador para la PARTE B · **Prioridad**: Fase 1 · **Formato**: Spec Kit + secciones del PROMPT.

## Objetivo
Cada tarea trabaja aislada en su propia copia del repo (git worktree) y su propia rama, sin tocar la rama ni la carpeta del usuario hasta que él lo acepte. El aislamiento se crea y se limpia solo, y nunca deja al usuario en un estado roto o con basura en disco.

## Historias de usuario

### H1 — Empezar una tarea aislada (P1)
Como usuario, escribo un objetivo y pulso "Empezar". La tarea arranca en una copia aislada y mi carpeta no cambia.
**Prueba independiente**: con un repo limpio, crear una tarea y verificar que `git status` del repo original no cambió y que existe un worktree nuevo en el directorio de datos de la app.
**Escenarios**:
1. Dado un repo git con al menos un commit, cuando creo una tarea, entonces se crea una rama `tarea/<slug>` desde la rama actual del repo y un worktree para ella, y la tarea pasa a "Preparando" y luego a "Trabajando".
2. Dada una carpeta que no es repo git, cuando la agrego como proyecto, entonces la app ofrece inicializarla (`git init` + commit inicial con todo el contenido) y pide confirmación explícita antes de hacerlo.
3. Dado un repo sin commits, cuando creo una tarea, entonces la app explica que hace falta un commit inicial y ofrece hacerlo con un botón.

### H2 — Descartar sin miedo (P1)
Como usuario, descarto una tarea y desaparecen su rama y su copia, sin tocar mi rama principal.
**Escenarios**:
1. Dada una tarea con cambios, cuando elijo "Descartar", entonces la app pide confirmación diciendo cuántos archivos se pierden, y al confirmar elimina procesos, worktree y rama, y la tarea pasa a Historial como "Descartada".
2. Dada una tarea ya integrada o con PR abierto, cuando la cierro, entonces se elimina el worktree; la rama local se elimina solo si ya está integrada o pusheada.

### H3 — Varias tareas en paralelo (P1)
Como usuario, tengo 3 tareas a la vez y ninguna pisa a otra.
**Escenario**: dadas 3 tareas activas en el mismo proyecto, cada una tiene su rama y su carpeta distinta; un cambio en una no aparece en el diff de las otras.

### H4 — Preparar el entorno de la copia (P2)
Como usuario, mi proyecto necesita `pnpm install` o un `.env` que git no versiona. Lo configuro una vez y cada tarea nueva queda lista.
**Escenarios**:
1. Dado un proyecto con comandos de preparación configurados, cuando se crea una tarea, entonces esos comandos corren en orden dentro de la copia, antes de lanzar el agente, y su salida es visible en "Más opciones → Ver preparación".
2. Dado que un comando de preparación falla, entonces la tarea queda en "Falló la preparación" con la salida y los botones "Reintentar", "Empezar igual" y "Editar preparación".

## Comportamiento esperado (requisitos)
- **FR-001** Ubicación: los worktrees viven en el directorio de datos de la app (`$XDG_DATA_HOME/akari-dev/worktrees/<id-proyecto>/<slug>`, con `~/.local/share` si la variable no existe), nunca dentro del repo del usuario ni al lado.
- **FR-002** Rama: `tarea/<slug>`, donde el slug sale del objetivo (minúsculas, ASCII, guiones, máx. 40 caracteres). Si existe, se agrega `-2`, `-3`… Comprobar contra ramas locales, remotas conocidas y carpetas existentes.
- **FR-003** Punto de partida: la rama actualmente activa en el repo del usuario (HEAD). En "Más opciones" se puede elegir otra rama local o remota. La rama nueva no sigue a ninguna rama remota hasta su primer push.
- **FR-004** Creación como transacción: 1) reservar slug y carpeta, 2) `git worktree add -b <rama> <ruta> <base>`, 3) guardar la tarea en la base. Si falla un paso, deshacer los anteriores (borrar el worktree, borrar la rama recién creada) antes de mostrar el error. Ningún fallo deja un worktree sin registro ni un registro sin worktree.
- **FR-005** Éxito tolerante: si `git worktree add` sale con error pero el worktree quedó registrado en la ruta, con la rama esperada y un HEAD válido (pasa con hooks post-checkout del usuario que fallan), tratarlo como creado y mostrar una advertencia con la salida del hook.
- **FR-006** Variables de git heredadas: las operaciones de worktree y rama se ejecutan sin `GIT_DIR`, `GIT_WORK_TREE` ni `GIT_INDEX_FILE` en el entorno, para que actúen siempre sobre el repo correcto.
- **FR-007** Operaciones serializadas por proyecto: crear, eliminar o integrar worktrees del mismo repo nunca corren en paralelo (cola o lock por repo). Distintos repos sí pueden correr en paralelo.
- **FR-008** Preparación (H4): configuración por proyecto con tres listas de comandos: preparar (al crear), limpiar (al eliminar) y ejecutar (botón opcional para levantar un dev server). Se lee de un archivo versionable en el repo y de un override local que no se versiona; el override gana por clave. Variables disponibles en los comandos: ruta del repo original, ruta de la copia y nombre de la tarea. La configuración es contenido del repo: la primera vez que un proyecto trae comandos, se muestran y se piden confirmar antes de ejecutarlos (son de terceros).
- **FR-009** Orden de arranque: preparación primero, agente después. El agente no arranca si la preparación falló, salvo que el usuario elija "Empezar igual".
- **FR-010** Eliminación, en este orden:
  1. Marcar la tarea como "Cerrando" (desaparece de Activas al instante).
  2. Verificación previa: si hay cambios sin commitear o commits no integrados ni pusheados, pedir confirmación con el detalle (salvo que el usuario ya confirmó "Descartar"). Si el estado no se puede leer (timeout), no asumir "limpio": pedir confirmación.
  3. Correr los comandos de limpieza, si existen (timeout 60 s). Si fallan, ofrecer "Ver salida" y "Eliminar igual".
  4. Terminar todos los procesos de la tarea (ver `procesos-y-terminales.md`).
  5. `git worktree remove --force <ruta>`. Si git ya no lo registra pero la carpeta sigue, borrarla solo si está dentro del directorio de worktrees de la app. Nunca borrar fuera de esa raíz.
  6. Borrar la rama según H2 (`git branch -D` solo con consentimiento explícito, por ejemplo al descartar).
  7. Pasar la tarea a Historial con su resultado.
  Si falla 2, 3 o 5, la tarea vuelve a su estado anterior y queda reintentable. Fallos en 6 son solo advertencias.
- **FR-011** Recuperación al arrancar: al iniciar la app, reconciliar base y disco: tareas "Cerrando" se terminan de limpiar; worktrees en la raíz de la app sin tarea asociada se listan en Ajustes avanzados con la opción "Limpiar" (no se borran solos); tareas cuyo worktree desapareció pasan a "Falló" con la acción "Recrear desde la rama" si la rama existe.
- **FR-012** Una rama, una copia: git no permite dos worktrees en la misma rama. Si el usuario elige una rama ya usada por otra tarea o por su checkout, explicarlo y ofrecer abrir esa tarea o crear una rama nueva.
- **FR-013** Inicializar repo (H1.2): `git init`, crear `.gitignore` solo si no existe (con `node_modules/` y `.env`, mostrado antes), `git add -A`, commit "Commit inicial". Antes de confirmar, mostrar cuántos archivos entran y avisar si hay archivos de más de 50 MB o con aspecto de secreto (`.env`, `*.pem`, `id_rsa`).

## Estados de la tarea (ciclo de vida del aislamiento)
```
Nueva ──crear──▶ Preparando ──ok──▶ Trabajando ◀──▶ Necesita tu aprobación
   │                │ falla                │
   │                ▼                      ▼
   │        Falló la preparación      Listo para revisar ──aceptar──▶ Integrando ──▶ Integrada ─┐
   │        (Reintentar/Empezar igual)     │                                   └▶ PR abierto ──┤
   │                                       ├──seguir trabajando──▶ Trabajando                  │
   │                                       └──descartar──▶ Cerrando ──▶ Descartada ────────────┤
   └────────────────────── cualquier estado activo ──falla──▶ Falló (con acción) ──────────────┘
                                                                              Historial ◀──────┘
```
"Sin cupo" es un estado lateral de Trabajando (ver `estado-del-agente.md`).

## Casos borde
- Repo del usuario con cambios sin commitear: no impide crear tareas. La copia sale del último commit y se avisa una vez: "Tus cambios sin commitear no entran en la tarea".
- El usuario borra a mano la carpeta del worktree: FR-011.
- El usuario mueve o borra el repo original: las tareas pasan a "Falló: no encuentro el proyecto en <ruta>" con "Buscar carpeta" y "Quitar proyecto".
- Disco lleno durante `worktree add`: deshacer (FR-004) y mostrar "No hay espacio en disco".
- Submódulos: `git worktree add` no los inicializa. Si el repo tiene `.gitmodules`, correr `git submodule update --init` como primer paso de preparación.
- Repo grande (más de 1 GB): mostrar progreso de "Preparando" con tiempo transcurrido; la UI nunca se bloquea.
- Dos clics rápidos en "Empezar": un id de tarea generado en el cliente hace la creación idempotente.

## Errores y recuperación
| Error | Mensaje (resumen) | Acciones |
|---|---|---|
| No es repo / sin commits | "Esta carpeta todavía no tiene historial de git" | Inicializar · Cancelar |
| Rama ya en uso | "Esa rama ya está abierta en otra tarea" | Abrir esa tarea · Usar rama nueva |
| Falla preparación | "La preparación falló en `<comando>`" + salida | Reintentar · Empezar igual · Editar |
| Falla eliminación | "No pude borrar la copia de la tarea" + motivo | Reintentar · Abrir carpeta |
| Limpieza falló | "El comando de limpieza falló" | Ver salida · Eliminar igual |

## Criterios de aceptación
- **SC-001** Crear una tarea no modifica `git status` ni la rama activa del repo del usuario (test automático).
- **SC-002** Descartar elimina rama y worktree; `git worktree list` y `git branch` del repo ya no los muestran (test obligatorio del PROMPT).
- **SC-003** Inicializar git en una carpeta nueva deja un repo con un commit y el árbol limpio (test obligatorio).
- **SC-004** Simular un fallo de la base después de `worktree add` no deja worktrees huérfanos (test).
- **SC-005** Con la app cerrada a mitad de un descarte, al reabrir la tarea termina de limpiarse sola (test con la limpieza interrumpida a propósito).
- **SC-006** 3 tareas simultáneas en el mismo repo tienen ramas y carpetas distintas y diffs independientes.

## Supuestos
- Solo repos locales; clonar desde URL queda fuera de la v1.
- Slugs en ASCII aunque el objetivo esté en español (sin tildes).
