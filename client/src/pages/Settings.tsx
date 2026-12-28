import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { APP_TITLE } from "@/const";
import { trpc } from "@/lib/trpc";
import { AlertCircle, Loader2, Scale } from "lucide-react";
import { useEffect } from "react";
import { useLocation } from "wouter";

const AI_INFO: Record<string, { needs: string; url?: string; where?: string }> = {
  groq: { needs: "GROQ_API_KEY", url: "https://console.groq.com/keys", where: "console.groq.com" },
  gemini: { needs: "GEMINI_API_KEY", url: "https://aistudio.google.com/apikey", where: "aistudio.google.com" },
  nvidia: { needs: "NVIDIA_API_KEY", url: "https://build.nvidia.com", where: "build.nvidia.com" },
  cloudflare: { needs: "CLOUDFLARE_ACCOUNT_ID e CLOUDFLARE_API_TOKEN", url: "https://dash.cloudflare.com", where: "dash.cloudflare.com" },
  openrouter: { needs: "OPENROUTER_API_KEY", url: "https://openrouter.ai/keys", where: "openrouter.ai" },
  sambanova: { needs: "SAMBANOVA_API_KEY (pode exigir cartão; dispensável)", url: "https://cloud.sambanova.ai", where: "cloud.sambanova.ai" },
  cohere: { needs: "COHERE_API_KEY", url: "https://dashboard.cohere.com/api-keys", where: "dashboard.cohere.com" },
  opencode: { needs: "Sem key: basta o OpenCode aberto neste aparelho" },
  ollama: { needs: "Sem key no próprio aparelho; OLLAMA_API_KEY para a nuvem", url: "https://ollama.com/settings/keys", where: "ollama.com" },
};

export default function Settings() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const [, navigate] = useLocation();
  const aiStatus = trpc.settings.getAIStatus.useQuery(undefined, { enabled: isAuthenticated });

  useEffect(() => {
    if (!authLoading && !isAuthenticated) navigate("/");
  }, [authLoading, isAuthenticated, navigate]);

  const ready = aiStatus.data?.filter(ai => ai.configured).length ?? 0;

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card">
        <div className="container mx-auto px-4 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Scale className="h-6 w-6 text-primary shrink-0" />
            <h1 className="text-lg font-bold truncate">{APP_TITLE}</h1>
          </div>
          <Button variant="outline" onClick={() => navigate("/")}>Voltar</Button>
        </div>
      </header>

      <main className="container mx-auto px-4 py-6 max-w-3xl space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Inteligências artificiais</CardTitle>
            <CardDescription>
              Quando uma IA falha ou fica sem cota, o tribunal passa para a próxima da lista.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {aiStatus.isLoading && <Loader2 className="h-5 w-5 animate-spin" />}
            {aiStatus.error && <p className="text-sm text-destructive">{aiStatus.error.message}</p>}
            {aiStatus.data && ready === 0 && (
              <div role="alert" className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
                <AlertCircle className="h-5 w-5 shrink-0 text-destructive" />
                Nenhuma IA está pronta. O tribunal abre, mas não gera casos nem falas.
              </div>
            )}
            {aiStatus.data?.map((ai, index) => {
              const info = AI_INFO[ai.id];
              return (
                <div key={ai.id} className="flex items-start justify-between gap-3 border-b pb-3 last:border-0">
                  <div className="min-w-0">
                    <p className="font-medium">{index + 1}. {ai.name}</p>
                    {info && <p className="text-xs text-muted-foreground break-words">{info.needs}</p>}
                    {info?.url && !ai.configured && (
                      <a href={info.url} target="_blank" rel="noopener noreferrer" className="text-xs underline">
                        Criar key em {info.where}
                      </a>
                    )}
                  </div>
                  <Badge variant={ai.configured && !ai.cooldownSeconds ? "default" : "outline"} className="shrink-0">
                    {!ai.configured ? "Não configurada" : ai.cooldownSeconds ? `Pausada ${ai.cooldownSeconds}s` : "Configurada"}
                  </Badge>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Como colocar as keys</CardTitle>
            <CardDescription>Elas ficam só no arquivo .env deste aparelho.</CardDescription>
          </CardHeader>
          <CardContent className="text-sm space-y-2">
            <p>1. No Termux, pare o tribunal com Ctrl+C.</p>
            <p>2. Rode <code className="bg-muted px-1 rounded">bash chaves.sh</code> e cole cada key. Enter pula.</p>
            <p>3. Rode <code className="bg-muted px-1 rounded">bash iniciar.sh</code> de novo.</p>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
