import { AIProviderError } from "./errors";
import { isProviderCoolingDown, markProviderCooldown } from "./cooldown";
import { groqProvider } from "./providers/groq";
import { openCodeProvider } from "./providers/opencode";
import { manusProvider } from "./providers/manus";
import { geminiProvider } from "./providers/gemini";
import { cloudflareProvider } from "./providers/cloudflare";
import { ollamaProvider } from "./providers/ollama";
import { openAIProvider } from "./providers/openai";
import { openRouterProvider } from "./providers/openrouter";
import type { AIProvider, AIProviderId, AIRequest, AIResponse } from "./types";

// Provedores gratuitos com chave própria vêm primeiro: cada conta tem sua cota
// independente. OpenCode (sem chave) entra depois, seguido pelos últimos
// recursos pagos/legados. isConfigured() remove os que não têm credencial.
const providers: AIProvider[] = [
  groqProvider,
  geminiProvider,
  cloudflareProvider,
  openRouterProvider,
  openCodeProvider,
  ollamaProvider,
  openAIProvider,
  manusProvider,
];

function preferredProvider(): AIProviderId | "auto" {
  const value = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (
    value === "groq" ||
    value === "gemini" ||
    value === "cloudflare" ||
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
  if (preferred === "auto") return providers;

  return [
    ...providers.filter(p => p.id === preferred),
    ...providers.filter(p => p.id !== preferred),
  ];
}

export function getAIProviders() {
  return providers.map(provider => ({
    id: provider.id,
    name: provider.name,
    capabilities: provider.capabilities,
  }));
}

export async function invokeWithAIRouter(params: AIRequest): Promise<AIResponse> {
  const candidates = orderedProviders();
  const errors: string[] = [];

  for (const provider of candidates) {
    if (isProviderCoolingDown(provider.id)) {
      console.log(`[AI Router] ${provider.name} em cooldown; pulando`);
      continue;
    }

    const configured = await provider.isConfigured(params);
    if (!configured) continue;

    try {
      console.log(`[AI Router] Usando ${provider.name}`);
      const result = await provider.invoke(params);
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

  throw new Error(
    "Nenhum provedor de IA está configurado. Configure GROQ_API_KEY, GEMINI_API_KEY, CLOUDFLARE_ACCOUNT_ID/CLOUDFLARE_API_TOKEN ou OPENROUTER_API_KEY, ou inicie o OpenCode (`opencode serve`).",
  );
}
