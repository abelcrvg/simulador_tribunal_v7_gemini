#!/usr/bin/env bash
# Inicia o Tribunal em http://localhost:3000
cd "$(dirname "$0")" || exit 1
if [ ! -d node_modules ] || [ ! -f .env ] || [ ! -f dist/index.js ]; then
  bash instalar.sh || exit 1
fi
# Evita que o Android suspenda o servidor com a tela apagada.
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock
echo "Abra no navegador o endereço que aparecer abaixo. Para parar: Ctrl+C"
exec npm start
