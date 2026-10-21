# Spec: Plataforma Linux

**Estado**: Borrador · **Prioridad**: transversal (Fase 1 para rutas y secretos, Fase 4 para avisos, final para empaquetado).

## Objetivo
La app se comporta como una app nativa de Linux: respeta XDG, guarda secretos en el llavero del sistema, encuentra las herramientas del usuario aunque se lance desde el menú, avisa con notificaciones del escritorio y se instala sin pasos raros. Ninguna suposición de macOS.

## Comportamiento esperado

### Rutas (XDG)
- **FR-001** Configuración (JSON de ajustes): `$XDG_CONFIG_HOME/akari-dev/` (default `~/.config/akari-dev/`).
- **FR-002** Datos (SQLite, worktrees, perfiles aislados, archivos de settings de sesión, transcripts): `$XDG_DATA_HOME/akari-dev/` (default `~/.local/share/akari-dev/`).
- **FR-003** Cache (resaltado, catálogo de skills): `$XDG_CACHE_HOME/akari-dev/`.
- **FR-004** Runtime (socket de hooks): `$XDG_RUNTIME_DIR/akari-dev/` (0700). Si no existe, una carpeta 0700 dentro de datos.
- **FR-005** Electron por defecto usa `~/.config/<nombre>` para todo (`userData`): fijar las rutas de FR-001..004 de forma explícita al arrancar y no guardar datos pesados en `userData`.
- **FR-006** Modo desarrollo: una variable (`AKARI_DATA_DIR`) redirige todas las rutas para no pisar los datos reales.

### Secretos
- **FR-010** Keys de OpenRouter y Anthropic API: cifradas con `safeStorage` y el resultado guardado en un archivo de datos con permisos 0600. Nunca en JSON plano ni en logs.
- **FR-011** En Linux, `safeStorage` puede caer al backend `basic_text` (sin cifrado real) si no hay llavero (libsecret/kwallet). La app lo detecta (backend seleccionado) y en ese caso **no guarda** la key: explica "No encontré un llavero del sistema (GNOME Keyring o KWallet). Sin él no puedo guardar la key de forma segura." y permite usarla solo durante la sesión, en memoria.
- **FR-012** Tokens de GitHub: no se guardan; `gh` los maneja.

### Entorno y herramientas
- **FR-020** Lanzada desde el menú del escritorio, la app no hereda el PATH del shell interactivo: aplicar `lanzamiento-de-agentes.md` FR-001..003 (login shell con timeout).
- **FR-021** Abrir en el editor: comando configurable, por defecto `code`; detectarlo en el PATH del login shell. Si no está (caso real de esta máquina), ofrecer elegir otro (`codium`, `cursor`, `zed`, `subl`, `idea`) o "Abrir carpeta" con `xdg-open`.
- **FR-022** Abrir URLs y carpetas: `shell.openExternal` / `xdg-open`, nunca un navegador fijo.

### Ventana e integración con el escritorio
- **FR-030** Usar la decoración nativa del sistema (frame nativo) en Linux. Si en el futuro se usa una barra propia, ningún control interactivo puede quedar debajo de los botones de la ventana, y debe haber un menú de aplicación accesible con el mouse.
- **FR-031** Cerrar la última ventana cierra la app (con la confirmación de `procesos-y-terminales.md` H3, un solo diálogo y con la ventana todavía visible detrás). No quedan procesos invisibles.
- **FR-032** Una sola instancia (`requestSingleInstanceLock`): abrir otra vez enfoca la ventana existente.
- **FR-033** `WM_CLASS` igual a `StartupWMClass` del archivo `.desktop` (`akari-dev`), con ícono en la ventana, para que el dock y el alt-tab muestren el ícono correcto.
- **FR-034** Sin bandeja del sistema en la v1 (muchos escritorios Linux no la muestran de forma confiable).
- **FR-035** Recordar posición y tamaño de la ventana.

### Avisos
- **FR-040** Notificaciones por el servicio freedesktop (Notification de Electron). Clic → enfocar la ventana y abrir la tarea. Si no hay servicio de notificaciones, no falla: el aviso queda solo en la app.
- **FR-041** Sonido: reproducir desde el renderer (Web Audio con un archivo incluido), lo que evita depender de `paplay`/`aplay`. Si no hay salida de audio, se ignora en silencio. Respeta "Silenciar".
- **FR-042** Contador en el ícono: `app.setBadgeCount` solo funciona en algunos escritorios (lanzadores con API Unity). Se intenta y, si no está soportado, el contador vive en la barra lateral y en el título de la ventana ("(2) Akari Dev").

### Vigilancia de archivos
- **FR-050** El límite de inotify del usuario (`fs.inotify.max_user_instances`, a menudo 128) puede agotarse. Si crear un watcher falla, caer a sondeo (ver `revision-y-git.md` FR-001), nunca colgarse, y mostrar en Experto cómo subir el límite.

### Dependencias nativas y empaquetado
- **FR-060** Módulos nativos: solo `node-pty` y `better-sqlite3`, recompilados para Electron. Herramientas de build documentadas para Fedora (`gcc-c++ make python3`) y Debian/Ubuntu (`build-essential python3`). Evitar dependencias nativas que pidan bibliotecas `-devel` extra del sistema: al intentar levantar una app de referencia de este tipo en esta máquina, la instalación se cortó por una biblioteca de teclado X11 que faltaba.
- **FR-061** Paquetes: AppImage (`akari-dev-<versión>-x86_64.AppImage`) como formato principal; documentar:
  - libfuse2: distros nuevas no la traen. Alternativa `APPIMAGE_EXTRACT_AND_RUN=1` o `--appimage-extract`.
  - Ubuntu 24.04+: el sandbox de Chromium choca con la restricción de user namespaces de AppArmor. Documentar el perfil AppArmor de una línea para la ruta del AppImage, o ofrecer `.deb`. Nunca recomendar `--no-sandbox`.
  - Fedora: sin AppArmor; SELinux no bloquea el AppImage en uso normal.
- **FR-062** El `.desktop` del AppImage: `Name=Akari Dev`, `Exec=akari-dev %U`, `Icon=akari-dev`, `StartupWMClass=akari-dev`, `Categories=Development;`.
- **FR-063** Sin auto-actualización en la v1 (cero tráfico de red propio salvo lo permitido).

### Otros
- **FR-070** `/dev/shm` chico (contenedores, VMs) puede romper ventanas sin GPU. Una sola ventana en la v1 evita el problema.
- **FR-071** Atajos con Ctrl (nunca Cmd) y menús con aceleradores Ctrl.

## Casos borde
- Wayland: el portapapeles y las notificaciones funcionan por portales. Probar en GNOME Wayland y en KDE.
- Escala fraccional (HiDPI): texto nítido en xterm (usar el renderer canvas/webgl con fallback a DOM).
- Usuario sin `$XDG_RUNTIME_DIR` (sesiones raras o SSH): FR-004 fallback.

## Criterios de aceptación
- **SC-001** En una sesión sin llavero, la app se niega a persistir la key y lo explica (test con el backend simulado).
- **SC-002** Lanzada desde el `.desktop`, encuentra `claude` instalado vía un gestor de versiones (manual).
- **SC-003** Ningún archivo de la app fuera de las rutas XDG de FR-001..004, salvo `~/.claude/skills/` (Habilidades) (test de inventario de rutas).
- **SC-004** Cerrar la última ventana no deja procesos de la app (manual: `pgrep -f akari-dev`).
