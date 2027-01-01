import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Scale, Loader2, ArrowLeft } from "lucide-react";
import { APP_TITLE, getLoginUrl } from "@/const";
import { Link, useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { useDraftState } from "@/hooks/useDraftState";
import { sessionStorageSafe, writeDraft } from "@/lib/draft";
import { displayText, publicNarrative } from "@/lib/trial";
import { Streamdown } from "streamdown";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type Role = "juiz" | "advogado_defesa" | "promotor" | "testemunha" | "perito" | "jurado" | "reu" | "vitima" | "assistente_acusacao" | "defensor_publico" | "ministro";
type Step = "area" | "generating" | "role" | "creating";
type Difficulty = "facil" | "medio" | "dificil";

type NewSessionDraft = {
  step: Step;
  selectedArea: string;
  selectedDifficulty: Difficulty;
  selectedRole: Role;
  userName: string;
  generatedTrial: any;
  trialIdFromUrl: string | null;
};

const NEW_SESSION_DRAFT_KEY = "tribunal:new-session:draft:v1";

const roles: { value: Role; label: string; description: string }[] = [
  { value: "ministro", label: "🏛️ Ministro do STF", description: "Debata no Plenário da Suprema Corte: intervenha com apartes, peça vista e profira seu voto constitucional" },
  { value: "juiz", label: "Juiz", description: "Conduza a sessão e tome decisões imparciais" },
  { value: "advogado_defesa", label: "Advogado de Defesa", description: "Defenda o réu com argumentos sólidos" },
  { value: "defensor_publico", label: "Defensor Público", description: "Defenda o réu gratuitamente pelo Estado" },
  { value: "promotor", label: "Promotor", description: "Represente o Estado na acusação" },
  { value: "assistente_acusacao", label: "Assistente de Acusação", description: "Auxilie o promotor representando a vítima" },
  { value: "reu", label: "Réu", description: "Defenda-se das acusações apresentadas" },
  { value: "vitima", label: "Vítima", description: "Relate os fatos como vítima do caso" },
  { value: "testemunha", label: "Testemunha", description: "Forneça depoimentos sobre os fatos" },
  { value: "perito", label: "Perito", description: "Apresente análises técnicas especializadas" },
  { value: "jurado", label: "Jurado Popular", description: "Avalie as provas e participe da decisão" },
];

// No STF não há réu, júri nem inquirição de testemunhas: a tribuna é ocupada
// pelo PGR, pelo Advogado-Geral da União e pelos advogados das partes.
const stfRoles: { value: Role; label: string; description: string }[] = [
  { value: "ministro", label: "🏛️ Ministro Relator do STF (11ª cadeira)", description: "Você ocupa a 11ª cadeira do Plenário: apresenta o relatório, profira o voto condutor, faz apartes e participa da votação por maioria (6 votos)." },
  { value: "promotor", label: "Procurador-Geral da República (PGR)", description: "Sustente oralmente pelo Ministério Público Federal perante o Plenário." },
  { value: "advogado_defesa", label: "Advogado da Tribuna", description: "Sustente oralmente pela parte autora/requerente em uma ação constitucional." },
  { value: "assistente_acusacao", label: "Advogado-Geral da União (AGU)", description: "Defenda a norma ou ato administrativo impugnado perante o Supremo." },
];

const areas = [
  { value: "stf_constitucional", label: "🏛️ STF - Plenário Constitucional (Supremo Tribunal Federal)" },
  { value: "penal", label: "Direito Penal (Geral)" },
  { value: "homicidio", label: "Homicídio" },
  { value: "feminicidio", label: "Feminicídio" },
  { value: "latrocinio", label: "Latrocínio" },
  { value: "roubo", label: "Roubo" },
  { value: "furto", label: "Furto" },
  { value: "estupro", label: "Estupro" },
  { value: "sequestro", label: "Sequestro e Cárcere Privado" },
  { value: "extorsao", label: "Extorsão" },
  { value: "trafico_drogas", label: "Tráfico de Drogas" },
  { value: "corrupcao", label: "Corrupção" },
  { value: "estelionato", label: "Estelionato" },
  { value: "fraude", label: "Fraude" },
  { value: "apropriacao_indebita", label: "Apropriação Indébita" },
  { value: "difamacao", label: "Difamação" },
  { value: "caluna", label: "Calúnia" },
  { value: "injuria", label: "Injúria" },
  { value: "lesao_corporal", label: "Lesão Corporal" },
  { value: "criminal", label: "Direito Criminal (Geral)" },
  { value: "cdc", label: "Direito do Consumidor (CDC)" },
  { value: "trabalhista", label: "Direito Trabalhista" },
  { value: "civil", label: "Direito Civil" },
  { value: "veiculos_sinistros", label: "Veículos e Sinistros" },
  { value: "tributario", label: "Direito Tributário" },
  { value: "ambiental", label: "Direito Ambiental" },
  { value: "empresarial", label: "Direito Empresarial" },
  { value: "previdenciario", label: "Direito Previdenciário" },
  { value: "familia", label: "Direito de Família" },
  { value: "administrativo", label: "Direito Administrativo" },
];

export default function NewSession() {
  const { user, isAuthenticated, loading: authLoading } = useAuth();
  const [, navigate] = useLocation();

  // Verificar se há trialId na URL (vindo de caso personalizado)
  const urlParams = new URLSearchParams(window.location.search);
  const trialIdFromUrl = urlParams.get("trialId");

  // A tela de carreira sugere a dificuldade do nível atual.
  const suggested = urlParams.get("dificuldade");
  const difficultyFromUrl = ["facil", "medio", "dificil"].includes(suggested ?? "") ? (suggested as Difficulty) : null;

  const initialDraft: NewSessionDraft = {
    step: "area",
    selectedArea: "aleatorio",
    selectedDifficulty: difficultyFromUrl ?? "medio",
    selectedRole: "juiz",
    userName: "",
    generatedTrial: null,
    trialIdFromUrl,
  };

  const [draft, setDraft, clearDraft] = useDraftState<NewSessionDraft>(
    NEW_SESSION_DRAFT_KEY,
    initialDraft,
    {
      revive: current => {
        const sameSource = current.trialIdFromUrl === trialIdFromUrl;
        let generatedTrial = sameSource ? current.generatedTrial : null;
        let step = sameSource ? current.step : "area";

        // Um passo de carregamento não pode ser restaurado: a mutation não
        // sobrevive ao reload e o usuário ficaria preso num spinner.
        if (step === "generating" || step === "creating") {
          step = generatedTrial ? "role" : "area";
        }
        if (step === "role" && !generatedTrial) step = "area";

        return {
          ...current, trialIdFromUrl, generatedTrial, step,
          selectedDifficulty: difficultyFromUrl ?? current.selectedDifficulty,
        };
      },
    },
  );

  const { step, selectedArea, selectedDifficulty, selectedRole, generatedTrial, userName } = draft;

  // Referência atual para gravar o rascunho no mesmo tick da mutation: se a
  // renderização do caso falhar, o efeito do hook não chega a rodar.
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // Mantemos os nomes das funções para não espalhar setDraft pelo JSX.
  const setStep = (value: Step) => setDraft(prev => ({ ...prev, step: value }));
  const setSelectedArea = (value: string) => setDraft(prev => ({ ...prev, selectedArea: value }));
  const setSelectedDifficulty = (value: Difficulty) => setDraft(prev => ({ ...prev, selectedDifficulty: value }));
  const setSelectedRole = (value: Role) => setDraft(prev => ({ ...prev, selectedRole: value }));
  const setUserName = (value: string) => setDraft(prev => ({ ...prev, userName: value }));

  const [generationError, setGenerationError] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const nameHydratedFromAccount = useRef(false);

  // O auth ainda está carregando no primeiro render; preenche o nome da conta
  // assim que ele chega, sem sobrescrever o que o usuário já digitou.
  useEffect(() => {
    if (nameHydratedFromAccount.current || userName) return;
    const raw = user?.name?.trim();
    if (raw && raw !== "Usuário Local" && raw !== "local-dev-user") {
      nameHydratedFromAccount.current = true;
      setDraft(prev => ({ ...prev, userName: raw }));
    }
  }, [user?.name, userName, setDraft]);

  // Se há trialId na URL, buscar o trial e ir direto para escolha de papel
  const trialQuery = trpc.trial.getById.useQuery(
    { id: parseInt(trialIdFromUrl || "0") },
    { enabled: !!trialIdFromUrl },
  );

  // Quando o trial for carregado, configurar e ir para escolha de papel
  useEffect(() => {
    const trial = trialQuery.data;
    if (!trialIdFromUrl || !trial) return;

    setDraft(prev => {
      if (prev.generatedTrial?.id === trial.id && prev.step === "role") return prev;
      return { ...prev, generatedTrial: trial, step: "role", trialIdFromUrl };
    });
    setGenerationError(null);
  }, [trialQuery.data, trialIdFromUrl, setDraft]);

  useEffect(() => {
    if (trialQuery.error) {
      setGenerationError(
        "Não foi possível carregar o caso personalizado. Seus dados foram mantidos — tente novamente ou gere outro caso.",
      );
    }
  }, [trialQuery.error]);

  const generateMutation = trpc.trial.generate.useMutation({
    onSuccess: data => {
      const nextDraft: NewSessionDraft = {
        ...draftRef.current,
        generatedTrial: data,
        step: "role",
        trialIdFromUrl: null,
        selectedRole:
          data.area === "stf_constitucional" ? "ministro" : draftRef.current.selectedRole,
      };
      // Grava antes do render: se exibir o caso quebrar por algum motivo, o
      // rascunho já está salvo e um reload não volta ao formulário vazio.
      writeDraft(sessionStorageSafe(), NEW_SESSION_DRAFT_KEY, nextDraft);
      setDraft(nextDraft);
      setGenerationError(null);
      setSessionError(null);
    },
    onError: (error) => {
      console.error("Erro ao gerar caso:", error);
      setGenerationError(error.message || "Erro ao gerar caso. Tente novamente.");
      // Volta ao formulário, mas nome/área/dificuldade continuam no rascunho.
      setStep("area");
    },
  });

  const createSessionMutation = trpc.session.create.useMutation({
    onSuccess: (data) => {
      clearDraft();
      setSessionError(null);
      navigate(`/julgamento/${data.id}`);
    },
    onError: (error) => {
      console.error("Erro ao criar sessão:", error);
      setSessionError(error.message || "Erro ao criar sessão. Tente novamente.");
      setStep("role");
    },
  });

  const handleGenerateCase = () => {
    setGenerationError(null);
    setSessionError(null);
    setStep("generating");
    generateMutation.mutate({
      area: selectedArea === "aleatorio" ? undefined : (selectedArea as any) || undefined,
      difficulty: selectedDifficulty,
    });
  };

  const handleStartSession = () => {
    if (!generatedTrial) return;
    setStep("creating");
    createSessionMutation.mutate({
      // Rascunhos antigos podem ter um "id" em texto inventado pela IA.
      trialId: typeof generatedTrial.id === "number" ? generatedTrial.id : generatedTrial.trialId,
      userRole: selectedRole,
      userName: userName.trim() || undefined,
    });
  };

  if (authLoading || (trialIdFromUrl && trialQuery.isLoading)) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle>Autenticação Necessária</CardTitle>
            <CardDescription>
              Você precisa estar autenticado para criar uma nova sessão.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild className="w-full min-h-[44px]">
              <a href={getLoginUrl()}>Fazer Login</a>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-muted/30">
      {/* Header */}
      <header className="border-b bg-card">
        <div className="container py-3 sm:py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Scale className="h-6 w-6 sm:h-8 sm:w-8 text-primary" />
            <h1 className="text-xl sm:text-2xl font-bold">{APP_TITLE}</h1>
          </div>
          <Link href="/">
            <Button variant="ghost" size="sm" className="gap-2 min-h-[44px] px-4">
              <ArrowLeft className="h-4 w-4" /> Voltar
            </Button>
          </Link>
        </div>
      </header>

      {/* Content */}
      <main className="flex-1 py-6 sm:py-12">
        <div className="container max-w-4xl">
          {/* Step 1: Select Area */}
          {step === "area" && (
            <Card>
              <CardHeader>
                <CardTitle>Nova Sessão de Julgamento</CardTitle>
                <CardDescription>
                  Escolha a área do direito para gerar um caso aleatório
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                {generationError && (
                  <div
                    role="alert"
                    aria-live="polite"
                    className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
                  >
                    <p className="font-semibold">Não foi possível gerar o caso.</p>
                    <p className="mt-1 break-words">{generationError}</p>
                    <p className="mt-1 text-muted-foreground">
                      Seus dados foram mantidos. Ajuste se quiser e tente novamente.
                    </p>
                  </div>
                )}

                <div className="space-y-2">
                  <Label htmlFor="userName-area">Seu nome (opcional)</Label>
                  <Input
                    id="userName-area"
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                    placeholder="Ex.: Dr. João Silva"
                    maxLength={80}
                    autoComplete="name"
                  />
                  <p className="text-sm text-muted-foreground">
                    A IA usará esse nome para se dirigir a você durante o julgamento. Se deixar em branco, usaremos o nome da sua conta.
                  </p>
                </div>

                <div className="space-y-3">
                  <Label>Área do Direito (opcional)</Label>
                  <Select value={selectedArea} onValueChange={setSelectedArea}>
                    <SelectTrigger>
                      <SelectValue placeholder="Selecione uma área ou deixe em branco para aleatório" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="aleatorio">Aleatório</SelectItem>
                      {areas.map((area) => (
                        <SelectItem key={area.value} value={area.value}>
                          {area.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-sm text-muted-foreground">
                    Se nenhuma área for selecionada, o sistema gerará um caso aleatório
                  </p>
                </div>

                <div className="space-y-3">
                  <Label>Dificuldade do Caso</Label>
                  <Select value={selectedDifficulty} onValueChange={(value) => setSelectedDifficulty(value as "facil" | "medio" | "dificil")}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="facil">
                        <div className="flex flex-col items-start">
                          <span className="font-semibold">🟢 Fácil</span>
                          <span className="text-xs text-muted-foreground">1 réu, 1 testemunha, fatos claros</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="medio">
                        <div className="flex flex-col items-start">
                          <span className="font-semibold">🟡 Médio</span>
                          <span className="text-xs text-muted-foreground">1-2 réus, 2-3 testemunhas, complexidade moderada</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="dificil">
                        <div className="flex flex-col items-start">
                          <span className="font-semibold">🔴 Difícil</span>
                          <span className="text-xs text-muted-foreground">2-3 réus, 3-5 testemunhas, 2 peritos, provas contraditórias</span>
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-sm text-muted-foreground">
                    Casos difíceis têm múltiplos réus, várias testemunhas e argumentos complexos
                  </p>
                </div>

                <Button 
                  onClick={handleGenerateCase} 
                  className="w-full min-h-[52px]"
                  size="lg"
                >
                  Gerar Caso Jurídico
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Step 2: Generating */}
          {step === "generating" && (
            <Card>
              <CardContent className="py-12">
                <div className="text-center space-y-4">
                  <Loader2 className="h-12 w-12 animate-spin text-primary mx-auto" />
                  <h3 className="text-xl font-semibold">Gerando Caso Jurídico</h3>
                  <p className="text-muted-foreground">
                    Aguarde enquanto criamos um caso único e detalhado baseado em leis brasileiras...
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Step 3: Select Role */}
          {step === "role" && generatedTrial && (
            <div className="space-y-6">
              {/* Case Details */}
              <Card>
                <CardHeader>
                  <CardTitle>{displayText(generatedTrial.title)}</CardTitle>
                  <CardDescription className="uppercase text-xs font-semibold">
                    {displayText(generatedTrial.area)}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <h4 className="font-semibold mb-2">Descrição do Caso</h4>
                    <Streamdown>{displayText(generatedTrial.description)}</Streamdown>
                  </div>
                  
                  <div>
                    <h4 className="font-semibold mb-2">Fatos</h4>
                    <Streamdown>{publicNarrative(generatedTrial)}</Streamdown>
                  </div>

                  <div>
                    <h4 className="font-semibold mb-2">Fundamentação Legal</h4>
                    <Streamdown>{displayText(generatedTrial.legalBasis)}</Streamdown>
                  </div>

                  {displayText(generatedTrial.jurisprudence) && (
                    <div>
                      <h4 className="font-semibold mb-2">Jurisprudência</h4>
                      <Streamdown>{displayText(generatedTrial.jurisprudence)}</Streamdown>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Role Selection */}
              <Card>
                <CardHeader>
                  <CardTitle>Escolha Seu Papel</CardTitle>
                  <CardDescription>
                    Selecione o papel que você deseja desempenhar neste julgamento
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-6">
                  {sessionError && (
                    <div
                      role="alert"
                      aria-live="polite"
                      className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
                    >
                      <p className="font-semibold">Não foi possível iniciar o julgamento.</p>
                      <p className="mt-1 break-words">{sessionError}</p>
                      <p className="mt-1 text-muted-foreground">
                        O caso gerado e seu nome foram mantidos. Tente novamente.
                      </p>
                    </div>
                  )}

                  <div className="space-y-2">
                    <Label htmlFor="userName-role">Nome que a IA usará para te chamar</Label>
                    <Input
                      id="userName-role"
                      value={userName}
                      onChange={(e) => setUserName(e.target.value)}
                      placeholder="Ex.: Dr. João Silva"
                      maxLength={80}
                      autoComplete="name"
                    />
                    <p className="text-sm text-muted-foreground">
                      Esse nome aparecerá nas falas e será usado pelos personagens e pelo Diretor de Audiência.
                    </p>
                  </div>

                  {generatedTrial.area === "stf_constitucional" && (
                    <div className="bg-purple-50 dark:bg-purple-950/40 border-2 border-purple-300 dark:border-purple-700 rounded-lg p-4 flex items-start gap-3">
                      <Scale className="h-6 w-6 text-purple-600 dark:text-purple-400 shrink-0 mt-0.5" />
                      <div className="text-sm">
                        <p className="font-bold text-purple-900 dark:text-purple-100 text-base">
                          🏛️ Julgamento no Plenário do Supremo Tribunal Federal
                        </p>
                        <p className="text-purple-800 dark:text-purple-200 mt-1 leading-relaxed">
                          Este caso será julgado diretamente no Plenário do STF perante os Ministros da Suprema Corte. Como Ministro, você debaterá teses com os outros ministros, ouvirá sustentações orais do Procurador-Geral da República (PGR) e advogados da tribuna, podendo fazer apartes, pedir vista dos autos e proferir seu voto constitucional com fixação de tese de repercussão geral.
                        </p>
                      </div>
                    </div>
                  )}

                  <RadioGroup value={selectedRole} onValueChange={(v) => setSelectedRole(v as Role)}>
                    <div className="space-y-3">
                      {(generatedTrial.area === "stf_constitucional" ? stfRoles : roles).map((role) => (
                        <div key={role.value} className="flex items-start space-x-3 border rounded-lg p-4 hover:bg-muted/50 transition-colors">
                          <RadioGroupItem value={role.value} id={role.value} className="mt-1" />
                          <Label htmlFor={role.value} className="flex-1 cursor-pointer flex-col items-start gap-1">
                            <div className="font-semibold">{role.label}</div>
                            <div className="text-sm text-muted-foreground">{role.description}</div>
                          </Label>
                        </div>
                      ))}
                    </div>
                  </RadioGroup>

                  <div className="flex flex-col sm:flex-row gap-3">
                    <Button 
                      variant="outline" 
                      onClick={() => {
                        const nextDraft: NewSessionDraft = {
                          ...draftRef.current,
                          generatedTrial: null,
                          step: "area",
                          trialIdFromUrl: null,
                        };
                        writeDraft(sessionStorageSafe(), NEW_SESSION_DRAFT_KEY, nextDraft);
                        setDraft(nextDraft);
                        setGenerationError(null);
                        setSessionError(null);
                        if (trialIdFromUrl) navigate("/nova-sessao", { replace: true });
                      }}
                      className="flex-1 min-h-[48px]"
                    >
                      Gerar Outro Caso
                    </Button>
                    <Button 
                      onClick={handleStartSession}
                      className="flex-1 min-h-[52px]"
                      size="lg"
                    >
                      Iniciar Julgamento
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Step 4: Creating Session */}
          {step === "creating" && (
            <Card>
              <CardContent className="py-12">
                <div className="text-center space-y-4">
                  <Loader2 className="h-12 w-12 animate-spin text-primary mx-auto" />
                  <h3 className="text-xl font-semibold">Preparando Sessão</h3>
                  <p className="text-muted-foreground">
                    Aguarde enquanto preparamos o tribunal virtual...
                  </p>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </main>
    </div>
  );
}
