import { useState } from "preact/hooks";
import { api } from "../api.ts";
import { formatBRL, formatDateBR, formatISODateBR, parseDateBR } from "../../shared/format.ts";
import { usePlano } from "../lib/plano.tsx";
import { useAsync } from "../lib/use-async.ts";
import { Cabecalho, Cartao, Corpo, Esqueleto, Lista } from "./ui.tsx";
import { Cadeado } from "./cadeado.tsx";

interface Relatorio {
  de: string;
  ate: string;
  porBorracheiro: { nome: string; ordens: number; receita: number; comissao: number }[];
  porServico: { nome: string; vezes: number; receita: number }[];
  picos: { hora: string; ordens: number }[];
}

function inicioDoMes(): string {
  const d = new Date();
  return formatISODateBR(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`);
}

function hoje(): string {
  const d = new Date();
  return formatISODateBR(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
}

export function RelatoriosView() {
  const { plano } = usePlano();
  const [de, setDe] = useState(inicioDoMes());
  const [ate, setAte] = useState(hoje());
  const deISO = parseDateBR(de);
  const ateISO = parseDateBR(ate);
  const liberado = Boolean(plano?.recursos.relatorios);
  const carga = useAsync(async () => {
    if (!liberado || !deISO || !ateISO) return null;
    return api<Relatorio>("GET", `/api/owner/relatorios?de=${deISO}&ate=${ateISO}`);
  }, [liberado, deISO, ateISO]);

  if (!plano) {
    return <section><Esqueleto linhas={3} /></section>;
  }

  if (!plano.recursos.relatorios) {
    return (
      <section>
        <Cabecalho titulo="Relatórios" detalhe="OS, receita e os horários mais cheios." />
        <Cadeado
          titulo="Relatórios ficam no plano pago"
          texto="Por borracheiro, por serviço e pelos horários de pico da semana. O caixa do dia continua aberto no grátis."
          preco={plano.proposta.planoMensal}
        />
      </section>
    );
  }

  const dados = carga.data;
  return (
    <section>
      <Cabecalho titulo="Relatórios" detalhe="Só ordens entregues entram na receita." />
      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="label" htmlFor="rel-de">De</label>
          <input id="rel-de" class="field" inputMode="numeric" value={de} onInput={(e) => setDe(formatDateBR((e.target as HTMLInputElement).value))} />
        </div>
        <div>
          <label class="label" htmlFor="rel-ate">Até</label>
          <input id="rel-ate" class="field" inputMode="numeric" value={ate} onInput={(e) => setAte(formatDateBR((e.target as HTMLInputElement).value))} />
        </div>
      </div>
      <div class="mt-4">
        <Corpo
          carregando={carga.carregando}
          erro={carga.erro}
          onTentar={carga.recarregar}
          vazio={!carga.carregando && !carga.erro && !!dados && dados.porBorracheiro.length === 0 && dados.porServico.length === 0}
          vazioTitulo="Nada entregue neste período"
          vazioTexto="Quando uma ordem for entregue, a receita aparece aqui, por borracheiro e por serviço."
        >
          {dados && (
            <div class="grid gap-6">
              <div>
                <h2 class="text-heading">Por borracheiro</h2>
                <div class="mt-3"><Lista>
                  {dados.porBorracheiro.map((linha) => (
                    <Cartao key={linha.nome}>
                      <p class="text-heading">{linha.nome}</p>
                      <p class="text-caption">{linha.ordens} entregues</p>
                      <p class="font-mono mt-1" style={{ fontWeight: 700 }}>{formatBRL(Number(linha.receita))} · comissão {formatBRL(Number(linha.comissao))}</p>
                    </Cartao>
                  ))}
                </Lista></div>
              </div>
              <div>
                <h2 class="text-heading">Por serviço</h2>
                <div class="mt-3"><Lista>
                  {dados.porServico.map((linha) => (
                    <Cartao key={linha.nome}>
                      <div class="flex items-center justify-between gap-3">
                        <div>
                          <p class="text-heading">{linha.nome}</p>
                          <p class="text-caption">{linha.vezes} vezes</p>
                        </div>
                        <p class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(Number(linha.receita))}</p>
                      </div>
                    </Cartao>
                  ))}
                </Lista></div>
              </div>
              <div>
                <h2 class="text-heading">Horários mais cheios</h2>
                <div class="mt-3"><Lista>
                  {dados.picos.map((linha) => (
                    <Cartao key={linha.hora}>
                      <div class="flex items-center justify-between">
                        <p class="font-mono text-heading">{linha.hora}h</p>
                        <p class="text-label">{linha.ordens} atendimentos</p>
                      </div>
                    </Cartao>
                  ))}
                </Lista></div>
              </div>
            </div>
          )}
        </Corpo>
      </div>
    </section>
  );
}
