import { ENV } from "../_core/env";
import { AIProviderError } from "./errors";
import { hasForeignScript, stripForeignScript } from "./speech-sanitizer";
import {
  isProviderCoolingDown,
  isProviderUnstable,
  markProviderCooldown,
  markProviderHealthy,
  markProviderUnstable,
  providerCooldownRemainingMs,
  providerUnstableUntil,
} from "./cooldown";
import { groqProvider } from "./providers/groq";
import { openCodeProvider } from "./providers/opencode";
import { manusProvider } from "./providers/manus";
import { geminiProvider } from "./providers/gemini";
import { cloudflareProvider } from "./providers/cloudflare";
import { ollamaProvider } from "./providers/ollama";
import { openAIProvider } from "./providers/openai";
import { openRouterProvider } from "./providers/openrouter";
import { cohereProvider, nvidiaProvider, sambanovaProvider } from "./providers/openai-compatible";
import { cleanJsonText, requestedSchema, wantsJson } from "./structured-output";
import type { AIProvider, AIProviderId, AIRequest, AIResponse } from "./types";

// Provedores gratuitos com chave própria vêm primeiro: cada conta tem sua cota
// independente. OpenCode (sem chave) entra depois, seguido pelos últimos
// recursos pagos/legados. isConfigured() remove os que não têm credencial.
const providers: AIProvider[] = [
  groqProvider,
  geminiProvider,
  nvidiaProvider,
  cloudflareProvider,
  openRouterProvider,
  sambanovaProvider,
  cohereProvider,
  openCodeProvider,
  ollamaProvider,
  openAIProvider,
  manusProvider,
];

// OpenAI e Manus cobram por uso: só entram na cadeia com ALLOW_PAID_AI=true.
const PAID_PROVIDERS = new Set<AIProviderId>(["openai", "manus"]);

function availableProviders(): AIProvider[] {
  if (process.env.ALLOW_PAID_AI === "true") return providers;
  return providers.filter(provider => !PAID_PROVIDERS.has(provider.id));
}

function preferredProvider(): AIProviderId | "auto" {
  const value = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (
    value === "groq" ||
    value === "gemini" ||
    value === "cloudflare" ||
    value === "nvidia" ||
    value === "sambanova" ||
    value === "cohere" ||
    value === "opencode" ||
    value === "openrouter" ||
    value === "ollama" ||
    value === "openai" ||
    value === "manus"
  ) {
    return value;
  }
  return "auto";
}

// Com `auto` mantemos a ordem dos free tiers. Um provedor explicitamente
// escolhido assume a dianteira; os demais gratuitos continuam logo atrás.
function orderedProviders(): AIProvider[] {
  const preferred = preferredProvider();
  const available = availableProviders();
  if (preferred === "auto") return available;

  return [
    ...available.filter(p => p.id === preferred),
    ...available.filter(p => p.id !== preferred),
  ];
}

export function getAIProviders() {
  return providers.map(provider => ({
    id: provider.id,
    name: provider.name,
    capabilities: provider.capabilities,
  }));
}

/** Situação de cada IA para a tela de Configurações. Nunca devolve chaves. */
export async function getAIStatus() {
  return Promise.all(
    orderedProviders().map(async provider => ({
      id: provider.id,
      name: provider.name,
      configured: Boolean(await provider.isConfigured({ messages: [] })),
      cooldownSeconds: isProviderCoolingDown(provider.id)
        ? Math.ceil(providerCooldownRemainingMs(provider.id) / 1000)
        : 0,
    })),
  );
}

/**
 * Pedidos estruturados precisam devolver JSON legível. JSON cortado ou com
 * texto em volta derrubava a geração do caso em vez de passar à próxima IA.
 */
function normalizeStructuredContent(params: AIRequest, provider: AIProvider, result: AIResponse) {
  const message = result.choices[0].message;
  if (!wantsJson(params) || typeof message.content !== "string") return;
  const json = cleanJsonText(message.content);
  // Alguns modelos soltam ideogramas no meio do texto em português.
  const cleaned = hasForeignScript(json) ? stripForeignScript(json) : json;
  try {
    const parsed = JSON.parse(cleaned);
    const required = requestedSchema(params)?.required;
    // Nenhum campo pedido veio: a IA inventou outro formato.
    if (
      Array.isArray(required) && required.length > 0 && !Array.isArray(parsed) &&
      !required.some(key => parsed?.[key] !== undefined)
    ) throw new Error("formato inesperado");
  } catch {
    throw new AIProviderError({
      provider: provider.id,
      retryable: true,
      message: `${provider.name} retornou JSON inválido ou incompleto`,
    });
  }
  message.content = cleaned;
}

function hasUsableContent(result: AIResponse): boolean {
  const choice = result?.choices?.[0];
  if (!choice) return false;
  if (choice.message?.tool_calls?.length) return true;
  const content = choice.message?.content;
  if (typeof content === "string") return content.trim().length > 0;
  if (Array.isArray(content)) {
    return content.some(part => part?.type === "text" && typeof part.text === "string" && part.text.trim().length > 0);
  }
  return false;
}

