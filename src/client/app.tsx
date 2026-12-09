import { useEffect, useMemo, useState } from "preact/hooks";
import { api, clearToken, getToken, type Order, type Part, type Servico, type Mecanico } from "./api.ts";
import { formatBRL, formatISODateBR, formatDateBR, parseDateBR } from "../shared/format.ts";
import { LoginView } from "./components/login-view.tsx";
import { SettingsView } from "./components/settings-view.tsx";
import { MessagesView } from "./components/messages-view.tsx";

type Tab = "hoje" | "os" | "estoque" | "mais";
type MaisView = "menu" | "veiculos" | "servicos" | "borracheiros" | "caixa" | "config" | "mensagens" | "voltar";

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const STATUS_CLASS: Record<string, string> = {
  agendado: "status-ok",
  em_execucao: "status-warn",
  aguardando_peca: "status-warn",
  pronto: "status-ok",
  entregue: "bg-subtle text-text-secondary",
  cancelado: "status-error",
};

const NEXT_ACTION: Record<string, { status: string; label: string }[]> = {
  agendado: [{ status: "em_execucao", label: "Iniciar" }, { status: "cancelado", label: "Cancelar" }],
  em_execucao: [
    { status: "pronto", label: "Pronto" },
    { status: "aguardando_peca", label: "Aguardando peça" },
    { status: "cancelado", label: "Cancelar" },
  ],
  aguardando_peca: [
    { status: "em_execucao", label: "Voltar à execução" },
    { status: "pronto", label: "Pronto" },
    { status: "cancelado", label: "Cancelar" },
  ],
  pronto: [{ status: "entregue", label: "Entregar" }, { status: "cancelado", label: "Cancelar" }],
  entregue: [],
  cancelado: [],
};

