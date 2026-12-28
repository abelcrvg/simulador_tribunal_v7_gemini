# Arquitetura de IA do Simulador de Tribunal

A aplicação usa uma camada de abstração de IA. Os routers do Tribunal continuam chamando `invokeLLM()` e não precisam conhecer qual provedor respondeu.

Fluxo:

```
server/routers.ts → invokeLLM() (server/_core/llm.ts)
                  → invokeWithAIRouter() (server/ai/router.ts)
                  → provider (server/ai/providers/)
```

## Ordem de fallback

Com `AI_PROVIDER=auto` (padrão recomendado), o roteador (`server/ai/router.ts`) tenta, nesta ordem:

1. **Groq** — chave própria no app. Limites gratuitos por modelo/organização (em geral 30 RPM, 1.000 req/dia, 8k TPM e 200k tokens/dia nos modelos de chat); latência baixa. Rotação entre `qwen/qwen3.8-27b`, `openai/gpt-oss-20b` e `openai/gpt-oss-120b`. Em 401/403/429 o provider para imediatamente, sem girar modelos.
2. **Gemini** — chave do AI Studio no app; limites por modelo/projeto. Com `GEMINI_MODEL` vazio, rotaciona `gemini-3.5-flash-lite`, `gemma-4-31b-it`, `gemma-4-26b-a4b-it` e `gemini-3.1-flash-lite` (máx. 3 modelos por chamada, sem repetir o mesmo em 429). Não fixe modelos Flash comuns: a cota gratuita deles pode ser de apenas dezenas/dia.
3. **NVIDIA NIM** — `NVIDIA_API_KEY` somente no `.env` local/servidor; endpoint OpenAI-compatible, modelos gratuitos de prototipagem e rotação configurável por `NVIDIA_MODELS`.
4. **Cloudflare Workers AI** — `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`; 10.000 Neurons/dia gratuitos. Modelo padrão `@cf/openai/gpt-oss-20b`.
5. **OpenRouter** — no máximo **2 lotes** de até 3 modelos por chamada, com rotação dos slots entre chamadas. 50 req/dia sem créditos; 1.000/dia com US$ 10 comprados. Qualquer 429 encerra o OpenRouter naquela chamada.
6. **SambaNova/Cohere** — reservas de cota pequena (`SAMBANOVA_API_KEY`, `COHERE_API_KEY`), um modelo por chamada.
7. **OpenCode** — agregador local, sem chave obrigatória (Nvidia, pool `opencode`, modelos conectados por key no serviço).
8. **Ollama** — nuvem com `OLLAMA_API_KEY`, ou no próprio aparelho sem key (`OLLAMA_BASE_URL=http://127.0.0.1:11434`).
9. OpenAI e Manus são pagos e ficam fora da cadeia, salvo com `ALLOW_PAID_AI=true`.

Provedores **sem chave configurada são ignorados**. `AI_PROVIDER=<id>` (por exemplo `AI_PROVIDER=openrouter`) coloca o escolhido na frente dos demais; `auto` mantém a ordem acima.

Todos os textos do simulador passam por essa mesma cadeia: falas de personagens, sentença/votos, geração de caso, provas, documentos, cronologia e boletins. Não existe um modo separado "gratuito": basta configurar ao menos uma das chaves free acima.

### Groq e Cloudflare (novos provedores diretos)

- `server/ai/providers/groq.ts` usa o endpoint OpenAI-compatible `https://api.groq.com/openai/v1/chat/completions`. Se um modelo recusar `response_format` com 400, a mesma requisição é repetida sem structured output antes de girar para o próximo modelo. `GROQ_MODELS` substitui a rotação padrão.
- `server/ai/providers/cloudflare.ts` usa `https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{model}`. Quando structured output é pedido, ele reforça a instrução de JSON no prompt (a API não aceita `response_format`). `CLOUDFLARE_MODEL` substitui o modelo padrão.

### Cooldown e cota diária

`server/ai/cooldown.ts` mantém um cooldown **em memória** por provedor: qualquer HTTP 429 marca o provedor por `retry-after` (ou 60 s por padrão, limitado a 6 h) e o roteador o pula nas chamadas seguintes. O OpenRouter, além disso, faz short-circuit local quando detecta `free-models-per-day`: não gasta uma requisição por chamada tentando confirmar que a cota diária continua zerada. O estado é volátil e some quando o processo reinicia — isso é intencional, pois as cotas são diárias.

### Unificação Diretor + fala

`message.continuar` fazia **duas chamadas** por continuação (Diretor de Audiência → fala do personagem). Agora `server/ai/unified-hearing.ts` pede ao mesmo provedor que devolva, em **um único JSON**, a decisão do Diretor (`action`, `speakerRole`, `targetRole`, `content`) e a fala pronta (`speech`, `speakerName`). Isso corta uma chamada por continuação — o maior consumo de cota do app.

