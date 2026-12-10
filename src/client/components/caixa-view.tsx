import { useState } from "preact/hooks";
import { api } from "../api.ts";
import { formatBRL, formatDateBR, formatISODateBR, parseDateBR } from "../../shared/format.ts";
import { hojeISO } from "../lib/os.ts";
import { useAsync } from "../lib/use-async.ts";
import { Cabecalho, Cartao, Corpo, Lista } from "./ui.tsx";

interface Caixa {
  total: number;
  por_forma?: Record<string, number>;
  comissao_total?: number;
  comissao_por_mecanico?: Record<string, number>;
}

const FORMAS: Record<string, string> = {
  pix: "Pix",
  dinheiro: "Dinheiro",
  cartao: "Cartão",
};

export function CaixaView() {
  const [dateBR, setDateBR] = useState(formatISODateBR(hojeISO()));
  const dateISO = parseDateBR(dateBR) ?? hojeISO();
  const carga = useAsync(async () => {
    const d = await api<{ caixa: Caixa }>("GET", `/api/owner/caixa?data=${dateISO}`);
    return d.caixa;
  }, [dateISO]);

  const formas = Object.entries(carga.data?.por_forma ?? {});
  const comissoes = Object.entries(carga.data?.comissao_por_mecanico ?? {});
  const vazio = formas.length === 0 && comissoes.length === 0 && Number(carga.data?.total ?? 0) === 0;

  return (
    <section>
      <Cabecalho titulo="Caixa" detalhe="O que entrou nas entregas do dia." />
      <label class="label" htmlFor="dia-caixa">Dia</label>
      <input id="dia-caixa" class="field" inputMode="numeric" value={dateBR} onInput={(e) => setDateBR(formatDateBR((e.target as HTMLInputElement).value))} />
      <div class="mt-4">
        <Corpo
          carregando={carga.carregando}
          erro={carga.erro}
          onTentar={carga.recarregar}
          vazio={!carga.carregando && !carga.erro && vazio}
          vazioTitulo="Nenhuma entrega neste dia"
          vazioTexto="Quando uma ordem for marcada como entregue, o valor entra aqui, separado por Pix, dinheiro ou cartão."
        >
          {carga.data && (
            <div>
              <div class="card" style={{ background: "var(--color-brand)", color: "var(--color-canvas)" }}>
                <p class="text-caption" style={{ color: "var(--color-subtle)" }}>Recebido em {formatISODateBR(dateISO)}</p>
                <p class="font-mono mt-1" style={{ fontSize: 32, fontWeight: 700 }}>{formatBRL(Number(carga.data.total ?? 0))}</p>
              </div>
              <h2 class="text-heading mt-6">Por forma</h2>
              <div class="mt-3">
                <Lista>
                  {formas.map(([forma, valor]) => (
                    <Cartao key={forma}>
                      <div class="flex items-center justify-between">
                        <p class="text-label">{FORMAS[forma] ?? forma}</p>
                        <p class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</p>
                      </div>
                    </Cartao>
                  ))}
                </Lista>
              </div>
              <h2 class="text-heading mt-6">Comissão por borracheiro</h2>
              {comissoes.length === 0 ? (
                <p class="text-caption mt-2">Nenhuma comissão neste dia.</p>
              ) : (
                <div class="mt-3">
                  <Lista>
                    {comissoes.map(([nome, valor]) => (
                      <Cartao key={nome}>
                        <div class="flex items-center justify-between">
                          <p class="text-label">{nome}</p>
                          <p class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</p>
                        </div>
                      </Cartao>
                    ))}
                  </Lista>
                </div>
              )}
            </div>
          )}
        </Corpo>
      </div>
    </section>
  );
}
