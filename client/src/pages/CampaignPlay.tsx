import { useState } from "react";
import { useParams, useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { Loader2, BookOpen } from "lucide-react";
import { toast } from "sonner";
import { getLoginUrl } from "@/const";

export default function CampaignPlay() {
  const { campaignId, caseNumber } = useParams<{ campaignId: string; caseNumber: string }>();
  const { isAuthenticated, loading: authLoading } = useAuth();
  const [, setLocation] = useLocation();

  const campaignIdNum = parseInt(campaignId || "0");
  const caseNum = parseInt(caseNumber || "1");

  const { data: campaign, isLoading: campaignLoading } = trpc.campaign.getById.useQuery(
    { id: campaignIdNum },
    { enabled: campaignIdNum > 0 }
  );

  const { data: progress, refetch: refetchProgress } = trpc.campaign.getProgress.useQuery(
    { campaignId: campaignIdNum },
    { enabled: isAuthenticated && campaignIdNum > 0 }
  );

  const [caseError, setCaseError] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<"juiz" | "promotor" | "advogado_defesa">("juiz");

  const playCase = trpc.campaign.playCase.useMutation({
    onSuccess: data => setLocation(`/julgamento/${data.sessionId}`),
    onError: error => {
      setCaseError(error.message || "Não foi possível gerar o caso da campanha.");
      toast.error(`Erro ao gerar caso: ${error.message}`);
    },
  });

  const finishCase = trpc.campaign.finishCase.useMutation({
    onSuccess: async data => {
      await refetchProgress();
      if (data.completed) toast.success("Campanha concluída!");
      else setLocation(`/campanha/${campaignIdNum}/caso/${data.currentCase}`);
    },
    onError: error => toast.error(error.message),
  });

  if (authLoading || campaignLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-12 h-12 animate-spin text-primary" />
      </div>
    );
  }

  if (!isAuthenticated) {
    window.location.href = getLoginUrl();
    return null;
  }

  if (!campaign) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <p className="text-xl text-muted-foreground">Campanha não encontrada</p>
          <Button onClick={() => setLocation("/campanhas")} className="mt-4">
            Voltar para Campanhas
          </Button>
        </div>
      </div>
    );
  }

  const storyline = JSON.parse(campaign.storyline || "{}");
  const currentCaseData = storyline.cases?.[caseNum - 1];

  const caseState = progress?.currentCaseState;
  const campaignDone = progress?.status === "concluido";
  const isCurrent = progress?.currentCase === caseNum;

  const handleStartCase = () => {
    setCaseError(null);
    playCase.mutate({ campaignId: campaignIdNum, userRole });
  };

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="border-b bg-card">
        <div className="container mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BookOpen className="w-6 h-6 text-primary" />
            <h1 className="text-2xl font-bold">{campaign.title}</h1>
          </div>
          <Button variant="outline" onClick={() => setLocation("/campanhas")}>
            Voltar
          </Button>
        </div>
      </header>

      {/* Content */}
      <main className="container mx-auto px-4 py-8 max-w-4xl">
        <div className="space-y-6">
          {/* Progresso */}
          <div className="bg-card p-6 rounded-lg border">
            <h2 className="text-xl font-semibold mb-2">Progresso</h2>
            <p className="text-muted-foreground">
              Caso {caseNum} de {campaign.totalCases}
            </p>
            <div className="mt-4 w-full bg-muted rounded-full h-2">
              <div
                className="bg-primary h-2 rounded-full transition-all"
                style={{ width: `${(caseNum / campaign.totalCases) * 100}%` }}
              />
            </div>
          </div>

          {/* História */}
          <div className="bg-card p-6 rounded-lg border">
            <h2 className="text-xl font-semibold mb-4">História da Campanha</h2>
            <p className="text-muted-foreground mb-4">{storyline.mainStory}</p>
          </div>

          {/* Caso Atual */}
          {currentCaseData && (
            <div className="bg-card p-6 rounded-lg border">
              <h2 className="text-2xl font-bold mb-2">Caso {caseNum}: {currentCaseData.title}</h2>
              <p className="text-muted-foreground mb-4">{currentCaseData.description}</p>
              
              {currentCaseData.connection && (
                <div className="bg-muted p-4 rounded-lg mb-4">
                  <p className="text-sm font-semibold mb-1">Conexão com casos anteriores:</p>
                  <p className="text-sm text-muted-foreground">{currentCaseData.connection}</p>
                </div>
              )}

              {caseError && (
                <div
                  role="alert"
                  aria-live="polite"
                  className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive mb-4"
                >
                  <p className="font-semibold">Não foi possível iniciar este caso.</p>
                  <p className="mt-1 break-words">{caseError}</p>
                  <p className="mt-1 text-muted-foreground">
                    A campanha continua aqui. Tente novamente quando quiser.
                  </p>
                </div>
              )}

              {campaignDone ? (
                <p className="font-semibold text-center">🏆 Campanha concluída</p>
              ) : !isCurrent ? (
                <Button
                  className="w-full"
                  size="lg"
                  onClick={() => setLocation(progress ? `/campanha/${campaignIdNum}/caso/${progress.currentCase}` : "/campanhas")}
                >
                  {progress ? "Ir para o caso atual" : "Iniciar a campanha"}
                </Button>
              ) : caseState?.finished ? (
                <Button className="w-full" size="lg" onClick={() => finishCase.mutate({ campaignId: campaignIdNum })} disabled={finishCase.isPending}>
                  {caseNum >= campaign.totalCases ? "Concluir campanha" : "Registrar sentença e ir ao próximo caso"}
                </Button>
              ) : caseState?.sessionId != null ? (
                <Button className="w-full" size="lg" onClick={() => setLocation(`/julgamento/${caseState.sessionId}`)}>
                  Continuar julgamento
                </Button>
              ) : (
                <div className="space-y-3">
                  <label className="block text-sm font-semibold" htmlFor="campaign-role">Seu papel</label>
                  <select
                    id="campaign-role"
                    className="w-full p-3 border rounded bg-background"
                    value={userRole}
                    onChange={e => setUserRole(e.target.value as typeof userRole)}
                  >
                    <option value="juiz">Juiz</option>
                    <option value="promotor">Promotor</option>
                    <option value="advogado_defesa">Advogado de defesa</option>
                  </select>
                  <Button onClick={handleStartCase} disabled={playCase.isPending} className="w-full" size="lg">
                    {playCase.isPending ? (
                      <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Gerando caso...</>
                    ) : "Iniciar Julgamento"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
