import { MODULOS, type Modulo } from "../lib/modulos.ts";

export function MenuModulos(props: { atual: Modulo; onMudar: (id: Modulo) => void }) {
  return (
    <nav class="module-nav" aria-label="Módulos da borracharia">
      {MODULOS.map((m) => (
        <button
          key={m.id}
          type="button"
          class={props.atual === m.id ? "active" : ""}
          aria-current={props.atual === m.id ? "page" : undefined}
          onClick={() => props.onMudar(m.id)}
        >
          {m.nome}
        </button>
      ))}
    </nav>
  );
}
