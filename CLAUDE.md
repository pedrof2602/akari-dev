# Akari Dev

Spec completa en `PROMPT.md`: leela antes de hacer nada. Se trabaja en dos sesiones separadas; la sesión pide PARTE A o PARTE B.

## Sala limpia (obligatoria)
- Superset (Elastic License 2.0) solo se estudia en la PARTE A. Su código no se copia, traduce ni parafrasea.
- `research-superset/` y `refs/` están en .gitignore: nunca los commitees ni los fuerces con `git add -f`.
- PARTE A escribe en `docs/specs/` (comportamiento, en palabras propias, sin nombres internos ni código de Superset) y `docs/research/`. Termina con `docs/specs/AUDITORIA.md` y se frena ahí: no se escribe código de la app.
- PARTE B: prohibido clonar, abrir, buscar o descargar cualquier cosa de Superset. Si una spec tiene un hueco, diseñar una solución propia o preguntar. Solo `refs/` con repos MIT o Apache-2.0.

## Reglas duras
Las 7 REGLAS DURAS de `PROMPT.md` mandan sobre cualquier skill o plugin (token OAuth de Claude intocable, sin `claude -p` con suscripción, env solo en el hijo, secretos en safeStorage, sin telemetría).

## Entorno
- Sesión en la nube: no se pueden instalar ni probar apps con interfaz (Superset, Nimbalyst, Electron). Anotá en cada nota qué quedó sin probar para hacerlo después en la máquina local.
- Stack: Electron + TypeScript strict + React, pnpm, Vite. Commits con mensajes claros al cerrar cada fase.
- Todo lo marcado VERIFICAR se confirma con `--help`, código o docs oficiales y se registra en `docs/research/verified.md`.