Se houver resposta, mas o JSON vier sem fala válida/com personagem divergente, ou se a ação for `silencio`/sentença final, o código volta ao fluxo clássico. Se a chamada unificada falhar sem resposta (cota, timeout, todos os provedores), ela **não** repete a cascata inteira em Diretor + fala. O prompt unificado reaproveita integralmente `buildHearingDirectorPrompt()`, então as regras de autonomia dos participantes e de proteção do usuário continuam valendo.

### OpenCode (agregador local)

O provider (`server/ai/providers/opencode.ts`) reutiliza o background service do OpenCode em `~/.local/state/opencode/service.json` — não precisa de chave de API. Para subir manualmente: `opencode serve --port 4096`. Variáveis opcionais: `OPENCODE_BASE_URL`, `OPENCODE_SERVER_PASSWORD`, `OPENCODE_AGENT`, `OPENCODE_MODEL`, `OPENCODE_PROJECT_DIR`, `OPENCODE_ENABLED`.

Cada fala usa uma sessão descartável com o agente `.opencode/agents/tribunal-speaker.md` (`steps: 8`, todas as permissões negadas), dando espaço para o raciocínio interno sem cortar a resposta final; as instruções pedem para responder já na primeira etapa. Isso garante que o modelo produza apenas o texto do personagem. A rotação de modelos gratuitos é feita no app: modelos Nvidia e do pool `opencode` são **intercalados** e no máximo 4 são tentados por chamada antes de devolver ao roteador — a intercalação evita ficar preso só no bloco `opencode/*`, sem transformar uma fala em minutos de tentativas. Modelos de segurança/voz/visão/raciocínio puro são filtrados. Respostas com caracteres de outro alfabeto (CJK, cirílico etc.) são rejeitadas e giram para o próximo modelo; como rede de segurança, o sanitizador remove esses caracteres, marcadores de agente em português ou inglês (`O limite máximo de etapas para este agente foi atingido`, `Resumo do que foi realizado até o momento`, `MÁXIMOS PASSOS`, `MAXIMUM STEPS LIMIT REACHED`, `TOOL CALLS DISABLED` etc.) e rótulos de personagem repetidos (`[...](IA)`) antes de salvar a fala. Quando o OpenCode atinge cota ou falha, o roteador segue automaticamente para o OpenRouter.

> O **pool público** `opencode/*` (gateway `opencode.ai/inference`, `apiKey: "public"`) tem uma cota compartilhada. Quando ela acaba, as sessões criadas pelo app devolvem `provider.free-limit` (429) com `retryAfterMs`. Isso não afeta a sessão interativa do OpenCode nem providers conectados com chave própria. O provider detecta o erro, informa o reset em horário de Brasília e encerra a rotação imediatamente com erro não-retryable, para que o roteador siga direto ao OpenRouter sem tentar os demais modelos.

## O que vai ao GitHub e o que fica na máquina

**Versionado (pode/commitar):** este arquivo, `server/ai/providers/{groq,cloudflare,openrouter,opencode}.ts`, `server/ai/{router,cooldown,unified-hearing}.ts`, `.opencode/agents/tribunal-speaker.md`, `opencode.jsonc` (só nomes de variáveis, via `{env:...}`) e `.env.example` (sem valores reais).

**Apenas local (nunca commitar):** `.env`, `~/.config/opencode/opencode.json(c)` (provider/modelo padrão do OpenCode), `~/.local/state/opencode/service.json` (URL e senha do background service) e credenciais de login do OpenCode. É por isso que uma configuração feita direto no OpenCode da máquina não "sobe" com o push: ela vive fora do repositório.

Para reproduzir em outra máquina:

1. Instalar o OpenCode v2 e deixar o background service rodando (`opencode service status`).
2. `cp .env.example .env`, preencher `GROQ_API_KEY` (e, se quiser, `GEMINI_API_KEY` e as variáveis do Cloudflare) e manter `AI_PROVIDER=auto`.
3. Sem chave nenhuma, o OpenCode descobre os modelos gratuitos em `/api/model` e rotaciona automaticamente.
4. O `opencode.jsonc` da raiz lista os providers gratuitos suportados, mapeando cada `apiKey` para `{env:...}`. Ele é seguro para o GitHub: nenhuma chave aparece nele.
5. Para usar chaves próprias, siga a seção abaixo. Cada provider com key vira uma cota independente.

## Chaves de providers gratuitos (configuração manual)

