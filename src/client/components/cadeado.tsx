import { formatBRL } from "../../shared/format.ts";

export function Cadeado(props: { titulo: string; texto: string; preco: number }) {
  return (
    <div class="card">
      <p class="text-label text-brand">Plano pago</p>
      <p class="text-heading mt-1">{props.titulo}</p>
      <p class="text-body mt-2 text-text-secondary">{props.texto}</p>
      <p class="text-caption mt-3">
        Proposta de {formatBRL(props.preco)} por mês. Ainda não há cobrança. O registro é manual, em Ajustes.
      </p>
    </div>
  );
}
