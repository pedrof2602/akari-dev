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

## Acceso directo (GNOME)

`scripts/install-desktop.sh` agrega «Akari Dev» a las aplicaciones (con su ícono) y abre la app con `pnpm start` desde el código del proyecto. Se corre una vez, desde la carpeta del proyecto (o pasándole la ruta); si movés la carpeta, volvé a correrlo.
