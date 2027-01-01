import { expect, it } from "vitest";
import { buildProgressDirective, isRepeatedSpeech, leastRecentSpeaker } from "./loop-guard";

const said = [{ role: "promotor", senderName: "Bruno", isAI: true, content: "Peço ao promotor que esclareça se a contribuição de 0,5% é tributo ou cooperação federativa." }];

it("pega a mesma pergunta reescrita, sem barrar assunto novo", () => {
  expect(isRepeatedSpeech("Solicito ao promotor que esclareça se essa contribuição de 0,5% configura tributo ou instrumento de cooperação federativa.", said)).toBe(true);
  expect(isRepeatedSpeech("O promotor pode explicar qual laudo mostra o impacto da contribuição nos municípios pequenos?", said)).toBe(false);
});

it("não compara com a fala do usuário", () => {
  expect(isRepeatedSpeech(said[0].content, [{ ...said[0], isAI: false }])).toBe(false);
});

it("escolhe quem está há mais tempo calado", () => {
  expect(leastRecentSpeaker([{ name: "Bruno" }, { name: "Carla" }], said)?.name).toBe("Carla");
});

it("avisa o Diretor quando o usuário já passou a vez", () => {
  const text = buildProgressDirective({ messages: said, participants: [{ name: "Carla", role: "testemunha" }], isSTF: false, userPassed: true });
  expect(text).toContain("Ainda não falaram: Carla");
  expect(text).toContain("já teve a palavra");
});
