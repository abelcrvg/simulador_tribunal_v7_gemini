# 📋 CONTINUIDADE DO PROJETO — Simulador de Tribunal V7

> **LEIA ESTE ARQUIVO COMPLETAMENTE ANTES DE QUALQUER MODIFICAÇÃO.**
> Este documento é atualizado a cada handoff de sessão. Preservar integralmente.

---

## 🗂️ Visão Geral do Projeto

| Item | Detalhe |
|---|---|
| **Projeto** | Simulador de Tribunal V7 |
| **Diretório** | `/home/kali/simulador_tribunal_v7_gemini` |
| **Stack** | React + TypeScript + tRPC + Vitest + IA (Groq/Gemini/Cloudflare/OpenRouter/OpenCode/Ollama/OpenAI/Manus) |
| **BD** | JSON local (`data/tribunal-runtime.json`), semeado a partir de `data/seed.local.json` — sem MySQL, sem migrações |
| **Provedor IA padrão** | `AI_PROVIDER=auto`: Groq → Gemini → Cloudflare → OpenRouter (:free) → OpenCode → Ollama → OpenAI → Manus. Chaves free ficam no `.env` do app |
| **Auth** | LOCAL_AUTH=true (Termux, sem OAuth externo) |

---

## ⚠️ REGRAS OBRIGATÓRIAS (NÃO IGNORAR)

1. **SEMPRE** examine `git status` e `git diff` antes de modificar qualquer arquivo.
2. **NUNCA** use `git reset`, `git checkout --`, `git clean` ou qualquer comando que descarte alterações.
3. **NUNCA** substitua o `.env` nem exponha chaves de API.
4. **NUNCA** remova arquivos de teste sem justificativa registrada aqui.
5. **NUNCA** use MySQL/Drizzle — o banco é o JSON local (`server/db.ts`).
6. **SEMPRE** registre aqui qualquer alteração feita antes de encerrá-la.

---

## 📁 Estrutura Principal de Arquivos

```
server/
  routers.ts              ← Router principal tRPC (3200+ linhas) — ARQUIVO CRÍTICO
  db.ts                   ← Banco JSON local (315 linhas) — ARQUIVO CRÍTICO
  routers_timeline.ts     ← Geração de cronologia e boletins policiais
  routers_hearings.ts     ← Geração de histórico de audiências
  routers_campaign.ts     ← Sistema de campanhas (modo história)
  routers_custom.ts       ← Casos personalizados
  routers_enhancements.ts ← Melhorias (eventos aleatórios, docs visuais)
  routers_voice.ts        ← Sistema de voz
  ai/
    router.ts             ← AI Router com fallback + cooldown por 429
    cooldown.ts           ← Estado volátil de cooldown dos provedores
    unified-hearing.ts    ← Decisão do Diretor + fala em UMA chamada
    hearing-director.ts   ← Diretor de Audiência
    types.ts              ← Tipos compartilhados de IA
    providers/
      groq.ts             ← Provedor Groq (free, 1000 req/dia)
      cloudflare.ts       ← Provedor Cloudflare Workers AI (10k Neurons/dia)
      openrouter.ts       ← Provedor OpenRouter (13 modelos :free em lotes)
      opencode.ts         ← Agregador local (sem chave obrigatória)
      gemini.ts           ← Provedor Gemini
      ollama.ts           ← Provedor Ollama Cloud
  _core/
    env.ts                ← Variáveis de ambiente
client/src/pages/
  Trial.tsx               ← Página principal do julgamento
  NewSession.tsx          ← Criação de sessão
  MySessions.tsx          ← Listagem de sessões
drizzle/
  schema.ts               ← Schema de tipos (apenas para inferência TypeScript)
data/
  seed.local.json         ← Semente versionada (cópia do antigo tribunal-local.json)
  tribunal-runtime.json   ← Banco ativo (gerado/ignorado pelo Git)
  tribunal-local.json     ← Banco legado preservado (migrado uma única vez)
```

---

## ✅ O Que Já Foi Implementado e Corrigido

### 1. Verificação TypeScript (`npm run check` / `tsc --noEmit`)
- [x] **100% LIMPO**: 0 erros em toda a aplicação.
- [x] Corrigido erro TS2304 em `server/routers.ts` (import de `HearingDirectorDecision`).
- [x] Corrigido erro TS2339 em `server/routers.ts` nas linhas de higienização de IA (extraído para `sanitizeAIResponse` estritamente tipada).

