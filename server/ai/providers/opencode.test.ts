import { beforeEach, describe, expect, it, vi } from "vitest";

const BASE_URL = "http://opencode.test";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function modelResponse(providerIDs?: string[]) {
  const all = [
      {
        id: "google/gemma-4-31b-it",
        providerID: "nvidia",
        modelID: "google/gemma-4-31b-it",
        name: "Gemma 4 31B",
        type: "chat",
        enabled: true,
        cost: [{ input: 0, output: 0 }],
      },
      {
        id: "poolside/laguna-xs-2.1",
        providerID: "nvidia",
        modelID: "poolside/laguna-xs-2.1",
        name: "Laguna XS 2.1",
        type: "chat",
        enabled: true,
        cost: [{ input: 0, output: 0 }],
      },
      {
        id: "tidepool-alpha-free",
        providerID: "opencode",
        modelID: "tidepool-alpha-free",
        name: "Tidepool Alpha",
        type: "chat",
        enabled: true,
        cost: [{ input: 0, output: 0 }],
      },
      {
        id: "hy4-flash-free",
        providerID: "opencode",
        modelID: "hy4-flash-free",
        name: "HY4 Flash",
        type: "chat",
        enabled: true,
        cost: [{ input: 0, output: 0 }],
      },
      {
        id: "nemotron-3.5-lightning-free",
        providerID: "opencode",
        modelID: "nemotron-3.5-lightning-free",
        name: "Nemotron Free",
        type: "chat",
        enabled: true,
        cost: [{ input: 0, output: 0 }],
      },
      {
        id: "iceman-free",
        providerID: "opencode",
        modelID: "iceman-free",
        name: "Iceman",
        type: "chat",
        enabled: true,
        cost: [{ input: 0, output: 0 }],
      },
      {
        id: "paid-model",
        providerID: "openai",
        modelID: "paid-model",
        name: "Paid",
        type: "chat",
        enabled: true,
        cost: [{ input: 1, output: 2 }],
      },
      {
        id: "openai/gpt-oss-120b",
        providerID: "groq",
        modelID: "openai/gpt-oss-120b",
        name: "GPT OSS 120B",
        type: "chat",
        enabled: true,
        cost: [{ input: 0.5, output: 0.8 }],
      },
  ];
  return json({
    data: providerIDs ? all.filter(m => providerIDs.includes(m.providerID)) : all,
  });
}

type FetchCall = { url: string; init?: RequestInit };

async function loadProvider(
  fetchImpl: (call: FetchCall) => Promise<Response>,
  options: { model?: string; extraModels?: string } = {},
) {
  vi.resetModules();
  vi.stubEnv("OPENCODE_BASE_URL", BASE_URL);
  vi.stubEnv("OPENCODE_SERVER_PASSWORD", "senha-de-teste");
  vi.stubEnv("OPENCODE_ENABLED", "true");
  vi.stubEnv("OPENCODE_AGENT", "tribunal-speaker");
  vi.stubEnv("OPENCODE_MODEL", options.model ?? "");
  vi.stubEnv("OPENCODE_EXTRA_MODELS", options.extraModels ?? "");
  vi.stubEnv("OPENCODE_PROJECT_DIR", "C:/projeto");

  const calls: FetchCall[] = [];
  const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), init };
    calls.push(call);
    return fetchImpl(call);
  });
  vi.stubGlobal("fetch", mockFetch);

  const module = await import("./opencode");
  return { provider: module.openCodeProvider, calls, mockFetch };
}

function defaultFetch(
  text = "Fala do personagem",
  options: { failFirstSession?: boolean; modelProviders?: string[] } = {},
) {
  let sessionCreates = 0;
  return async ({ url, init }: FetchCall): Promise<Response> => {
    const method = init?.method ?? "GET";

    if (url.endsWith("/api/info")) return json({ version: "2.3.2", pid: 1 });
    if (url.endsWith("/api/model")) return modelResponse(options.modelProviders);

    if (url.endsWith("/api/session") && method === "POST") {
      sessionCreates += 1;
      if (options.failFirstSession && sessionCreates === 1) {
        return json({ _tag: "UnknownError", message: "temporarily unavailable" }, 503);
      }
      return json({ data: { id: "ses_teste" } });
    }

    if (url.includes("/api/session/ses_teste/prompt")) return json({ data: {} });
    if (url.includes("/api/experimental/session/ses_teste/wait")) return new Response(null, { status: 204 });
    if (url.includes("/api/session/ses_teste/message")) {
      return json({
        data: [
          { type: "user", content: [{ type: "text", text: "prompt" }] },
          { type: "assistant", content: [{ type: "text", text }] },
        ],
      });
    }
    if (url.endsWith("/api/session/ses_teste") && method === "DELETE") {
      return new Response(null, { status: 204 });
    }

    throw new Error(`Rota não mockada: ${method} ${url}`);
  };
}

