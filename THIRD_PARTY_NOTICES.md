# Avisos de terceros

## Código copiado o adaptado
Ninguno. Akari Dev no incluye código fuente copiado ni adaptado de otros repositorios. Las ideas tomadas de proyectos MIT/Apache-2.0 (Nimbalyst, Vibe Kanban, SDK de Codex) se reimplementaron desde cero; ver `docs/research/decisiones-origen.md`.

## Dependencias distribuidas con la app
Se instalan desde npm con sus propias licencias (incluidas en cada paquete dentro de `node_modules` y del AppImage):

| Paquete | Licencia |
|---|---|
| electron | MIT |
| react, react-dom | MIT |
| node-pty | MIT |
| better-sqlite3 | MIT |
| @xterm/xterm, @xterm/addon-fit, @xterm/addon-webgl | MIT |
| @xyflow/react | MIT |
| i18next, react-i18next | MIT |
| zod | MIT |
| lucide-react | ISC |
| diff | BSD-3-Clause |
| highlight.js | BSD-3-Clause |
| @fontsource-variable/inter (Inter) | OFL-1.1 |
| @fontsource-variable/jetbrains-mono (JetBrains Mono) | OFL-1.1 |

Para regenerar la lista completa: `pnpm licenses list --prod`.
