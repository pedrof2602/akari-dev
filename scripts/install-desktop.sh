#!/usr/bin/env bash
# Instala el acceso directo de Akari Dev en las aplicaciones de GNOME (una sola vez).
# Abre la app desde el código de $1 (por defecto ~/Proyectos/akari-dev); si movés la carpeta, volvé a correrlo.
set -euo pipefail

dir=$(realpath "${1:-$HOME/Proyectos/akari-dev}")
pnpm=$(command -v pnpm) || { echo "pnpm no está en el PATH" >&2; exit 1; }
[ -f "$dir/resources/icon.png" ] || { echo "$dir no parece el proyecto Akari Dev" >&2; exit 1; }

icons="$HOME/.local/share/icons/hicolor/512x512/apps"
apps="$HOME/.local/share/applications"
mkdir -p "$icons" "$apps"
cp "$dir/resources/icon.png" "$icons/akari-dev.png"

cat > "$apps/akari-dev.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Akari Dev
Comment=Tareas con agentes de IA, sin fricción
Exec="$pnpm" start
Path=$dir
Icon=akari-dev
Terminal=false
Categories=Development;
StartupNotify=true
StartupWMClass=akari-dev
DESKTOP

# GNOME no lo necesita; sin desktop-file-utils el acceso directo igual queda instalado.
! command -v update-desktop-database >/dev/null || update-desktop-database "$apps"
echo "Listo: buscá «Akari Dev» en Actividades."