export function App() {
  const [authed, setAuthed] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [tab, setTab] = useState<Tab>("hoje");
  const [mais, setMais] = useState<MaisView>("menu");
  const [orders, setOrders] = useState<Order[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [services, setServices] = useState<Servico[]>([]);
  const [mechanics, setMechanics] = useState<Mecanico[]>([]);
  const [vehicles, setVehicles] = useState<Record<string, unknown>[]>([]);
  const [resumo, setResumo] = useState<Record<string, unknown> | null>(null);
  const [caixa, setCaixa] = useState<Record<string, unknown> | null>(null);
  const [retencao, setRetencao] = useState<{ clientes?: { nome: string; telefone: string; dias_sem_visita: number }[] } | null>(null);
  const [dateBR, setDateBR] = useState(formatISODateBR(todayISO()));
  const [filtroStatus, setFiltroStatus] = useState("");
  const [buscaPlaca, setBuscaPlaca] = useState("");
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [forma, setForma] = useState<Record<number, string>>({});
  const [pecaSel, setPecaSel] = useState<Record<number, number>>({});
  const [pecaQtd, setPecaQtd] = useState<Record<number, number>>({});
  const [detailId, setDetailId] = useState<number | null>(null);

  const dateISO = parseDateBR(dateBR) ?? todayISO();

  useEffect(() => {
    // Modo piloto: se não há token, tenta carregar direto; 401 abre o login.
    setAuthed(!!getToken() || true);
    setAuthChecked(true);
  }, []);

  async function load() {
    setErro("");
    try {
      const [o, p, s, m, v, r, cx] = await Promise.all([
        api<{ orders: Order[] }>("GET", `/api/orders?data=${dateISO}`),
        api<{ parts: Part[] }>("GET", "/api/parts"),
        api<{ services: Servico[] }>("GET", "/api/services"),
        api<{ mechanics: Mecanico[] }>("GET", "/api/mechanics"),
        api<{ vehicles: Record<string, unknown>[] }>("GET", "/api/vehicles"),
        api<Record<string, unknown>>("GET", `/api/owner/resumo?data=${dateISO}`),
        api<Record<string, unknown>>("GET", `/api/owner/caixa?data=${dateISO}`),
      ]);
      setOrders(o.orders);
      setParts(p.parts);
      setServices(s.services);
      setMechanics(m.mechanics);
      setVehicles(v.vehicles);
      setResumo(r);
      setCaixa(cx);
      setAuthed(true);
      try {
        const ret = await api<{
          clientes?: { nome: string; telefone: string; dias_sem_visita: number }[];
          lista?: { nome: string; telefone: string; dias_sem_visita: number }[];
        }>("GET", "/api/owner/retencao");
        setRetencao({ clientes: ret.clientes ?? ret.lista ?? [] });
      } catch {
        setRetencao(null);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha ao carregar.";
      if (msg.includes("401") || msg.toLowerCase().includes("pin") || msg.toLowerCase().includes("não autorizado")) {
        setAuthed(false);
      }
      setErro(msg);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    if (authChecked && authed) load();
  }, [dateISO, authChecked, authed]);

  async function mudarStatus(order: Order, status: string) {
    const body: Record<string, string> = { status };
    if (status === "entregue") body.forma_pagamento = forma[order.id] || "pix";
    try {
      await api("PATCH", `/api/orders/${order.id}/status`, body);
      await load();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao mudar o status.");
    }
  }

  async function addPeca(order: Order) {
    const partId = pecaSel[order.id];
    const qty = pecaQtd[order.id] || 1;
    if (!partId) return setErro("Escolha a peça para adicionar.");
    try {
      await api("POST", `/api/orders/${order.id}/pecas`, { part_id: partId, quantity: qty });
      await load();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao adicionar a peça.");
    }
  }

  async function confirmarSinal(order: Order) {
    try {
      await api("POST", `/api/owner/orders/${order.id}/sinal`, { status: "confirmado" });
      await load();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao confirmar o sinal.");
    }
  }

  const abertas = useMemo(
    () => orders.filter((o) => ["agendado", "em_execucao", "aguardando_peca"].includes(o.status)),
    [orders],
  );
  const filtradas = useMemo(
    () => (filtroStatus ? orders.filter((o) => o.status === filtroStatus) : orders),
    [orders, filtroStatus],
  );
  const veiculosFiltrados = useMemo(() => {
    const q = buscaPlaca.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!q) return vehicles;
    return vehicles.filter((v) => String(v.plate ?? "").includes(q));
  }, [vehicles, buscaPlaca]);
  const baixoEstoque = parts.filter((p) => p.stock <= p.low_stock_alert);

  if (!authChecked) return null;
  if (!authed) {
    return (
      <div class="app-shell py-8">
        <p class="text-heading text-brand mb-4">facin.app</p>
        <LoginView onLogin={() => { setAuthed(true); setCarregando(true); }} />
      </div>
    );
  }

  function orderCard(o: Order) {
    const actions = NEXT_ACTION[o.status] ?? [];
    const detail = detailId === o.id;
    return (
      <article key={o.id} class="card">
        <div class="flex items-start justify-between gap-3">
          <div>
            <p class="text-label text-brand font-mono">{o.identifier} · {o.plate}</p>
            <p class="text-heading mt-1">{o.client_name}</p>
            <p class="text-caption">{o.vehicle_brand} {o.vehicle_model} · {o.service_names}</p>
            <p class="text-caption mt-1">
              {formatISODateBR(o.scheduled_date)} ·{" "}
              <span class="font-mono">{o.start_time}–{o.end_time}</span> · {o.mechanic_name ?? "a definir"}
            </p>
          </div>
          <span class={`shrink-0 rounded-[12px] px-3 py-1 text-caption font-semibold ${STATUS_CLASS[o.status] ?? "bg-subtle"}`}>
            {o.status_label}
          </span>
        </div>
        <p class="text-heading font-mono mt-3" style={{ fontWeight: 700 }}>{formatBRL(o.total_price)}</p>
        {o.sinal_status === "pendente" && (
          <button class="btn-secondary mt-3" onClick={() => confirmarSinal(o)}>Confirmar sinal Pix</button>
        )}
        {o.status === "pronto" && (
          <select
            value={forma[o.id] || "pix"}
            onChange={(e) => setForma({ ...forma, [o.id]: (e.target as HTMLSelectElement).value })}
            class="field mt-3"
          >
            <option value="pix">Pix</option>
            <option value="dinheiro">Dinheiro</option>
            <option value="cartao">Cartão</option>
          </select>
        )}
        <div class="mt-3 flex flex-wrap gap-2">
          {actions.map((a) => (
            <button
              key={a.status}
              onClick={() => mudarStatus(o, a.status)}
              class="min-h-12 rounded-[12px] px-4 text-label font-semibold"
              style={
                a.status === "cancelado"
                  ? { background: "var(--color-elevated)", border: "1px solid var(--color-border-strong)" }
                  : { background: "var(--color-brand)", color: "var(--color-canvas)", border: "none" }
              }
            >
              {a.label}
            </button>
          ))}
          <button
            onClick={async () => {
              if (detailId === o.id) { setDetailId(null); return; }
              try {
                const d = await api<{ order: Order }>("GET", `/api/orders/${o.id}`);
                setOrders((prev) => prev.map((x) => (x.id === o.id ? { ...x, ...d.order } : x)));
                setDetailId(o.id);
              } catch (e) {
                setErro(e instanceof Error ? e.message : "Falha ao abrir o detalhe.");
              }
            }}
            class="btn-secondary"
            style={{ width: "auto", padding: "0 16px" }}
          >
            {detail ? "Fechar" : "Detalhe"}
          </button>
        </div>
        {detail && (
          <div class="mt-4 rounded-[12px] bg-subtle p-4 text-body">
            <p class="text-label">Serviços</p>
            <ul class="mt-1 list-disc pl-5 text-caption">
              {(o.services ?? []).map((s) => (
                <li key={s.id}>{s.name}, {formatBRL(s.price)}, {s.duration} min</li>
              ))}
            </ul>
            <p class="text-label mt-3">Peças e pneus</p>
            <ul class="mt-1 list-disc pl-5 text-caption">
              {(o.parts ?? []).map((p) => (
                <li key={p.id}>{p.name}{p.medida ? ` (${p.medida})` : ""} × {p.quantity}</li>
              ))}
              {(o.parts ?? []).length === 0 && <li>Nenhuma peça.</li>}
            </ul>
            {o.status !== "entregue" && o.status !== "cancelado" && (
              <div class="mt-3 flex gap-2">
                <select
                  value={pecaSel[o.id] ?? ""}
                  onChange={(e) => setPecaSel({ ...pecaSel, [o.id]: Number((e.target as HTMLSelectElement).value) })}
                  class="field flex-1"
                >
                  <option value="">Adicionar peça…</option>
                  {parts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}{p.medida ? ` ${p.medida}` : ""} · estoque {p.stock}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  value={pecaQtd[o.id] ?? 1}
                  onInput={(e) => setPecaQtd({ ...pecaQtd, [o.id]: Number((e.target as HTMLInputElement).value) })}
                  class="field w-20 text-center font-mono"
                />
                <button onClick={() => addPeca(o)} class="btn-primary" style={{ width: "auto", padding: "0 16px" }}>
                  Add
                </button>
              </div>
            )}
          </div>
        )}
      </article>
    );
  }

  return (
    <div class="app-shell flex flex-col pb-0">
      <header class="py-4">
        <div class="flex items-center justify-between">
          <p class="text-heading text-brand">facin<span class="text-text-primary">.app</span></p>
          <p class="text-caption">Borracharia Piloto</p>
        </div>
        <div class="mt-3 flex items-center gap-3">
          <label class="label mb-0">Dia</label>
          <input
            value={dateBR}
            inputMode="numeric"
            onInput={(e) => setDateBR(formatDateBR((e.target as HTMLInputElement).value))}
            class="field"
            style={{ width: "140px" }}
          />
        </div>
      </header>

      <main class="flex-1 pb-4">
        {erro && <p class="mb-4 status-error rounded-[12px] p-4 text-label">{erro}</p>}
        {carregando && <p class="text-caption">Carregando…</p>}

        {tab === "hoje" && resumo && (
          <div>
            <div class="grid grid-cols-2 gap-3">
              <div class="card" style={{ background: "var(--color-brand)", color: "var(--color-canvas)" }}>
                <p class="text-caption" style={{ color: "var(--color-subtle)" }}>Total do dia</p>
                <p class="font-mono mt-1" style={{ fontSize: 24, fontWeight: 700 }}>{formatBRL(Number(resumo.total_dia ?? 0))}</p>
              </div>
              <div class="card">
                <p class="text-caption">Em aberto</p>
                <p class="text-title mt-1">{String(resumo.abertas ?? 0)}</p>
              </div>
            </div>
            {baixoEstoque.length > 0 && (
              <p class="mt-4 status-warn rounded-[12px] p-4 text-label">
                Estoque baixo: {baixoEstoque.map((p) => `${p.name}${p.medida ? ` ${p.medida}` : ""} (${p.stock})`).join(", ")}
              </p>
            )}
            <h2 class="text-heading mt-6">Próximos serviços</h2>
            <div class="mt-3 grid gap-3">
              {abertas.map(orderCard)}
              {abertas.length === 0 && <p class="text-caption">Nada agendado neste dia.</p>}
            </div>
            {retencao?.clientes && retencao.clientes.length > 0 && (
              <div class="mt-8">
                <h2 class="text-heading">Hora de voltar</h2>
                <p class="text-caption mt-1">Clientes sem visita há tempo.</p>
                <div class="mt-3 grid gap-2">
                  {retencao.clientes.slice(0, 5).map((c) => (
                    <div key={c.telefone} class="card text-label">
                      {c.nome} · {c.dias_sem_visita} dias sem visita
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "os" && (
          <div>
            <div class="flex flex-wrap gap-2 mb-4">
              {["", "agendado", "em_execucao", "aguardando_peca", "pronto", "entregue", "cancelado"].map((s) => (
                <button
                  key={s || "todas"}
                  onClick={() => setFiltroStatus(s)}
                  class="min-h-12 rounded-[12px] px-3 text-caption font-semibold"
                  style={
                    filtroStatus === s
                      ? { background: "var(--color-brand)", color: "var(--color-canvas)" }
                      : { background: "var(--color-elevated)", border: "1px solid var(--color-border-strong)" }
                  }
                >
                  {s === "" ? "Todas" : s.replace(/_/g, " ")}
                </button>
              ))}
            </div>
            <div class="grid gap-3">{filtradas.map(orderCard)}</div>
            {filtradas.length === 0 && <p class="text-caption">Nada neste dia.</p>}
          </div>
        )}

        {tab === "estoque" && (
          <div class="grid gap-3">
            {parts.map((p) => (
              <div key={p.id} class={`card ${p.stock <= p.low_stock_alert ? "status-warn" : ""}`}>
                <div class="flex items-start justify-between">
                  <div>
                    <p class="text-heading">{p.name}</p>
                    <p class="text-caption">
                      {p.medida ? `${p.medida} · ` : ""}{p.brand} · {p.sku}
                    </p>
                    <p class="text-label font-mono mt-1">{formatBRL(p.price)}</p>
                  </div>
                  <p class="font-mono text-title" style={{ fontWeight: 700 }}>{p.stock}</p>
                </div>
                {p.stock <= p.low_stock_alert && (
                  <p class="text-caption mt-2">Estoque baixo (alerta em {p.low_stock_alert})</p>
                )}
              </div>
            ))}
          </div>
        )}

        {tab === "mais" && mais === "menu" && (
          <div class="grid gap-2">
            {([
              ["veiculos", "Veículos"],
              ["servicos", "Serviços"],
              ["borracheiros", "Borracheiros"],
              ["caixa", "Caixa do dia"],
              ["mensagens", "Mensagens"],
              ["voltar", "Hora de voltar"],
              ["config", "Configurações"],
            ] as [MaisView, string][]).map(([id, label]) => (
              <button key={id} class="btn-secondary text-left px-4" onClick={() => setMais(id)}>{label}</button>
            ))}
            <a href="/agendar" class="btn-primary mt-4">Novo agendamento</a>
            <button
              class="btn-secondary mt-2"
              onClick={() => { clearToken(); setAuthed(false); }}
            >
              Sair
            </button>
          </div>
        )}

        {tab === "mais" && mais === "veiculos" && (
          <div>
            <button class="text-label text-brand mb-3" onClick={() => setMais("menu")}>← Voltar</button>
            <input
              value={buscaPlaca}
              placeholder="Buscar por placa…"
              onInput={(e) => setBuscaPlaca((e.target as HTMLInputElement).value)}
              class="field uppercase"
            />
            <div class="mt-4 grid gap-3">
              {veiculosFiltrados.map((v) => (
                <div key={String(v.id)} class="card">
                  <p class="text-heading font-mono">{String(v.plate)}</p>
                  <p class="text-caption">{String(v.brand ?? "")} {String(v.model ?? "")} {String(v.year ?? "")}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "mais" && mais === "servicos" && (
          <div>
            <button class="text-label text-brand mb-3" onClick={() => setMais("menu")}>← Voltar</button>
            <div class="grid gap-3">
              {services.map((s) => (
                <div key={s.id} class="card">
                  <p class="text-heading">{s.name}</p>
                  <p class="text-caption">{s.description}</p>
                  <p class="text-label font-mono mt-1">{formatBRL(s.price)} · {s.duration} min</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "mais" && mais === "borracheiros" && (
          <div>
            <button class="text-label text-brand mb-3" onClick={() => setMais("menu")}>← Voltar</button>
            <div class="grid gap-3">
              {mechanics.map((m) => (
                <div key={m.id} class="card">
                  <p class="text-heading">{m.name}</p>
                  <p class="text-caption">{m.title}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "mais" && mais === "caixa" && caixa && (
          <div>
            <button class="text-label text-brand mb-3" onClick={() => setMais("menu")}>← Voltar</button>
            <div class="card" style={{ background: "var(--color-brand)", color: "var(--color-canvas)" }}>
              <p class="text-caption" style={{ color: "var(--color-subtle)" }}>
                Recebido em {formatISODateBR(dateISO)}
              </p>
              <p class="font-mono mt-1" style={{ fontSize: 32, fontWeight: 700 }}>
                {formatBRL(Number((caixa.caixa as { total?: number })?.total ?? 0))}
              </p>
            </div>
            <div class="mt-4 grid gap-3">
              {Object.entries(((caixa.caixa as { por_forma?: Record<string, number> })?.por_forma) ?? {}).map(([formaPg, valor]) => (
                <div key={formaPg} class="card flex justify-between">
                  <p class="text-label capitalize">{formaPg}</p>
                  <p class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</p>
                </div>
              ))}
            </div>
            <h2 class="text-heading mt-6">Comissão por borracheiro</h2>
            <div class="mt-3 grid gap-3">
              {Object.entries(((caixa.caixa as { comissao_por_mecanico?: Record<string, number> })?.comissao_por_mecanico) ?? {}).map(([nome, valor]) => (
                <div key={nome} class="card flex justify-between">
                  <p class="text-label">{nome}</p>
                  <p class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "mais" && mais === "config" && (
          <div>
            <button class="text-label text-brand mb-3" onClick={() => setMais("menu")}>← Voltar</button>
            <SettingsView />
          </div>
        )}

        {tab === "mais" && mais === "mensagens" && (
          <div>
            <button class="text-label text-brand mb-3" onClick={() => setMais("menu")}>← Voltar</button>
            <MessagesView />
          </div>
        )}

        {tab === "mais" && mais === "voltar" && (
          <div>
            <button class="text-label text-brand mb-3" onClick={() => setMais("menu")}>← Voltar</button>
            <h2 class="text-heading">Hora de voltar</h2>
            <p class="text-caption mt-1">Cliente sem visita há tempo.</p>
            <div class="mt-4 grid gap-2">
              {(retencao?.clientes ?? []).map((c) => (
                <div key={c.telefone} class="card">
                  <p class="text-heading">{c.nome}</p>
                  <p class="text-caption">{c.dias_sem_visita} dias sem visita · {c.telefone}</p>
                </div>
              ))}
              {(retencao?.clientes ?? []).length === 0 && (
                <p class="text-caption">Nenhum cliente na lista por enquanto.</p>
              )}
            </div>
          </div>
        )}
      </main>

      <nav class="bottom-nav">
        {([
          ["hoje", "Hoje"],
          ["os", "OS"],
          ["estoque", "Estoque"],
          ["mais", "Mais"],
        ] as [Tab, string][]).map(([id, label]) => (
          <button
            key={id}
            class={tab === id ? "active" : ""}
            onClick={() => { setTab(id); if (id === "mais") setMais("menu"); }}
          >
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