### 2. Suíte Geral de Testes (`npx vitest run`)
- [x] **100% DOS TESTES PASSANDO**: **51/51 testes em 8 arquivos de teste**.
- [x] `server/ai/providers/openrouter.test.ts` (9/9) ✅
- [x] `server/appeal.test.ts` (3/3) ✅
- [x] `server/auth.logout.test.ts` (1/1) ✅
- [x] `server/instancias.test.ts` (3/3) ✅
- [x] `server/multiplayer.test.ts` (7/7) ✅ (corrigido bug onde `players` era retornado antes de `addPlayerToRoom`).
- [x] `server/new_features.test.ts` (8/8) ✅ (mocks determinísticos adicionados para `invokeLLM` e `generateImage`, sem timeouts ou dependência de rede).
- [x] `server/progressao_cargos.test.ts` (11/11) ✅
- [x] `server/variedade_casos.test.ts` (9/9) ✅

### 3. Melhorias no Fluxo do Tribunal (`server/routers.ts`)
- [x] **Retrocompatibilidade de Session e Trial**:
  - `session.create` agora retorna `{ id: sessionId, sessionId }` para compatibilidade total entre páginas do cliente e testes.
  - `trial.generate` (`generateTrialWithAI`) agora retorna `{ id: trialId, trialId, ...caseData }`.
- [x] **Sanitização de IA Unificada**:
  - Função auxiliar `sanitizeAIResponse()` criada para eliminar duplicação e garantir que a IA não gere múltiplos personagens nem fale pelo usuário humano.
- [x] **STF com Relator Prioritário**:
  - Ao continuar julgamento no STF colegiado, o Ministro Relator é priorizado como orador inicial de IA.
- [x] **Lógica de Conclusão do Julgamento**:
  - Parênteses e precedência corrigidos em `shouldConclude` para evitar encerramento prematuro ou falso.
- [x] **Persistência Atômica Sem Race Condition** (`server/db.ts`):
  - Uso de arquivo temporário com PID + timestamp + random para evitar conflito `ENOENT rename` quando múltiplos testes ou workers gravam em paralelo.
- [x] **Defensiva em Depoimentos Policiais** (`server/routers_timeline.ts`):
  - Validação `Array.isArray(timelineData?.policeStatements)` para prevenir quebras caso a IA retorne objeto ao invés de array.

---

## 🧪 Estado dos Testes e TypeScript (Última Execução — 2026-11-22)

```bash
# TypeScript Check:
npm run check -> Exit code 0 (0 errors)

# Vitest Suite (após free tiers independentes + unificação Diretor/fala):
Test Files  27 passed (27)
     Tests  166 passed (166)
  Duration  ~24s
```

> ℹ️ `openrouter.test.ts`: **13/13 passando** (cadeia em lotes, reasoning, retentativas, ordem de fallback e short-circuit de cota diária).
> ℹ️ `groq.test.ts` (**6/6**), `cloudflare.test.ts` (**6/6**), `cooldown.test.ts` (**4/4**) e `router.free-providers.test.ts` (**4/4**) cobrem os novos free tiers, o retry de `response_format`, o `retry-after`, a ordem da cadeia e o cooldown por 429.
> ℹ️ `unified-hearing.test.ts` (**8/8**) e `unified_hearing_integration.test.ts` (**2/2**) cobrem o parser estrito, o fallback e a economia real: **1 chamada** no caminho unificado contra **3** quando o modelo devolve JSON sem `speech` (1 tentativa + Diretor + fala).
> ℹ️ `stf_integration.test.ts`: **8/8 passando** — 10 ministros IA + usuário, cargos, PGR/AGU e proclamação com maioria. Mocks de provas/documentos/cronologia/audiências corrigidos para as chaves reais (`evidences`, `documents`, `timeline`, `hearings`) e o do Diretor passou a só capturar o prompt da decisão, evitando que JSON aparecesse como fala.
> ℹ️ `tribunal_integration.test.ts`: **5/5 passando** — fluxo completo de 1ª instância: `trial.generate` → `session.create` (juiz) → participantes → `message.send` → `message.continuar` → histórico → `session.generateFinalDecision` com status `sentenciado`.
> ℹ️ `opencode.test.ts`: **7/7 passando** — descoberta de modelo gratuito, agente dedicado, rotação em falha, intercalação Nvidia/`opencode`, rejeição de fala com outro alfabeto e extração de JSON. Validação real: `OK` via `nvidia/google/gemma-4-31b-it`.
> ℹ️ `speech-sanitizer.test.ts`: **11/11 passando** — fala preservada, remoção de metadados em português e inglês, rótulo de personagem repetido, fallback neutro, tags de contexto, múltiplos personagens e higienização de CJK/caracteres estrangeiros.
> ℹ️ `persona-evals.test.ts`: **11/11 passando** — avaliações determinísticas para juiz, promotor, defesa, ministro e testemunha: primeira pessoa, português, ausência de metadados e remoção de caracteres estrangeiros.
> ℹ️ `hearing-director.freedom.test.ts` (**3/3**) cobre liberdade cênica e confirma que o Diretor recebe só a narrativa pública, nunca `objectiveTruth`/`knownFacts`.
> ℹ️ `knowledge.test.ts` (**5/5**) cobre o vazamento de verdade: fragmento por pessoa/papel, interesses/medos, ausência de obsolescência e compatibilidade com casos legados sem `knownFacts`.
> ℹ️ `stf.structured.test.ts` (**5**) e `tribunal_integration.test.ts` (**6/6 no arquivo**) cobrem as melhorias de realismo; o teste de integração também confirma que `trial.getById` omita `objectiveTruth` e `knownFacts`.
> ⚠️ Numa execução anterior apareceram 7 `EPERM: rename` em `server/db.ts` (Windows),
> com 2 `.tmp` deixados em `data/`; não foram removidos.

