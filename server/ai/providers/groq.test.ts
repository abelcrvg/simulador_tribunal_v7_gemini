import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { ENV } from "../../_core/env";
import { AIProviderError } from "../errors";
import { clearProviderCooldowns } from "../cooldown";
import { GROQ_FREE_MODELS, groqProvider } from "./groq";

describe("Groq Provider (free tier)", () => {
  const originalKey = ENV.groqApiKey;
  const originalModels = ENV.groqModels;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearProviderCooldowns();
    ENV.groqApiKey = "gsk_test_key";
    ENV.groqModels = "";
  });

  afterEach(() => {
    ENV.groqApiKey = originalKey;
    ENV.groqModels = originalModels;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  function response(body: unknown, init: { ok?: boolean; status?: number; headers?: Record<string, string> } = {}) {
    return {
      ok: init.ok ?? true,
      status: init.status ?? 200,
      headers: {
        get: (name: string) => init.headers?.[name.toLowerCase()] ?? null,
      },
      text: async () => JSON.stringify(body),
      json: async () => body,
    } as unknown as Response;
  }

  const okBody = {
    id: "groq-1",
    choices: [{ index: 0, message: { role: "assistant", content: "Manifestação da defesa." }, finish_reason: "stop" }],
  };

  it("usa a chave do app e os modelos gratuitos recomendados", () => {
    expect(groqProvider.id).toBe("groq");
    expect(groqProvider.isConfigured({ messages: [] })).toBe(true);
    expect(GROQ_FREE_MODELS).toContain("qwen/qwen3.8-27b");
    ENV.groqApiKey = "";
    expect(groqProvider.isConfigured({ messages: [] })).toBe(false);
  });

  it("chama o endpoint OpenAI-compatible com headers, schema e max_tokens", async () => {
    let capturedUrl = "";
    let capturedOptions: any;
    globalThis.fetch = vi.fn().mockImplementation(async (url: string, options: any) => {
      capturedUrl = url;
      capturedOptions = options;
      return response(okBody);
    });

    const result = await groqProvider.invoke({
      messages: [{ role: "user", content: "Fale como promotor" }],
      maxTokens: 512,
      responseFormat: { type: "json_object" },
    });

    expect(capturedUrl).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(capturedOptions.headers.authorization).toBe("Bearer gsk_test_key");
    const payload = JSON.parse(capturedOptions.body);
    expect(GROQ_FREE_MODELS).toContain(payload.model);
    expect(payload.max_tokens).toBe(512);
    expect(payload.response_format).toBeDefined();
    expect(result.choices[0].message.content).toBe("Manifestação da defesa.");
  });

  it("gira entre modelos gratuitos em chamadas sucessivas", async () => {
    const models: string[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string, options: any) => {
      models.push(JSON.parse(options.body).model);
      return response(okBody);
    });

    await groqProvider.invoke({ messages: [{ role: "user", content: "1" }] });
    await groqProvider.invoke({ messages: [{ role: "user", content: "2" }] });

    expect(models).toHaveLength(2);
    expect(models[0]).not.toBe(models[1]);
    expect(models.every(model => GROQ_FREE_MODELS.includes(model))).toBe(true);
  });

  it("retenta sem response_format quando o modelo não aceita json_schema", async () => {
    let call = 0;
    const payloads: any[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string, options: any) => {
      payloads.push(JSON.parse(options.body));
      call++;
      if (call === 1) {
        return response(
          { error: { message: "Invalid value: 'json_schema' is not supported" } },
          { ok: false, status: 400 },
        );
      }
      return response(okBody);
    });

    const result = await groqProvider.invoke({
      messages: [{ role: "user", content: "Fale" }],
      responseFormat: { type: "json_object" },
    });

    expect(call).toBe(2);
    expect(payloads[0].response_format).toBeDefined();
    expect(payloads[1].response_format).toBeUndefined();
    expect(result.choices[0].message.content).toBe("Manifestação da defesa.");
  });

  it("expõe retryAfterMs e marca 429 como retryable", async () => {
    globalThis.fetch = vi.fn().mockImplementation(async () =>
      response(
        { error: { message: "Rate limited" } },
        { ok: false, status: 429, headers: { "retry-after": "42" } },
      ),
    );

    await expect(
      groqProvider.invoke({ messages: [{ role: "user", content: "Fale" }] }),
    ).rejects.toMatchObject({
      provider: "groq",
      status: 429,
      retryable: true,
      retryAfterMs: 42000,
    } satisfies Partial<AIProviderError>);
  });

  it("falha quando nenhuma chave está configurada", async () => {
    ENV.groqApiKey = "";
    await expect(
      groqProvider.invoke({ messages: [{ role: "user", content: "Fale" }] }),
    ).rejects.toThrow("GROQ_API_KEY is not configured");
  });

  it("429 pausa só o modelo no limite e usa os outros", async () => {
    const used: string[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string, init: any) => {
      used.push(JSON.parse(init.body).model);
      return used.length === 1
        ? response({ error: { message: "Rate limit reached" } }, { ok: false, status: 429, headers: { "retry-after": "60" } })
        : response({ id: "x", choices: [{ index: 0, message: { role: "assistant", content: "ok" } }] });
    });

    for (let i = 0; i < 4; i++) await groqProvider.invoke({ messages: [{ role: "user", content: "Olá" }] });
    expect(used.filter(model => model === used[0])).toHaveLength(1);
  });

  it("pedido grande demais não pausa a Groq nem o modelo", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      response(
        { error: { message: "Request too large for model: Limit 1000, Requested 1567" } },
        { ok: false, status: 429, headers: { "retry-after": "858" } },
      ),
    );
    globalThis.fetch = fetchMock;
    const call = () => groqProvider.invoke({ messages: [{ role: "user", content: "Olá" }] });

    await expect(call()).rejects.toMatchObject({ status: 413 });
    await expect(call()).rejects.toMatchObject({ status: 413 });
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});
