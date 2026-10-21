# Avisos de terceros

## Código copiado o adaptado
Ninguno. Akari Dev no incluye código fuente copiado ni adaptado de otros repositorios. Las ideas tomadas de proyectos MIT/Apache-2.0 (Nimbalyst, Vibe Kanban, SDK de Codex, macos_ui, macos-web, liquid-glass-react) se reimplementaron desde cero; ver `docs/research/decisiones-origen.md`.

## Apple
La interfaz sigue las Human Interface Guidelines de Apple y usa los valores de color del sistema que publican. No incluye fuentes, íconos ni recursos de Apple: SF Pro y SF Symbols solo se licencian para apps de plataformas de Apple, así que se usan Inter (OFL-1.1) y Lucide (ISC). "macOS" y "Golden Gate" se nombran solo como referencia de estilo.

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