---

## 🔧 Variáveis de Ambiente Necessárias (`.env`)

```env
# Ordem padrão (auto): free tiers com chave primeiro:
AI_PROVIDER=auto

# Provedores GRATUITOS independentes, lidos diretamente pelo app:
GROQ_API_KEY=...                       # console.groq.com — 1000 req/dia free
# GROQ_MODELS=qwen/qwen3.8-27b,openai/gpt-oss-20b,openai/gpt-oss-120b
GEMINI_API_KEY=...                     # AI Studio
CLOUDFLARE_ACCOUNT_ID=...              # Workers AI — 10k Neurons/dia free
CLOUDFLARE_API_TOKEN=...
# CLOUDFLARE_MODEL=@cf/openai/gpt-oss-20b

# OpenRouter (free): 13 modelos :free em lotes de 3; 50 req/dia sem créditos
OPENROUTER_API_KEY=sk-or-v1-...
OPENROUTER_MODEL=nvidia/nemotron-3.5-lightning:free

# Agregador local (sem chave obrigatória; atrás dos free tiers com chave):
OPENCODE_ENABLED=true
# OPENCODE_BASE_URL=http://127.0.0.1:4096
# OPENCODE_SERVER_PASSWORD=        # só para `opencode serve` manual
OPENCODE_AGENT=tribunal-speaker

# Criação de caso: complementos com concorrência limitada (padrão 1, economia de cota)
TRIAL_SECONDARY_CONCURRENCY=1

# Últimos recursos (pagos/legado):
OPENAI_API_KEY=...

# Sistema:
LOCAL_AUTH=true
LOCAL_DB_PATH=                          # Opcional; padrão: data/tribunal-runtime.json
NODE_ENV=development
JWT_SECRET=...
```

---

## 🕐 Histórico de Sessões