O `opencode.jsonc` da raiz já mapeia os IDs e as variáveis de ambiente. Escolha **um dos dois métodos** por provider:

**Método A — variável de ambiente no serviço (combina com o `{env:...}` do config):**

```sh
opencode service set env GROQ_API_KEY "sua-key"
opencode service set env NVIDIA_API_KEY "sua-key"
opencode reload          # obrigatório no Android: o watcher de config não funciona
opencode models          # confirma quais modelos apareceram
```

O comando redefine a variável no background service e o reinicia. Para remover: `opencode service unset env GROQ_API_KEY`.

**Método B — login interativo (credencial vai para o SQLite do OpenCode):**

```sh
opencode auth login groq --method key
opencode auth list
```

Nesse caso, **remova a linha correspondente do `opencode.jsonc`**, porque o placeholder `{env:...}` vazio pode sobrescrever a credencial salva.

IDs e variáveis confirmados no OpenCode v2.2.5:

| ID no `opencode.jsonc` | Variável |
|---|---|
| `groq` | `GROQ_API_KEY` |
| `nvidia` | `NVIDIA_API_KEY` |
| `cerebras` | `CEREBRAS_API_KEY` |
| `google` | `GEMINI_API_KEY` |
| `mistral` | `MISTRAL_API_KEY` |
| `togetherai` | `TOGETHER_API_KEY` |
| `fireworks-ai` | `FIREWORKS_API_KEY` |
| `huggingface` | `HF_TOKEN` |
| `ollama-cloud` | `OLLAMA_API_KEY` |
| `sambanova` | `SAMBANOVA_API_KEY` |
| `cohere` | `COHERE_API_KEY` |

> Alguns free tiers (Groq, Cerebras, Together etc.) aparecem no catálogo com custo > 0 mesmo sendo gratuitos na conta do usuário. Por padrão o app não os usa. Para liberar modelos específicos, defina no `.env` do app:
>
> ```env
> OPENCODE_EXTRA_MODELS=groq/openai/gpt-oss-120b,groq/qwen/qwen3.8-27b
> ```
>
> O formato é `providerID/modelID`, separado por vírgula. Modelos de segurança/voz/visão continuam filtrados.

> As variáveis de **key** do `.env` do app **não** configuram o OpenCode: o background service tem ambiente próprio. `GROQ_API_KEY`, `GEMINI_API_KEY`, `CLOUDFLARE_*` e `OPENROUTER_API_KEY` são lidas **diretamente pelo app** e já bastam para a cadeia funcionar; o `service set env`/`auth login` só é necessário se você também quiser esses providers dentro do OpenCode. `OPENCODE_EXTRA_MODELS`, por sua vez, controla apenas a rotação do agregador.

> Sem nenhuma key definida, os providers do `opencode.jsonc` ficam inativos e o `/api/model` continua devolvendo só os modelos do pool `opencode/*` — a rotação do app não é afetada.

> Nunca cole chaves no chat nem as commite. Use o terminal interativo do dispositivo.

## Cadeia de modelos gratuitos (OpenRouter)

Todos os modelos abaixo são `:free` (ou o roteador `openrouter/free`), confirmados na API do OpenRouter em 2026-11-20:

