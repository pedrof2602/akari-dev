# Akari Dev

Aplicación de escritorio para Linux (Electron + TypeScript + React) que orquesta agentes de IA para programar alrededor de **tareas** (objetivo → resultado) en vez de terminales.

## Uso

Requiere Node.js y [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm rebuild   # compila node-pty y better-sqlite3 para Electron
pnpm dev       # modo desarrollo
pnpm build && pnpm start   # build local
pnpm dist      # empaqueta un AppImage
```

`pnpm test`, `pnpm lint` y `pnpm typecheck` corren las verificaciones.

## Bots

Un **bot** es un especialista con nombre, descripción y prompt base (Tester, Revisor, Infra…) al que le asignás tareas concretas. Se crea en **Bots**: desde una de las ocho plantillas de fábrica (un clic), describiéndolo con tus palabras, o con el formulario. Se usa escribiendo `@Nombre` en el texto de la tarea; el resultado siempre queda en la Revisión y, en el detalle de la tarea, **Qué recibió** muestra el prompt, los permisos, las habilidades, la memoria y lo que el agente no pudo cumplir.

- **Autonomía** (Solo lectura / Propone y pregunta / Autónomo dentro de su carpeta) se traduce a los permisos oficiales de cada agente (`claude --permission-mode`, `codex -s`, `agy --mode`); lo que un agente no soporta se degrada a la vista. Lo que sale de la carpeta del bot (comandos en tu compu, otras carpetas, conectores) pide tu aprobación cada vez, y un bot nunca hace merge, push ni pull request.
- **Procedimientos**: lo que el bot sabe hacer, como lista de pasos (instrucción con `{{objetivo}}`, `{{resultado_anterior}}` y `{{diff}}`, modo y pausa opcional). Heredan el prompt base, las habilidades y los permisos del bot. Si el proyecto tiene Spec Kit, los pasos que lo indican usan sus comandos.
- **Rutina opcional** (sobre uno de sus procedimientos): horario simple, cada N horas, o GitHub por sondeo con `gh` (issue con etiqueta, PR abierto o actualizado). Con Akari cerrada no corre nada; al abrirla, las ejecuciones perdidas preguntan «¿correr ahora o saltear?». Con tu suscripción de Claude o de Google nada corre solo: el disparador deja una tarea *preparada* y te avisa.
- **Carpetas sin git**: solo bots; trabajan sobre una copia y vos decidís qué aplicar a la carpeta real.
- **Topes de gasto** por bot (y el general de OpenRouter); al llegar, el bot se pausa y avisa. **Exportar/importar** un bot es un archivo Markdown sin memoria ni credenciales; lo importado se ve completo antes de instalarse y arranca en solo lectura y sin conectores.
- **Aprendizajes**: después de una tarea el bot puede proponer un ajuste a su prompt base, que aceptás, editás o descartás en la Revisión.
- **Memoria**: los bots recuerdan entre tareas, al estilo de Hermes Agent. Hay tres memorias chicas con tope: la del **proyecto** (la reciben todos sus bots), la de **cada bot** en ese proyecto y tu **perfil**. Son archivos Markdown en `~/.local/share/akari-dev/memoria/` que solo escribe Akari: los ves y editás con cualquier editor o en **Ajustes > Memoria**. Cada tarea las recibe congeladas al empezar. Al terminar, el bot propone cambios con un bloque `<memoria>`: los del proyecto y del bot se aplican solos y se pueden deshacer en la Revisión, salvo que la tarea (o una etapa anterior del mismo flujo) trajera texto de un issue o PR, el escáner marque algo (también valores de claves) o el bot tuviera web o conectores (en ese caso, todo espera tu aprobación; en Codex y Antigravity pasa siempre, porque cargan tus MCP globales); los de tu perfil siempre los aprobás vos. Lo que se aplicó solo en la memoria del proyecto queda **sin revisar** hasta que lo marcás como visto (en la Revisión o en **Ajustes > Memoria**, donde guardar el archivo también cuenta): mientras tanto, los bots con más permisos (autonomía total, web, conectores, Codex o Antigravity) la reciben sin esos cambios. Después de actualizar, los cambios que ya estaban aplicados entran sin revisar: conviene un «Marcar todo como visto». Un bot sin aprobar solo recibe su propia memoria, y tu perfil se manda solo a los proveedores que elijas en Ajustes (por defecto, todos salvo OpenRouter). El historial guarda para deshacer los últimos 50 cambios de cada memoria (los sin revisar no se podan). Que solo escriba Akari se impone en Claude: se le niega leer y editar la carpeta, y los comandos de terminal que nombran su ruta (una barrera, no una garantía: una variable o una ruta relativa la saltan). En Codex el sandbox limita dónde escribe, no qué lee, así que el bot puede leer la carpeta entera (tu perfil y la memoria de otros proyectos); en Antigravity no hay cómo impedirlo. Akari no sigue enlaces simbólicos dentro de la carpeta.
- **Segundo plano**: opción (apagada por defecto) para dejar Akari en la bandeja del sistema; solo se activa si el escritorio muestra bandeja.

## Flujos de trabajo

Un **flujo de trabajo** encadena varios bots: cada **etapa** es un bot haciendo uno de sus procedimientos (por ejemplo Desarrollador → Tester → Revisor → Seguridad). Regla para elegir: si el trabajo cambia de rol (otro bot, otros permisos, otra memoria) es un flujo; si es el mismo rol haciendo varias cosas seguidas, es un procedimiento.

- Se arma en **Flujos de trabajo** con un lienzo (o con el panel, todo con teclado): etapas en orden y, opcionalmente, una **vuelta atrás** (por ejemplo Revisor → Desarrollador con los hallazgos) con tope de vueltas (2 por defecto). Hay cuatro de fábrica: Funcionalidad completa, Arreglo de bug con revisión, Auditoría completa y Documentar un proyecto.
- Se lanza con **Ejecutar** (pide el objetivo) o eligiéndolo en **Asignar a** de la caja de tarea. Los bots sueltos se nombran con `@Nombre`.
- Todas las etapas trabajan en la **misma rama y el mismo worktree**, una después de otra, y cada una que escribe deja su commit. Cada etapa termina con un bloque `<resultado_etapa>` (veredicto `listo`, `necesita_arreglos` o `bloqueado`); si falta o no se entiende, el flujo pausa y pregunta. El veredicto solo elige entre las aristas que el flujo ya tiene.
- **Pausas** según el nivel de guía (Guiado: entre todas las etapas; Estándar: tras el plan; Experto: solo las que agregues). Una falla, el tope de gasto del flujo o la falta de actividad pausan: reintentar, cambiar de modo, editar lo que pasa o cancelar. Una etapa con tu suscripción de Claude o Google nunca arranca sola: queda preparada.
- **Una sola revisión** al final con el diff acumulado y lo que hizo cada etapa (veredicto, resumen, costo, aprendizajes). Aceptar o descartar se aplica a todo el flujo; ningún flujo hace merge, push ni PR por su cuenta.
- **Exportar/importar** un flujo incluye sus bots (con procedimientos y habilidades propias), sin memoria ni credenciales; lo importado se ve completo antes de instalarse y sus bots arrancan en solo lectura y sin conectores.

Al actualizar desde una versión con "recetas", la base se respalda (`db.sqlite.v9.bak`) y cada receta tuya pasa a ser un procedimiento de un bot **General** (reporte en Ajustes > Avanzado). Para volver a la versión anterior: `AKARI_REVERT_FLOWS=1 pnpm start` deshace la migración y sale.

Detalle en `docs/specs/bots.md`, `docs/specs/flujos.md`, `docs/specs/procedimientos.md`, `docs/specs/memoria.md`, `docs/plan-flujos.md` y `docs/ESTADO-flujos.md` (la carpeta `docs/` no se versiona).

## Acceso directo (GNOME)

`scripts/install-desktop.sh` agrega «Akari Dev» a las aplicaciones (con su ícono) y abre la app con `pnpm start` desde el código del proyecto. Se corre una vez, desde la carpeta del proyecto (o pasándole la ruta); si movés la carpeta, volvé a correrlo.
