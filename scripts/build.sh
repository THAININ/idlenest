#!/bin/bash
# Gera o instalador: um script autoextraível com o Electron oficial e o app.
# XZ_LEVEL=1 gera mais rápido, para testes; o padrão gera um arquivo menor.
set -euo pipefail
cd "$(dirname "$0")/.."
ELECTRON=43.10.1
SHA256=37e0737659a90feef9e005fd19a04a2745871e2e0ce019a949acc43f9e41cfbf
VERSION=$(node -p 'require("./package.json").version')
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/idlenest-build"
ZIP="$CACHE/electron-v$ELECTRON-linux-x64.zip"
OUT="dist/IdleNest-$VERSION-x86_64.run"

mkdir -p "$CACHE" dist
[ -f "$ZIP" ] || curl -fL -o "$ZIP" "https://github.com/electron/electron/releases/download/v$ELECTRON/electron-v$ELECTRON-linux-x64.zip"
echo "$SHA256  $ZIP" | sha256sum -c --quiet

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
root="$work/IdleNest"
mkdir "$root"
bsdtar -xf "$ZIP" -C "$root" 2>/dev/null || unzip -q "$ZIP" -d "$root"
mv "$root/electron" "$root/idlenest"
rm -f "$root/resources/default_app.asar"
find "$root/locales" -type f ! -name 'pt-BR*' ! -name 'en-US*' -delete
mkdir "$root/resources/app"
cp -r package.json index.js main.js preload.js store.js history.js ui assets setup "$root/resources/app/"

cat > "$work/head" <<'SH'
#!/bin/sh
# Instalador do IdleNest. Extrai para uma pasta temporária e abre o assistente.
set -e
[ "$(uname -m)" = x86_64 ] || { echo "O IdleNest requer um computador x86_64." >&2; exit 1; }
base="${XDG_CACHE_HOME:-$HOME/.cache}"
mkdir -p "$base"
tmp=$(mktemp -d "$base/idlenest-setup.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
echo "Preparando o instalador..."
tail -n +@LINE@ "$0" | tar -xJf - -C "$tmp"
"$tmp/IdleNest/idlenest" --setup "$@"
exit 0
SH
sed -i "s/@LINE@/$(($(wc -l < "$work/head") + 1))/" "$work/head"
tar -C "$work" --owner=0 --group=0 -cf - IdleNest | xz -T0 "-${XZ_LEVEL:-6}" > "$work/payload"
cat "$work/head" "$work/payload" > "$OUT.tmp"
chmod +x "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
du -h "$OUT"
