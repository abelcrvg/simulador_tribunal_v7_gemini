import { Link } from "wouter";
import { ArrowLeft, Loader2, Trophy } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const DIFFICULTY: Record<string, string> = { facil: "fáceis", medio: "médios", dificil: "difíceis" };
const COURT: Record<string, string> = {
  primeira: "1ª instância", segunda: "Tribunal de Justiça", superior: "STJ", supremo: "Recurso no STF", terceira: "STF",
};

export default function Career() {
  const { data, isLoading, error } = trpc.career.get.useQuery();

  return (
    <div className="min-h-screen bg-muted/30">
      <header className="border-b bg-card">
        <div className="container flex items-center justify-between py-3">
          <h1 className="flex items-center gap-2 text-xl font-bold"><Trophy className="h-6 w-6 text-primary" /> Minha carreira</h1>
          <Link href="/"><Button variant="ghost" className="min-h-[44px] gap-2"><ArrowLeft className="h-4 w-4" /> Início</Button></Link>
        </div>
      </header>
      <main className="container max-w-3xl space-y-4 py-6">
        {isLoading && <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />}
        {error && <p className="text-destructive">{error.message}</p>}
        {data && (
          <>
            <Card>
              <CardHeader>
                <CardTitle className="text-2xl">{data.nivel}</CardTitle>
                <CardDescription>
                  {data.xp} pontos{data.proximo ? `. Faltam ${data.proximo.falta} para "${data.proximo.nome}".` : ". Você chegou ao nível máximo."}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary" style={{ width: `${data.proximo?.progresso ?? 100}%` }} />
                </div>
                <p className="text-sm text-muted-foreground">No seu nível, recomendamos casos {DIFFICULTY[data.dificuldade]}.</p>
                <Link href={`/nova-sessao?dificuldade=${data.dificuldade}`}>
                  <Button className="w-full min-h-[44px]">Jogar um caso do meu nível</Button>
                </Link>
              </CardContent>
            </Card>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {([
                ["Vitórias", data.total.vitorias], ["Derrotas", data.total.derrotas], ["Acordos", data.total.acordos],
                ["Casos julgados", data.total.julgados], ["Decisões mantidas", data.total.mantidas], ["Decisões derrubadas", data.total.derrubadas],
              ] as const).map(([label, value]) => (
                <Card key={label} className="gap-1 p-4">
                  <p className="text-2xl font-bold">{value}</p>
                  <p className="text-sm text-muted-foreground">{label}</p>
                </Card>
              ))}
            </div>

            <Card>
              <CardHeader><CardTitle>Casos terminados</CardTitle></CardHeader>
              <CardContent>
                {data.entries.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Termine um julgamento para começar a sua carreira.</p>
                ) : (
                  <ul className="divide-y">
                    {data.entries.map(entry => (
                      <li key={entry.sessionId} className="py-3">
                        <Link href={`/julgamento/${entry.sessionId}`} className="font-medium hover:underline">{entry.titulo}</Link>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                          <Badge variant="outline">{COURT[entry.instancia] ?? entry.instancia}</Badge>
                          <span>{entry.resultado}</span>
                          <span className="text-muted-foreground">+{entry.xp}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
