import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { ENV } from "../../_core/env";
import { cloudflareProvider } from "./cloudflare";

describe("Cloudflare Workers AI Provider (free tier)", () => {
  const originalAccount = ENV.cloudflareAccountId;
  const originalToken = ENV.cloudflareApiToken;
  const originalModel = ENV.cloudflareModel;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    ENV.cloudflareAccountId = "abc123";
    ENV.cloudflareApiToken = "cf_test_token";
    ENV.cloudflareModel = "";
  });

  afterEach(() => {
    ENV.cloudflareAccountId = originalAccount;
    ENV.cloudflareApiToken = originalToken;
    ENV.cloudflareModel = originalModel;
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

  it("só fica configurado com account id e token", () => {
    expect(cloudflareProvider.isConfigured({ messages: [] })).toBe(true);
    ENV.cloudflareApiToken = "";
    expect(cloudflareProvider.isConfigured({ messages: [] })).toBe(false);
  });

  it("chama o endpoint da conta com o modelo gratuito padrão", async () => {
    let capturedUrl = "";
    let capturedOptions: any;
    globalThis.fetch = vi.fn().mockImplementation(async (url: string, options: any) => {
      capturedUrl = url;
      capturedOptions = options;
      return response({
        success: true,
        result: { response: "Excelência, a defesa se manifesta." },
      });
    });

    const result = await cloudflareProvider.invoke({
      messages: [{ role: "user", content: "Fale como defesa" }],
      maxTokens: 300,
    });

    expect(capturedUrl).toBe(
      "https://api.cloudflare.com/client/v4/accounts/abc123/ai/run/@cf/openai/gpt-oss-20b",
    );
    expect(capturedOptions.headers.authorization).toBe("Bearer cf_test_token");
    expect(JSON.parse(capturedOptions.body).max_tokens).toBe(300);
    expect(result.choices[0].message.content).toBe("Excelência, a defesa se manifesta.");
  });

  it("reforça a instrução de JSON quando structured output é pedido", async () => {
    let payload: any;
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string, options: any) => {
      payload = JSON.parse(options.body);
      return response({ success: true, result: { response: '{"ok":true}' } });
    });

    await cloudflareProvider.invoke({
      messages: [{ role: "system", content: "Você é o diretor." }, { role: "user", content: "Decida" }],
      responseFormat: { type: "json_object" },
    });

    expect(payload.messages[0].content).toContain("Responda estritamente com um objeto JSON válido");
  });

  it("aceita resultado em texto simples", async () => {
    globalThis.fetch = vi.fn().mockImplementation(async () =>
      response({ success: true, result: "Fala em texto simples." }),
    );
    const result = await cloudflareProvider.invoke({
      messages: [{ role: "user", content: "Fale" }],
    });
    expect(result.choices[0].message.content).toBe("Fala em texto simples.");
  });

  it("propaga erro 429 com retryAfterMs para o roteador aplicar cooldown", async () => {
    globalThis.fetch = vi.fn().mockImplementation(async () =>
      response(
        { success: false, errors: [{ message: "Daily neuron limit reached" }] },
        { ok: false, status: 429, headers: { "retry-after": "120" } },
      ),
    );

    await expect(
      cloudflareProvider.invoke({ messages: [{ role: "user", content: "Fale" }] }),
    ).rejects.toMatchObject({
      provider: "cloudflare",
      status: 429,
      retryable: true,
      retryAfterMs: 120000,
    });
  });

  it("falha sem credenciais", async () => {
    ENV.cloudflareAccountId = "";
    await expect(
      cloudflareProvider.invoke({ messages: [{ role: "user", content: "Fale" }] }),
    ).rejects.toThrow("CLOUDFLARE_ACCOUNT_ID");
  });
});
