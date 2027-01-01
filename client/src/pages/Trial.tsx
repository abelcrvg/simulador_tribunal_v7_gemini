import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Scale, Loader2, ArrowLeft, Send, Info, FileText, Users, Car, FileStack, Gavel, MessageSquareText, Hammer, PlayCircle, Clock, ChevronRight, Menu } from "lucide-react";
import { APP_TITLE, getLoginUrl } from "@/const";
import { Link, useParams, useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { displayText, publicNarrative } from "@/lib/trial";
import { Streamdown } from "streamdown";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import HearingHistoryView from "@/components/HearingHistoryView";
import { AcordoForm, PendingDecisions, useTrialDownload } from "@/components/HearingExtras";
import { TimelineView } from "@/components/TimelineView";
import FinalDecisionView from "@/components/FinalDecisionView";
import { ThemeSelector } from "@/components/ThemeSelector";
import { toast } from "sonner";
import { io } from "socket.io-client";


// Componente auxiliar para solicitar votação do júri
function SolicitarVotacaoButton({ sessionId }: { sessionId: number }) {
  const solicitarVotacao = trpc.juryVote.solicitarVotacao.useMutation({
    onSuccess: () => {
      alert('Votação do júri solicitada com sucesso! Os votos foram gerados.');
      window.location.reload();
    },
    onError: (error) => {
      alert(error.message || 'Erro ao solicitar votação do júri');
    },
  });

  return (
    <Button
      variant="default"
      size="sm"
      className="gap-2 min-h-[44px] text-sm md:text-base px-4 bg-amber-600 hover:bg-amber-700"
      onClick={() => solicitarVotacao.mutate({ sessionId })}
      disabled={solicitarVotacao.isPending}
    >
      {solicitarVotacao.isPending ? (
        <><Loader2 className="h-4 w-4 animate-spin" /> <span className="hidden sm:inline">Gerando votos...</span><span className="sm:hidden">Gerando...</span></>
      ) : (
        <><Gavel className="h-4 w-4" /> <span className="hidden sm:inline">Solicitar Votação do Júri</span><span className="sm:hidden">Solicitar Júri</span></>
      )}
    </Button>
  );
}

const APPEAL_LABELS: Record<string, string> = {
  apelacao: "Apelação", recurso_especial: "Recurso especial", recurso_extraordinario: "Recurso extraordinário", agravo: "Agravo", embargos: "Embargos",
};
const JUDGE_ROLES = ["juiz", "desembargador", "ministro_stj", "ministro_stf", "testemunha", "perito", "jurado"];

/** Instância para onde vai o recurso contra a decisão desta sessão. */
function higherCourt(instancia?: string | null): string | null {
  if (!instancia || instancia === "primeira") return "Tribunal de Justiça";
  return instancia === "segunda" ? "STJ" : instancia === "superior" ? "STF" : null;
}

function instanceLabel(instancia?: string | null): string {
  return instancia === "segunda" ? "2ª Instância" : instancia === "superior" ? "3ª Instância (STJ)" : instancia === "supremo" ? "Recurso no STF" : "1ª Instância";
}

// Recorrer da decisão e abrir a instância de cima
function RecorrerForm({ session }: { session: any }) {
  const [razoes, setRazoes] = useState("");
  const [recorrente, setRecorrente] = useState<"defesa" | "acusacao">("defesa");
  const noSTF = session.instancia === "superior";
  const escolheLado = JUDGE_ROLES.includes(session.userRole);
  const recorrer = trpc.appeal.create.useMutation({
    onSuccess: data => window.location.assign(`/julgamento/${data.sessionId}`),
    onError: error => toast.error(error.message),
  });

  if (!session.verdict && !session.decisionDetails) {
    return <p className="text-sm text-muted-foreground">O recurso fica disponível depois da sentença.</p>;
  }

  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        recorrer.mutate({ sessionId: Number(session.id), razoes, recorrente: escolheLado ? recorrente : undefined });
      }}
      className="space-y-4"
    >
      {escolheLado && (
        <div>
          <label htmlFor="recorrente" className="block text-sm font-semibold mb-2">Quem está recorrendo?</label>
          <select
            id="recorrente"
            value={recorrente}
            onChange={e => setRecorrente(e.target.value as "defesa" | "acusacao")}
            className="w-full p-2 border rounded bg-background"
          >
            <option value="defesa">Defesa</option>
            <option value="acusacao">Acusação ou parte autora</option>
          </select>
          <p className="text-xs text-muted-foreground mt-1">Você continua como julgador, agora no tribunal de cima.</p>
        </div>
      )}
      <div>
        <label htmlFor="razoes" className="block text-sm font-semibold mb-2">
          {noSTF ? "Qual direito da Constituição foi violado? (opcional)" : "O que está errado na decisão? (opcional)"}
        </label>
        <Textarea
          id="razoes"
          value={razoes}
          maxLength={5000}
          onChange={e => setRazoes(e.target.value)}
          placeholder={noSTF
            ? "Ex.: a condenação usou uma prova obtida sem ordem judicial."
            : "Ex.: a pena ficou alta demais e o juiz não considerou o laudo."}
          className="min-h-[120px]"
        />
        <p className="text-xs text-muted-foreground mt-1">Se deixar em branco, os argumentos são apresentados na sessão.{noSTF && " O STF vota primeiro se aceita o recurso."}</p>
      </div>
      <Button type="submit" className="w-full" disabled={recorrer.isPending}>
        {recorrer.isPending
          ? <><Loader2 className="h-4 w-4 animate-spin mr-2" /> Abrindo a sessão...</>
          : <><Hammer className="h-4 w-4 mr-2" /> Recorrer ao {higherCourt(session.instancia)}</>}
      </Button>
    </form>
  );
}

