import { api, type Order, type Part } from "../api.ts";
import { formatBRL, formatISODateBR, formatDateBR, parseDateBR } from "../../shared/format.ts";
import { hojeISO } from "../lib/os.ts";
import { useAsync } from "../lib/use-async.ts";
import type { Modulo } from "../lib/modulos.ts";
import { useState } from "preact/hooks";
import { Cabecalho, Cartao, Corpo, Lista } from "./ui.tsx";

interface Resumo {
  total_dia: number;
  abertas: number;
  proximas: Order[];
}

interface Retorno {
  clientes?: { nome: string; telefone: string; dias_sem_visita: number }[];
}

export function HojeView(props: { onIr: (id: Modulo) => void }) {
  const [dateBR, setDateBR] = useState(formatISODateBR(hojeISO()));
  const dateISO = parseDateBR(dateBR) ?? hojeISO();
  const carga = useAsync(async () => {
    const [resumo, pecas, retorno] = await Promise.all([
      api<Resumo>("GET", `/api/owner/resumo?data=${dateISO}`),
      api<{ parts: Part[] }>("GET", "/api/parts"),
      api<Retorno>("GET", "/api/owner/retencao").catch(() => ({ clientes: [] })),
    ]);
    return { resumo, pecas: pecas.parts, retorno: retorno.clientes ?? [] };
  }, [dateISO]);

  const baixo = (carga.data?.pecas ?? []).filter((p) => p.stock <= p.low_stock_alert);
  const proximas = carga.data?.resumo.proximas ?? [];

  return (
    <section>
      <Cabecalho titulo="Hoje" detalhe="Fila do dia, dinheiro e quem está para voltar." />
      <label class="label" htmlFor="dia-hoje">Dia</label>
      <input
        id="dia-hoje"
        class="field"
        inputMode="numeric"
        value={dateBR}
        onInput={(e) => setDateBR(formatDateBR((e.target as HTMLInputElement).value))}
      />
      <div class="mt-4">
        <Corpo
          carregando={carga.carregando}
          erro={carga.erro}
          onTentar={carga.recarregar}
          vazio={!carga.carregando && !carga.erro && proximas.length === 0 && baixo.length === 0 && (carga.data?.retorno.length ?? 0) === 0 && Number(carga.data?.resumo.total_dia ?? 0) === 0}
          vazioTitulo="Dia livre"
          vazioTexto="Nada na fila neste dia. Quando entrar uma ordem, ela aparece aqui."
          vazioAcao="Ver ordens"
          onVazio={() => props.onIr("ordens")}
        >
          {carga.data && (
            <div>
              <div class="grid grid-cols-2 gap-3">
                <div class="card" style={{ background: "var(--color-brand)", color: "var(--color-canvas)" }}>
                  <p class="text-caption" style={{ color: "var(--color-subtle)" }}>Total do dia</p>
                  <p class="font-mono mt-1" style={{ fontSize: 28, fontWeight: 700 }}>{formatBRL(Number(carga.data.resumo.total_dia ?? 0))}</p>
                </div>
                <Cartao>
                  <p class="text-caption">Em aberto</p>
                  <p class="text-title mt-1">{String(carga.data.resumo.abertas ?? 0)}</p>
                </Cartao>
              </div>
              {baixo.length > 0 && (
                <p class="status-warn mt-4 rounded-[12px] p-4 text-label">
                  Estoque baixo: {baixo.map((p) => `${p.name}${p.medida ? ` ${p.medida}` : ""} (${p.stock})`).join(", ")}
                </p>
              )}
              <div class="mt-6 mb-3 flex items-end justify-between">
                <h2 class="text-heading">Próximos serviços</h2>
                <button type="button" class="link-quiet" onClick={() => props.onIr("ordens")}>Ver ordens</button>
              </div>
              {proximas.length === 0 ? (
                <p class="text-caption">Nada agendado neste dia.</p>
              ) : (
                <Lista>
                  {proximas.map((o) => (
                    <Cartao key={o.id} onClick={() => props.onIr("ordens")}>
                      <p class="text-label text-brand font-mono">{o.identifier} · {o.plate}</p>
                      <p class="text-heading mt-1">{o.client_name}</p>
                      <p class="text-caption">{o.service_names}</p>
                      <p class="text-caption mt-1">
                        <span class="font-mono">{o.start_time} às {o.end_time}</span>
                        {o.mechanic_name ? ` · ${o.mechanic_name}` : ""}
                      </p>
                    </Cartao>
                  ))}
                </Lista>
              )}
              {(carga.data.retorno.length > 0) && (
                <div class="mt-8">
                  <div class="mb-3 flex items-end justify-between">
                    <h2 class="text-heading">Hora de voltar</h2>
                    <button type="button" class="link-quiet" onClick={() => props.onIr("retorno")}>Ver lista</button>
                  </div>
                  <Lista>
                    {carga.data.retorno.slice(0, 3).map((c) => (
                      <Cartao key={c.telefone}>
                        <p class="text-heading">{c.nome}</p>
                        <p class="text-caption">{c.dias_sem_visita} dias sem visita</p>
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
