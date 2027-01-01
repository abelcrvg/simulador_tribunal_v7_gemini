/** Regras das instâncias superiores: quem julga, quem fala e como se conta o voto. */

export type AppealVote = "manter" | "reformar" | "anular";
export type AppealSide = "defesa" | "acusacao";

export const COURTS = {
  segunda: {
    nome: "Tribunal de Justiça",
    ordem: "2ª instância",
    tipo: "apelacao",
    recurso: "apelação",
    juizRole: "desembargador",
    mpRole: "procurador_justica",
    titulo: "Des.",
    cargos: ["Relator", "Revisor", "Vogal"],
    foco: "Podem ser reexaminados tanto as provas já produzidas quanto a aplicação da lei.",
  },
  superior: {
    nome: "Superior Tribunal de Justiça (STJ)",
    ordem: "3ª instância",
    tipo: "recurso_especial",
    recurso: "recurso especial",
    juizRole: "ministro_stj",
    mpRole: "subprocurador_geral",
    titulo: "Min.",
    cargos: ["Relator", "2º julgador", "3º julgador", "4º julgador", "5º julgador"],
    foco: "Só se discute a interpretação da lei federal. As provas NÃO são reexaminadas.",
  },
} as const;

export type Court = (typeof COURTS)[keyof typeof COURTS];

export function courtOf(instancia?: string | null): Court | null {
  return instancia === "segunda" || instancia === "superior" ? COURTS[instancia] : null;
}

/** Para onde vai um recurso contra a decisão desta instância. */
export function nextInstance(instancia?: string | null): keyof typeof COURTS | null {
  if (!instancia || instancia === "primeira") return "segunda";
  return instancia === "segunda" ? "superior" : null;
}

const DEFENSE = ["advogado_defesa", "defensor_publico", "reu"];
const ACCUSATION = ["promotor", "assistente_acusacao", "vitima", "procurador_justica", "subprocurador_geral"];

export function sideOfRole(role?: string | null): AppealSide | null {
  if (DEFENSE.includes(role ?? "")) return "defesa";
  return ACCUSATION.includes(role ?? "") ? "acusacao" : null;
}

/** Áreas em que o Ministério Público acusa; nas demais, "acusacao" é a parte autora. */
export const isCriminalArea = (area?: string | null) =>
  !/civ|cdc|consum|famil|trabalh|veicul|tribut|admin|ambient|empresar|previd/i.test(area ?? "");

export function sideLabel(side: AppealSide, area?: string | null): string {
  return side === "defesa" ? "a defesa" : isCriminalArea(area) ? "a acusação" : "a parte autora";
}

export const isAppellateJudge = (role?: string | null) => role === "desembargador" || role === "ministro_stj";

/** Nomes prontos: a nova instância abre na hora, sem gastar chamada de IA. */
export const JUDGE_POOL = [
  ["Antônio Vilela", "Detalhista e apegado às provas dos autos."],
  ["Marta Siqueira", "Direta, cobra respostas objetivas dos advogados."],
  ["Otávio Brandão", "Garantista, atento a falhas no processo."],
  ["Regina Cavalcante", "Rigorosa com quem recorre sem apontar erro concreto."],
  ["Paulo Medeiros", "Conciliador, procura uma solução intermediária."],
  ["Lúcia Ferraz", "Preocupada com as consequências práticas da decisão."],
  ["Sérgio Amaral", "Tradicional, costuma prestigiar a decisão do juiz."],
  ["Helena Drummond", "Questionadora, gosta de testar os dois lados."],
  ["Caio Bittencourt", "Técnico, separa bem questão de fato e de direito."],
  ["Vera Montenegro", "Independente, diverge com frequência."],
] as const;

type Person = { name: string; role: string; isUser?: boolean | null; description?: string | null };
export type HearingStep = { person: Person; task: string; invite: string };

/** Ordem da sessão: relatório, quem recorreu, quem se defende e os julgadores. */
export function hearingSteps(people: Person[], recorrente: AppealSide): HearingStep[] {
  const judges = people.filter(p => isAppellateJudge(p.role));
  const relator = judges.find(p => /^relator/i.test(p.description ?? "")) ?? judges[0];
  const party = (side: AppealSide) => {
    const own = people.filter(p => sideOfRole(p.role) === side);
    return own.find(p => p.isUser) ?? own.find(p => !["reu", "vitima"].includes(p.role));
  };
  const appellant = party(recorrente);
  const appellee = party(recorrente === "defesa" ? "acusacao" : "defesa");
  const steps: HearingStep[] = [];
  if (relator) {
    steps.push({
      person: relator,
      task: "Leia o relatório: resuma o caso, o que foi decidido e o que o recurso pede. Não antecipe o voto. Termine passando a palavra a quem recorreu.",
      invite: "Você é o relator. Resuma o caso e o que o recurso pede.",
    });
  }
  if (appellant) {
    steps.push({
      person: appellant,
      task: "Você representa quem RECORREU. Aponte o erro concreto da decisão e peça que ela seja reformada ou anulada.",
      invite: "É a sua vez: explique por que a decisão deve mudar.",
    });
  }
  if (appellee) {
    steps.push({
      person: appellee,
      task: "Você representa o lado que GANHOU antes. Rebata os argumentos de quem recorreu e peça que a decisão seja mantida.",
      invite: "É a sua vez: explique por que a decisão deve ser mantida.",
    });
  }
  for (const person of judges.filter(p => p !== relator).slice(0, 2)) {
    steps.push({
      person,
      task: "Comente o ponto que mais pesa para você, ou aponte uma fraqueza em um dos argumentos. Não dê o voto final ainda.",
      invite: "É a sua vez: comente o recurso com os colegas.",
    });
  }
  return steps;
}

/** Próxima etapa. Etapa do usuário é oferecida uma vez e pode ser pulada. */
export function nextStep(steps: HearingStep[], spoke: Set<string>, userPassed: boolean): HearingStep | null {
  const last = steps.map(s => spoke.has(s.person.name)).lastIndexOf(true);
  return steps.find((step, i) =>
    !spoke.has(step.person.name) && (!step.person.isUser || (i > last && !userPassed))) ?? null;
}

/** Voto escrito pelo usuário julgador, se houver. */
export function parseAppealVote(text: string): AppealVote | null {
  const plain = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const vote = plain.match(/\b(?:voto|acompanho)\b[^.!?\n]{0,80}/)?.[0];
  if (!vote) return null;
  const change = /\b(?:nao|contra)\b[^,]{0,25}(?:reform|anul|prover|provimento)/;
  if (/manter|manuten|mantenho|neg(?:o|ar|ando) (?:o )?provimento|desprov/.test(vote) || change.test(vote)) return "manter";
  if (/anul/.test(vote)) return "anular";
  return /reform|(?:dar|dou|dando) (?:parcial )?provimento|prover|provejo/.test(vote) ? "reformar" : null;
}

/** Empate mantém a decisão. Reformar e anular somam contra ela. */
export function tallyAppeal(votes: AppealVote[]) {
  const count = (vote: AppealVote) => votes.filter(v => v === vote).length;
  const placar = { manter: count("manter"), reformar: count("reformar"), anular: count("anular") };
  const half = votes.length / 2;
  const decisao: AppealVote =
    placar.anular > half ? "anular" : placar.reformar + placar.anular > half ? "reformar" : "manter";
  return { decisao, placar };
}
