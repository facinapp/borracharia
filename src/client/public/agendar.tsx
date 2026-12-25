import { useEffect, useMemo, useState } from "preact/hooks";
import { api, type Servico, type Mecanico } from "../api.ts";
import {
  formatBRL, formatPhoneBR, formatPlacaBR, formatDateBR, parseDateBR,
  formatISODateBR, isValidPhoneBR, isValidPlacaBR,
} from "../../shared/format.ts";

type Step = 1 | 2 | 3;

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isoPlus(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return isoOf(d);
}

function tenantFromPath(): string {
  const m = window.location.pathname.match(/^\/p\/([^/]+)/);
  if (m) return m[1];
  return new URLSearchParams(window.location.search).get("tenant") ?? "";
}

export function Agendar() {
  const tenantSlug = tenantFromPath();
  const qs = tenantSlug ? `?tenant=${encodeURIComponent(tenantSlug)}` : "";
  const baseAgendar = tenantSlug ? `/p/${tenantSlug}/agendar` : "/agendar";
  const baseHome = tenantSlug ? `/p/${tenantSlug}` : "/";

  const [step, setStep] = useState<Step>(1);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [borracheiros, setBorracheiros] = useState<Mecanico[]>([]);
  const [servicoId, setServicoId] = useState<number | null>(null);
  const [borracheiroId, setBorracheiroId] = useState<number>(0);
  const [dateBR, setDateBR] = useState(formatISODateBR(isoPlus(1)));
  const [horarios, setHorarios] = useState<string[]>([]);
  const [horario, setHorario] = useState<string>("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [email, setEmail] = useState("");
  const [placa, setPlaca] = useState("");
  const [marca, setMarca] = useState("");
  const [modelo, setModelo] = useState("");
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [nomeLoja, setNomeLoja] = useState("");
  const [mostraMarca, setMostraMarca] = useState(true);
  const [sucesso, setSucesso] = useState<{
    identifier: string;
    pix: string | null;
    whatsapp: string;
    sinal_isento?: boolean;
    marca_facin?: boolean;
  } | null>(null);

  const servico = useMemo(() => servicos.find((s) => s.id === servicoId) ?? null, [servicos, servicoId]);
  const dateISO = parseDateBR(dateBR);

  useEffect(() => {
    api<{ nome?: string; marca_facin?: boolean }>("GET", `/api/public/tenant${qs}`)
      .then((d) => {
        setNomeLoja((d.nome ?? "").trim());
        setMostraMarca(d.marca_facin !== false);
      })
      .catch(() => setNomeLoja(""));
    api<{ servicos: Servico[] }>("GET", `/api/public/servicos${qs}`)
      .then((d) => setServicos(d.servicos))
      .catch(() => setErro("Não consegui carregar os serviços. Tente de novo."));
    api<{ mecanicos?: Mecanico[]; borracheiros?: Mecanico[] }>("GET", `/api/public/mecanicos${qs}`)
      .then((d) => setBorracheiros(d.mecanicos ?? d.borracheiros ?? []))
      .catch(() => {
        api<{ borracheiros: Mecanico[] }>("GET", `/api/public/borracheiros${qs}`)
          .then((d) => setBorracheiros(d.borracheiros))
          .catch(() => {});
      });
  }, []);

  useEffect(() => {
    if (step !== 2 || !dateISO || !servicoId) return;
    setHorarios([]);
    setHorario("");
    const params = new URLSearchParams({
      data: dateISO,
      servico_ids: String(servicoId),
      mecanico_id: String(borracheiroId),
    });
    if (tenantSlug) params.set("tenant", tenantSlug);
    api<{ horarios: string[] }>("GET", `/api/public/disponibilidade?${params}`)
      .then((d) => setHorarios(d.horarios))
      .catch((e) => setErro(e.message));
  }, [step, dateISO, servicoId, borracheiroId]);

  async function confirmar() {
    setErro("");
    if (nome.trim().length < 2) return setErro("Informe seu nome.");
    if (!isValidPhoneBR(telefone)) return setErro("Informe o telefone com DDD, ex.: (11) 99999-0000.");
    if (!isValidPlacaBR(placa)) return setErro("Informe a placa do veículo, ex.: ABC1D23.");
    if (!dateISO || !horario || !servicoId) return setErro("Volte e escolha o serviço, a data e o horário.");
    setCarregando(true);
    try {
      const res = await api<{
        order: { identifier: string };
        pix: string | null;
        whatsapp: string;
        sinal_isento?: boolean;
        marca_facin?: boolean;
      }>("POST", `/api/public/agendamentos${qs}`, {
        nome: nome.trim(),
        telefone,
        email: email.trim() || undefined,
        placa,
        marca: marca.trim() || undefined,
        modelo: modelo.trim() || undefined,
        servico_ids: [servicoId],
        mecanico_id: borracheiroId || null,
        data: dateISO,
        horario,
        tenant: tenantSlug || undefined,
      });
      setSucesso({
        identifier: res.order.identifier,
        pix: res.pix,
        whatsapp: res.whatsapp,
        sinal_isento: res.sinal_isento,
        marca_facin: res.marca_facin,
      });
      if (res.marca_facin === false) setMostraMarca(false);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não consegui agendar. Tente de novo.");
    } finally {
      setCarregando(false);
    }
  }

  const passos = ["Serviço", "Horário", "Seus dados"];

  if (sucesso) {
    return (
      <div class="app-shell py-10">
        <div class="card text-center">
          <p class="text-title text-brand">Horário confirmado</p>
          <p class="text-body mt-2 text-text-secondary">
            Seu código é <strong class="font-mono text-text-primary">{sucesso.identifier}</strong>.
            Guarde para falar com a borracharia, se precisar remarcar.
          </p>
          <div class="mt-6 rounded-[12px] bg-subtle p-4 text-left text-body">
            <p class="text-heading">{servico?.name}</p>
            <p class="font-mono mt-1">{formatBRL(servico?.price ?? 0)}</p>
            <p class="mt-1">{formatISODateBR(dateISO ?? "")} às <span class="font-mono">{horario}</span></p>
            <p class="mt-1">{nome}</p>
            <p class="mt-1">{telefone}</p>
            <p class="mt-1">Veículo {placa.toUpperCase()}{marca ? ` ${marca} ${modelo}` : ""}</p>
            {sucesso.sinal_isento && (
              <p class="text-caption mt-3 status-warn inline-block px-2 py-1 rounded">
                Sinal isento neste piloto (chave Pix ainda não configurada).
              </p>
            )}
          </div>
          {sucesso.whatsapp && (
            <a href={sucesso.whatsapp} target="_blank" rel="noreferrer" class="btn-primary mt-6">
              Abrir WhatsApp
            </a>
          )}
          {sucesso.pix && (
            <button
              class="btn-secondary mt-3"
              onClick={() => navigator.clipboard?.writeText(sucesso.pix!)}
            >
              Copiar Pix
            </button>
          )}
          <a href={baseHome} class="mt-6 inline-block text-label text-brand underline underline-offset-4">
            Voltar ao início
          </a>
          {mostraMarca ? <p class="text-caption mt-4">Horário marcado pelo facin.app</p> : null}
        </div>
      </div>
    );
  }

  return (
    <div class="app-shell py-6 pb-10">
      <header class="flex items-center justify-between">
        <a href={baseHome} class="text-heading text-brand no-underline">
          {mostraMarca ? (nomeLoja || "facin.app") : (nomeLoja || "Borracharia")}
        </a>
        <a href={baseHome} class="text-label text-text-secondary">Voltar</a>
      </header>

      <div class="mt-6 flex gap-2">
        {passos.map((label, i) => (
          <div
            key={label}
            class={`flex-1 rounded-[12px] py-2 text-center text-caption font-semibold ${
              step === i + 1
                ? "bg-brand text-canvas"
                : step > i + 1
                  ? "status-ok"
                  : "bg-subtle text-text-muted"
            }`}
            style={step === i + 1 ? { background: "var(--color-brand)", color: "var(--color-canvas)" } : undefined}
          >
            {i + 1}. {label}
          </div>
        ))}
      </div>

      {erro && (
        <p class="mt-4 status-error rounded-[12px] p-4 text-label">{erro}</p>
      )}

      {step === 1 && (
        <div class="mt-6">
          <h1 class="text-title">Qual serviço você precisa?</h1>
          <p class="text-caption mt-1">Troca de pneu, rodízio, alinhamento, balanceamento ou conserto.</p>
          <div class="mt-4 grid gap-3">
            {servicos.map((s) => (
              <button
                key={s.id}
                onClick={() => { setServicoId(s.id); setStep(2); }}
                class={`card text-left w-full cursor-pointer ${servicoId === s.id ? "outline outline-2 outline-brand" : ""}`}
                style={{ borderColor: servicoId === s.id ? "var(--color-brand)" : undefined }}
              >
                <p class="text-label text-brand">{s.category || "Serviço"}</p>
                <p class="text-heading mt-1">{s.name}</p>
                <p class="text-caption mt-1">{s.description}</p>
                <p class="text-label font-mono mt-2">{formatBRL(s.price)} · {s.duration} min</p>
              </button>
            ))}
            {servicos.length === 0 && <p class="text-caption">Carregando serviços…</p>}
          </div>
        </div>
      )}

      {step === 2 && servico && (
        <div class="mt-6">
          <h1 class="text-title">Escolha o horário</h1>
          <p class="text-caption mt-1">{servico.name} · {formatBRL(servico.price)} · {servico.duration} min</p>

          <label class="label mt-6">Borracheiro</label>
          <div class="mt-2 flex flex-wrap gap-2">
            <button
              onClick={() => setBorracheiroId(0)}
              class={`min-h-12 rounded-[12px] px-4 text-label ${borracheiroId === 0 ? "bg-brand text-canvas" : "btn-secondary"}`}
              style={borracheiroId === 0 ? { background: "var(--color-brand)", color: "var(--color-canvas)", border: "none", height: "48px", width: "auto" } : { width: "auto", height: "48px" }}
            >
              Qualquer borracheiro
            </button>
            {borracheiros.map((m) => (
              <button
                key={m.id}
                onClick={() => setBorracheiroId(m.id)}
                class="min-h-12 rounded-[12px] px-4 text-label"
                style={
                  borracheiroId === m.id
                    ? { background: "var(--color-brand)", color: "var(--color-canvas)", border: "none", height: "48px" }
                    : { background: "var(--color-elevated)", border: "1px solid var(--color-border-strong)", height: "48px" }
                }
              >
                {m.name}
              </button>
            ))}
          </div>

          <label class="label mt-6">Data (DD/MM/AAAA)</label>
          <input
            value={dateBR}
            inputMode="numeric"
            placeholder="DD/MM/AAAA"
            onInput={(e) => setDateBR(formatDateBR((e.target as HTMLInputElement).value))}
            class="field"
          />

          <label class="label mt-6">Horário</label>
          <div class="mt-2 grid grid-cols-3 gap-2">
            {horarios.map((h) => (
              <button
                key={h}
                onClick={() => setHorario(h)}
                class="font-mono min-h-12 rounded-[12px] text-label"
                style={
                  horario === h
                    ? { background: "var(--color-brand)", color: "var(--color-canvas)", border: "none" }
                    : { background: "var(--color-elevated)", border: "1px solid var(--color-border-strong)" }
                }
              >
                {h}
              </button>
            ))}
            {horarios.length === 0 && (
              <p class="col-span-3 text-caption">Nenhum horário livre neste dia. Tente outra data.</p>
            )}
          </div>

          <div class="mt-8 grid grid-cols-2 gap-3">
            <button onClick={() => setStep(1)} class="btn-secondary">Voltar</button>
            <button disabled={!horario} onClick={() => setStep(3)} class="btn-primary">Continuar</button>
          </div>
        </div>
      )}

      {step === 3 && servico && (
        <div class="mt-6">
          <h1 class="text-title">Seus dados</h1>
          <p class="text-caption mt-1">
            {servico.name}, {formatISODateBR(dateISO ?? "")} às <span class="font-mono">{horario}</span>
          </p>

          <label class="label mt-6">Nome completo</label>
          <input value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} placeholder="Seu nome" class="field" />

          <label class="label mt-4">Telefone (WhatsApp) com DDD</label>
          <input
            value={telefone}
            inputMode="tel"
            placeholder="(00) 00000-0000"
            onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))}
            class="field"
          />

          <label class="label mt-4">E-mail (opcional)</label>
          <input
            value={email}
            inputMode="email"
            placeholder="voce@email.com"
            onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
            class="field"
          />

          <label class="label mt-4">Placa do veículo</label>
          <input
            value={placa}
            placeholder="ABC1D23"
            onInput={(e) => setPlaca(formatPlacaBR((e.target as HTMLInputElement).value))}
            class="field uppercase"
          />

          <div class="mt-4 grid grid-cols-2 gap-3">
            <div>
              <label class="label">Marca</label>
              <input value={marca} onInput={(e) => setMarca((e.target as HTMLInputElement).value)} placeholder="Fiat" class="field" />
            </div>
            <div>
              <label class="label">Modelo</label>
              <input value={modelo} onInput={(e) => setModelo((e.target as HTMLInputElement).value)} placeholder="Uno" class="field" />
            </div>
          </div>

          <div class="mt-8 grid grid-cols-2 gap-3">
            <button onClick={() => setStep(2)} class="btn-secondary">Voltar</button>
            <button disabled={carregando} onClick={confirmar} class="btn-primary">
              {carregando ? "Agendando…" : "Confirmar horário"}
            </button>
          </div>
          <p class="text-caption mt-3 text-center" style={{ visibility: "hidden" }}>{baseAgendar}</p>
        </div>
      )}
    </div>
  );
}