describe("OpenCode provider", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("detecta o serviço local pelo /api/info", async () => {
    const { provider } = await loadProvider(defaultFetch());
    await expect(provider.isConfigured({ messages: [] })).resolves.toBe(true);
  });

  it("marca como não configurado quando o serviço está indisponível", async () => {
    const { provider } = await loadProvider(async () => {
      throw new Error("ECONNREFUSED");
    });
    await expect(provider.isConfigured({ messages: [] })).resolves.toBe(false);
  });

  it("não desconfigura o serviço quando um modelo devolve texto vazio", async () => {
    const { provider } = await loadProvider(defaultFetch(""));

    await expect(
      provider.invoke({ messages: [{ role: "user", content: "Olá" }] }),
    ).rejects.toMatchObject({ provider: "opencode" });

    await expect(provider.isConfigured({ messages: [] })).resolves.toBe(true);
  });

  it("gera a fala usando o agente dedicado e o modelo gratuito", async () => {
    const { provider, calls } = await loadProvider(defaultFetch("Excelência, votos pela procedência."));

    const result = await provider.invoke({
      messages: [
        { role: "system", content: "Você é um ministro do STF." },
        { role: "user", content: "Profira seu voto." },
      ],
    });

    expect(result.model).toBe("nvidia/google/gemma-4-31b-it");
    expect(result.choices[0].message.content).toBe("Excelência, votos pela procedência.");

    const createCall = calls.find(c => c.url.endsWith("/api/session") && c.init?.method === "POST");
    expect(createCall).toBeDefined();
    const body = JSON.parse(String(createCall?.init?.body));
    expect(body.agent).toBe("tribunal-speaker");
    expect(body.model).toEqual({ providerID: "nvidia", id: "google/gemma-4-31b-it" });
    expect(body.location).toEqual({ directory: "C:/projeto" });

    const auth = (createCall?.init?.headers as Record<string, string>)?.Authorization;
    expect(auth?.startsWith("Basic ")).toBe(true);

    const promptCall = calls.find(c => c.url.includes("/prompt"));
    const promptBody = JSON.parse(String(promptCall?.init?.body));
    expect(promptBody.text).toContain("[SYSTEM]");
    expect(promptBody.text).toContain("[USER]");
    expect(promptBody.resume).toBe(true);
  });

  it("gira para o próximo modelo quando o primeiro falha", async () => {
    const { provider, calls } = await loadProvider(defaultFetch("Resposta do segundo modelo", { failFirstSession: true }));

    const result = await provider.invoke({ messages: [{ role: "user", content: "Olá" }] });

    const createCalls = calls.filter(c => c.url.endsWith("/api/session") && c.init?.method === "POST");
    expect(createCalls).toHaveLength(2);
    const bodies = createCalls.map(c => JSON.parse(String(c.init?.body)));
    expect(bodies[0].model.id).not.toBe(bodies[1].model.id);
    expect(result.choices[0].message.content).toBe("Resposta do segundo modelo");
  });

  it("intercala Nvidia e opencode na rotação", async () => {
    const base = defaultFetch();
    let attempts = 0;
    const { provider, calls } = await loadProvider(async call => {
      if (call.url.endsWith("/api/session") && call.init?.method === "POST") {
        attempts += 1;
        if (attempts <= 4) {
          return json({ _tag: "UnknownError", message: "indisponível" }, 503);
        }
      }
      return base(call);
    });

    const result = await provider.invoke({ messages: [{ role: "user", content: "Olá" }] });

    const bodies = calls
      .filter(c => c.url.endsWith("/api/session") && c.init?.method === "POST")
      .map(c => JSON.parse(String(c.init?.body)));
    expect(bodies.length).toBeGreaterThanOrEqual(5);

    const attemptedProviders = bodies.slice(0, 5).map(body => body.model.providerID);
    expect(attemptedProviders).toContain("nvidia");
    expect(attemptedProviders).toContain("opencode");
    expect(result.choices[0].message.content).toBe("Fala do personagem");
  });

  it("inclui modelos pagos liberados explicitamente na rotação", async () => {
    const { provider, calls } = await loadProvider(defaultFetch(), {
      model: "groq/openai/gpt-oss-120b",
      extraModels: "groq/openai/gpt-oss-120b",
    });

    await provider.invoke({ messages: [{ role: "user", content: "Olá" }] });

    const bodies = calls
      .filter(c => c.url.endsWith("/api/session") && c.init?.method === "POST")
      .map(c => JSON.parse(String(c.init?.body)));
    expect(bodies.some(b => b.model.providerID === "groq")).toBe(true);
  });

  it("extrai JSON de blocos Markdown quando a saída estruturada é pedida", async () => {
    const { provider } = await loadProvider(defaultFetch('```json\n{"acao":"fala"}\n```'));

    const result = await provider.invoke({
      messages: [{ role: "user", content: "Decida" }],
      responseFormat: { type: "json_object" },
    });

    expect(JSON.parse(String(result.choices[0].message.content))).toEqual({ acao: "fala" });
  });

  it("rejeita fala com caracteres de outro alfabeto e gira o modelo", async () => {
    const base = defaultFetch();
    let currentModel = "";
    const { provider, calls } = await loadProvider(async call => {
      if (call.url.endsWith("/api/session") && call.init?.method === "POST") {
        currentModel = JSON.parse(String(call.init.body)).model.id;
      }
      if (
        call.url.includes("/api/session/ses_teste/message") &&
        currentModel === "google/gemma-4-31b-it"
      ) {
        return json({
          data: [
            {
              type: "assistant",
              content: [{ type: "text", text: "aborto城里 não voluntário" }],
            },
          ],
        });
      }
      return base(call);
    });

    const result = await provider.invoke({
      messages: [{ role: "user", content: "Profira seu voto." }],
    });

    const createCalls = calls.filter(
      c => c.url.endsWith("/api/session") && c.init?.method === "POST",
    );
    expect(createCalls).toHaveLength(2);
    const bodies = createCalls.map(c => JSON.parse(String(c.init?.body)));
    expect(bodies[0].model.id).toBe("google/gemma-4-31b-it");
    expect(bodies[1].model.id).not.toBe("google/gemma-4-31b-it");
    expect(result.choices[0].message.content).toBe("Fala do personagem");
  });

  function freeLimitMessage() {
    return json({
      data: [
        {
          type: "assistant",
          content: [],
          finish: "error",
          error: {
            type: "provider.free-limit",
            message: "Free usage limit reached.",
            status: 429,
            retryAfterMs: 60000,
          },
        },
      ],
    });
  }

  it("pula o pool esgotado e tenta providers conectados com key", async () => {
    const base = defaultFetch();
    let currentProvider = "";
    const { provider, calls } = await loadProvider(async call => {
      if (call.url.endsWith("/api/session") && call.init?.method === "POST") {
        currentProvider = JSON.parse(String(call.init.body)).model.providerID;
      }
      if (
        currentProvider === "opencode" &&
        call.url.includes("/api/session/ses_teste/message")
      ) {
        return freeLimitMessage();
      }
      return base(call);
    }, { model: "opencode/tidepool-alpha-free" });

    const result = await provider.invoke({ messages: [{ role: "user", content: "Olá" }] });
    expect(result.choices[0].message.content).toBe("Fala do personagem");

    const bodies = calls
      .filter(c => c.url.endsWith("/api/session") && c.init?.method === "POST")
      .map(c => JSON.parse(String(c.init?.body)));
    expect(bodies.map(b => b.model.providerID)).toContain("opencode");
    expect(bodies.map(b => b.model.providerID)).toContain("nvidia");
    expect(result.model).not.toMatch(/^opencode\//);
  });

  it("devolve erro não-retryable se só restam modelos do pool esgotado", async () => {
    const base = defaultFetch("Fala do personagem", { modelProviders: ["opencode"] });
    const { provider, calls } = await loadProvider(async call => {
      if (call.url.includes("/api/session/ses_teste/message")) {
        return freeLimitMessage();
      }
      return base(call);
    });

    await expect(
      provider.invoke({ messages: [{ role: "user", content: "Olá" }] }),
    ).rejects.toMatchObject({ provider: "opencode", retryable: false });

    const createCalls = calls.filter(
      c => c.url.endsWith("/api/session") && c.init?.method === "POST",
    );
    expect(createCalls).toHaveLength(1);
  });
});
