#!/bin/sh
# Cria o atalho do IdleNest no menu de aplicativos do usuário.
set -e
dir=$(cd "$(dirname "$0")" && pwd)
apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$apps"
cat > "$apps/idlenest.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=IdleNest
Comment=Navegador multi-conta para jogos idle
Exec=electron43 "$dir"
Icon=$dir/assets/icon.png
Categories=Game;Network;
Terminal=false
EOF
echo "Atalho criado em $apps/idlenest.desktop"
