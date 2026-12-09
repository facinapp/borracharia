import { useEffect, useState } from "preact/hooks";
import { api, type Servico, type Mecanico } from "../api.ts";
import { formatBRL } from "../../shared/format.ts";

export function Landing() {
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [borracheiros, setBorracheiros] = useState<Mecanico[]>([]);

  useEffect(() => {
    api<{ servicos: Servico[] }>("GET", "/api/public/servicos").then((d) => setServicos(d.servicos)).catch(() => {});
    api<{ mecanicos: Mecanico[] }>("GET", "/api/public/mecanicos")
      .then((d) => setBorracheiros(d.mecanicos))
      .catch(() => {
        api<{ borracheiros: Mecanico[] }>("GET", "/api/public/borracheiros")
          .then((d) => setBorracheiros(d.borracheiros))
          .catch(() => {});
      });
  }, []);

  return (
    <div class="app-shell pb-10">
      <header class="flex items-center justify-between py-5">
        <p class="text-heading text-brand">facin<span class="text-text-primary">.app</span></p>
        <a href="/painel" class="text-label text-text-secondary underline underline-offset-4">Área da borracharia</a>
      </header>

      <section class="pt-4 pb-8">
        <p class="text-display text-brand">facin.app</p>
        <h1 class="text-title mt-3">Troca, rodízio, alinhamento e balanceamento no horário certo</h1>
        <p class="text-body mt-3 text-text-secondary">
          Escolha o serviço, o borracheiro e o horário. Sem aplicativo, sem cadastro.
          Começa grátis, sem cartão.
        </p>
        <a href="/agendar" class="btn-primary mt-6">Agendar horário</a>
      </section>

      <section class="pb-8">
        <h2 class="text-heading">Serviços</h2>
        <p class="text-caption mt-1">Preço e duração na tela antes de confirmar.</p>
        <div class="mt-4 grid gap-3">
          {servicos.map((s) => (
            <a key={s.id} href="/agendar" class="card block no-underline text-inherit">
              <p class="text-label text-brand">{s.category || "Serviço"}</p>
              <p class="text-heading mt-1">{s.name}</p>
              <p class="text-caption mt-1">{s.description}</p>
              <p class="text-label mt-3 font-mono">
                {formatBRL(s.price)} · {s.duration} min
              </p>
            </a>
          ))}
          {servicos.length === 0 && <p class="text-caption">Carregando serviços…</p>}
        </div>
      </section>

      <section class="pb-8">
        <h2 class="text-heading">Borracheiros</h2>
        <div class="mt-3 flex flex-wrap gap-2">
          {borracheiros.map((m) => (
            <span key={m.id} class="card text-label py-2 px-3">
              {m.name}
              {m.title ? <span class="text-text-muted"> · {m.title}</span> : null}
            </span>
          ))}
        </div>
      </section>

      <section class="card bg-brand text-canvas mb-8" style={{ background: "var(--color-brand)", color: "var(--color-canvas)" }}>
        <p class="text-heading">Dia organizado, cliente avisado, dinheiro no bolso</p>
        <p class="text-body mt-2" style={{ color: "var(--color-subtle)" }}>
          Agenda no celular, ordem de serviço com status e caixa do dia fechado.
        </p>
        <a href="/agendar" class="btn-secondary mt-4" style={{ maxWidth: "220px" }}>Agendar agora</a>
      </section>

      <footer class="border-t border-border-hairline py-6 text-center text-caption">
        <p>borracharia.facin.app é a plataforma de agendamento e gestão para borracharias.</p>
        <p class="mt-1"><a href="/privacidade" class="underline underline-offset-4">Política de Privacidade</a></p>
      </footer>
    </div>
  );
}
