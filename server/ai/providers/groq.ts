import { ENV } from "../../_core/env";
import { DEFAULT_COOLDOWN_MS, isProviderCoolingDown, markProviderCooldown, providerCooldownRemainingMs } from "../cooldown";
import { AIProviderError, isRetryableStatus } from "../errors";
import {
  normalizeMessageForProvider,
  normalizeResponseFormatForProvider,
} from "../normalize";
import { withSchemaInstruction } from "../structured-output";
import type { AIProvider, AIRequest } from "../types";
import type { InvokeResult } from "../../_core/llm";

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const REQUEST_TIMEOUT_MS = 25_000;
const MAX_OUTPUT_TOKENS = 6144;
const DEFAULT_OUTPUT_TOKENS = 2048;

// Free tier atual do Groq: limites por modelo/organização (30 RPM, 1.000 RPD,
// 8k TPM e 200k tokens/dia nos modelos de chat). Prompt + saída contam no TPM.
// A ordem privilegia modelos rápidos para falas e deixa o 120b por último.
export const GROQ_FREE_MODELS = [
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
];

let modelCursor = 0;

function configuredModels(): string[] {
  const custom = ENV.groqModels
    .split(",")
    .map(model => model.trim())
    .filter(Boolean);
  return custom.length > 0 ? custom : GROQ_FREE_MODELS;
}

function retryAfterMsFrom(headers?: Headers): number | undefined {
  const raw = headers?.get?.("retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds) * 1000;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

function resetAfterMsFrom(headers?: Headers): number | undefined {
  // Groq devolve algo como "2m59.56s" em x-ratelimit-reset-requests.
  const raw = headers?.get?.("x-ratelimit-reset-requests");
  if (!raw) return undefined;
  const match = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i);
  if (!match) return undefined;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  return (hours * 3600 + minutes * 60 + seconds) * 1000;
}

function errorStatusAndMessage(error: unknown): { status?: number; message: string } {
  if (error instanceof AIProviderError) {
    return { status: error.status, message: error.message };
  }
  return { message: error instanceof Error ? error.message : String(error) };
}

function payloadFor(params: AIRequest, model: string, withStructuredOutput: boolean) {
  const payload: Record<string, unknown> = {
    model,
    messages: params.messages.map(normalizeMessageForProvider),
    max_tokens: Math.min(params.maxTokens ?? params.max_tokens ?? DEFAULT_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS),
  };

  if (params.tools?.length) payload.tools = params.tools;

  if (withStructuredOutput) {
    const responseFormat = normalizeResponseFormatForProvider({
      responseFormat: params.responseFormat,
      response_format: params.response_format,
      outputSchema: params.outputSchema,
      output_schema: params.output_schema,
    });
    if (responseFormat) payload.response_format = responseFormat;
  }

  return payload;
}

export const groqProvider: AIProvider = {
  id: "groq",
  name: "Groq (free)",
  capabilities: {
    chat: true,
    tools: false,
    jsonObject: true,
    jsonSchema: true,
    vision: false,
  },

  isConfigured: () => Boolean(ENV.groqApiKey.trim()),

  invoke: async (params: AIRequest): Promise<InvokeResult> => {
    const apiKey = ENV.groqApiKey.trim();
    if (!apiKey) {
      throw new AIProviderError({ provider: "groq", message: "GROQ_API_KEY is not configured" });
    }

    const models = configuredModels();
    const start = modelCursor % models.length;
    modelCursor = (start + 1) % models.length;

    let lastError: AIProviderError | undefined;
    // Os limites da Groq são por modelo: um esgotado não impede os outros.
    const limitedForMs: number[] = [];
    let tooLarge = false;

    for (let attempt = 0; attempt < models.length; attempt++) {
      const model = models[(start + attempt) % models.length];
      const cooldownKey = `groq:${model}`;
      if (isProviderCoolingDown(cooldownKey)) {
        limitedForMs.push(providerCooldownRemainingMs(cooldownKey));
        continue;
      }

      for (const withStructuredOutput of [true, false]) {
        try {
          const response = await fetch(GROQ_ENDPOINT, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify(payloadFor(withStructuredOutput ? params : withSchemaInstruction(params), model, withStructuredOutput)),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });

          if (!response.ok) {
            const bodyText = await response.text();
            let message = bodyText;
            try {
              const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
              message = parsed?.error?.message || bodyText;
            } catch {
              // Mantém o corpo bruto quando não é JSON.
            }

            // Alguns modelos free não aceitam json_schema. Nesse caso a mesma
            // requisição é repetida sem response_format antes de girar o modelo.
            if (response.status === 400 && withStructuredOutput && /response_format|schema|json_object/i.test(message)) {
              continue;
            }

            throw new AIProviderError({
              provider: "groq",
              status: response.status,
              retryable: isRetryableStatus(response.status),
              retryAfterMs: response.status === 429
                ? retryAfterMsFrom(response.headers) ?? resetAfterMsFrom(response.headers)
                : undefined,
              message: `Groq (${model}) falhou: ${response.status} ${message.slice(0, 400)}`,
            });
          }

          const result = (await response.json()) as InvokeResult;
          const content = result?.choices?.[0]?.message?.content;
          if (typeof content !== "string" || !content.trim()) {
            throw new AIProviderError({
              provider: "groq",
              retryable: true,
              message: `Groq (${model}) retornou conteúdo vazio`,
            });
          }
          console.log(`[AI/Groq] resposta recebida de ${model}`);
          return result;
        } catch (error) {
          if (error instanceof AIProviderError) {
            lastError = error;
            // 401/403 são da chave: girar de modelo só repete a mesma falha.
            if (error.status === 401 || error.status === 403) throw error;
            if (error.status === 413 || (error.status === 429 && /request too large/i.test(error.message))) {
              // Não cabe neste modelo, mas pedidos menores cabem: sem pausa.
              tooLarge = true;
            } else if (error.status === 429) {
              markProviderCooldown(cooldownKey, error.retryAfterMs);
              limitedForMs.push(error.retryAfterMs ?? DEFAULT_COOLDOWN_MS);
            }
            break; // erro específico do modelo: tenta o próximo
          }
          // Timeout/rede: não repetir a mesma chamada sem response_format.
          // O servidor pode ter processado a primeira e a repetição gastaria
          // cota em dobro; gira para o próximo modelo/provedor.
          lastError = new AIProviderError({
            provider: "groq",
            retryable: true,
            message: `Groq (${model}) falhou: ${errorStatusAndMessage(error).message}`,
            cause: error,
          });
          break;
        }
      }
    }

    if (tooLarge) {
      throw new AIProviderError({
        provider: "groq",
        status: 413,
        retryable: true,
        message: "Groq: pedido grande demais para os modelos gratuitos disponíveis agora",
        cause: lastError,
      });
    }
    // Só pausa a Groq inteira quando todos os modelos estão no limite.
    if (limitedForMs.length === models.length) {
      throw new AIProviderError({
        provider: "groq",
        status: 429,
        retryable: true,
        retryAfterMs: Math.min(...limitedForMs),
        message: lastError?.message ?? "Groq: todos os modelos gratuitos estão no limite",
      });
    }

    throw lastError ?? new AIProviderError({
      provider: "groq",
      retryable: true,
      message: "Groq não conseguiu gerar uma resposta com nenhum modelo free.",
    });
  },
};
