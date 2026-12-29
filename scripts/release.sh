#!/bin/bash
# Gera o instalador, testa e publica no GitHub Releases com a versão do package.json.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(node -p 'require("./package.json").version')
TAG="v$VERSION"
FILE="IdleNest-$VERSION-x86_64.run"
fail() { echo "$1" >&2; exit 1; }

gh auth status >/dev/null 2>&1 || fail "Entre no GitHub antes: gh auth login"
[ -z "$(git status --porcelain)" ] || fail "Há mudanças sem commit."
COMMIT=$(git rev-parse HEAD)
[ "$(gh api 'repos/{owner}/{repo}/commits/main' --jq .sha)" = "$COMMIT" ] || fail "Envie os commits para a main antes: git push"
tags=$(gh api 'repos/{owner}/{repo}/git/matching-refs/tags/'"$TAG" --jq '.[].ref')
! grep -qx "refs/tags/$TAG" <<< "$tags" || fail "A versão $TAG já existe. Aumente a versão no package.json."

npm run build
npm test & app=$!
installer=0; npm run test:installer || installer=$?
wait "$app" || fail "Os testes do app falharam."
[ "$installer" = 0 ] || fail "Os testes do instalador falharam."

(cd dist && sha256sum "$FILE" > "$FILE.sha256")
gh release create "$TAG" "dist/$FILE" "dist/$FILE.sha256" \
  --target "$COMMIT" --title "IdleNest $VERSION" --generate-notes \
  --notes "Baixe \`$FILE\` e execute:

    chmod +x $FILE
    ./$FILE"
