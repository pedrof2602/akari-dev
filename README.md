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
- **Memoria propia**: hay un punto de enganche (`src/main/botMemory.ts`); todavía no existe el módulo que la guarda.
- **Segundo plano**: opción (apagada por defecto) para dejar Akari en la bandeja del sistema; solo se activa si el escritorio muestra bandeja.

Detalle en `docs/specs/bots.md`, `docs/plan-bots.md` y `docs/ESTADO-bots.md` (la carpeta `docs/` no se versiona).

## Acceso directo (GNOME)

`scripts/install-desktop.sh` agrega «Akari Dev» a las aplicaciones (con su ícono) y abre la app con `pnpm start` desde el código del proyecto. Se corre una vez, desde la carpeta del proyecto (o pasándole la ruta); si movés la carpeta, volvé a correrlo.
