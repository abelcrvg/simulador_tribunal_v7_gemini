import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../_core/env";
import { clearProviderCooldowns } from "./cooldown";
import { getAIProviders, invokeWithAIRouter } from "./router";

describe("Roteador com provedores gratuitos independentes", () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...ENV };

  beforeEach(() => {
    clearProviderCooldowns();
    Object.assign(ENV, originalEnv);
    ENV.groqApiKey = "gsk_test";
    ENV.groqModels = "";
    ENV.geminiApiKey = "";
    ENV.cloudflareAccountId = "";
    ENV.cloudflareApiToken = "";
    ENV.openRouterApiKey = "sk-or-test";
    ENV.opencodeEnabled = "false";
    ENV.ollamaApiKey = "";
    ENV.forgeApiKey = "";
    ENV.aiProvider = "auto";
    process.env.AI_PROVIDER = "auto";
    delete process.env.OPENAI_API_KEY;
  });

  function ok(provider: string) {
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({}),
      json: async () => ({
        id: `${provider}-1`,
        choices: [{ index: 0, message: { role: "assistant", content: `Resposta via ${provider}` }, finish_reason: "stop" }],
      }),
    } as unknown as Response;
  }

  it("expõe provedores gratuitos na ordem de fallback", () => {
    const ids = getAIProviders().map(provider => provider.id);
    expect(ids.slice(0, 7)).toEqual([
      "groq",
      "gemini",
      "nvidia",
      "cloudflare",
      "openrouter",
      "sambanova",
      "cohere",
    ]);
  });

  it("usa Groq primeiro quando a chave está configurada", async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      urls.push(String(url));
      return ok("groq");
    });

    const result = await invokeWithAIRouter({ messages: [{ role: "user", content: "Olá" }] });
    expect(result.choices[0].message.content).toBe("Resposta via groq");
    expect(urls[0]).toContain("api.groq.com");
  });

  it("faz fallback para OpenRouter e não insiste no Groq em cooldown", async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      urls.push(String(url));
      if (String(url).includes("api.groq.com")) {
        return {
          ok: false,
          status: 429,
          headers: { get: (name: string) => (name.toLowerCase() === "retry-after" ? "600" : null) },
          text: async () => JSON.stringify({ error: { message: "Rate limited" } }),
        } as unknown as Response;
      }
      return ok("openrouter");
    });

    const first = await invokeWithAIRouter({ messages: [{ role: "user", content: "1" }] });
    expect(first.choices[0].message.content).toBe("Resposta via openrouter");

    urls.length = 0;
    const second = await invokeWithAIRouter({ messages: [{ role: "user", content: "2" }] });
    expect(second.choices[0].message.content).toBe("Resposta via openrouter");
    expect(urls.some(url => url.includes("api.groq.com"))).toBe(false);
  });

  it("respeita AI_PROVIDER explícito colocando o escolhido na frente", async () => {
    process.env.AI_PROVIDER = "openrouter";
    const urls: string[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      urls.push(String(url));
      return ok(url.includes("groq") ? "groq" : "openrouter");
    });

    await invokeWithAIRouter({ messages: [{ role: "user", content: "Olá" }] });
    expect(urls[0]).toContain("openrouter.ai");
  });

  it("trata resposta vazia como falha e usa o próximo provedor", async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      urls.push(String(url));
      if (String(url).includes("api.groq.com")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ({
            id: "groq-empty",
            choices: [{ index: 0, message: { role: "assistant", content: "" }, finish_reason: "stop" }],
          }),
          text: async () => "",
        } as unknown as Response;
      }
      return ok("openrouter");
    });

    const result = await invokeWithAIRouter({ messages: [{ role: "user", content: "Olá" }] });
    expect(result.choices[0].message.content).toBe("Resposta via openrouter");
    expect(urls.some(url => url.includes("openrouter.ai"))).toBe(true);
  });

  afterEach(() => {
    clearProviderCooldowns();
    Object.assign(ENV, originalEnv);
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });
});
