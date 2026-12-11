import { useEffect, useState } from "preact/hooks";
import { api, textoErro, type Mecanico, type Servico } from "../api.ts";
import { formatBRL, formatPhoneBR } from "../../shared/format.ts";
import { Erro, Esqueleto } from "../components/ui.tsx";

interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

interface Loja {
  nome: string;
  whatsapp: string;
  endereco: string;
  horarios: Record<string, DiaHorario>;
  marca_facin?: boolean;
}

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

function tenantQuery(): string {
  const m = window.location.pathname.match(/^\/p\/([^/]+)/);
  const slug = m?.[1] || new URLSearchParams(window.location.search).get("tenant") || "";
  return slug ? `?tenant=${encodeURIComponent(slug)}` : "";
}

function diasAbertos(horarios: Record<string, DiaHorario> | undefined) {
  if (!horarios) return [];
  return DIAS.flatMap((dia, i) => {
    const h = horarios[String(i)];
    if (!h?.aberto || !h.inicio || !h.fim) return [];
    return [{ dia, inicio: h.inicio, fim: h.fim }];
  });
}

export function Landing() {
  const q = tenantQuery();
  const hrefAgendar = (() => {
    const m = window.location.pathname.match(/^\/p\/([^/]+)/);
    if (m) return `/p/${m[1]}/agendar`;
    return q ? `/agendar${q}` : "/agendar";
  })();
  const [loja, setLoja] = useState<Loja | null>(null);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [equipe, setEquipe] = useState<Mecanico[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  function carregar() {
    setErro("");
    setCarregando(true);
    Promise.all([
      api<Loja>("GET", `/api/public/loja${q}`),
      api<{ nome?: string }>("GET", `/api/public/tenant${q}`).catch(() => ({ nome: "" })),
      api<{ servicos: Servico[] }>("GET", `/api/public/servicos${q}`),
      api<{ mecanicos?: Mecanico[]; borracheiros?: Mecanico[] }>("GET", `/api/public/mecanicos${q}`),
    ])
      .then(([dados, tenant, sv, mec]) => {
        setLoja({ ...dados, nome: (tenant.nome || dados.nome || "").trim(), marca_facin: dados.marca_facin !== false });
        setServicos(sv.servicos ?? []);
        setEquipe(mec.mecanicos ?? mec.borracheiros ?? []);
      })
      .catch((e) => setErro(textoErro(e)))
      .finally(() => setCarregando(false));
  }

  useEffect(() => { carregar(); }, []);

  const nome = loja?.nome?.trim() ?? "";
  const mostraMarca = loja?.marca_facin !== false;
  const endereco = loja?.endereco?.trim() ?? "";
  const telefone = (loja?.whatsapp ?? "").trim();
  const horas = diasAbertos(loja?.horarios);
  useEffect(() => {
    if (nome) document.title = nome;
  }, [nome]);

  return (
    <div class="app-shell pb-10">
      <header class="flex items-center justify-between py-5">
        <p class="text-heading text-brand">{mostraMarca ? "facin.app" : (nome || "Borracharia")}</p>
        <a href="/painel" class="link-quiet">Área da borracharia</a>
      </header>

      <section class="pb-8 pt-2">
        <p class="text-label text-brand">Borracharia</p>
        <h1 class="text-display mt-2">{nome || "Agende seu horário"}</h1>
        <p class="text-body mt-3 text-text-secondary">
          Troca de pneu, rodízio, alinhamento e balanceamento. Escolha o serviço e o horário.
        </p>
        <a href={hrefAgendar} class="btn-primary mt-6">Agendar horário</a>
      </section>

      {carregando && <Esqueleto linhas={3} />}
      {erro && !carregando && <Erro mensagem={erro} onTentar={carregar} />}

      {!carregando && !erro && servicos.length > 0 && (
        <section class="pb-8">
          <h2 class="text-heading">Serviços e preços</h2>
          <div class="mt-4 grid gap-3">
            {servicos.map((s) => (
              <a key={s.id} href={hrefAgendar} class="card block text-inherit no-underline">
                <p class="text-label text-brand">{s.category || "Serviço"}</p>
                <p class="text-heading mt-1">{s.name}</p>
                {s.description ? <p class="text-caption mt-1">{s.description}</p> : null}
                <p class="text-label font-mono mt-3">{formatBRL(s.price)} · {s.duration} min</p>
              </a>
            ))}
          </div>
        </section>
      )}

      {!carregando && !erro && horas.length > 0 && (
        <section class="pb-8">
          <h2 class="text-heading">Horários</h2>
          <div class="mt-3 grid gap-2">
            {horas.map((h) => (
              <div key={h.dia} class="card flex items-center justify-between">
                <p class="text-label">{h.dia}</p>
                <p class="font-mono text-label">{h.inicio} às {h.fim}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {!carregando && !erro && endereco && (
        <section class="pb-8">
          <h2 class="text-heading">Endereço</h2>
          <p class="text-body mt-2 text-text-secondary">{endereco}</p>
        </section>
      )}

      {!carregando && !erro && telefone && (
        <section class="pb-8">
          <h2 class="text-heading">Telefone</h2>
          <a class="text-heading mt-2 inline-flex min-h-12 items-center text-brand no-underline" href={`tel:${telefone.replace(/\D/g, "")}`}>
            {formatPhoneBR(telefone) || telefone}
          </a>
        </section>
      )}

      {!carregando && !erro && equipe.length > 0 && (
        <section class="pb-8">
          <h2 class="text-heading">Borracheiros</h2>
          <div class="mt-3 flex flex-wrap gap-2">
            {equipe.map((m) => (
              <span key={m.id} class="card px-3 py-2 text-label">
                {m.name}
                {m.title ? <span class="text-text-muted"> · {m.title}</span> : null}
              </span>
            ))}
          </div>
        </section>
      )}

      <section class="card mb-8" style={{ background: "var(--color-brand)", color: "var(--color-canvas)" }}>
        <p class="text-heading">Horário marcado, serviço na fila, caixa do dia fechado</p>
        <p class="text-body mt-2" style={{ color: "var(--color-subtle)" }}>
          Agende pelo celular. A borracharia vê a ordem, o status e o que entrou no dia.
        </p>
        <a href={hrefAgendar} class="btn-secondary mt-4">Agendar agora</a>
      </section>

      <footer class="border-border-hairline border-t py-6 text-center text-caption">
        {mostraMarca ? <p>Horário marcado pelo facin.app</p> : <p>{nome || "Borracharia"}</p>}
        <p class="mt-2">
          <a href="/privacidade" class="underline underline-offset-4">Política de Privacidade</a>
        </p>
      </footer>
    </div>
  );
}
