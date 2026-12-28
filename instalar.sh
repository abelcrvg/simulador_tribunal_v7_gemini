#!/usr/bin/env bash
# Instala o Tribunal no Termux (ou em qualquer Linux).
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  if command -v pkg >/dev/null 2>&1; then
    pkg install -y nodejs-lts
  else
    echo "Instale o Node.js 20 ou mais novo e rode de novo."
    exit 1
  fi
fi
node -e 'if (Number(process.versions.node.split(".")[0]) < 20) { console.error("Node " + process.version + " é antigo. É preciso o 20 ou mais novo."); process.exit(1) }'

# A versão pronta (dist/) dispensa as ferramentas de compilação.
if [ -f dist/index.js ] && [ -f dist/public/index.html ]; then
  npm install --omit=dev --no-audit --no-fund
else
  npm install --include=dev --no-audit --no-fund
fi

if [ ! -f .env ]; then
  node -e '
    const fs = require("fs"), { randomBytes } = require("crypto");
    const text = fs.readFileSync(".env.example", "utf8")
      .replace(/^(JWT_SECRET|COOKIE_SECRET)=.*$/gm, (_, k) => k + "=" + randomBytes(32).toString("hex"));
    fs.writeFileSync(".env", text, { mode: 0o600 });
  '
  echo "Arquivo .env criado."
fi

[ -f dist/index.js ] && [ -f dist/public/index.html ] || npm run build

echo
echo "Instalado. Agora coloque as keys:  bash chaves.sh"
echo "Depois inicie o tribunal:          bash iniciar.sh"
