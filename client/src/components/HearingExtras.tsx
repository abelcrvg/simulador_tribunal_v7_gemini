import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

const RESULT: Record<string, string> = {
  homologado: "Acordo aprovado. O processo terminou.",
  contraproposta: "A outra parte fez uma contraproposta. Responda acima do campo de mensagem.",
  aguardando_juiz: "As partes combinaram um acordo. Falta a sua aprovação.",
  recusado: "Sem acordo. O julgamento continua.",
};

function useAgreement(onDone?: () => void) {
  const utils = trpc.useUtils();
  return trpc.agreement.act.useMutation({
    onSuccess: async data => {
      toast.info(RESULT[data.status], { duration: 7000, position: "top-center", style: { pointerEvents: "none" } });
      onDone?.();
      await Promise.all([utils.session.getById.invalidate(), utils.message.list.invalidate(), utils.agreement.info.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });
}

/** Proposta de acordo da parte, ou tentativa de conciliação do juiz. */
export function AcordoForm({ sessionId, isJudge, onDone }: { sessionId: number; isJudge: boolean; onDone: () => void }) {
  const [termos, setTermos] = useState("");
  const { data: info, isLoading } = trpc.agreement.info.useQuery({ sessionId });
  const act = useAgreement(onDone);

  if (isLoading || !info) return <Loader2 className="mx-auto h-6 w-6 animate-spin" />;
  if (info.block) return <p className="text-sm text-muted-foreground">{info.block}</p>;
  if (["contraproposta", "aguardando_juiz"].includes(info.acordo?.status)) {
    return <p className="text-sm">Há uma proposta esperando a sua resposta. Use os botões acima do campo de mensagem.</p>;
  }

  return (
    <form
      className="space-y-4"
      onSubmit={e => {
        e.preventDefault();
        act.mutate({ sessionId, action: isJudge ? "conciliar" : "propor", termos: isJudge ? undefined : termos });
      }}
    >
      {isJudge ? (
        <p className="text-sm text-muted-foreground">As partes vão negociar. Se combinarem algo, você decide se aprova.</p>
      ) : (
        <div>
          <label htmlFor="termos" className="mb-2 block text-sm font-semibold">O que cada lado faz, quanto e até quando?</label>
          <Textarea
            id="termos"
            value={termos}
            onChange={e => setTermos(e.target.value)}
            minLength={10}
            maxLength={1500}
            required
            className="min-h-[120px]"
            placeholder={info.criminal
              ? "Ex.: o réu confessa, devolve o valor em 3 parcelas e presta 6 meses de serviço comunitário."
              : "Ex.: pagamento de R$ 8.000 em 4 parcelas mensais, e o processo termina."}
          />
          <p className="mt-1 text-xs text-muted-foreground">O juiz ainda precisa aprovar. São até 3 tentativas, e acordo aprovado não admite recurso.</p>
        </div>
      )}
      <Button type="submit" className="w-full" disabled={act.isPending}>
        {act.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        {act.isPending ? "Negociando..." : isJudge ? "Propor conciliação" : "Enviar proposta"}
      </Button>
    </form>
  );
}

/** Decisões que esperam o usuário: contraproposta, acordo a aprovar e fato novo. */
export function PendingDecisions({ session }: { session: any }) {
  const utils = trpc.useUtils();
  const sessionId = Number(session.id);
  const act = useAgreement();
  const surprise = trpc.agreement.decideSurprise.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.session.getById.invalidate(), utils.message.list.invalidate(), utils.evidence.list.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });
  const isJudge = session.userRole === "juiz";
  const dealStatus = session.acordo?.status;
  const showDeal = isJudge ? dealStatus === "aguardando_juiz" : dealStatus === "contraproposta";
  const showSurprise = isJudge && session.surpresa?.status === "pendente";
  if (session.verdict || session.decisionDetails || (!showDeal && !showSurprise)) return null;

  const box = "rounded-lg border bg-muted/50 p-2 text-sm";
  return (
    <>
      {showDeal && (
        <div className={box}>
          <p className="max-h-24 overflow-y-auto"><strong>{isJudge ? "Acordo das partes" : "Contraproposta"}:</strong> {session.acordo.termos}</p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" className="flex-1" disabled={act.isPending} onClick={() => act.mutate({ sessionId, action: isJudge ? "homologar" : "aceitar" })}>
              {isJudge ? "Aprovar acordo" : "Aceitar"}
            </Button>
            <Button size="sm" variant="outline" className="flex-1" disabled={act.isPending} onClick={() => act.mutate({ sessionId, action: "recusar" })}>
              {isJudge ? "Não aprovar" : "Recusar"}
            </Button>
          </div>
        </div>
      )}
      {showSurprise && (
        <div className={box}>
          <p className="max-h-24 overflow-y-auto"><strong>Fato novo:</strong> {session.surpresa.titulo}</p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" className="flex-1" disabled={surprise.isPending} onClick={() => surprise.mutate({ sessionId, admitir: true })}>Aceitar no processo</Button>
            <Button size="sm" variant="outline" className="flex-1" disabled={surprise.isPending} onClick={() => surprise.mutate({ sessionId, admitir: false })}>Recusar</Button>
          </div>
        </div>
      )}
    </>
  );
}

export function useTrialDownload() {
  return trpc.career.exportText.useMutation({
    onSuccess: ({ filename, text }) => {
      // O BOM faz leitores simples do Android reconhecerem os acentos.
      const url = URL.createObjectURL(new Blob(["\ufeff", text], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success("Julgamento salvo em Downloads.");
    },
    onError: error => toast.error(error.message),
  });
}