| Data | Agente | O que foi feito |
|---|---|---|
| Anterior ao 2026-11-19 | Agente anterior | Integração inicial OpenRouter, Diretor de Audiência, STF básico, DB local inicial. |
| 2026-11-19 (Parte 1) | Claude Sonnet 4.6 | Auditoria completa, criação deste arquivo de documentação. |
| 2026-11-19 (Parte 2) | Gemini 3.8 Flash | Resolução de 100% dos erros do TypeScript (`npm run check` clean), correção de concorrência em `server/db.ts`, fix de retorno em `session.create` e `trial.generate`, sanitização unificada em `routers.ts`, correção de `multiplayer.joinRoom`, mocks determinísticos em `new_features.test.ts`. 51/51 testes passando (8/8 arquivos). |
| 2026-11-19 (Parte 3) | Claude Sonnet 4.6 | **Recuperação pós-quota**: A sessão anterior (Parte 2) terminou com quota esgotada durante edição, deixando `server/routers.ts` corrompido com `const userParticipant` declarado duas vezes no mesmo escopo da função `message.send` (linhas 1706 e 1786 — erro de compilação `esbuild`). Correção: a segunda busca redundante ao DB foi removida, reutilizando `sessionParticipants` já carregado. 51/51 testes restaurados (8/8 arquivos). |
| 2026-11-20 | OpenCode (Big Pickle) | **Fallback de IAs gratuitas priorizado**: cadeia `FREE_MODEL_CHAIN` em `server/ai/providers/openrouter.ts` ampliada para os modelos gratuitos disponíveis na API do OpenRouter (com `openrouter/free` por último), modelos rápidos primeiro. OpenRouter sempre primeiro; Gemini/OpenAI/Ollama/Manus como **último recurso**. Logs `[AI/OpenRouter]` adicionados. `.env` local criado e documentação/testes atualizados. |
| 2026-11-20 (validação real) | OpenCode (Big Pickle) | Chave real inserida no `.env` e validação ponta a ponta. Descobertas da API real: (1) `models` aceita no máximo **3 itens** → cadeia dividida em lotes; (2) Nemotron gastava todo o `max_tokens` raciocinando e devolvia `content` vazio → `reasoning: { effort: "none" }` (5,2s/vazio → 0,37s/com texto); (3) `liquid/lfm-3-1.7b:free` exige reasoning obrigatório → foi recolocado logo antes de `openrouter/free`, num lote sem Nemotron (13 modelos / 5 lotes); (4) erros 400 de parâmetros e timeouts agora retentam/continuam pela cadeia antes de cair pro Gemini. Fluxo real validado: login → `trial.generate` → `session.create` → `message.send` → `message.list`, com resposta da IA e custo 0. |
| 2026-11-20 (nome do usuário) | OpenCode (Big Pickle) | Campo **"Seu nome"** adicionado em `client/src/pages/NewSession.tsx` (etapa de área, antes de gerar o caso, e etapa de papel para quem entra por caso personalizado). O valor é repassado em `session.create` como `userName`, já suportado pelo backend: vira o `name` do participante do usuário, alimenta os prompts da IA e do Diretor de Audiência e é persistido no perfil via `db.updateUserName`. Pré-preenchido com o nome da conta quando este é real. Asserção adicionada ao teste de integração STF. |
| 2026-11-20 (correções STF) | OpenCode (Big Pickle) | **Identidade dos ministros corrigida**: (1) `Trial.tsx` agora usa `msg.senderName` como fonte autoritativa em vez de `find(p => p.role === msg.role)` — no STF todos têm role `ministro`, então a tela sempre exibia "Ministro (Você)" para a IA. (2) `message.continuar` passou a persistir `senderName: speakerName`. (3) Rótulo "11 Ministros" substituído pela contagem real de participantes em `Trial.tsx`, `NewSession.tsx` e mensagem inicial do sistema. (4) Diretor de Audiência passa a usar `targetRole: "usuario"` no STF (evita colisão com role `ministro`). (5) Detecção de duplicadas não lança mais erro — apenas avisa e registra, destravando o fluxo. 61/61 testes passando. |
| 2026-11-20 (cota OpenRouter) | OpenCode (Big Pickle) | Diagnóstico do `free-models-per-day`: cota **global** de 50 req/dia compartilhada pelos 13 modelos (não 13 cotas). O código insistia nos 5 lotes após o 429, queimando requisições de um balde vazio. Agora detecta o erro, **para no primeiro lote** e devolve mensagem com horário de reset em Brasília e a dica de créditos (US$ 10 → 1000 req/dia). 13/13 testes do provider. |
| 2026-11-20 (reforma STF) | OpenCode (Big Pickle) | **Plenário realista completo**: novo módulo `server/ai/stf.ts` com cargos por tag (`[PRESIDENTE]`, `[VICE-PRESIDENTE]`, `[RELATOR]`, `[VOGAL]`), nomes fictícios de fallback, apuração de votos e maioria de 6. Geração passa a pedir **10 ministros IA + usuário na 11ª cadeira** (nomes fictícios, nenhum ministro real), PGR, advogado da tribuna e AGU. Abertura, prompts, Diretor, objeções, `appeal.judge` e UI usam terminologia constitucional (acórdão, tese, modulação) e `instancia === "terceira"` como fonte autoritativa — STJ não aparece mais como 3ª instância no STF. Nova mutation `message.proclamar` apura os votos, gera o acórdão pelo Presidente e salva `decisionDetails` com veredicto/tese/modulação. 63/63 testes passando. |
| 2026-11-20 (OpenCode principal) | OpenCode (Big Pickle) | **OpenCode virou o provedor principal**: novo `server/ai/providers/opencode.ts` reutiliza o background service (`~/.local/state/opencode/service.json`, sem chave), descobre modelos gratuitos via `/api/model`, filtra modelos inadequados e rotaciona Nvidia → pool `opencode`. Cada fala usa sessão descartável com o agente `.opencode/agents/tribunal-speaker.md` (`steps: 1`, permissões negadas) e aguarda o texto via `/api/experimental/session/{id}/wait`. Ordem final: OpenCode → OpenRouter → Gemini/Ollama/OpenAI/Manus. `.env` ajustado para `AI_PROVIDER=opencode`; teste real retornou `OK` via `nvidia/google/gemma-4-31b-it`. 5 testes novos do provider. |
| 2026-11-20 (amplificação) | OpenCode (Big Pickle) | Complementos da criação de caso (provas, documentos, cronologia, audiências e histórico de veículos) passaram a rodar com concorrência limitada por `TRIAL_SECONDARY_CONCURRENCY` (padrão 2) em vez de 5 chamadas simultâneas. `server/db.ts` agora retenta `rename` em EPERM/EBUSY/EACCES (6 tentativas com backoff) para eliminar a flakidade do JSON local entre workers do Vitest no Windows. |
| 2026-11-20 (contagem de votos) | OpenCode (Big Pickle) | Nova query `message.stfTally` (apuração provisória, somente leitura) e banner compacto no Plenário com favoráveis/contrários, mais botão **Ver votos** que abre um diálogo com a lista de cada ministro, origem do voto e barra de cadeiras manifestadas. `server/ai/speech-sanitizer.ts` centraliza a higienização e remove artefatos de agente ("MÁXIMOS PASSOS", "FERRAMENTAS DESABILITADAS", checkpoints) que apareceram como fala da IA; a instrução anti-meta foi reforçada nos prompts e no agente `tribunal-speaker`. 73/73 testes passando. |
| 2026-11-20 (artefatos de idioma) | OpenCode (Big Pickle) | Falas com caracteres CJK/japoneses e tokens soltos ("城里", "意外的", "GTG有限") passaram a ser tratadas em duas camadas: `PORTUGUESE_ONLY_INSTRUCTION` nos prompts/agente, `hasForeignScript`/`stripForeignScript` no sanitizador e rejeição da resposta no provider OpenCode com giro para outro modelo. A rotação do OpenCode agora intercala Nvidia e `opencode/*` e tenta os 12 modelos antes de devolver a chamada ao roteador — antes, uma janela de 6 podia cair só no bloco `opencode/*`, que estava devolvendo texto vazio. O log de fallback deixou de anunciar provedores não configurados. 78/78 testes passando. |
| 2026-11-20 (metadados em inglês) | OpenCode (Big Pickle) | Apareceu também `MAXIMUM STEPS LIMIT REACHED -` e o rótulo `Dra. Sandra Battistella [Procurador-Geral da República (PGR)](IA)` dentro da fala. O sanitizador passou a reconhecer marcadores em inglês (`MAXIMUM/MAX STEPS`, `STEP LIMIT REACHED`, `TOOL CALLS DISABLED`, `NEXT USER PROMPT`, `SYSTEM STATUS`, `CONVERSATION CHECKPOINT`) e a remover linhas de rótulo `[...](IA)` repetidas pelo modelo; se sobrar só metadado, devolve fala neutra. Instrução e agente `tribunal-speaker` reforçados. 81/81 testes passando. |
| 2026-11-20 (imagens desativadas) | OpenCode (Big Pickle) | Geração de imagens via Forge foi **desativada por padrão** (`IMAGE_GENERATION_ENABLED=false`). A geração automática em background foi suprimida e a rota manual `enhancements.visualDocs.generate` agora recusa com erro claro. Isso evita consumo de créditos do Forge e o ruído de `[Background] Erro ao gerar ... BUILT_IN_FORGE_API_URL is not configured`. Os testes cobrem ambos os estados (desativado e ativado explicitamente). 82/82 testes passando. |
| 2026-11-20 (correções gerais) | OpenCode (Big Pickle) | **`campaign.advanceCase`/`complete`**: passaram a buscar o progresso pelo `progressId` real e a validar posse (antes usavam `getCampaignProgress(0,0)`). **`server/db.ts`**: `persist()` não envenena mais a `saveQueue` após uma falha de escrita. **IDOR**: novo `server/access-control.ts` com `requireOwnedSession`, `requireTrialAccess` e `requireOwnedAppeal`, aplicados a sessões, provas/documentos/históricos, recursos e eventos/docs visuais; `customTrial.getById` deixou de devolver `objectiveTruth`. **UI**: botão "Ver Decisão Final" abre o diálogo do `FinalDecisionView`. **Testes**: `LOCAL_DB_PATH` isolado por worker (`server/test-setup.ts`), então `npm test` não altera mais `data/tribunal-local.json`. Novos testes: `campaign.test.ts`, `db.persistence.test.ts`, `ownership.test.ts`. Multiplayer **não** foi tocado (fora de escopo). 90/90 testes passando, TypeScript limpo. |
| 2026-11-20 (validação funcional) | OpenCode (Big Pickle) | Antes do push, os fluxos reais foram exercitados via `appRouter.createCaller` com IA mockada: **5/5** no novo `tribunal_integration.test.ts` (1ª instância completa, inclusive sentença) e **8/8** no `stf_integration.test.ts` (plenário, falas, maioria e acórdão). Os mocks do STF foram ajustados para as chaves reais retornadas pelo backend e para não confundir o prompt de fala com o do Diretor de Audiência. Suíte final: **95/95 testes**, `npm run check` limpo, `data/tribunal-local.json` intacto. |
| 2026-11-20 (realismo e tempo real) | OpenCode (Big Pickle) | **Realismo sem rigidez**: o Diretor de Audiência passou a aceitar `aparte`, `repreensao` e `revelacao` — personagens podem falar fora da vez, quem conduz pode chamar à ordem (não automaticamente) e fatos concretos podem desviar a atenção; prompt e enum do json_schema atualizados. **STF estruturado**: votos com cargo/tese/vista/divergência extraídos da fala e persistidos, apuração mesclada com os votos salvos e acórdão com `teseVencedora` e votação nominal na UI. **Sentença estruturada**: `relatorio`, `fundamentacao`, `dispositivo` e `dosimetria` no prompt/schema e em `FinalDecisionView`. **Provas**: origem, data de coleta e custódia geradas/persistidas; nova mutation `evidence.confrontar`, confronto exibido nos autos, no prompt da sentença e no contexto do Diretor. **Tempo real**: `getIO()` e `join-session`/`leave-session` validados em `_core/socket.ts`, `broadcastSessionMessage` em `_core/message-events.ts`, `createBroadcastMessage` no router principal e no de voz; `Trial.tsx` escuta `new-message` via Socket.IO e atualiza o cache tRPC, eliminando os `setTimeout` de refetch. **Higiene**: semente versionada em `data/seed.local.json`, banco ativo em `data/tribunal-runtime.json` (migração única do legado), script `npm run db:seed`, `.env.example` sem MySQL, `.gitignore` ajustado e 11 evals de persona. Multiplayer não foi alterado. **114/114 testes**, `npm run check` limpo. |
| 2026-11-20 (conhecimento privado) | OpenCode (Big Pickle) | **Verdade como conhecimento vivido, não como prova lacrada**: a IA de criação passou a gerar `facts.knownFacts` com fragmentos por `role`/`person`, `facts`, `interest` e `fear`, derivados de `objectiveTruth`, que continua existindo apenas no servidor como semente. Novo módulo `server/ai/knowledge.ts` distribui ao personagem apenas a narrativa pública da denúncia + o fragmento de quem viveu o fato e reforça a regra de que saber não obriga confessar. Juiz e Diretor de Audiência passaram a ser explicitamente cegos à verdade objetiva: o Diretor usa só `publicNarrative`, provas, autos e o que foi debatido; a sentença trata o que não foi demonstrado como não provado. `trial.getById` e `publicTrials` removem `objectiveTruth` e `knownFacts` da resposta; mocks foram atualizados e novos testes cobrem vazamento, fragmentos e casos legados. **120/120 testes**, `npm run check` limpo. |
| 2026-11-21 (etapas do agente) | OpenCode (Big Pickle) | Uma fala do PGR apareceu com `O limite máximo de etapas para este agente foi atingido.` e um resumo do agente. Causa: `steps: 1` em `.opencode/agents/tribunal-speaker.md` cortava modelos com raciocínio antes da resposta final. Limite elevado para **8** (permissões continuam deny-all) e instrução reforçada para responder já na primeira etapa. O sanitizador agora reconhece as frases em português (`O limite máximo de etapas...`, `Resumo do que foi realizado até o momento`, `limite de etapas`, `etapas atingidas`) e devolve fala neutra quando só sobra metadado. `opencode reload` executado; chamada real validada com `groq/qwen/qwen3.8-27b` (pool `opencode/*` esgotado) sem metadado na fala. **136/136 testes**, `npm run check` limpo. |
| 2026-11-21 (render do caso) | OpenCode (Big Pickle) | Caso gerado com sucesso podia fazer a página "resetar": `facts` vinha como objeto e o React quebrava ao renderizá-lo direto no `<Streamdown>` antes de o rascunho ser gravado. Novo `client/src/lib/trial.ts` expõe `publicNarrative()` (nunca vaza `objectiveTruth`/`knownFacts`) e `displayText()`; `NewSession.tsx` e `Trial.tsx` passaram a usá-los. O rascunho agora é gravado de forma síncrona no `onSuccess`, antes do render. **133/133 testes**, `npm run check` e build ok. |
| 2026-11-21 (elenco STF) | OpenCode (Big Pickle) | Sessões STF podiam ficar sem participantes de IA se a chamada que gera personagens falhasse (cota/provider): o `return` dentro do `try` impedia a criação do elenco. A montagem do plenário saiu do `try` e sempre completa 10 ministros fictícios + PGR + advogado da tribuna + AGU; sessões antigas sem elenco se autorreparam em `message.send`/`message.continuar`. Novo teste simula falha da IA na geração de personagens. **134/134 testes**. |
| 2026-11-22 (IAs gratuitas independentes) | OpenCode (Big Pickle) | Pedido do usuário: somar free tiers com chave própria, na frente da cadeia, para resolver cotas, qualidade, lentidão e instabilidade. Novos providers diretos: **Groq** (`GROQ_API_KEY`, rotação de 3 modelos free, 1000 req/dia, retry sem `response_format` em 400) e **Cloudflare Workers AI** (`CLOUDFLARE_ACCOUNT_ID`/`CLOUDFLARE_API_TOKEN`, 10k Neurons/dia). Ordem em `AI_PROVIDER=auto`: Groq → Gemini → Cloudflare → OpenRouter → OpenCode → Ollama → OpenAI → Manus; `AI_PROVIDER=<id>` coloca o escolhido na frente. Novo `server/ai/cooldown.ts`: HTTP 429 marca o provedor (retry-after, padrão 60s, teto 6h) e o roteador o pula; OpenRouter guarda short-circuit local até o reset de `free-models-per-day`. **Unificação Diretor + fala** em `server/ai/unified-hearing.ts`: `message.continuar` passou de 2 chamadas para 1 no caminho normal, com fallback automático (JSON sem fala, personagem divergente, `silencio` ou sentença final voltam ao fluxo clássico). O prompt unificado reaproveita `buildHearingDirectorPrompt()`, preservando autonomia dos personagens e proteção do usuário. `.env.example`, `AI_PROVIDERS.md` e este arquivo atualizados; nenhuma chave real foi lida, colada no chat ou commitada. |

