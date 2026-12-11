import { useState } from "preact/hooks";
import { api, textoErro, type Mecanico, type Order, type Part, type Servico } from "../api.ts";
import { formatBRL, formatDateBR, formatISODateBR, formatPhoneBR, formatPlacaBR, parseDateBR } from "../../shared/format.ts";
import { FILTROS_OS, PROXIMA_ACAO, hojeISO } from "../lib/os.ts";
import { useAsync } from "../lib/use-async.ts";
import { usePlano } from "../lib/plano.tsx";
import { Aviso, Cabecalho, Campo, Cartao, Corpo, Lista, Voltar } from "./ui.tsx";

type Modo = "lista" | "nova" | "detalhe";

export function OrdensView() {
  const { plano, recarregar } = usePlano();
  const [modo, setModo] = useState<Modo>("lista");
  const [dateBR, setDateBR] = useState(formatISODateBR(hojeISO()));
  const [filtro, setFiltro] = useState("");
  const [detalhe, setDetalhe] = useState<Order | null>(null);
  const [erroAcao, setErroAcao] = useState("");
  const [forma, setForma] = useState("pix");
  const [pecaId, setPecaId] = useState(0);
  const [pecaQtd, setPecaQtd] = useState("1");
  const dateISO = parseDateBR(dateBR) ?? hojeISO();

  const carga = useAsync(async () => {
    const [ordens, pecas, servicos, equipe] = await Promise.all([
      api<{ orders: Order[] }>("GET", `/api/orders?data=${dateISO}`),
      api<{ parts: Part[] }>("GET", "/api/parts"),
      api<{ services: Servico[] }>("GET", "/api/services"),
      api<{ mechanics: Mecanico[] }>("GET", "/api/mechanics"),
    ]);
    return { ordens: ordens.orders, pecas: pecas.parts, servicos: servicos.services, equipe: equipe.mechanics };
  }, [dateISO]);

  const visiveis = (carga.data?.ordens ?? []).filter((o) => !filtro || o.status === filtro);

  async function abrir(id: number) {
    setErroAcao("");
    try {
      const d = await api<{ order: Order }>("GET", `/api/orders/${id}`);
      setDetalhe(d.order);
      setForma(d.order.forma_pagamento || "pix");
      setModo("detalhe");
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  async function mudarStatus(order: Order, status: string) {
    setErroAcao("");
    const body: Record<string, string> = { status };
    if (status === "entregue") body.forma_pagamento = forma || "pix";
    try {
      const d = await api<{ order: Order }>("PATCH", `/api/orders/${order.id}/status`, body);
      setDetalhe(d.order);
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  async function confirmarSinal(order: Order) {
    setErroAcao("");
    try {
      await api("POST", `/api/orders/${order.id}/sinal-confirmado`);
      await abrir(order.id);
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  async function incluirPeca(order: Order) {
    setErroAcao("");
    const qty = Number(pecaQtd);
    if (!pecaId || !Number.isFinite(qty) || qty < 1) {
      setErroAcao("Escolha a peça e a quantidade.");
      return;
    }
    try {
      const d = await api<{ order: Order }>("POST", `/api/orders/${order.id}/pecas`, { part_id: pecaId, quantity: qty });
      setDetalhe(d.order);
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  if (modo === "nova") {
    return (
      <NovaOrdem
        servicos={carga.data?.servicos ?? []}
        equipe={carga.data?.equipe ?? []}
        bloqueio={plano?.bloqueiaNovaAbertura ? plano.bloqueio : ""}
        onVoltar={() => setModo("lista")}
        onCriada={() => { setModo("lista"); carga.recarregar(); recarregar(); }}
      />
    );
  }

  if (modo === "detalhe" && detalhe) {
    const acoes = PROXIMA_ACAO[detalhe.status] ?? [];
    const aberta = detalhe.status !== "entregue" && detalhe.status !== "cancelado";
    return (
      <section>
        <Voltar onClick={() => setModo("lista")} rotulo="Voltar às ordens" />
        <p class="text-label text-brand font-mono">{detalhe.identifier} · {detalhe.plate}</p>
        <h1 class="text-title mt-1">{detalhe.client_name}</h1>
        <p class="text-caption mt-1">
          {detalhe.vehicle_brand} {detalhe.vehicle_model} · {formatISODateBR(detalhe.scheduled_date)} ·{" "}
          <span class="font-mono">{detalhe.start_time} às {detalhe.end_time}</span>
        </p>
        <p class="text-heading font-mono mt-3" style={{ fontWeight: 700 }}>{formatBRL(detalhe.total_price)}</p>
        <p class="text-label mt-2">{detalhe.status_label}</p>
        {erroAcao ? <div class="mt-3"><Aviso>{erroAcao}</Aviso></div> : null}
        {(detalhe.sinal_status === "aguardando" || detalhe.sinal_status === "pendente") && (
          <button type="button" class="btn-secondary mt-3" onClick={() => confirmarSinal(detalhe)}>Confirmar sinal Pix</button>
        )}
        {detalhe.status === "pronto" && (
          <div class="mt-3">
            <label class="label" htmlFor="forma-pg">Forma de pagamento</label>
            <select id="forma-pg" class="field" value={forma} onChange={(e) => setForma((e.target as HTMLSelectElement).value)}>
              <option value="pix">Pix</option>
              <option value="dinheiro">Dinheiro</option>
              <option value="cartao">Cartão</option>
            </select>
          </div>
        )}
        <div class="mt-3 flex flex-wrap gap-2">
          {acoes.map((a) => (
            <button
              key={a.status}
              type="button"
              class={a.status === "cancelado" ? "btn-secondary" : "btn-primary"}
              style={{ width: "auto", padding: "0 16px" }}
              onClick={() => mudarStatus(detalhe, a.status)}
            >
              {a.rotulo}
            </button>
          ))}
        </div>
        <h2 class="text-heading mt-6">Serviços</h2>
        <ul class="mt-2 grid gap-2">
          {(detalhe.services ?? []).map((s) => (
            <li key={s.id} class="card text-label">{s.name} · {formatBRL(s.price)} · {s.duration} min</li>
          ))}
          {(detalhe.services ?? []).length === 0 && <li class="text-caption">Nenhum serviço nesta ordem.</li>}
        </ul>
        <h2 class="text-heading mt-6">Peças e pneus</h2>
        <ul class="mt-2 grid gap-2">
          {(detalhe.parts ?? []).map((p) => (
            <li key={p.id} class="card text-label">{p.name} × {p.quantity} · {formatBRL(p.price)}</li>
          ))}
          {(detalhe.parts ?? []).length === 0 && <li class="text-caption">Nenhuma peça nesta ordem.</li>}
        </ul>
        {aberta && (
          <div class="mt-3 grid gap-2">
            <label class="label" htmlFor="peca-os">Incluir peça</label>
            <select id="peca-os" class="field" value={pecaId || ""} onChange={(e) => setPecaId(Number((e.target as HTMLSelectElement).value))}>
              <option value="">Escolha a peça</option>
              {(carga.data?.pecas ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.medida ? ` ${p.medida}` : ""} · estoque {p.stock}</option>
              ))}
            </select>
            <Campo id="qtd-peca" rotulo="Quantidade" value={pecaQtd} inputMode="numeric" onInput={setPecaQtd} />
            <button type="button" class="btn-primary" onClick={() => incluirPeca(detalhe)}>Incluir na ordem</button>
          </div>
        )}
      </section>
    );
  }

  return (
    <section>
      <Cabecalho titulo="Ordens" detalhe="Abra, acompanhe e entregue o serviço." acao="Nova ordem" onAcao={() => { setErroAcao(""); setModo("nova"); }} />
      <label class="label" htmlFor="dia-os">Dia</label>
      <input id="dia-os" class="field" inputMode="numeric" value={dateBR} onInput={(e) => setDateBR(formatDateBR((e.target as HTMLInputElement).value))} />
      <div class="mt-3 flex flex-wrap gap-2">
        {FILTROS_OS.map((f) => (
          <button key={f.id || "todas"} type="button" class={`chip ${filtro === f.id ? "active" : ""}`} onClick={() => setFiltro(f.id)}>
            {f.nome}
          </button>
        ))}
      </div>
      {erroAcao ? <div class="mt-3"><Aviso>{erroAcao}</Aviso></div> : null}
      <div class="mt-4">
        <Corpo
          carregando={carga.carregando}
          erro={carga.erro}
          onTentar={carga.recarregar}
          vazio={!carga.carregando && !carga.erro && visiveis.length === 0}
          vazioTitulo="Nenhuma ordem neste dia"
          vazioTexto="Abra uma ordem quando o cliente chegar, ou mude o dia e o filtro."
          vazioAcao="Nova ordem"
          onVazio={() => setModo("nova")}
        >
          <Lista>
            {visiveis.map((o) => (
              <Cartao key={o.id} onClick={() => abrir(o.id)}>
                <div class="flex items-start justify-between gap-3">
                  <div>
                    <p class="text-label text-brand font-mono">{o.identifier} · {o.plate}</p>
                    <p class="text-heading mt-1">{o.client_name}</p>
                    <p class="text-caption">{o.service_names}</p>
                    <p class="text-caption mt-1"><span class="font-mono">{o.start_time} às {o.end_time}</span> · {o.mechanic_name ?? "a definir"}</p>
                  </div>
                  <span class="text-caption shrink-0 rounded-[12px] bg-subtle px-3 py-2 font-semibold">{o.status_label}</span>
                </div>
                <p class="text-heading font-mono mt-3" style={{ fontWeight: 700 }}>{formatBRL(o.total_price)}</p>
              </Cartao>
            ))}
          </Lista>
        </Corpo>
      </div>
    </section>
  );
}

function NovaOrdem(props: {
  servicos: Servico[];
  equipe: Mecanico[];
  bloqueio: string;
  onVoltar: () => void;
  onCriada: () => void;
}) {
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [placa, setPlaca] = useState("");
  const [marca, setMarca] = useState("");
  const [modelo, setModelo] = useState("");
  const [data, setData] = useState(formatISODateBR(hojeISO()));
  const [horario, setHorario] = useState("09:00");
  const [servicoId, setServicoId] = useState(0);
  const [mecanicoId, setMecanicoId] = useState(0);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function salvar() {
    setErro("");
    const iso = parseDateBR(data);
    if (!servicoId) return setErro("Escolha o serviço.");
    if (!iso) return setErro("Informe a data no formato DD/MM/AAAA.");
    setEnviando(true);
    try {
      await api("POST", "/api/orders", {
        nome: nome.trim(),
        telefone,
        placa,
        marca: marca.trim() || undefined,
        modelo: modelo.trim() || undefined,
        servico_ids: [servicoId],
        mecanico_id: mecanicoId || null,
        data: iso,
        horario,
      });
      props.onCriada();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section>
      <Voltar onClick={props.onVoltar} rotulo="Voltar às ordens" />
      <h1 class="text-title">Nova ordem</h1>
      <p class="text-caption mt-1">Nome, telefone com DDD, placa e horário.</p>
      {props.bloqueio ? <div class="mt-3"><Aviso>{props.bloqueio}</Aviso></div> : null}
      {erro ? <div class="mt-3"><Aviso>{erro}</Aviso></div> : null}
      <Campo id="os-nome" rotulo="Nome do cliente" value={nome} onInput={setNome} placeholder="Nome completo" />
      <Campo id="os-tel" rotulo="Telefone com DDD" value={telefone} inputMode="tel" onInput={(v) => setTelefone(formatPhoneBR(v))} placeholder="(00) 00000-0000" />
      <Campo id="os-placa" rotulo="Placa" value={placa} onInput={(v) => setPlaca(formatPlacaBR(v))} placeholder="ABC1D23" />
      <div class="grid grid-cols-2 gap-3">
        <Campo id="os-marca" rotulo="Marca" value={marca} onInput={setMarca} placeholder="Fiat" />
        <Campo id="os-modelo" rotulo="Modelo" value={modelo} onInput={setModelo} placeholder="Uno" />
      </div>
      <div class="mt-3">
        <label class="label" htmlFor="os-servico">Serviço</label>
        <select id="os-servico" class="field" value={servicoId || ""} onChange={(e) => setServicoId(Number((e.target as HTMLSelectElement).value))}>
          <option value="">Escolha o serviço</option>
          {props.servicos.map((s) => (
            <option key={s.id} value={s.id}>{s.name} · {formatBRL(s.price)}</option>
          ))}
        </select>
      </div>
      <div class="mt-3">
        <label class="label" htmlFor="os-equipe">Borracheiro</label>
        <select id="os-equipe" class="field" value={mecanicoId || ""} onChange={(e) => setMecanicoId(Number((e.target as HTMLSelectElement).value))}>
          <option value="">Qualquer um livre</option>
          {props.equipe.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </div>
      <Campo id="os-data" rotulo="Data" value={data} inputMode="numeric" onInput={(v) => setData(formatDateBR(v))} placeholder="DD/MM/AAAA" />
      <Campo id="os-hora" rotulo="Horário" value={horario} onInput={setHorario} placeholder="09:00" />
      <button type="button" class="btn-primary mt-5" disabled={enviando || Boolean(props.bloqueio)} onClick={salvar}>
        {enviando ? "Abrindo…" : "Abrir ordem"}
      </button>
    </section>
  );
}
