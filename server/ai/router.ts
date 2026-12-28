import { AIProviderError } from "./errors";
import { isProviderCoolingDown, markProviderCooldown, providerCooldownRemainingMs } from "./cooldown";
import { groqProvider } from "./providers/groq";
import { openCodeProvider } from "./providers/opencode";
import { manusProvider } from "./providers/manus";
import { geminiProvider } from "./providers/gemini";
import { cloudflareProvider } from "./providers/cloudflare";
import { ollamaProvider } from "./providers/ollama";
import { openAIProvider } from "./providers/openai";
import { openRouterProvider } from "./providers/openrouter";
import { cohereProvider, nvidiaProvider, sambanovaProvider } from "./providers/openai-compatible";
import { cleanJsonText, wantsJson } from "./structured-output";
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
  const cleaned = cleanJsonText(message.content);
  try {
    JSON.parse(cleaned);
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

export async function invokeWithAIRouter(params: AIRequest): Promise<AIResponse> {
  const candidates = orderedProviders();
  const errors: string[] = [];
  const coolingDown: string[] = [];

  for (const provider of candidates) {
    if (isProviderCoolingDown(provider.id)) {
      const seconds = Math.ceil(providerCooldownRemainingMs(provider.id) / 1000);
      console.log(`[AI Router] ${provider.name} em cooldown por mais ${seconds}s; pulando`);
      coolingDown.push(`${provider.name} (${seconds}s)`);
      continue;
    }

    const configured = await provider.isConfigured(params);
    if (!configured) continue;

    try {
      console.log(`[AI Router] Usando ${provider.name}`);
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
      console.log(`[AI Router] ${provider.name} respondeu com sucesso`);
      return result;
    } catch (error) {
      const providerError = error instanceof AIProviderError ? error : new AIProviderError({
        provider: provider.id,
        message: error instanceof Error ? error.message : String(error),
        retryable: true,
        cause: error,
      });

      if (providerError.status === 429) {
        markProviderCooldown(provider.id, providerError.retryAfterMs);
      } else if (providerError.status === 401 || providerError.status === 403) {
        // Chave inválida/sem permissão não se resolve repetindo a chamada a
        // cada fala; pausa o provedor e usa os demais gratuitos.
        markProviderCooldown(provider.id, 15 * 60 * 1000);
      }

      errors.push(`${provider.name}: ${providerError.message}`);
      console.error(`[AI Router] ${provider.name} falhou: ${providerError.message}`);

      // Só anuncia o próximo provedor se ele realmente estiver configurado e
      // não estiver em cooldown; caso contrário o log mente sobre o fallback.
      const nextProvider = candidates
        .slice(candidates.indexOf(provider) + 1)
        .find(candidate =>
          candidate.id !== provider.id && !isProviderCoolingDown(candidate.id),
        );
      if (nextProvider && (await nextProvider.isConfigured(params))) {
        console.log(`[AI Router] Fallback para ${nextProvider.name}`);
      }
    }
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
    "Nenhum provedor de IA está configurado. Configure GROQ_API_KEY, GEMINI_API_KEY, NVIDIA_API_KEY, CLOUDFLARE_ACCOUNT_ID/CLOUDFLARE_API_TOKEN ou OPENROUTER_API_KEY no .env local, ou inicie o OpenCode (`opencode serve`).",
  );
}