| 2026-12-08 (economia de cota IA) | Muse | Auditoria dos bugs “não responde / cota acaba sem usar”: orçamento de tokens em `invokeLLM` (2.200 fala, 6.000 JSON; Diretor 600), resposta vazia vira falha com fallback, timeouts em todos os providers, Groq/OpenRouter param no primeiro 429/401/403, OpenRouter máx. 2 lotes/chamada, OpenCode máx. 4 modelos/chamada, novos providers diretos NVIDIA NIM/SambaNova/Cohere via variáveis locais (sem chaves no Git), Gemini rotaciona Flash-Lite + Gemma 4 sem repetir modelo em 429, `message.continuar` não repete a cascata quando a chamada unificada falha sem resposta, complementos de caso com concorrência padrão 1, removido `allam-2-7b` dos exemplos e `GEMINI_MODEL=gemini-3.6-flash` do `.env.example`. Testes novos de Groq/Gemini/router/OpenRouter. |
| 2026-12-28 (celular e lacunas) | Claude Code | **Unificação** dos backups `gemini-local` e `ollama-local` de 2026-12-18. **IA**: resposta em JSON é validada no roteador e, se vier cortada, passa à próxima IA; pagas (OpenAI/Manus) só com `ALLOW_PAID_AI=true`; Ollama local sem key; tela Configurações mostra o estado de cada IA. **Jogo**: botão da votação do júri, "Ver Decisão Final" após a sentença, sentença visível para quem não é juiz, feedback com schema, área do caso definida pelo pedido (rito do STF) e `trial.generate` sem a verdade oculta. **Campanha**: casos seguem a história, retomam a sessão e avançam após a sentença. **Celular**: `instalar.sh`, `chaves.sh`, `iniciar.sh`; servidor só em `127.0.0.1`; produção sem Vite. Multiplayer desativado no menu. |
| 2026-12-28 (velocidade) | Claude Code | O caso abre assim que o texto principal fica pronto; provas, documentos, cronologia e audiências são gerados em segundo plano (`extrasPending`), e sentença/júri esperam por eles. Roteador: IA lenta (12s) ganha a companhia da próxima, vale a primeira resposta; IA que falhou vai para o fim da fila por 3 min; 402 pausa por 6h; keys ocultadas nos erros. Gemini: tipos `["string","null"]` viram `nullable` (davam HTTP 400). Cloudflare ignorado se o Account ID for um token. `chaves.sh` valida o formato das keys. Documentos do caso só em texto e mais curtos. |
| 2026-12-28 (id inventado pela IA) | Claude Code | Caso do STF não iniciava (`trialId` em texto): a IA devolvia um campo `id` próprio que sobrescrevia o do banco em `generateTrialWithAI`. O id do banco agora prevalece e rascunhos antigos usam `trialId`. Regressão coberta em `stf_integration.test.ts`. |
| 2026-12-28 (limites da Groq) | Claude Code | Log real do usuário: um 429 de um único modelo pausava a Groq inteira por 14 min. Agora o limite é por modelo; "Request too large" (413) não pausa nada e só passa adiante. Falhas seguidas dobram o tempo no fim da fila (NVIDIA dava timeout sempre). Cloudflare passa a receber o schema no prompt, e JSON sem nenhum campo pedido vai para a próxima IA. O teste "para no primeiro 429" foi substituído pelo novo comportamento. |
| 2026-12-28 (revisão de partida real) | Claude Code | Histórico real do STF analisado. **Votos**: só conta frase de decisão ("voto pela…", "julgo…"); pergunta com a palavra "constitucional" virava voto, e votos inferidos assim são descartados na apuração. **Vez de falar** (`turn-taking.ts`): a pergunta é lida só na frase do pedido, "aguardar" não é mais AGU, "quem propôs" chama o advogado do autor e "explique melhor" volta a quem falou. **Fatos** (`case-facts.ts`): cronologia, audiências, júri e veículo recebiam `[object Object]`. Datas da cronologia passam aos demais textos; rito do STF sem conciliação nem réu. Falas de até ~100 palavras e sem precedentes inventados. Pendente: `TimelineView` existe, mas não está ligado em nenhuma tela. |
| 2027-01-01 (extras) | Claude Code | **Novo julgamento** quando o recurso anula a decisão (`appeal.retrial`: outro juiz, mesma equipe, sessão filha). **Memória** (`ai/memory.ts`): acima de 24 falas, as antigas viram resumo em segundo plano; a IA recebe resumo + falas recentes. **Acordo** (`routers_agreement.ts`): até 3 tentativas, o juiz aprova, sem recurso depois; bloqueado em crimes violentos. **Fato novo** (`ai/surprise.ts`): 2 em cada 3 casos da 1ª instância, entre a 8ª e a 16ª fala; aceito, vira prova. **Linha do tempo** no menu, com contradições só depois da decisão. **Salvar em texto** com todas as instâncias. **Carreira** (`/carreira`), calculada dos julgamentos, sem tabela nova. Mensagens de sistema com autor "Registro dos autos" entram no histórico da IA. Testes em `extras_flow.test.ts`. |
| 2027-01-01 (recurso no STF) | Claude Code | Recurso extraordinário a partir do STJ: `instancia: "supremo"`, papel `ministro_stf`, 11 ministros, separado do modo STF constitucional (`terceira`). Duas votações: se aceita o recurso (recusa exige 8 votos) e, se aceito, o mérito. Os argumentos de todos os ministros aparecem na conversa e na decisão mesmo quando recusado. Os prompts recebem o resultado de todas as instâncias anteriores. |
| 2027-01-01 (recursos) | Claude Code | Recurso de verdade nos casos comuns: depois da sentença, **Recorrer** abre uma nova audiência no Tribunal de Justiça (3 votos) e, dali, no STJ (5 votos, `instancia: "superior"`, papel `ministro_stj`, para não se confundir com o STF). Regras em `server/ai/appellate.ts`, fluxo em `server/routers_appeal.ts` (saiu de `routers.ts`). Uma chamada de IA por fala e uma para todos os votos; nada é salvo se a resposta vier incompleta. Do STJ sobe ao STF (linha abaixo). "Minhas sessões" abre também as sentenciadas e em recurso. Testes em `appeal_flow.test.ts`. |
| 2027-01-01 (looping) | Claude Code | **Continuar** não gira mais em falso (`server/ai/loop-guard.ts`): fala parecida com uma das 12 últimas é pedida de novo; se insistir, quem preside muda de participante ou de etapa. Palavra oferecida ao usuário gera aviso na tela e, no toque seguinte, a audiência segue. STF: um voto por ministro, aviso quando falta o do usuário e proclamação em seguida. Julgamento encerrado não repete a sentença; a sentença é sempre do juiz. O Diretor recebe a etapa e quem ainda não falou. Testes com IA que só repete em `loop_flow.test.ts`. |

---

## 📌 Próximos Passos Sugeridos

1. Testar na interface web com um caso **novo**: réu/vítima/testemunhas recebendo só o que viveram, juiz decidindo apenas com denúncia/provas/autos, aparte/repreensão/revelação, votação nominal do STF, sentença com dosimetria, confronto de provas e falas sem recarregar.
2. Observar na prática se os fragmentos privados geram contradições interessantes sem travar a audiência; se necessário, ajustar os exemplos de `interest`/`fear` no prompt de criação de caso.
3. Validar na interface com as chaves reais do usuário (Groq/OpenRouter/Gemini no `.env` local): conferir logs `[AI Router] Usando Groq (free)` e `[continuar] Decisão do Diretor e fala geradas em uma única chamada.`, e medir a queda de chamadas/cota.
4. Confirmar com o usuário quais textos precisam de garantia explícita no modo gratuito. Atualmente **todos** (falas, sentença/votos, caso, provas, documentos, cronologia e boletins) usam a mesma cadeia de provedores free; não há modo separado.
