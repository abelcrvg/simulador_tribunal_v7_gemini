import { ENV } from "../../_core/env";
import type { InvokeResult } from "../../_core/llm";
import { AIProviderError, isRetryableStatus } from "../errors";
import {
  normalizeMessageForProvider,
  normalizeResponseFormatForProvider,
} from "../normalize";
import { withSchemaInstruction } from "../structured-output";
import type { AIProvider, AIProviderId, AIRequest } from "../types";

const REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_OUTPUT_TOKENS = 2200;
const MAX_OUTPUT_TOKENS = 8192;

type OpenAICompatibleConfig = {
  id: Extract<AIProviderId, "nvidia" | "sambanova" | "cohere">;
  name: string;
  endpoint: string;
  apiKey: () => string;
  configuredModels: () => string;
  defaultModels: string[];
  // SambaNova/Cohere têm cota diária/mensal pequena: um modelo por chamada.
  maxModelsPerCall: number;
};

function retryAfterMsFrom(headers?: Headers): number | undefined {
  const raw = headers?.get?.("retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds) * 1000;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

function createOpenAICompatibleProvider(config: OpenAICompatibleConfig): AIProvider {
  let modelCursor = 0;

  function models(): string[] {
    const custom = config
      .configuredModels()
      .split(",")
      .map(model => model.trim())
      .filter(Boolean);
    return custom.length > 0 ? custom : config.defaultModels;
  }

  function payloadFor(params: AIRequest, model: string, withStructuredOutput: boolean) {
    const payload: Record<string, unknown> = {
      model,
      messages: params.messages.map(normalizeMessageForProvider),
      max_tokens: Math.min(
        params.maxTokens ?? params.max_tokens ?? DEFAULT_OUTPUT_TOKENS,
        MAX_OUTPUT_TOKENS,
      ),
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

  return {
    id: config.id,
    name: config.name,
    capabilities: {
      chat: true,
      tools: false,
      jsonObject: true,
      jsonSchema: true,
      vision: false,
    },
    isConfigured: () => Boolean(config.apiKey().trim()),
    invoke: async (params: AIRequest): Promise<InvokeResult> => {
      const apiKey = config.apiKey().trim();
      if (!apiKey) {
        throw new AIProviderError({
          provider: config.id,
          message: `${config.name}: chave não configurada`,
        });
      }

      const availableModels = models();
      const start = modelCursor % availableModels.length;
      modelCursor = (start + 1) % availableModels.length;
      const attempts = Math.min(config.maxModelsPerCall, availableModels.length);
      let lastError: AIProviderError | undefined;

      for (let attempt = 0; attempt < attempts; attempt++) {
        const model = availableModels[(start + attempt) % availableModels.length];
        for (const withStructuredOutput of [true, false]) {
          try {
            const response = await fetch(config.endpoint, {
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
                const parsed = JSON.parse(bodyText) as {
                  error?: { message?: string } | string;
                  message?: string;
                };
                message =
                  (typeof parsed.error === "object" ? parsed.error?.message : parsed.error) ||
                  parsed.message ||
                  bodyText;
              } catch {
                // Mantém o corpo bruto quando não é JSON.
              }

              if (
                response.status === 400 &&
                withStructuredOutput &&
                /response_format|schema|json_object/i.test(message)
              ) {
                continue;
              }

              throw new AIProviderError({
                provider: config.id,
                status: response.status,
                retryable: isRetryableStatus(response.status),
                retryAfterMs:
                  response.status === 429 ? retryAfterMsFrom(response.headers) : undefined,
                message: `${config.name} (${model}) falhou: ${response.status} ${message.slice(0, 400)}`,
              });
            }

            const result = (await response.json()) as InvokeResult;
            const content = result?.choices?.[0]?.message?.content;
            if (typeof content !== "string" || !content.trim()) {
              throw new AIProviderError({
                provider: config.id,
                retryable: true,
                message: `${config.name} (${model}) retornou conteúdo vazio`,
              });
            }
            console.log(`[AI/${config.name}] resposta recebida de ${model}`);
            return result;
          } catch (error) {
            if (error instanceof AIProviderError) {
              lastError = error;
              if (error.status === 401 || error.status === 403 || error.status === 429) {
                throw error;
              }
              break;
            }
            lastError = new AIProviderError({
              provider: config.id,
              retryable: true,
              message: `${config.name} (${model}) falhou: ${error instanceof Error ? error.message : String(error)}`,
              cause: error,
            });
            break;
          }
        }
      }

      throw (
        lastError ??
        new AIProviderError({
          provider: config.id,
          retryable: true,
          message: `${config.name} não conseguiu gerar uma resposta.`,
        })
      );
    },
  };
}

export const NVIDIA_FREE_MODELS = [
  "nvidia/nemotron-3.5-lightning-30b-a3b",
  "moonshotai/kimi-k3.1-pro",
];

export const nvidiaProvider = createOpenAICompatibleProvider({
  id: "nvidia",
  name: "NVIDIA NIM (free)",
  endpoint: "https://integrate.api.nvidia.com/v1/chat/completions",
  apiKey: () => ENV.nvidiaApiKey,
  configuredModels: () => ENV.nvidiaModels,
  defaultModels: NVIDIA_FREE_MODELS,
  maxModelsPerCall: 2,
});

export const SAMBANOVA_FREE_MODELS = ["gpt-oss-120b", "gemma-4-31B-it"];

export const sambanovaProvider = createOpenAICompatibleProvider({
  id: "sambanova",
  name: "SambaNova (free)",
  endpoint: "https://api.sambanova.ai/v1/chat/completions",
  apiKey: () => ENV.sambanovaApiKey,
  configuredModels: () => ENV.sambanovaModels,
  defaultModels: SAMBANOVA_FREE_MODELS,
  maxModelsPerCall: 1,
});

export const COHERE_FREE_MODELS = ["command-a-plus-05-2026"];

export const cohereProvider = createOpenAICompatibleProvider({
  id: "cohere",
  name: "Cohere (trial)",
  endpoint: "https://api.cohere.ai/compatibility/v1/chat/completions",
  apiKey: () => ENV.cohereApiKey,
  configuredModels: () => ENV.cohereModels,
  defaultModels: COHERE_FREE_MODELS,
  maxModelsPerCall: 1,
});
