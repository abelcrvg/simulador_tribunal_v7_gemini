import { isAppellateJudge, sideOfRole, type AppealSide } from "./appellate";

const LEVELS = [
  { nome: "Iniciante", xp: 0, dificuldade: "facil" },
  { nome: "Em ascensão", xp: 80, dificuldade: "medio" },
  { nome: "Experiente", xp: 220, dificuldade: "medio" },
  { nome: "Renomado", xp: 450, dificuldade: "dificil" },
  { nome: "Lenda do tribunal", xp: 900, dificuldade: "dificil" },
] as const;

export type CareerEntry = { sessionId: number; titulo: string; instancia: string; papel: string; resultado: string; xp: number };

const veredictoOf = (session: any): string => {
  try {
    return String(JSON.parse(session.decisionDetails || "{}").veredicto || "");
  } catch {
    return "";
  }
};

/** Quem venceu na 1ª instância, pelo veredicto ou pelo texto da sentença. */
export function winnerOf(session: any): AppealSide | null {
  const source = veredictoOf(session) || String(session.verdict || "");
  const text = source.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const main = text.match(/julgo[^.;]{0,120}/)?.[0] ?? text;
  if (/improcedente|absolv|inocente/.test(main)) return "defesa";
  return /procedente|conden|culpad/.test(main) ? "acusacao" : null;
}

/** Calculada a partir dos julgamentos: nada a salvar e nada a perder. */
export function buildCareer(sessions: any[], appeals: any[], titles: Map<number, string>) {
  const appealById = new Map(appeals.map(a => [Number(a.id), a]));
  // Versões antigas gravavam os votos sem julgar o recurso: esses não contam.
  const judged = new Set(sessions.filter(s => s.appealId && s.decisionDetails).map(s => Number(s.appealId)));
  const entries: CareerEntry[] = [];
  const total = { vitorias: 0, derrotas: 0, acordos: 0, julgados: 0, mantidas: 0, derrubadas: 0 };

  for (const s of sessions) {
    if (!s.decisionDetails && !s.verdict) continue;
    const appeal = s.appealId ? appealById.get(Number(s.appealId)) : null;
    const side = sideOfRole(s.userRole);
    let resultado = "Participou";
    let xp = 5;
    if (s.acordo?.status === "homologado") {
      total.acordos++;
      [resultado, xp] = ["Acordo", 20];
    } else if (s.userRole === "juiz" || s.userRole === "ministro" || isAppellateJudge(s.userRole)) {
      total.julgados++;
      [resultado, xp] = ["Julgou", 20];
    } else if (side && s.instancia !== "terceira") {
      const winner = appeal
        ? appeal.decisao === "manter" ? (appeal.recorrente === "defesa" ? "acusacao" : "defesa") : appeal.recorrente
        : winnerOf(s);
      if (winner) {
        const won = winner === side;
        total[won ? "vitorias" : "derrotas"]++;
        const bonus = s.instancia === "supremo" ? 30 : s.instancia === "superior" ? 20 : s.instancia === "segunda" ? 10 : 0;
        [resultado, xp] = won ? ["Vitória", 30 + bonus] : ["Derrota", 10];
      }
    }
    // Decisão do usuário como juiz, conferida pela instância de cima.
    const reviewed = appeals.find(a => Number(a.sessionId) === Number(s.id) && a.decisao && judged.has(Number(a.id)));
    if (reviewed && (s.userRole === "juiz" || isAppellateJudge(s.userRole))) {
      const kept = reviewed.decisao === "manter";
      total[kept ? "mantidas" : "derrubadas"]++;
      resultado += kept ? " (decisão mantida no recurso)" : " (decisão derrubada no recurso)";
      if (kept) xp += 15;
    }
    entries.push({
      sessionId: Number(s.id), titulo: titles.get(Number(s.trialId)) || `Sessão ${s.id}`,
      instancia: String(s.instancia || "primeira"), papel: String(s.userRole), resultado, xp,
    });
  }

  const xp = entries.reduce((sum, e) => sum + e.xp, 0);
  const index = LEVELS.reduce((best, level, i) => (xp >= level.xp ? i : best), 0);
  const next = LEVELS[index + 1];
  return {
    xp, nivel: LEVELS[index].nome, dificuldade: LEVELS[index].dificuldade,
    proximo: next ? { nome: next.nome, falta: next.xp - xp, progresso: Math.round(((xp - LEVELS[index].xp) / (next.xp - LEVELS[index].xp)) * 100) } : null,
    total, entries,
  };
}
