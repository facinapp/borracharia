import { usePlano } from "../lib/plano.tsx";

export function PlanoFaixa() {
  const { plano, erro } = usePlano();
  if (erro && !plano) return null;
  if (!plano) return <div class="skeleton mb-4" style={{ height: 72 }} />;

  const classe = plano.bloqueiaNovaAbertura
    ? "status-error"
    : plano.emCarencia || plano.aviso
      ? "status-warn"
      : "";
  const teto = plano.teto;
  const pct = teto ? Math.min(100, Math.round((plano.atendimentos / teto) * 100)) : 0;
  const barra = plano.bloqueiaNovaAbertura ? "var(--color-error-border)" : plano.aviso || plano.emCarencia ? "var(--color-warn-border)" : "var(--color-brand)";

  return (
    <section class={`card mb-4 ${classe}`} aria-live="polite">
      <div class="flex items-start justify-between gap-3">
        <p class="text-label">{plano.pagoAtivo ? "Plano pago" : "Plano grátis"}</p>
        <p class="font-mono text-label">
          {plano.atendimentos}{teto ? ` / ${teto}` : ""}
        </p>
      </div>
      {teto ? (
        <div class="medidor mt-2" aria-hidden="true">
          <span style={{ width: `${pct}%`, background: barra }} />
        </div>
      ) : null}
      <p class="text-caption mt-2">{plano.faixa}</p>
    </section>
  );
}
