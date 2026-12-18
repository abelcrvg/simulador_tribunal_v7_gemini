import "dotenv/config";

export const ENV = {
  openRouterApiKey: process.env.OPENROUTER_API_KEY ?? "",
  openRouterModel: process.env.OPENROUTER_MODEL ?? "nvidia/nemotron-3.5-lightning:free",
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL ?? "https://ollama.com",
  ollamaApiKey: process.env.OLLAMA_API_KEY ?? "",
  ollamaModel: process.env.OLLAMA_MODEL ?? "gemma4:31b-cloud",
  appId: process.env.VITE_APP_ID ?? "",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  // Geração de imagens é opcional e desligada por padrão: consome créditos do
  // Forge e atualmente não é utilizável. Ative com IMAGE_GENERATION_ENABLED=true.
  imageGenerationEnabled: process.env.IMAGE_GENERATION_ENABLED === "true",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
  aiProvider: process.env.AI_PROVIDER ?? "auto",
  // Provedores gratuitos independentes (chave lida pelo próprio app, não pelo
  // serviço do OpenCode). Entram na frente da cadeia quando configurados.
  groqApiKey: process.env.GROQ_API_KEY ?? "",
  groqModels: process.env.GROQ_MODELS ?? "",
  cloudflareAccountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
  cloudflareApiToken: process.env.CLOUDFLARE_API_TOKEN ?? "",
  cloudflareModel: process.env.CLOUDFLARE_MODEL ?? "",
  // Chaves novas lidas somente do .env local/servidor. Nunca commitar valores.
  nvidiaApiKey: process.env.NVIDIA_API_KEY ?? "",
  nvidiaModels: process.env.NVIDIA_MODELS ?? "",
  sambanovaApiKey: process.env.SAMBANOVA_API_KEY ?? "",
  sambanovaModels: process.env.SAMBANOVA_MODELS ?? "",
  cohereApiKey: process.env.COHERE_API_KEY ?? "",
  cohereModels: process.env.COHERE_MODELS ?? "",
  // OpenCode é o provedor principal. Por padrão reutilizamos o background
  // service (~/.local/state/opencode/service.json), sem precisar de chave.
  opencodeEnabled: process.env.OPENCODE_ENABLED ?? "true",
  opencodeBaseUrl: process.env.OPENCODE_BASE_URL ?? "",
  opencodePassword: process.env.OPENCODE_SERVER_PASSWORD ?? "",
  opencodeAgent: process.env.OPENCODE_AGENT ?? "tribunal-speaker",
  opencodeModel: process.env.OPENCODE_MODEL ?? "",
  // Modelos adicionais (provider/model) que devem entrar na rotação mesmo com
  // custo > 0 no catálogo — útil para free tiers de providers conectados por key.
  opencodeExtraModels: process.env.OPENCODE_EXTRA_MODELS ?? "",
  opencodeProjectDir: process.env.OPENCODE_PROJECT_DIR ?? "",
  trialSecondaryConcurrency: Number(process.env.TRIAL_SECONDARY_CONCURRENCY ?? "1"),
  localAuth: process.env.LOCAL_AUTH === "true",
  openAIModel: process.env.OPENAI_MODEL ?? "gpt-4o",
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  geminiModel: process.env.GEMINI_MODEL ?? "",
  manusModel: process.env.MANUS_MODEL ?? "gemini-2.5-flash",
};