| Modelo | Obs. |
|---|---|
| `nvidia/nemotron-3.5-lightning:free` | primário padrão — rápido, 1M de contexto |
| `inclusionai/ling-3.2-flash:free` | flash, 1M de contexto |
| `google/gemma-4-26b-a4b-it:free` | 262k de contexto |
| `google/gemma-4-31b-it:free` | 262k de contexto |
| `baidu/ernie-5.5-flash-preview:free` | preview |
| `nvidia/nemotron-3.5-super-vl:free` | multimodal |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | 1M de contexto |
| `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | reasoning |
| `particle-ai/particle-1:free` | 1M de contexto |
| `recursive/flint-v1.0:free` | 262k de contexto |
| `dots-studio/dots-3-note-preview:free` | preview |
| `liquid/lfm-3-1.7b:free` | 1.7B — exige reasoning; fica em lote sem Nemotron |
| `openrouter/free` | Free Models Router — último recurso free |

A API do OpenRouter limita `models` a **3 itens por requisição**. O app tenta no máximo 2 lotes por chamada; o modelo configurado fica no primeiro lote e os outros slots rotacionam pela cadeia entre chamadas. A resposta final devolve o campo `model` com o modelo que realmente respondeu.

**Exceção importante:** `free-models-per-day` é uma cota **diária global da conta** (50 requisições sem créditos), compartilhada pelos 13 modelos — não são 13 cotas independentes. Quando ela acaba, o provider **para no primeiro lote** (evita queimar as requisições restantes de um balde já vazio) e devolve um erro não-retryable com o horário do reset em Brasília. Com US$ 10 de créditos o limite sobe para 1000 requisições/dia; os modelos `:free` continuam custando 0.

Modelos Nemotron recebem `reasoning: { effort: "none" }`: sem isso eles gastam todo o `max_tokens` raciocinando e devolvem `content` vazio (teste real: 5,2s e vazio → 0,37s com texto). Se algum modelo rejeitar `reasoning` ou `response_format` com HTTP 400, o parâmetro é removido e o mesmo lote é retentado antes de seguir para o próximo.

`liquid/lfm-3-1.7b:free` exige reasoning obrigatório e rejeita `effort: none` com HTTP 400. Por isso ele foi colocado logo antes de `openrouter/free`, num lote que não contém Nemotron — assim já vai sem o parâmetro, sem precisar do retry.

## Economia de cota e respostas vazias

- `invokeLLM()` impõe orçamento padrão de saída: **2.200 tokens** para fala/texto e **6.000** para JSON estruturado. Diretor usa 600 e fala/unificado 2.200 — o teto evita pedidos de 8k–32k sem encurtar a sustentação normal. Isso evita pedir 8k–32k tokens por fala e estourar TPM/cota antes de responder.
- HTTP 200 com conteúdo vazio é tratado como falha do provedor e cai para o próximo, em vez de devolver silêncio à audiência.
- Todos os providers têm timeout (25–30s). Gemini/OpenAI/Ollama/Manus não ficam mais pendurados sem limite.
- Complementos de criação de caso rodam com concorrência padrão **1** (`TRIAL_SECONDARY_CONCURRENCY=1`) para não estourar TPM com chamadas simultâneas.
- 401/403 pausa o provedor por 15 min no roteador; 429 usa `retry-after`/`retryDelay` quando disponível.

## Configuração

Para preencher as chaves sem editar o `.env` manualmente, rode `npm run setup:keys` na pasta do projeto. O assistente pede cada chave com entrada oculta, mantém as já configuradas ao apertar Enter e grava somente no `.env` local.

```env
# Ordem padrão: Groq -> Gemini -> Cloudflare -> OpenRouter -> OpenCode
AI_PROVIDER=auto
GROQ_API_KEY=gsk_...
GEMINI_API_KEY=...
CLOUDFLARE_ACCOUNT_ID=...
CLOUDFLARE_API_TOKEN=...
OPENROUTER_API_KEY=sk-or-v1-...
OPENROUTER_MODEL=nvidia/nemotron-3.5-lightning:free
GEMINI_MODEL=
TRIAL_SECONDARY_CONCURRENCY=1
```

Os modelos da cadeia gratuita vivem em `FREE_MODEL_CHAIN` em `server/ai/providers/openrouter.ts` e em `GROQ_FREE_MODELS` em `server/ai/providers/groq.ts`. Atualize essas listas quando os catálogos `:free` mudarem.

## Logs úteis

- `[AI Router] Usando ...` e `[AI Router] <provedor> em cooldown; pulando` — mostram a ordem de acionamento e quem foi ignorado por 429.
- `[continuar] Decisão do Diretor e fala geradas em uma única chamada.` — unificação funcionou; se não aparecer, o fallback de duas chamadas entrou.
- `[AI/Groq] resposta recebida de <modelo>` / `[AI/Cloudflare] resposta recebida de <modelo>` — provider free direto respondeu.
- `[AI/OpenRouter] model=... totalModels=... lotes=...` e `lote N/M: ...` — mostram a cadeia e o lote atual.
- `[AI/OpenRouter] Erro <status> no lote N: ...` — mostra por que aquele lote falhou e que a cadeia continua.
- `[AI/OpenRouter] Modelo exige reasoning...` / `não suporta response_format...` — retentativas automáticas no mesmo lote.
- `[AI/OpenRouter] Cota diária de modelos gratuitos esgotada...` — short-circuit por `free-models-per-day`, com horário de reset.

## Logs do OpenCode

- `[AI/OpenCode] N modelos gratuitos no catálogo; M na rotação` — catálogo descoberto via `/api/model` (cache de 5 min).
- `[AI/OpenCode] tentando <provider>/<modelo>` — modelo atual da rotação.
- `[AI/OpenCode] resposta recebida de ...` — fala obtida com sucesso.
- `[AI/OpenCode] <modelo> falhou: ...` — erro específico; o próximo modelo é tentado automaticamente. Inclui texto vazio ou mistura de alfabetos.
- `[AI Router] Fallback para <provedor>` — só aparece quando o próximo provedor da cadeia está realmente configurado.

A senha do serviço local do OpenCode nunca é registrada em log.