// Componente para visualizar acórdão
function AcordaoView({ sessionId }: { sessionId: number }) {
  const { data: appeal, isLoading: loadingAppeal } = trpc.appeal.get.useQuery({ sessionId });
  const { data: judges, isLoading: loadingJudges } = trpc.appeal.getJudges.useQuery(
    { appealId: appeal?.id || 0 },
    { enabled: !!appeal?.id }
  );

  if (loadingAppeal) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="ml-3 text-muted-foreground">Carregando recurso...</p>
      </div>
    );
  }

  if (!appeal) {
    return <p className="text-center text-muted-foreground py-8">Nenhum recurso interposto para esta sessão.</p>;
  }

  return (
    <ScrollArea className="max-h-[80vh] pr-4">
      <div className="space-y-6">
        {/* Informações do Recurso */}
        <div className="bg-orange-50 dark:bg-orange-950/30 p-4 rounded-lg border-l-4 border-orange-500">
          <h4 className="font-semibold text-lg mb-2">📄 Informações do Recurso</h4>
          <div className="space-y-1 text-sm">
            <p><strong>Tipo:</strong> {APPEAL_LABELS[appeal.tipo] ?? appeal.tipo}</p>
            <p><strong>Recorrente:</strong> {appeal.recorrente === "defesa" ? "Defesa" : "Acusação ou parte autora"}</p>
            <p><strong>Status:</strong> {appeal.status === "pendente" ? "Pendente de Julgamento" : "Julgado"}</p>
          </div>
        </div>

        {/* Razões do Recurso */}
        <div>
          <h4 className="font-semibold text-lg mb-3">📝 Razões do Recurso</h4>
          <p className="text-sm whitespace-pre-wrap bg-muted p-4 rounded-lg">{appeal.razoes || "Apresentadas na sessão."}</p>
        </div>

        {appeal.status === "pendente" && (
          <p className="text-sm text-muted-foreground">O recurso ainda não foi julgado. Toque em "Ir para a instância seguinte".</p>
        )}

        {/* Votos dos Desembargadores */}
        {appeal.status === "julgado" && judges && judges.length > 0 && (
          <div>
            <h4 className="font-semibold text-lg mb-3 text-blue-600 dark:text-blue-400">⚖️ Votos</h4>
            <div className="space-y-4">
              {judges.map((judge: any, index: number) => (
                <Card key={judge.id} className="border-2">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <CardTitle className="text-base">
                          {judge.nome} - {judge.cargo}
                        </CardTitle>
                      </div>
                      <span className={`px-3 py-1 rounded-full text-xs font-bold ${
                        judge.voto === 'manter' ? 'bg-green-100 text-green-800' :
                        judge.voto === 'reformar' ? 'bg-orange-100 text-orange-800' :
                        'bg-red-100 text-red-800'
                      }`}>
                        {judge.voto.toUpperCase()}
                      </span>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm font-semibold text-muted-foreground mb-2">Fundamentação:</p>
                    <div className="space-y-3">
                      <p className="text-sm whitespace-pre-wrap line-clamp-3">{judge.fundamentacao}</p>
                      <Dialog>
                        <DialogTrigger asChild>
                          <Button variant="ghost" size="sm" className="h-8 px-2 text-xs text-primary hover:text-primary-foreground hover:bg-primary">
                            Ver Fundamentação Completa
                          </Button>
                        </DialogTrigger>
                        <DialogContent className="w-[95vw] max-w-3xl max-h-[85vh] sm:max-h-[80vh]">
                          <DialogHeader>
                            <DialogTitle>{judge.nome}</DialogTitle>
                            <DialogDescription className="flex items-center gap-2">
                              {judge.cargo} •
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                judge.voto === 'manter' ? 'bg-green-100 text-green-800' :
                                judge.voto === 'reformar' ? 'bg-orange-100 text-orange-800' :
                                'bg-red-100 text-red-800'
                              }`}>
                                {judge.voto.toUpperCase()}
                              </span>
                            </DialogDescription>
                          </DialogHeader>
                          <ScrollArea className="max-h-[60vh] pr-4">
                            <div className="bg-muted/50 p-4 rounded-lg border">
                              <pre className="text-sm whitespace-pre-wrap font-sans">{judge.fundamentacao}</pre>
                            </div>
                          </ScrollArea>
                        </DialogContent>
                      </Dialog>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        )}

        {/* Decisão Final e Ementa */}
        {appeal.status === "julgado" && appeal.decisao && (
          <div>
            <div className="text-center py-6 bg-primary/10 rounded-lg mb-4">
              <h3 className="text-3xl font-bold text-primary mb-2">
                {appeal.admissibilidade === 'recusado' ? '⛔ RECURSO RECUSADO' : appeal.decisao === 'manter' && '✅ DECISÃO MANTIDA'}
                {appeal.decisao === 'reformar' && '🔄 DECISÃO REFORMADA'}
                {appeal.decisao === 'anular' && '❌ DECISÃO ANULADA'}
              </h3>
              <p className="text-sm text-muted-foreground">Decisão por Maioria</p>
            </div>

            {appeal.ementa && (
              <div>
                <h4 className="font-semibold text-lg mb-3">📖 Ementa do Acórdão</h4>
                <p className="text-sm whitespace-pre-wrap bg-blue-50 dark:bg-blue-950/30 p-4 rounded-lg border-l-4 border-blue-500">
                  {appeal.ementa}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </ScrollArea>
  );
}

// Documentos do processo, só em texto
function DocumentosDoCaso({ documents, pending }: { documents?: any[]; pending: boolean }) {
  if (!documents?.length) {
    return (
      <p className="text-center text-muted-foreground py-8">
        {pending ? "Os documentos estão sendo preparados. Você já pode jogar." : "Nenhum documento disponível."}
      </p>
    );
  }
  return (
    <div className="space-y-4">
      {documents.map(doc => (
        <Card key={doc.id}>
          <CardHeader>
            <CardTitle className="text-base">{doc.title}</CardTitle>
            <CardDescription>{[doc.issuer, doc.description].filter(Boolean).join(" · ")}</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm whitespace-pre-wrap">{doc.content}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

// Recurso em julgamento, recolhido para não ocupar a tela do celular
function ResumoRecurso({ session }: { session: any }) {
  const { data: appeal } = trpc.appeal.getById.useQuery({ appealId: Number(session.appealId) });
  if (!appeal) return null;
  return (
    <details className="shrink-0 border-b bg-card px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium">
        {APPEAL_LABELS[appeal.tipo] ?? "Recurso"}: {appeal.recorrente === "defesa" ? "a defesa recorreu" : "a acusação ou parte autora recorreu"}
      </summary>
      <p className="mt-2 max-h-32 overflow-y-auto whitespace-pre-wrap">{appeal.razoes || "Os argumentos serão apresentados na sessão."}</p>
      <a className="mt-2 inline-block text-primary underline" href={`/julgamento/${session.parentSessionId}`}>Ver o julgamento anterior</a>
    </details>
  );
}

// Depois da decisão: recorrer ou abrir o recurso que já existe
function RecursoButton({ session, onAppeal }: { session: any; onAppeal: () => void }) {
  const { data: children, isLoading } = trpc.session.getChildSessions.useQuery({ parentSessionId: Number(session.id) });
  const court = higherCourt(session.instancia);
  const retrial = trpc.appeal.retrial.useMutation({
    onSuccess: data => window.location.assign(`/julgamento/${data.sessionId}`),
    onError: error => toast.error(error.message),
  });
  let annulled = false;
  try {
    annulled = JSON.parse(session.decisionDetails || "{}").veredicto === "decisão anulada";
  } catch {
    // Sentença em texto corrido: não é um recurso.
  }
  if (isLoading || session.acordo?.status === "homologado" || (!court && !annulled)) return null;
  const child: any = children?.[0];
  const retrialChild = child?.instancia === "primeira";
  return (
    <>
    {annulled && (!child || retrialChild) && (
      <Button
        className="w-full h-9 gap-2 text-sm"
        disabled={retrial.isPending}
        onClick={() => retrial.mutate({ sessionId: Number(session.id) })}
      >
        <Gavel className="h-4 w-4" /> {child ? "Ir para o novo julgamento" : "Novo julgamento na 1ª instância"}
      </Button>
    )}
    {court && !retrialChild && <Button
      variant="outline"
      className="w-full h-9 gap-2 text-sm"
      onClick={() => child ? window.location.assign(`/julgamento/${child.id}`) : onAppeal()}
    >
      <Hammer className="h-4 w-4" /> {child ? child.instancia === "supremo" ? "Ir para o STF" : `Ir para a ${instanceLabel(child.instancia)}` : `Recorrer ao ${court}`}
    </Button>}
    </>
  );
}

// Componente para exibir feedback detalhado
function FeedbackContent({ sessionId }: { sessionId: number }) {
  const { data: feedback, isLoading, error } = trpc.session.getFeedback.useQuery(
    { sessionId },
    { retry: false }
  );

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="ml-3 text-muted-foreground">Analisando sua performance...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-8">
        <p className="text-destructive font-semibold mb-2">Erro ao gerar feedback</p>
        <p className="text-sm text-muted-foreground">{error.message}</p>
      </div>
    );
  }

  if (!feedback) {
    return <p className="text-center text-muted-foreground py-8">Nenhum feedback disponível.</p>;
  }

  return (
    <ScrollArea className="max-h-[60vh] pr-4">
      <div className="space-y-6">
        {/* Nota Final */}
        <div className="text-center py-6 bg-primary/10 rounded-lg">
          <h3 className="text-4xl font-bold text-primary mb-2">{feedback.notaFinal.toFixed(1)}/10</h3>
          <p className="text-sm text-muted-foreground">Nota Final</p>
        </div>

        {/* Comentário Geral */}
        {feedback.comentarioGeral && (
          <div>
            <h4 className="font-semibold text-lg mb-3 flex items-center gap-2">
              <MessageSquareText className="h-5 w-5 text-primary" />
              Comentário Geral
            </h4>
            <p className="text-sm text-muted-foreground leading-relaxed">{feedback.comentarioGeral}</p>
          </div>
        )}

        {/* Pontos Positivos */}
        {feedback.pontosPositivos && feedback.pontosPositivos.length > 0 && (
          <div>
            <h4 className="font-semibold text-lg mb-3 text-green-600 dark:text-green-400">✅ Pontos Positivos</h4>
            <ul className="space-y-2">
              {feedback.pontosPositivos.map((ponto: string, index: number) => (
                <li key={index} className="text-sm bg-green-50 dark:bg-green-950/30 p-3 rounded-lg border-l-4 border-green-500">
                  {ponto}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Pontos Negativos */}
        {feedback.pontosNegativos && feedback.pontosNegativos.length > 0 && (
          <div>
            <h4 className="font-semibold text-lg mb-3 text-red-600 dark:text-red-400">❌ Pontos Negativos</h4>
            <ul className="space-y-2">
              {feedback.pontosNegativos.map((ponto: string, index: number) => (
                <li key={index} className="text-sm bg-red-50 dark:bg-red-950/30 p-3 rounded-lg border-l-4 border-red-500">
                  {ponto}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Jurisprudências Aplicáveis */}
        {feedback.jurisprudenciasAplicaveis && feedback.jurisprudenciasAplicaveis.length > 0 && (
          <div>
            <h4 className="font-semibold text-lg mb-3 text-blue-600 dark:text-blue-400">📖 Jurisprudências que Você Deveria Ter Citado</h4>
            <ul className="space-y-2">
              {feedback.jurisprudenciasAplicaveis.map((juris: string, index: number) => (
                <li key={index} className="text-sm bg-blue-50 dark:bg-blue-950/30 p-3 rounded-lg border-l-4 border-blue-500">
                  {juris}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Leis que Faltaram */}
        {feedback.leisQueFaltaram && feedback.leisQueFaltaram.length > 0 && (
          <div>
            <h4 className="font-semibold text-lg mb-3 text-amber-600 dark:text-amber-400">⚖️ Leis e Artigos que Faltaram</h4>
            <ul className="space-y-2">
              {feedback.leisQueFaltaram.map((lei: string, index: number) => (
                <li key={index} className="text-sm bg-amber-50 dark:bg-amber-950/30 p-3 rounded-lg border-l-4 border-amber-500">
                  {lei}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Como Melhorar */}
        {feedback.comoMelhorar && feedback.comoMelhorar.length > 0 && (
          <div>
            <h4 className="font-semibold text-lg mb-3 text-purple-600 dark:text-purple-400">💡 Como Melhorar</h4>
            <ul className="space-y-2">
              {feedback.comoMelhorar.map((dica: string, index: number) => (
                <li key={index} className="text-sm bg-purple-50 dark:bg-purple-950/30 p-3 rounded-lg border-l-4 border-purple-500">
                  {dica}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </ScrollArea>
  );
}

const roleLabels: Record<string, string> = {
  juiz: "Juiz",
  advogado_defesa: "Advogado de Defesa",
  defensor_publico: "Defensor Público",
  promotor: "Promotor",
  assistente_acusacao: "Assistente de Acusação",
  reu: "Réu",
  vitima: "Vítima",
  testemunha: "Testemunha",
  perito: "Perito",
  jurado: "Jurado Popular",
  desembargador: "Desembargador",
  ministro: "Ministro do STF",
  ministro_stj: "Ministro do STJ",
  ministro_stf: "Ministro do STF",
  procurador_justica: "Procurador de Justiça",
  subprocurador_geral: "Subprocurador-Geral",
  sistema: "Sistema",
};

/** No STF os papéis da tribuna criminal recebem os cargos constitucionais
 * correspondentes. Fora do STF, os rótulos penais continuam corretos. */
function stfRoleLabel(role: string, isSTF: boolean): string {
  if (!isSTF) return roleLabels[role] || role;
  const stfLabels: Record<string, string> = {
    ministro: "Ministro do STF",
    promotor: "Procurador-Geral da República (PGR)",
    assistente_acusacao: "Advogado-Geral da União (AGU)",
    advogado_defesa: "Advogado da Tribuna",
    juiz: "Presidente do STF",
  };
  return stfLabels[role] || roleLabels[role] || role;
}

/** No Plenário, "procedente" é o voto favorável à tese e "improcedente" o
 * contrário. "Parcial" aparece à parte para não distorcer a maioria. */
const stfPositionLabels: Record<string, string> = {
  procedente: "Favorável",
  improcedente: "Contrário",
  parcial: "Parcial",
  indefinido: "Sem posição clara",
};

const stfOfficeLabels: Record<string, string> = {
  presidente: "Presidente",
  "vice-presidente": "Vice-Presidente",
  relator: "Relator",
  vogal: "Vogal",
};

const stfOriginLabels: Record<string, string> = {
  voto: "voto explícito",
  divergencia: "divergência",
  inferido: "inferido da fala",
};

const stfAlignmentLabels: Record<string, string> = {
  acompanha: "acompanha o Relator",
  diverge: "diverge do Relator",
  proprio: "posição própria",
};

const stfStatusLabels: Record<string, string> = {
  votado: "Voto computado",
  vista: "Pedido de vista",
  sem_posicao: "Sem posição clara",
};

/** Cargo também pode vir da descrição do participante em sessões antigas. */
function stfOfficeOfParticipant(participant: any, vote: any): string {
  const office = vote?.office || "";
  if (office) return stfOfficeLabels[office] || office;
  const description = String(participant?.description || "");
  if (description.includes("[PRESIDENTE]")) return "Presidente";
  if (description.includes("[VICE-PRESIDENTE]")) return "Vice-Presidente";
  if (description.includes("[RELATOR]")) return "Relator";
  return "Vogal";
}

const roleStyles: Record<string, { bg: string; border: string; text: string; badge: string }> = {
  juiz: {
    bg: "bg-amber-50 dark:bg-amber-950",
    border: "border-amber-300 dark:border-amber-700",
    text: "text-amber-900 dark:text-amber-100",
    badge: "bg-amber-200 dark:bg-amber-800 text-amber-900 dark:text-amber-100",
  },
  advogado_defesa: {
    bg: "bg-blue-50 dark:bg-blue-950",
    border: "border-blue-300 dark:border-blue-700",
    text: "text-blue-900 dark:text-blue-100",
    badge: "bg-blue-200 dark:bg-blue-800 text-blue-900 dark:text-blue-100",
  },
  defensor_publico: {
    bg: "bg-cyan-50 dark:bg-cyan-950",
    border: "border-cyan-300 dark:border-cyan-700",
    text: "text-cyan-900 dark:text-cyan-100",
    badge: "bg-cyan-200 dark:bg-cyan-800 text-cyan-900 dark:text-cyan-100",
  },
  promotor: {
    bg: "bg-red-50 dark:bg-red-950",
    border: "border-red-300 dark:border-red-700",
    text: "text-red-900 dark:text-red-100",
    badge: "bg-red-200 dark:bg-red-800 text-red-900 dark:text-red-100",
  },
  assistente_acusacao: {
    bg: "bg-orange-50 dark:bg-orange-950",
    border: "border-orange-300 dark:border-orange-700",
    text: "text-orange-900 dark:text-orange-100",
    badge: "bg-orange-200 dark:bg-orange-800 text-orange-900 dark:text-orange-100",
  },
  reu: {
    bg: "bg-purple-50 dark:bg-purple-950",
    border: "border-purple-300 dark:border-purple-700",
    text: "text-purple-900 dark:text-purple-100",
    badge: "bg-purple-200 dark:bg-purple-950 text-purple-900 dark:text-purple-100",
  },
  vitima: {
    bg: "bg-pink-50 dark:bg-pink-950",
    border: "border-pink-300 dark:border-pink-700",
    text: "text-pink-900 dark:text-pink-100",
    badge: "bg-pink-200 dark:bg-pink-800 text-pink-900 dark:text-pink-100",
  },
  testemunha: {
    bg: "bg-green-50 dark:bg-green-950",
    border: "border-green-300 dark:border-green-700",
    text: "text-green-900 dark:text-green-100",
    badge: "bg-green-200 dark:bg-green-800 text-green-900 dark:text-green-100",
  },
  perito: {
    bg: "bg-teal-50 dark:bg-teal-950",
    border: "border-teal-300 dark:border-teal-700",
    text: "text-teal-900 dark:text-teal-100",
    badge: "bg-teal-200 dark:bg-teal-800 text-teal-900 dark:text-teal-100",
  },
  jurado: {
    bg: "bg-indigo-50 dark:bg-indigo-950",
    border: "border-indigo-300 dark:border-indigo-700",
    text: "text-indigo-900 dark:text-indigo-100",
    badge: "bg-indigo-200 dark:bg-indigo-800 text-indigo-900 dark:text-indigo-100",
  },
  desembargador: {
    bg: "bg-yellow-50 dark:bg-yellow-950",
    border: "border-yellow-300 dark:border-yellow-700",
    text: "text-yellow-900 dark:text-yellow-100",
    badge: "bg-yellow-200 dark:bg-yellow-800 text-yellow-900 dark:text-yellow-100",
  },
  ministro: {
    bg: "bg-violet-50 dark:bg-violet-950",
    border: "border-violet-300 dark:border-violet-700",
    text: "text-violet-900 dark:text-violet-100",
    badge: "bg-violet-200 dark:bg-violet-800 text-violet-900 dark:text-violet-100",
  },
  ministro_stf: {
    bg: "bg-violet-50 dark:bg-violet-950",
    border: "border-violet-300 dark:border-violet-700",
    text: "text-violet-900 dark:text-violet-100",
    badge: "bg-violet-200 dark:bg-violet-800 text-violet-900 dark:text-violet-100",
  },
  ministro_stj: {
    bg: "bg-indigo-50 dark:bg-indigo-950",
    border: "border-indigo-300 dark:border-indigo-700",
    text: "text-indigo-900 dark:text-indigo-100",
    badge: "bg-indigo-200 dark:bg-indigo-800 text-indigo-900 dark:text-indigo-100",
  },
  procurador_justica: {
    bg: "bg-rose-50 dark:bg-rose-950",
    border: "border-rose-300 dark:border-rose-700",
    text: "text-rose-900 dark:text-rose-100",
    badge: "bg-rose-200 dark:bg-rose-800 text-rose-900 dark:text-rose-100",
  },
  subprocurador_geral: {
    bg: "bg-fuchsia-50 dark:bg-fuchsia-950",
    border: "border-fuchsia-300 dark:border-fuchsia-700",
    text: "text-fuchsia-900 dark:text-fuchsia-100",
    badge: "bg-fuchsia-200 dark:bg-fuchsia-800 text-fuchsia-900 dark:text-fuchsia-100",
  },
  sistema: {
    bg: "bg-gray-50 dark:bg-gray-950",
    border: "border-gray-300 dark:border-gray-700",
    text: "text-gray-900 dark:text-gray-100",
    badge: "bg-gray-200 dark:bg-gray-800 text-gray-900 dark:text-gray-100",
  },
};

type BubbleStyle = { bg: string; border: string; text: string; badge: string };

/** Rótulos curtos da fase, usados no banner compacto do celular. */
const STF_STAGE_SHORT: Record<string, string> = {
  relatorio: "Relatório",
  sustentacoes: "Sustentações",
  debate: "Debate",
  votacao: "Votação",
};

/** Uma cor por cadeira do Plenário. As classes são literais para o Tailwind
 * incluí-las no build. A sequência intercala famílias bem distintas para que
 * ministros vizinhos na ordem de criação não fiquem com cores parecidas. */
const STF_PERSON_COLORS: BubbleStyle[] = [
  { bg: "bg-violet-50 dark:bg-violet-950", border: "border-violet-300 dark:border-violet-700", text: "text-violet-900 dark:text-violet-100", badge: "bg-violet-200 dark:bg-violet-800 text-violet-900 dark:text-violet-100" },
  { bg: "bg-amber-50 dark:bg-amber-950", border: "border-amber-300 dark:border-amber-700", text: "text-amber-900 dark:text-amber-100", badge: "bg-amber-200 dark:bg-amber-800 text-amber-900 dark:text-amber-100" },
  { bg: "bg-emerald-50 dark:bg-emerald-950", border: "border-emerald-300 dark:border-emerald-700", text: "text-emerald-900 dark:text-emerald-100", badge: "bg-emerald-200 dark:bg-emerald-800 text-emerald-900 dark:text-emerald-100" },
  { bg: "bg-rose-50 dark:bg-rose-950", border: "border-rose-300 dark:border-rose-700", text: "text-rose-900 dark:text-rose-100", badge: "bg-rose-200 dark:bg-rose-800 text-rose-900 dark:text-rose-100" },
  { bg: "bg-cyan-50 dark:bg-cyan-950", border: "border-cyan-300 dark:border-cyan-700", text: "text-cyan-900 dark:text-cyan-100", badge: "bg-cyan-200 dark:bg-cyan-800 text-cyan-900 dark:text-cyan-100" },
  { bg: "bg-lime-50 dark:bg-lime-950", border: "border-lime-300 dark:border-lime-700", text: "text-lime-900 dark:text-lime-100", badge: "bg-lime-200 dark:bg-lime-800 text-lime-900 dark:text-lime-100" },
  { bg: "bg-indigo-50 dark:bg-indigo-950", border: "border-indigo-300 dark:border-indigo-700", text: "text-indigo-900 dark:text-indigo-100", badge: "bg-indigo-200 dark:bg-indigo-800 text-indigo-900 dark:text-indigo-100" },
  { bg: "bg-orange-50 dark:bg-orange-950", border: "border-orange-300 dark:border-orange-700", text: "text-orange-900 dark:text-orange-100", badge: "bg-orange-200 dark:bg-orange-800 text-orange-900 dark:text-orange-100" },
  { bg: "bg-fuchsia-50 dark:bg-fuchsia-950", border: "border-fuchsia-300 dark:border-fuchsia-700", text: "text-fuchsia-900 dark:text-fuchsia-100", badge: "bg-fuchsia-200 dark:bg-fuchsia-800 text-fuchsia-900 dark:text-fuchsia-100" },
  { bg: "bg-sky-50 dark:bg-sky-950", border: "border-sky-300 dark:border-sky-700", text: "text-sky-900 dark:text-sky-100", badge: "bg-sky-200 dark:bg-sky-800 text-sky-900 dark:text-sky-100" },
  { bg: "bg-teal-50 dark:bg-teal-950", border: "border-teal-300 dark:border-teal-700", text: "text-teal-900 dark:text-teal-100", badge: "bg-teal-200 dark:bg-teal-800 text-teal-900 dark:text-teal-100" },
  { bg: "bg-yellow-50 dark:bg-yellow-950", border: "border-yellow-300 dark:border-yellow-700", text: "text-yellow-900 dark:text-yellow-100", badge: "bg-yellow-200 dark:bg-yellow-800 text-yellow-900 dark:text-yellow-100" },
  { bg: "bg-pink-50 dark:bg-pink-950", border: "border-pink-300 dark:border-pink-700", text: "text-pink-900 dark:text-pink-100", badge: "bg-pink-200 dark:bg-pink-800 text-pink-900 dark:text-pink-100" },
  { bg: "bg-blue-50 dark:bg-blue-950", border: "border-blue-300 dark:border-blue-700", text: "text-blue-900 dark:text-blue-100", badge: "bg-blue-200 dark:bg-blue-800 text-blue-900 dark:text-blue-100" },
  { bg: "bg-purple-50 dark:bg-purple-950", border: "border-purple-300 dark:border-purple-700", text: "text-purple-900 dark:text-purple-100", badge: "bg-purple-200 dark:bg-purple-800 text-purple-900 dark:text-purple-100" },
  { bg: "bg-green-50 dark:bg-green-950", border: "border-green-300 dark:border-green-700", text: "text-green-900 dark:text-green-100", badge: "bg-green-200 dark:bg-green-800 text-green-900 dark:text-green-100" },
];

/** A cor é atribuída pela ordem estável dos participantes (id) e guardada por
 * nome, de modo que o mesmo ministro mantenha a mesma cor do início ao fim do
 * julgamento — inclusive após recarregar a página. */
function buildSTFNameStyles(participants: any[] | undefined): Record<string, BubbleStyle> {
  const map: Record<string, BubbleStyle> = {};
  const ordered = [...(participants || [])].sort(
    (a, b) => Number(a?.id || 0) - Number(b?.id || 0),
  );
  ordered.forEach((participant, index) => {
    const name = String(participant?.name || "").trim();
    if (!name) return;
    const style = STF_PERSON_COLORS[index % STF_PERSON_COLORS.length];
    map[name] = style;
    map[name.toLocaleLowerCase("pt-BR")] = style;
  });
  return map;
}

export default function Trial() {
  const { id } = useParams<{ id: string }>();
  const sessionId = parseInt(id || "0");
  const { isAuthenticated, loading: authLoading, user } = useAuth();
  const [, navigate] = useLocation();
  const [message, setMessage] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [showVoteTally, setShowVoteTally] = useState(false);
  const [showFinalDecision, setShowFinalDecision] = useState(false);
  const [showAppeal, setShowAppeal] = useState(false);
  const [showDeal, setShowDeal] = useState(false);
  const trialDownload = useTrialDownload();
  const [confrontEvidence, setConfrontEvidence] = useState<any>(null);
  const [confrontText, setConfrontText] = useState("");
  const utils = trpc.useUtils();
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollViewportRef = useRef<HTMLElement | null>(null);
  const scrollHandlerRef = useRef<(() => void) | null>(null);
  const isAtBottomRef = useRef(true);
  const forceScrollRef = useRef(false);

  const scrollToBottom = useCallback((force = false) => {
    // Só desce automaticamente se o usuário estiver no fim (ou se ele mesmo
    // acabou de enviar/continuar). Isso preserva a leitura de falas antigas
    // quando o polling de 5s troca a referência do array de mensagens.
    if (!force && !isAtBottomRef.current) return;
    const root = scrollRef.current as HTMLElement | null;
    const viewport =
      scrollViewportRef.current ||
      root?.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]") ||
      root;
    if (!viewport) return;
    viewport.scrollTop = viewport.scrollHeight;
    isAtBottomRef.current = true;
    forceScrollRef.current = false;
  }, []);

  const attachScrollViewport = useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;

    if (scrollViewportRef.current && scrollHandlerRef.current) {
      scrollViewportRef.current.removeEventListener("scroll", scrollHandlerRef.current);
      scrollViewportRef.current = null;
      scrollHandlerRef.current = null;
    }

    // O ref do ScrollArea aponta para o Root; o elemento rolável é o Viewport.
    const viewport =
      node?.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]") || node;
    if (!viewport) return;

    const handleScroll = () => {
      const distanceFromBottom =
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
      if (distanceFromBottom <= 48) {
        isAtBottomRef.current = true;
      } else {
        // O usuário subiu: cancela qualquer descida forçada pendente.
        isAtBottomRef.current = false;
        forceScrollRef.current = false;
      }
    };

    viewport.addEventListener("scroll", handleScroll, { passive: true });
    scrollViewportRef.current = viewport;
    scrollHandlerRef.current = handleScroll;
    handleScroll();
    if (forceScrollRef.current) scrollToBottom(true);
  }, [scrollToBottom]);

  useEffect(() => () => {
    const viewport = scrollViewportRef.current;
    const handler = scrollHandlerRef.current;
    if (viewport && handler) viewport.removeEventListener("scroll", handler);
  }, []);

  const { data: session, isLoading: sessionLoading } = trpc.session.getById.useQuery(
    { id: sessionId },
    {
      enabled: !!sessionId && isAuthenticated,
      refetchInterval: (query) =>
        query.state.data?.status === 'em_andamento' ? 5000 : false,
    }
  );

  const { data: trial, isLoading: trialLoading } = trpc.trial.getById.useQuery(
    { id: session?.trialId || 0 },
    {
      enabled: !!session?.trialId,
      refetchInterval: (query) => ((query.state.data as any)?.extrasPending ? 5000 : false),
    }
  );
  const extrasPending = Boolean((trial as any)?.extrasPending);

  // Provas e documentos chegam em segundo plano, depois que o caso já abriu.
  useEffect(() => {
    void utils.evidence.list.invalidate();
    void utils.document.list.invalidate();
    void utils.trial.getHearings.invalidate();
  }, [extrasPending, utils]);

  const { data: messages, refetch: refetchMessages } = trpc.message.list.useQuery(
    { sessionId },
    {
      enabled: !!sessionId && isAuthenticated,
      // Rede de segurança: se o socket cair no celular, mensagens salvas no
      // banco ainda aparecem. O dedupe por id evita duplicatas no handler.
      refetchInterval: () => (session?.status === 'em_andamento' ? 5000 : false),
    }
  );

  const { data: evidences } = trpc.evidence.list.useQuery(
    { trialId: session?.trialId || 0 },
    { enabled: !!session?.trialId, refetchInterval: extrasPending ? 5000 : false }
  );

  const { data: participants } = trpc.participant.list.useQuery(
    { sessionId },
    { enabled: !!sessionId && isAuthenticated }
  );

  const confrontarMutation = trpc.evidence.confrontar.useMutation({
    onSuccess: async () => {
      setConfrontEvidence(null);
      setConfrontText("");
      await Promise.all([
        utils.evidence.list.invalidate(),
        utils.message.list.invalidate(),
      ]);
      toast.success("Confronto registrado nos autos e na audiência.");
    },
    onError: (error) => {
      toast.error(error.message || "Não foi possível registrar o confronto.");
    },
  });

  // A instância é a fonte autoritativa: sessões STF antigas podem não ter a
  // área "stf_constitucional" preenchida.
  const isSTF =
    session?.instancia === 'terceira' ||
    session?.userRole === 'ministro' ||
    trial?.area === 'stf_constitucional';

  // No STF cada participante tem uma cor própria e estável durante todo o
  // debate. Fora do STF continua valendo a cor por papel.
  const stfNameStyles = useMemo(
    () => (isSTF ? buildSTFNameStyles(participants as any[] | undefined) : {}),
    [isSTF, participants],
  );

  const { data: vehicleHistory } = trpc.vehicleHistory.list.useQuery(
    { trialId: session?.trialId || 0 },
    { enabled: !!session?.trialId && trial?.area === "veiculos_sinistros" }
  );

  const { data: documents } = trpc.document.list.useQuery(
    { trialId: session?.trialId || 0 },
    { enabled: !!session?.trialId, refetchInterval: extrasPending ? 5000 : false }
  );

  const { data: juryVotes } = trpc.juryVote.list.useQuery(
    { sessionId },
    { enabled: !!sessionId && isAuthenticated }
  );

  // Recurso no STF: antes do mérito, os ministros votam se aceitam o recurso.
  const atSupreme = session?.instancia === "supremo";
  const { data: currentAppeal, refetch: refetchAppeal } = trpc.appeal.getById.useQuery(
    { appealId: Number(session?.appealId || 0) },
    { enabled: atSupreme }
  );
  const votingAdmission = atSupreme && !currentAppeal?.admissibilidade;
  useEffect(() => {
    if (atSupreme) void refetchAppeal();
  }, [messages?.length, atSupreme, refetchAppeal]);

  const { data: stfTally, refetch: refetchStfTally } = trpc.message.stfTally.useQuery(
    { sessionId },
    {
      enabled: !!sessionId && isAuthenticated && isSTF,
      refetchInterval: (query) => {
        const data = query.state.data;
        if (!data || session?.status === 'concluido') return false;
        return data.tally.total >= data.totalSeats ? false : 4000;
      },
    }
  );

  useEffect(() => {
    if (isSTF) void refetchStfTally();
  }, [messages?.length, isSTF, refetchStfTally]);

  useEffect(() => {
    if (!isAuthenticated || !sessionId || !user?.id) return;

    const socket = io({ path: "/socket.io/" });

    socket.on("connect", () => {
      socket.emit("join-session", { sessionId, userId: user.id });
    });

    socket.on("new-message", (novaMensagem: any) => {
      utils.message.list.setData({ sessionId }, (anterior: any) => {
        const atual = Array.isArray(anterior) ? anterior : [];
        if (atual.some((m: any) => m.id === novaMensagem.id)) return atual;
        return [...atual, novaMensagem];
      });
      if (isSTF) void refetchStfTally();
      if (novaMensagem?.role === "sistema") void utils.session.getById.invalidate({ id: sessionId });
    });

    return () => {
      socket.emit("leave-session", { sessionId });
      socket.disconnect();
    };
  }, [isAuthenticated, sessionId, user?.id, isSTF, refetchStfTally, utils]);

  const sendMutation = trpc.message.send.useMutation({
    onSuccess: () => {
      setMessage("");
      setIsSending(false);
      void utils.message.list.invalidate({ sessionId });
      void refetchStfTally();
    },
    onError: (error) => {
      console.error("Erro ao enviar mensagem:", error);
      alert("Erro ao enviar mensagem. Tente novamente.");
      setIsSending(false);
    },
  });

  const handleSendMessage = async () => {
    if (!message.trim() || isSending) return;

    setIsSending(true);
    // Ação explícita do usuário: pode descer mesmo que ele estivesse lendo.
    forceScrollRef.current = true;
    sendMutation.mutate({
      sessionId,
      content: message.trim(),
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const continuarJulgamento = trpc.message.continuar.useMutation({
    onSuccess: (data: any) => {
      if (data?.notice) toast.info(data.notice, { duration: 8000, position: "top-center", style: { pointerEvents: "none" } });
      // A fala pode ter encerrado o caso: atualiza status e veredicto.
      void utils.session.getById.invalidate({ id: sessionId });
      void utils.message.list.invalidate({ sessionId });
      void refetchStfTally();
    },
    onError: (error) => {
      console.error("Erro ao continuar julgamento:", error);
      const errorMessage = error.message || "Erro ao continuar julgamento. Tente novamente.";
      alert(errorMessage);
      refetchMessages();
    },
  });

  const proclamarMutation = trpc.message.proclamar.useMutation({
    onSuccess: () => {
      void utils.message.list.invalidate({ sessionId });
      void refetchStfTally();
    },
    onError: (error: any) => {
      alert(error.message || "Erro ao proclamar o resultado.");
    },
  });

  const [isDebouncing, setIsDebouncing] = useState(false);

  const handleContinuarJulgamento = () => {
    if (isDebouncing || continuarJulgamento.isPending) {
      return;
    }

    setIsDebouncing(true);
    // "Continuar" também é uma ação explícita: mostra a nova fala ao usuário.
    forceScrollRef.current = true;
    continuarJulgamento.mutate({ sessionId });

    setTimeout(() => {
      setIsDebouncing(false);
    }, 2000);
  };

  // Dependemos apenas do id da última mensagem: um refetch com o mesmo id não
  // deve jogar a conversa para baixo enquanto o usuário lê o histórico.
  const lastMessageId =
    messages && messages.length > 0 ? messages[messages.length - 1].id : null;

  useEffect(() => {
    if (lastMessageId == null) return;
    scrollToBottom(forceScrollRef.current);
  }, [lastMessageId, scrollToBottom]);

  if (authLoading || sessionLoading || trialLoading) {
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
              Você precisa estar autenticado para acessar esta sessão.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild className="w-full">
              <a href={getLoginUrl()}>Fazer Login</a>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!session || !trial) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Card className="max-w-md">
          <CardHeader>
            <CardTitle>Sessão Não Encontrada</CardTitle>
            <CardDescription>
              A sessão solicitada não existe ou você não tem permissão para acessá-la.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/">
              <Button className="w-full">Voltar ao Início</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden">
      {/* Header Compacto */}
      <header className="border-b bg-card shrink-0 p-3">
        <div className="container mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Scale className="h-5 w-5 text-primary shrink-0" />
            <div className="truncate">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold truncate">{APP_TITLE}</h1>
                <span className={`px-2 py-0.5 text-[10px] font-bold text-white rounded-full ${
                  session.instancia === 'terceira' || trial?.area === 'stf_constitucional'
                    ? 'bg-gradient-to-r from-purple-600 to-indigo-600 shadow-sm'
                    : ['segunda', 'superior', 'supremo'].includes(session.instancia)
                    ? 'bg-blue-500'
                    : 'bg-green-600'
                }`}>
                  {session.instancia === 'terceira' || trial?.area === 'stf_constitucional'
                    ? '🏛️ STF Plenário'
                    : instanceLabel(session.instancia)}
                </span>
              </div>
              <p className="text-[10px] text-muted-foreground truncate">
                Você: <span className="font-semibold text-foreground">{roleLabels[session.userRole]}</span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ThemeSelector />
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 p-0"
              onClick={() => setIsMenuOpen(!isMenuOpen)}
            >
              <Menu className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </header>

      {/* Menu Secundário (Drawer/Dropdown) */}
      {isMenuOpen && (
        <div className="absolute top-12 right-3 z-50 w-64 bg-card border rounded-lg shadow-xl p-4 space-y-3 animate-in slide-in-from-top-2">
          <div className="text-xs font-bold text-muted-foreground uppercase mb-2">Opções do Julgamento</div>
          <div className="grid grid-cols-1 gap-2">
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="ghost" size="sm" className="justify-start gap-2 w-full">
                  <FileStack className="h-4 w-4" /> Documentos
                </Button>
              </DialogTrigger>
              <DialogContent className="w-[95vw] max-w-4xl max-h-[85vh] sm:max-h-[80vh]">
                <DialogHeader>
                  <DialogTitle>Documentos do Caso</DialogTitle>
                  <DialogDescription>Laudos, boletins e outros textos do processo</DialogDescription>
                </DialogHeader>
                <ScrollArea className="max-h-[60vh] pr-4">
                  <DocumentosDoCaso documents={documents} pending={extrasPending} />
                </ScrollArea>
              </DialogContent>
            </Dialog>
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="ghost" size="sm" className="justify-start gap-2 w-full">
                  <Clock className="h-4 w-4" /> Histórico de Audiências
                </Button>
              </DialogTrigger>
              <DialogContent className="w-[95vw] max-w-4xl max-h-[85vh] sm:max-h-[80vh]">
                <DialogHeader>
                  <DialogTitle>📅 Histórico de Audiências</DialogTitle>
                  <DialogDescription>Audiências anteriores realizadas neste caso</DialogDescription>
                </DialogHeader>
                <HearingHistoryView trialId={trial?.id || 0} />
              </DialogContent>
            </Dialog>
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="ghost" size="sm" className="justify-start gap-2 w-full">
                  <Clock className="h-4 w-4" /> Linha do Tempo
                </Button>
              </DialogTrigger>
              <DialogContent className="w-[95vw] max-w-4xl max-h-[85vh] sm:max-h-[80vh]">
                <DialogHeader>
                  <DialogTitle>Linha do tempo do caso</DialogTitle>
                  <DialogDescription>Acontecimentos e depoimentos anteriores</DialogDescription>
                </DialogHeader>
                <TimelineView trialId={trial?.id || 0} revealed={Boolean(session.verdict || session.decisionDetails)} />
              </DialogContent>
            </Dialog>
            {!isSTF && session.instancia === "primeira" && !session.verdict && !session.decisionDetails && (
              <Button
                variant="ghost"
                size="sm"
                className="justify-start gap-2 w-full"
                onClick={() => { setShowDeal(true); setIsMenuOpen(false); }}
              >
                <Scale className="h-4 w-4" /> Acordo
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="justify-start gap-2 w-full"
              disabled={trialDownload.isPending}
              onClick={() => { trialDownload.mutate({ sessionId }); setIsMenuOpen(false); }}
            >
              <FileText className="h-4 w-4" /> Salvar em Texto
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="justify-start gap-2 w-full"
              onClick={() => {
                setIsMenuOpen(false);
                setShowFinalDecision(true);
              }}
            >
              <Gavel className="h-4 w-4" /> Decisão Final
            </Button>
            {trial?.admiteJuri && !session.appealId && (
              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="ghost" size="sm" className="justify-start gap-2 w-full">
                    <Gavel className="h-4 w-4" /> Votos do Júri
                  </Button>
                </DialogTrigger>
                <DialogContent className="w-[95vw] max-w-4xl max-h-[85vh] sm:max-h-[80vh]">
                  <DialogHeader>
                    <DialogTitle>Votos do Júri Popular</DialogTitle>
                    <DialogDescription>Opiniões fundamentadas de cada jurado</DialogDescription>
                  </DialogHeader>
                  <ScrollArea className="max-h-[60vh] pr-4">
                    {juryVotes && juryVotes.length > 0 ? (
                      <div className="space-y-4">
                        {juryVotes.map((vote: any, index: number) => (
                          <Card key={vote.id} className="border-2">
                            <CardHeader className="pb-3">
                              <div className="flex items-start justify-between gap-4">
                                <div className="flex-1">
                                  <CardTitle className="text-base md:text-lg">
                                    {index + 1}. {vote.jurorName}
                                  </CardTitle>
                                </div>
                                <span className={`px-3 py-1 rounded-full text-xs md:text-sm font-bold ${
                                  vote.vote === 'culpado' ? 'bg-red-100 text-red-800' :
                                  vote.vote === 'inocente' ? 'bg-green-100 text-green-800' :
                                  'bg-blue-100 text-blue-800'
                                }`}>
                                  {vote.vote === 'culpado' ? 'CULPADO' : vote.vote === 'inocente' ? 'INOCENTE' : 'ABSOLVIÇÃO'}
                                </span>
                              </div>
                            </CardHeader>
                            <CardContent>
                              <p className="text-sm font-semibold text-muted-foreground mb-2">Opinião:</p>
                              <p className="text-sm whitespace-pre-wrap">{vote.opinion}</p>
                            </CardContent>
                          </Card>
                        ))}
                      </div>
                    ) : (
                      <div className="text-center py-8 space-y-4">
                        <p className="text-muted-foreground">
                          {session.userRole === "juiz"
                            ? "O júri ainda não votou."
                            : "O júri ainda não votou. Só o juiz pode abrir a votação."}
                        </p>
                        {session.userRole === "juiz" && <SolicitarVotacaoButton sessionId={sessionId} />}
                      </div>
                    )}
                  </ScrollArea>
                </DialogContent>
              </Dialog>
            )}
            {!isSTF && higherCourt(session.instancia) && (
              <Button
                variant="ghost"
                size="sm"
                className="justify-start gap-2 w-full"
                onClick={() => { setShowAppeal(true); setIsMenuOpen(false); }}
              >
                <Hammer className="h-4 w-4" /> Recorrer
              </Button>
            )}
            {!isSTF && higherCourt(session.instancia) && (
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="ghost" size="sm" className="justify-start gap-2 w-full">
                  <Gavel className="h-4 w-4" /> Ver Acórdão
                </Button>
              </DialogTrigger>
              <DialogContent className="w-[95vw] max-w-4xl max-h-[85vh] sm:max-h-[80vh]">
                <DialogHeader>
                  <DialogTitle>⚖️ Resultado do recurso</DialogTitle>
                  <DialogDescription>Votos da instância de cima</DialogDescription>
                </DialogHeader>
                <AcordaoView sessionId={sessionId} />
              </DialogContent>
            </Dialog>
            )}
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="ghost" size="sm" className="justify-start gap-2 w-full">
                  <MessageSquareText className="h-4 w-4" /> Solicitar Feedback
                </Button>
              </DialogTrigger>
              <DialogContent className="w-[95vw] max-w-4xl max-h-[85vh] sm:max-h-[80vh]">
                <DialogHeader>
                  <DialogTitle>🎯 Feedback Performance</DialogTitle>
                  <DialogDescription>Análise detalhada da sua atuação</DialogDescription>
                </DialogHeader>
                <FeedbackContent sessionId={sessionId} />
              </DialogContent>
            </Dialog>
            <div className="pt-2 border-t">
              <Link href="/" className="block text-center text-xs text-destructive hover:underline">
                Sair da Sessão
              </Link>
            </div>
          </div>
        </div>
      )}

      <Dialog open={showDeal} onOpenChange={setShowDeal}>
        <DialogContent className="w-[95vw] max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Acordo</DialogTitle>
            <DialogDescription>Termina o caso sem sentença, se todos concordarem.</DialogDescription>
          </DialogHeader>
          <AcordoForm sessionId={sessionId} isJudge={session.userRole === "juiz"} onDone={() => setShowDeal(false)} />
        </DialogContent>
      </Dialog>

      <Dialog open={showAppeal} onOpenChange={setShowAppeal}>
        <DialogContent className="w-[95vw] max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Recorrer da decisão</DialogTitle>
            <DialogDescription>O caso sobe para o {higherCourt(session.instancia)}, com novos julgadores.</DialogDescription>
          </DialogHeader>
          <RecorrerForm session={session} />
        </DialogContent>
      </Dialog>

      <Dialog open={showFinalDecision} onOpenChange={setShowFinalDecision}>
        <DialogContent className="w-[95vw] max-w-4xl max-h-[85vh] sm:max-h-[80vh]">
          <DialogHeader>
            <DialogTitle>⚖️ Decisão Final do Julgamento</DialogTitle>
            <DialogDescription>Sentença fundamentada completa com veredicto</DialogDescription>
          </DialogHeader>
          <FinalDecisionView sessionId={sessionId} userRole={session?.userRole || ''} isSTF={isSTF} />
        </DialogContent>
      </Dialog>

      {/* Barra de Ações Principais (Sempre Visível) */}
      <div className="bg-card border-b shrink-0 px-3 py-2">
        <div className="container mx-auto flex justify-center gap-2">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" className="h-9 gap-2 text-xs px-3">
                <FileText className="h-3 w-3" /> Provas
              </Button>
            </DialogTrigger>
            <DialogContent className="w-[95vw] max-w-3xl max-h-[85vh] sm:max-h-[80vh]">
              <DialogHeader>
                <DialogTitle>Provas do Caso</DialogTitle>
                <DialogDescription>Documentos e evidências apresentadas</DialogDescription>
              </DialogHeader>
              <ScrollArea className="max-h-[60vh] pr-4">
                {evidences && evidences.length > 0 ? (
                  <div className="space-y-4">
                    {evidences.map((evidence, idx) => (
                      <Card key={evidence.id}>
                        <CardHeader>
                          <CardTitle className="text-base flex items-center gap-2">
                            <span className="text-sm font-mono bg-primary/10 text-primary px-2 py-1 rounded">
                              Prova {idx + 1}
                            </span>
                            {evidence.title}
                          </CardTitle>
                          <CardDescription className="uppercase text-xs">
                            Tipo: {evidence.type}
                          </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-3">
                          <div>
                            <h5 className="font-semibold text-sm mb-1">Descrição</h5>
                            <p className="text-sm text-muted-foreground">{evidence.description}</p>
                          </div>
                          {evidence.details && (
                            <div>
                              <h5 className="font-semibold text-sm mb-1">Detalhes Técnicos</h5>
                              <Streamdown>{evidence.details}</Streamdown>
                            </div>
                          )}
                          {(evidence.origem || evidence.dataColeta || evidence.custodia) && (
                            <div className="rounded-md bg-muted p-3 text-xs space-y-1">
                              {evidence.origem && <p><span className="font-semibold">Origem:</span> {evidence.origem}</p>}
                              {evidence.dataColeta && <p><span className="font-semibold">Coleta:</span> {evidence.dataColeta}</p>}
                              {evidence.custodia && <p><span className="font-semibold">Custódia:</span> {evidence.custodia}</p>}
                            </div>
                          )}
                          {evidence.confrontacoes && evidence.confrontacoes.length > 0 && (
                            <div>
                              <h5 className="font-semibold text-sm mb-1">Confrontos registrados</h5>
                              <ul className="list-disc list-inside text-xs text-muted-foreground space-y-1">
                                {evidence.confrontacoes.map((confronto: any, cidx: number) => (
                                  <li key={cidx}><strong>{confronto.autor || "Parte"}:</strong> {confronto.texto}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                          <div className="flex justify-end">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 gap-2 text-xs"
                              onClick={() => setConfrontEvidence(evidence)}
                            >
                              <MessageSquareText className="h-3 w-3" /> Confrontar prova
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                ) : (
                  <p className="text-center text-muted-foreground py-8">{extrasPending ? "As provas estão sendo preparadas. Você já pode jogar." : "Nenhuma prova disponível."}</p>
                )}
              </ScrollArea>
            </DialogContent>
          </Dialog>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" className="h-9 gap-2 text-xs px-3">
                <Info className="h-3 w-3" /> Detalhes
              </Button>
            </DialogTrigger>
            <DialogContent className="w-[95vw] max-w-3xl max-h-[85vh] sm:max-h-[80vh]">
              <DialogHeader>
                <DialogTitle>{displayText(trial.title)}</DialogTitle>
                <DialogDescription className="uppercase text-xs font-semibold">
                  {displayText(trial.area)}
                </DialogDescription>
              </DialogHeader>
              <ScrollArea className="max-h-[60vh] pr-4">
                <div className="space-y-4">
                  <div>
                    <h4 className="font-semibold mb-2">Descrição do Caso</h4>
                    <Streamdown>{displayText(trial.description)}</Streamdown>
                  </div>
                  <div>
                    <h4 className="font-semibold mb-2">Fatos</h4>
                    <Streamdown>{publicNarrative(trial)}</Streamdown>
                  </div>
                  <div>
                    <h4 className="font-semibold mb-2">Fundamentação Legal</h4>
                    <Streamdown>{displayText(trial.legalBasis)}</Streamdown>
                  </div>
                  {displayText(trial.jurisprudence) && (
                    <div>
                      <h4 className="font-semibold mb-2">Jurisprudência</h4>
                      <Streamdown>{displayText(trial.jurisprudence)}</Streamdown>
                    </div>
                  )}
                </div>
              </ScrollArea>
            </DialogContent>
          </Dialog>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" className="h-9 gap-2 text-xs px-3">
                <Users className="h-3 w-3" /> Pessoas
              </Button>
            </DialogTrigger>
            <DialogContent className="w-[95vw] max-w-2xl max-h-[85vh] sm:max-h-[80vh]">
              <DialogHeader>
                <DialogTitle>Participantes do Tribunal</DialogTitle>
                <DialogDescription>Pessoas envolvidas nesta sessão</DialogDescription>
              </DialogHeader>
              <ScrollArea className="max-h-[60vh] pr-4">
                {participants && participants.length > 0 ? (
                  <div className="space-y-3">
                    {participants.map((participant) => (
                      <Card key={participant.id} className={participant.isUser ? "border-primary" : ""}>
                        <CardHeader className="pb-3">
                          <div className="flex items-center justify-between">
                            <CardTitle className="text-base">{participant.name}</CardTitle>
                            {participant.isUser ? (
                              <span className="text-xs bg-primary text-primary-foreground px-2 py-1 rounded-full">Você</span>
                            ) : (
                              <span className="text-xs bg-muted text-muted-foreground px-2 py-1 rounded-full">IA</span>
                            )}
                          </div>
                          <CardDescription className="text-xs uppercase font-semibold">
                            {roleLabels[participant.role] || participant.role}
                          </CardDescription>
                        </CardHeader>
                        {participant.description && (
                          <CardContent className="pt-0">
                            <p className="text-sm text-muted-foreground">{participant.description}</p>
                          </CardContent>
                        )}
                      </Card>
                    ))}
                  </div>
                ) : (
                  <p className="text-center text-muted-foreground py-8">Carregando participantes...</p>
                )}
              </ScrollArea>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 overflow-hidden bg-muted/30 relative">
        <div className="h-full flex flex-col max-w-5xl mx-auto">
          {session.appealId && session.parentSessionId && <ResumoRecurso session={session} />}

          {/* Placar e Contexto do Plenário do STF */}
          {isSTF && (
            <div className="shrink-0 bg-gradient-to-r from-purple-900/15 via-indigo-900/10 to-purple-900/15 border-b border-purple-200 dark:border-purple-800/50 px-2 py-1 sm:px-3 sm:py-1.5 space-y-0.5 sm:space-y-1 text-[11px] sm:text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-purple-950 dark:text-purple-200 min-w-0">
                  <Scale className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-purple-600 dark:text-purple-400 shrink-0" />
                  <span className="truncate">
                    <span className="sm:hidden">STF • Sessão Plenária</span>
                    <span className="hidden sm:inline">Supremo Tribunal Federal • Sessão Plenária</span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2 text-[10px] sm:text-[11px] text-purple-800 dark:text-purple-300 shrink-0">
                  <span className="hidden sm:inline bg-purple-100 dark:bg-purple-900/60 px-2 py-0.5 rounded-full font-mono font-medium">
                    {stfTally?.totalSeats ?? 11} Cadeiras · 10 IA + você
                  </span>
                  <span className="hidden md:inline bg-purple-100 dark:bg-purple-900/60 px-2 py-0.5 rounded-full font-mono font-medium">
                    Maioria: {stfTally?.majority ?? 6} votos
                  </span>
                  <span className="bg-fuchsia-100 dark:bg-fuchsia-900/60 text-fuchsia-900 dark:text-fuchsia-200 px-1.5 sm:px-2 py-0.5 rounded-full font-medium whitespace-nowrap">
                    <span className="sm:hidden">Fase: </span>
                    <span className="sm:hidden">{STF_STAGE_SHORT[stfTally?.stage ?? 'relatorio'] ?? 'Relatório'}</span>
                    <span className="hidden sm:inline">{stfTally?.stageLabel ?? 'Relatório e abertura'}</span>
                  </span>
                  <span className="hidden md:inline text-purple-800 dark:text-purple-300" title="Somente a Presidência abre a votação e proclama o acórdão">
                    Presidente: {stfTally?.presidentName ?? 'Ministro Presidente'}
                  </span>
                  {participants?.some(p => p.role === "promotor") && (
                    <span className="hidden sm:inline">PGR na Tribuna</span>
                  )}
                  {participants?.some(p => p.role === "assistente_acusacao") && (
                    <span className="hidden lg:inline">AGU na Tribuna</span>
                  )}
                </div>
              </div>

              {/* No celular fica uma linha enxuta; os detalhes ficam no diálogo */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap sm:flex-nowrap min-w-0">
                  <span className="hidden sm:inline font-semibold text-purple-950 dark:text-purple-200">Apuração:</span>
                  {(stfTally?.stage ?? 'relatorio') !== 'votacao' && (
                    <span className="hidden md:inline text-fuchsia-800 dark:text-fuchsia-300 italic">
                      (informativa — votação não aberta)
                    </span>
                  )}
                  <span className="bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 px-1 sm:px-1.5 py-0.5 rounded-full font-mono font-medium whitespace-nowrap">
                    ✅ {stfTally?.tally.procedente ?? 0}
                    <span className="hidden sm:inline"> {stfTally?.labels?.procedente ?? 'procedentes'}</span>
                  </span>
                  <span className="bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 px-1 sm:px-1.5 py-0.5 rounded-full font-mono font-medium whitespace-nowrap">
                    ❌ {stfTally?.tally.improcedente ?? 0}
                    <span className="hidden sm:inline"> {stfTally?.labels?.improcedente ?? 'improcedentes'}</span>
                  </span>
                  {(stfTally?.tally.parcial ?? 0) > 0 && (
                    <span className="hidden sm:inline bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200 px-1.5 py-0.5 rounded-full font-mono font-medium">
                      ⚖️ {stfTally?.tally.parcial} {stfTally?.labels?.parcial ?? 'parciais'}
                    </span>
                  )}
                  {(stfTally?.tally.vistas ?? 0) > 0 && (
                    <span className="bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 px-1 sm:px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap">
                      📖 {stfTally?.tally.vistas}
                    </span>
                  )}
                  {(stfTally?.tally.semPosicao ?? 0) > 0 && (
                    <span className="hidden sm:inline bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-1.5 py-0.5 rounded-full font-medium">
                      ❔ {stfTally?.tally.semPosicao} sem posição
                    </span>
                  )}
                  <span className="text-purple-700 dark:text-purple-300 font-mono whitespace-nowrap">
                    {stfTally?.tally.total ?? 0}/{stfTally?.totalSeats ?? 11}
                    <span className="hidden sm:inline"> votos computados</span>
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-5 px-1.5 text-[10px] sm:h-6 sm:px-2 sm:text-[11px] shrink-0 text-purple-800 dark:text-purple-200 hover:bg-purple-100 dark:hover:bg-purple-900/60"
                  onClick={() => setShowVoteTally(true)}
                >
                  Ver votos
                </Button>
              </div>
              {!stfTally?.userIsPresident && (
                <p className="hidden md:block text-[10px] text-purple-700/80 dark:text-purple-300/70 italic">
                  Como Relator, você pode pedir o encerramento do debate e a proclamação;
                  quem abre a votação e profere o acórdão é a Presidência.
                </p>
              )}
            </div>
          )}

          <Dialog open={showVoteTally} onOpenChange={setShowVoteTally}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Apuração de votos</DialogTitle>
                <DialogDescription>
                  Contagem provisória do Plenário. A proclamação do acórdão é feita pelo Presidente.
                </DialogDescription>
              </DialogHeader>

              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 p-2">
                  <div className="text-[10px] uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                    {stfTally?.labels?.procedente ?? 'Procedentes'}
                  </div>
                  <div className="text-lg font-semibold text-emerald-800 dark:text-emerald-200">{stfTally?.tally.procedente ?? 0}</div>
                </div>
                <div className="rounded-md border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 p-2">
                  <div className="text-[10px] uppercase tracking-wide text-rose-700 dark:text-rose-300">
                    {stfTally?.labels?.improcedente ?? 'Improcedentes'}
                  </div>
                  <div className="text-lg font-semibold text-rose-800 dark:text-rose-200">{stfTally?.tally.improcedente ?? 0}</div>
                </div>
                <div className="rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 p-2">
                  <div className="text-[10px] uppercase tracking-wide text-amber-700 dark:text-amber-300">
                    {stfTally?.labels?.parcial ?? 'Parciais'}
                  </div>
                  <div className="text-lg font-semibold text-amber-800 dark:text-amber-200">{stfTally?.tally.parcial ?? 0}</div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                <div className="rounded-md border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 p-1.5">
                  <span className="text-indigo-700 dark:text-indigo-300">📖 Vista: </span>
                  <strong>{stfTally?.tally.vistas ?? 0}</strong>
                </div>
                <div className="rounded-md border bg-muted/40 p-1.5">
                  <span className="text-muted-foreground">Sem posição: </span>
                  <strong>{stfTally?.tally.semPosicao ?? 0}</strong>
                </div>
                <div className="rounded-md border bg-muted/40 p-1.5">
                  <span className="text-muted-foreground">Computados: </span>
                  <strong>{stfTally?.tally.total ?? 0}</strong>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>{stfTally?.tally.total ?? 0} de {stfTally?.totalSeats ?? 11} votos computados</span>
                  <span>Maioria: {stfTally?.majority ?? 6}</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full rounded-full bg-purple-600 dark:bg-purple-400 transition-all"
                    style={{ width: `${Math.min(100, ((stfTally?.tally.total ?? 0) / (stfTally?.totalSeats || 11)) * 100)}%` }}
                  />
                </div>
              </div>

              {(() => {
                const ministerParticipants = (participants || []).filter((p: any) => p.role === "ministro");
                const seats = Array.from(
                  { length: stfTally?.totalSeats || ministerParticipants.length || 11 },
                  (_, i) => ministerParticipants[i],
                );
                return (
                  <div className="grid grid-cols-1 gap-1.5">
                    <p className="text-[10px] uppercase tracking-wide font-semibold text-muted-foreground">
                      Votação nominal por cadeira
                    </p>
                    {seats.map((participant: any, index: number) => {
                      const vote = participant
                        ? stfTally?.votes?.find((v: any) => v.ministerName === participant.name)
                        : undefined;
                      const status = vote?.status || (vote ? "sem_posicao" : "pendente");
                      return (
                        <div
                          key={`${participant?.id ?? 'vaga'}-${index}`}
                          className="rounded-md border bg-muted/30 px-2.5 py-1.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium">
                              {participant?.name || `Cadeira ${index + 1}`}
                              {participant?.isUser ? " (você)" : ""}
                            </span>
                            <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                              status === 'votado'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
                                : status === 'vista'
                                  ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200'
                                  : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}>
                              {status === 'pendente' ? 'Aguardando voto' : stfStatusLabels[status] || status}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
                            <span>{stfOfficeOfParticipant(participant, vote)}</span>
                            <span>·</span>
                            <span>{vote?.position ? (stfPositionLabels[vote.position] || vote.position) : 'Aguardando manifestação'}</span>
                            {vote?.alignment && vote.alignment !== 'proprio' && (
                              <span>· {stfAlignmentLabels[vote.alignment] || vote.alignment}</span>
                            )}
                            {vote?.origin && (
                              <span>· {stfOriginLabels[vote.origin] || vote.origin}</span>
                            )}
                          </div>
                          {vote?.tese && (
                            <p className="mt-0.5 truncate text-[10px] text-amber-700 dark:text-amber-300" title={vote.tese}>
                              Tese: {vote.tese}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {stfTally?.tally.vistaPendente && (
                <p className="rounded-md border border-indigo-300 bg-indigo-50 p-2 text-xs font-medium text-indigo-800 dark:border-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-200">
                  Julgamento suspenso: há pedido(s) de vista pendente(s). Não proclame o acórdão até a retomada.
                </p>
              )}
              {stfTally?.tally.podeProclamar ? (
                <p className="text-xs font-semibold text-purple-800 dark:text-purple-200">
                  Maioria formada: {stfPositionLabels[stfTally.tally.winningPosition] || stfTally.tally.winningPosition}. Sem vista pendente — já é possível proclamar.
                </p>
              ) : stfTally?.tally.majorityReached ? (
                <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">
                  Maioria formada, mas aguardando a retomada da vista para proclamar.
                </p>
              ) : null}
            </DialogContent>
          </Dialog>

          {/* Messages Area - OCUPA O RESTO DA TELA */}
          <ScrollArea className="flex-1 min-h-0 pr-4" ref={attachScrollViewport}>
            <div className="space-y-4 p-3 pb-24">
              {messages?.map((msg) => {
                const isUser = !msg.isAI;
                const isSystem = msg.role === "sistema";
                // senderName é a fonte autoritativa: no STF vários participantes têm role "ministro"
                // e o find por role acabava sempre retornando o participante do usuário.
                const displayNameBase = msg.senderName?.trim()
                  || participants?.find(p => !p.isUser && p.role === msg.role)?.name;
                const roleText = stfRoleLabel(msg.role, isSTF);
                const displayName = displayNameBase
                  ? `${displayNameBase} [${roleText}]`
                  : roleText;
                // No STF a cor identifica a pessoa, não o cargo: todos os
                // ministros têm a mesma role, mas cada um mantém sua cor.
                const senderKey = String(displayNameBase || "").trim();
                const styles = isSTF
                  ? (stfNameStyles[senderKey] ||
                     stfNameStyles[senderKey.toLocaleLowerCase("pt-BR")] ||
                     roleStyles[msg.role] ||
                     roleStyles.sistema)
                  : (roleStyles[msg.role] || roleStyles.sistema);

                return (
                  <div key={msg.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[85%] rounded-lg border ${
                      isSystem
                        ? "bg-muted text-muted-foreground text-center w-full max-w-full border-muted"
                        : isSTF || !isUser
                        ? `${styles.bg} ${styles.border} ${styles.text}`
                        : "bg-primary text-primary-foreground border-primary"
                    }`}>
                      {!isSystem && (
                        <div className={`font-semibold text-xs mb-2 px-4 py-2 rounded-t-md ${
                          isSTF || !isUser ? styles.badge : "bg-primary/80"
                        }`}>
                          {displayName}
                          {msg.isAI && <span className="text-xs opacity-70 font-normal ml-1">(IA)</span>}
                        </div>
                      )}
                      <div className={`prose prose-sm max-w-none dark:prose-invert px-4 whitespace-pre-wrap break-words ${
                        isSystem ? "" : "pb-3"
                      }`}>
                        <Streamdown>{msg.content}</Streamdown>
                      </div>
                    </div>
                  </div>
                );
              })}
              {isSending && (
                <div className="flex justify-start">
                  <div className="bg-card border rounded-lg p-4 flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span className="text-sm text-muted-foreground">Aguardando resposta...</span>
                  </div>
                </div>
              )}
            </div>
          </ScrollArea>

          {/* Composer Area - FIXO NA BASE */}
          <div className="shrink-0 p-3 bg-card border-t space-y-3">
            {/* Recurso julgado ou acordo aprovado: não há mais o que dizer nesta sessão */}
            {!(session.decisionDetails && (session.appealId || session.acordo?.status === "homologado")) && (<>
            {/* Turn Indicator Compacto */}
            <div className="bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-800 rounded-lg p-2 text-center">
              <p className="text-xs font-semibold text-amber-900 dark:text-amber-100">
                {isSending ? (
                  <span className="flex items-center justify-center gap-2">
                    <Loader2 className="h-3 w-3 animate-spin" /> IA respondendo...
                  </span>
                ) : (
                  <span>✓ Sua vez: <strong>{stfRoleLabel(session.userRole, isSTF)}</strong></span>
                )}
              </p>
            </div>

            <PendingDecisions session={session} />

            {/* Ações Rápidas de Plenário / Ministro */}
            {(session.userRole === "ministro" || trial?.area === "stf_constitucional") ? (
              <div className="flex gap-1.5 overflow-x-auto pb-1 text-xs">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 py-0 border-violet-400 dark:border-violet-700 bg-violet-50/60 dark:bg-violet-950/40 hover:bg-violet-100 dark:hover:bg-violet-900 shrink-0 font-medium"
                  onClick={() => setMessage((prev) => prev ? `[PEDIDO DE APARTE]: Permite um breve aparte, Excelência? ${prev}` : `[PEDIDO DE APARTE]: Permite um breve aparte, eminente colega? `)}
                >
                  ✋ Pedir Aparte
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 py-0 border-indigo-400 dark:border-indigo-700 bg-indigo-50/60 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900 shrink-0 font-medium"
                  onClick={() => setMessage(`[VISTA]: Peço vista dos autos para exame mais aprofundado da matéria constitucional.`)}
                >
                  📖 Pedir Vista
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 py-0 border-emerald-500 dark:border-emerald-700 bg-emerald-100/70 dark:bg-emerald-950/50 hover:bg-emerald-200 dark:hover:bg-emerald-900 shrink-0 font-semibold"
                  onClick={() => setMessage((prev) => `[VOTO]: Voto pela PROCEDÊNCIA. ${prev}`)}
                >
                  ✅ {stfTally?.labels?.procedenteSingular ?? 'Procedência'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 py-0 border-rose-500 dark:border-rose-700 bg-rose-100/70 dark:bg-rose-950/50 hover:bg-rose-200 dark:hover:bg-rose-900 shrink-0 font-semibold"
                  onClick={() => setMessage((prev) => `[VOTO]: Voto pela IMPROCEDÊNCIA. ${prev}`)}
                >
                  ❌ {stfTally?.labels?.improcedenteSingular ?? 'Improcedência'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 py-0 border-amber-500 dark:border-amber-700 bg-amber-100/70 dark:bg-amber-950/50 hover:bg-amber-200 dark:hover:bg-amber-900 shrink-0 font-semibold"
                  onClick={() => setMessage((prev) => `[VOTO]: Voto pela PROCEDÊNCIA PARCIAL. ${prev}`)}
                >
                  ⚖️ {stfTally?.labels?.parcial ?? 'Parcial'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 py-0 border-teal-400 dark:border-teal-700 bg-teal-50/60 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900 shrink-0 font-medium"
                  title="Acompanha a posição já computada do Relator"
                  onClick={() => {
                    const relatorVote = stfTally?.votes?.find(
                      (v: any) => v.ministerName === stfTally?.relatorName || v.office === 'relator',
                    );
                    const positionText = relatorVote?.position === 'improcedente'
                      ? 'IMPROCEDÊNCIA'
                      : relatorVote?.position === 'parcial'
                        ? 'PROCEDÊNCIA PARCIAL'
                        : 'PROCEDÊNCIA';
                    setMessage((prev) => `[VOTO]: Acompanho o Relator e voto pela ${positionText}. ${prev}`);
                  }}
                >
                  🤝 Acompanhar Relator
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 py-0 border-rose-400 dark:border-rose-700 bg-rose-50/60 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900 shrink-0 font-medium"
                  onClick={() => setMessage((prev) => `[DIVERGÊNCIA]: Divirjo do Relator e voto pela IMPROCEDÊNCIA, pelos seguintes fundamentos: ${prev}`)}
                >
                  ⚔️ Abrir Divergência
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 py-0 border-amber-400 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900 shrink-0 font-medium"
                  onClick={() => setMessage((prev) => `[PROPOSTA DE TESE]: Proponho a fixação da seguinte tese com repercussão geral: "${prev}"`)}
                >
                  📜 Propor Tese
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={stfTally?.stage === 'votacao'}
                  className="h-7 text-[11px] px-2.5 py-0 border-fuchsia-400 dark:border-fuchsia-700 bg-fuchsia-50/60 dark:bg-fuchsia-950/40 hover:bg-fuchsia-100 dark:hover:bg-fuchsia-900 shrink-0 font-medium"
                  title="Requerimento ao Presidente: a abertura da votação é ato privativo da Presidência"
                  onClick={() => setMessage(`[PEDIDO DE VOTAÇÃO]: Senhor Presidente, encerrado o debate, solicito que se proceda à votação.`)}
                >
                  🗳️ Pedir Votação
                </Button>
                {stfTally?.tally.podeProclamar && !stfTally?.userIsPresident && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-[11px] px-2.5 py-0 border-amber-400 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900 shrink-0 font-medium"
                    title="Requerimento ao Presidente para proclamar o acórdão — a proclamação é privativa da Presidência"
                    onClick={() => setMessage(`[PEDIDO DE PROCLAMAÇÃO]: Senhor Presidente, formada a maioria, solicito a proclamação do acórdão.`)}
                  >
                    📣 Pedir Proclamação
                  </Button>
                )}
                {stfTally?.userIsPresident && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={proclamarMutation.isPending || session?.status === 'concluido'}
                    className="h-7 text-[11px] px-2.5 py-0 border-fuchsia-500 dark:border-fuchsia-700 bg-fuchsia-100/70 dark:bg-fuchsia-950/50 hover:bg-fuchsia-200 dark:hover:bg-fuchsia-900 shrink-0 font-semibold"
                    onClick={() => {
                      forceScrollRef.current = true;
                      proclamarMutation.mutate({ sessionId });
                    }}
                  >
                    {proclamarMutation.isPending ? '⏳ Proclamando...' : '🏛️ Proclamar Resultado'}
                  </Button>
                )}
              </div>
            ) : ["desembargador", "ministro_stj", "ministro_stf"].includes(session.userRole) ? (
              <div className="flex gap-1.5 overflow-x-auto pb-1 text-xs">
                {(votingAdmission ? ["aceitar", "recusar"] : ["manter", "reformar", "anular"]).map(vote => (
                  <Button
                    key={vote}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-[11px] px-2.5 py-0 shrink-0"
                    onClick={() => setMessage(`Voto por ${vote} ${votingAdmission ? "o recurso" : "a decisão"}.`)}
                  >
                    Voto: {vote}
                  </Button>
                ))}
              </div>
            ) : (
              <div className="flex gap-1.5 overflow-x-auto pb-1 text-xs">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 py-0 shrink-0"
                  onClick={() => setMessage((prev) => prev ? `Objeção, Excelência! ${prev}` : `Objeção, Excelência! `)}
                >
                  ⚡ Objeção, Excelência!
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] px-2.5 py-0 shrink-0"
                  onClick={() => setMessage((prev) => prev ? `Pela ordem, Excelência: ${prev}` : `Pela ordem, Excelência: `)}
                >
                  📢 Pela Ordem
                </Button>
              </div>
            )}

            {/* Composer Compacto */}
            <div className="flex gap-2 items-end">
              <Textarea
                placeholder={`Mensagem como ${roleLabels[session.userRole]}...`}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={isSending}
                className="flex-1 min-h-[48px] max-h-[120px] resize-none py-2 text-sm"
              />
              <Button
                onClick={handleSendMessage}
                disabled={!message.trim() || isSending}
                size="icon"
                className="h-[48px] w-[48px] shrink-0"
              >
                {isSending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
              </Button>
            </div>

            </>)}

            {/* Continuar Julgamento Compacto */}
            <div className="flex flex-col gap-1">
              {session.verdict || session.decisionDetails ? (
                <>
                <Button
                  variant="default"
                  className="w-full h-9 gap-2 bg-green-600 hover:bg-green-700 text-sm"
                  onClick={() => setShowFinalDecision(true)}
                >
                  <Gavel className="h-4 w-4" /> Ver Decisão Final
                </Button>
                {!isSTF && <RecursoButton session={session} onAppeal={() => setShowAppeal(true)} />}
                </>
              ) : (
                <Button
                  onClick={handleContinuarJulgamento}
                  disabled={continuarJulgamento.isPending || isDebouncing}
                  variant="outline"
                  className="w-full h-9 gap-2 text-sm"
                >
                  {continuarJulgamento.isPending ? (
                    <><Loader2 className="h-4 w-4 animate-spin" /> Gerando...</>
                  ) : (
                    <><PlayCircle className="h-4 w-4" /> Continuar Julgamento</>
                  )}
                </Button>
              )}
            </div>
          </div>
        </div>
      </main>

      <Dialog
        open={!!confrontEvidence}
        onOpenChange={(open) => {
          if (!open) {
            setConfrontEvidence(null);
            setConfrontText("");
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Confrontar prova</DialogTitle>
            <DialogDescription>
              Registre a contradição ou o questionamento sobre "{confrontEvidence?.title}". O confronto entra nos autos e na audiência.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            placeholder="Ex.: A testemunha disse na polícia que o horário era 23h47, mas hoje afirmou 22h30."
            value={confrontText}
            onChange={(e) => setConfrontText(e.target.value)}
            className="min-h-[110px]"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setConfrontEvidence(null)}>
              Cancelar
            </Button>
            <Button
              size="sm"
              disabled={confrontText.trim().length < 3 || confrontarMutation.isPending}
              onClick={() => confrontarMutation.mutate({
                evidenceId: confrontEvidence.id,
                sessionId,
                texto: confrontText.trim(),
              })}
            >
              {confrontarMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Registrar confronto"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
