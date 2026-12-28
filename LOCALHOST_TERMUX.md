# Tribunal no celular (Termux)

Precisa de Node.js 20+. Não precisa de MySQL: o banco é um arquivo JSON em `data/`.
Extraia o projeto dentro da pasta do Termux (`~`), não na memória compartilhada:
o `npm` não consegue instalar lá.

```bash
bash instalar.sh   # uma vez
bash chaves.sh     # cola as keys; ficam só no .env do aparelho
bash iniciar.sh    # abre em http://localhost:3000
```

Toque em **Entrar**: o login é local, sem senha. Por isso o servidor aceita só o
próprio aparelho (`HOST=127.0.0.1`).

A tela **Configurações** mostra quais IAs estão configuradas. Detalhes em `AI_PROVIDERS.md`.

Depois de mudar o código: `npm install --include=dev && npm run build`.