/** Tira keys e IDs das mensagens de erro: elas vão para o log e para a tela. */
function redactSecrets(text: string): string {
  const secrets = [
    ENV.groqApiKey, ENV.geminiApiKey, ENV.nvidiaApiKey, ENV.cloudflareAccountId, ENV.cloudflareApiToken,
    ENV.openRouterApiKey, ENV.sambanovaApiKey, ENV.cohereApiKey, ENV.ollamaApiKey, ENV.forgeApiKey,
    process.env.OPENAI_API_KEY ?? "",
  ];
  return secrets
    .map(secret => secret.trim())
    .filter(secret => secret.length >= 8)
    .reduce((clean, secret) => clean.split(secret).join("[oculto]"), text);
}

/** Uma IA que passa deste tempo ganha a companhia da próxima da fila. */
const HEDGE_AFTER_MS = 12_000;

async function attemptProvider(provider: AIProvider, params: AIRequest): Promise<AIResponse> {
  try {
    console.log(`[AI Router] Usando ${provider.name}`);
    const startedAt = Date.now();
    const result = await provider.invoke(params);
    // HTTP 200 com conteúdo vazio (reasoning sem texto, safety, MAX_TOKENS)
    // não é sucesso: tratar como falha e cair para o próximo provedor em
    // vez de devolver silêncio para a audiência.
    if (!hasUsableContent(result)) {
      throw new AIProviderError({
        provider: provider.id,
        retryable: true,
        message: `${provider.name} retornou resposta vazia`,
      });
    }
    normalizeStructuredContent(params, provider, result);
    if (Date.now() - startedAt > HEDGE_AFTER_MS) markProviderUnstable(provider.id, false);
    else markProviderHealthy(provider.id);
    console.log(`[AI Router] ${provider.name} respondeu com sucesso (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
    return result;
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : String(error));
    const status = error instanceof AIProviderError ? error.status : undefined;

    if (status === 429) {
      markProviderCooldown(provider.id, (error as AIProviderError).retryAfterMs);
    } else if (status === 401 || status === 403) {
      // Chave inválida/sem permissão não se resolve repetindo a chamada a
      // cada fala; pausa o provedor e usa os demais gratuitos.
      markProviderCooldown(provider.id, 15 * 60 * 1000);
    } else if (status === 402) {
      // Passou a exigir pagamento: não é mais gratuita, não vale insistir.
      markProviderCooldown(provider.id, 6 * 60 * 60 * 1000);
    } else if (status !== 413) {
      // 413: só este pedido era grande demais; falas curtas continuam cabendo.
      markProviderUnstable(provider.id);
    }
    console.error(`[AI Router] ${provider.name} falhou: ${message}`);
    throw new Error(`${provider.name}: ${message}`);
  }
}

export async function invokeWithAIRouter(params: AIRequest): Promise<AIResponse> {
  const ordered = orderedProviders();
  const candidates = [
    ...ordered.filter(provider => !isProviderUnstable(provider.id)),
    // Entre as instáveis, primeiro a que se recupera antes.
    ...ordered
      .filter(provider => isProviderUnstable(provider.id))
      .sort((a, b) => providerUnstableUntil(a.id) - providerUnstableUntil(b.id)),
  ];
  const errors: string[] = [];
  const coolingDown: string[] = [];
  const running = new Set<Promise<{ result?: AIResponse }>>();
  let next = 0;

  const startNext = async (): Promise<boolean> => {
    while (next < candidates.length) {
      const provider = candidates[next++];
      if (isProviderCoolingDown(provider.id)) {
        const seconds = Math.ceil(providerCooldownRemainingMs(provider.id) / 1000);
        console.log(`[AI Router] ${provider.name} em cooldown por mais ${seconds}s; pulando`);
        coolingDown.push(`${provider.name} (${seconds}s)`);
        continue;
      }
      if (!(await provider.isConfigured(params))) continue;

      const attempt: Promise<{ result?: AIResponse }> = attemptProvider(provider, params).then(
        result => ({ result }),
        (error: Error) => {
          errors.push(error.message);
          return {};
        },
      ).finally(() => running.delete(attempt));
      running.add(attempt);
      return true;
    }
    return false;
  };

  await startNext();
  while (running.size) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<"slow">(resolve => {
      if (next < candidates.length) timer = setTimeout(() => resolve("slow"), HEDGE_AFTER_MS);
    });
    const outcome = await Promise.race([...Array.from(running), slow]);
    clearTimeout(timer);
    if (outcome !== "slow" && outcome.result) return outcome.result;
    // Falhou ou está demorando: chama a próxima; vale a primeira que responder.
    await startNext();
  }

  if (errors.length) {
    throw new Error(`Nenhum provedor de IA conseguiu atender à solicitação.\n${errors.join("\n")}`);
  }

  if (coolingDown.length) {
    throw new Error(
      `Todos os provedores de IA configurados estão em pausa por cota/limite: ${coolingDown.join(", ")}. Aguarde o reset ou configure outra chave gratuita.`,
    );
  }

  throw new Error(
    "Nenhum provedor de IA está configurado. Rode `bash chaves.sh` e coloque ao menos uma key gratuita (Groq, Gemini ou OpenRouter), ou inicie o OpenCode (`opencode serve`).",
  );
}
