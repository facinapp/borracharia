import type { ComponentChildren } from "preact";

export function Cartao(props: {
  children: ComponentChildren;
  onClick?: () => void;
  alerta?: boolean;
}) {
  if (props.onClick) {
    return (
      <button type="button" class={`card ${props.alerta ? "status-warn" : ""}`} onClick={props.onClick}>
        {props.children}
      </button>
    );
  }
  return <article class={`card ${props.alerta ? "status-warn" : ""}`}>{props.children}</article>;
}

export function Lista(props: { children: ComponentChildren }) {
  return <div class="grid gap-3">{props.children}</div>;
}

export function Cabecalho(props: {
  titulo: string;
  detalhe?: string;
  acao?: string;
  onAcao?: () => void;
}) {
  return (
    <div class="mb-4 flex items-end justify-between gap-3">
      <div>
        <h1 class="text-title">{props.titulo}</h1>
        {props.detalhe ? <p class="text-caption mt-1">{props.detalhe}</p> : null}
      </div>
      {props.acao && props.onAcao ? (
        <button type="button" class="btn-primary" style={{ width: "auto", padding: "0 16px" }} onClick={props.onAcao}>
          {props.acao}
        </button>
      ) : null}
    </div>
  );
}

export function Voltar(props: { onClick: () => void; rotulo?: string }) {
  return (
    <button type="button" class="link-quiet mb-2" onClick={props.onClick}>
      {props.rotulo ?? "Voltar"}
    </button>
  );
}

export function Vazio(props: { titulo: string; texto: string; acao?: string; onAcao?: () => void }) {
  return (
    <div class="card">
      <p class="text-heading">{props.titulo}</p>
      <p class="text-body mt-2 text-text-secondary">{props.texto}</p>
      {props.acao && props.onAcao ? (
        <button type="button" class="btn-primary mt-4" onClick={props.onAcao}>{props.acao}</button>
      ) : null}
    </div>
  );
}

export function Esqueleto(props: { linhas?: number }) {
  const n = props.linhas ?? 3;
  return (
    <div class="grid gap-3" aria-busy="true" aria-live="polite">
      {Array.from({ length: n }, (_, i) => <div key={i} class="skeleton" />)}
    </div>
  );
}

export function Erro(props: { mensagem: string; onTentar: () => void }) {
  return (
    <div class="status-error rounded-[12px] p-4" role="alert">
      <p class="text-label">{props.mensagem}</p>
      <button type="button" class="btn-secondary mt-3" onClick={props.onTentar}>Tentar de novo</button>
    </div>
  );
}

export function Aviso(props: { children: ComponentChildren }) {
  return <p class="status-error mb-3 rounded-[12px] p-4 text-label" role="alert">{props.children}</p>;
}

export function Ok(props: { children: ComponentChildren }) {
  return <p class="status-ok mb-3 rounded-[12px] p-4 text-label">{props.children}</p>;
}

export function Campo(props: {
  id: string;
  rotulo: string;
  value: string;
  onInput: (value: string) => void;
  type?: string;
  inputMode?: "text" | "numeric" | "decimal" | "tel" | "email" | "search";
  placeholder?: string;
  autoComplete?: string;
}) {
  return (
    <div class="mt-3">
      <label class="label" htmlFor={props.id}>{props.rotulo}</label>
      <input
        id={props.id}
        class="field"
        type={props.type ?? "text"}
        inputMode={props.inputMode}
        placeholder={props.placeholder}
        autoComplete={props.autoComplete}
        value={props.value}
        onInput={(e) => props.onInput((e.target as HTMLInputElement).value)}
      />
    </div>
  );
}

export function Corpo(props: {
  carregando: boolean;
  erro: string;
  onTentar: () => void;
  vazio: boolean;
  vazioTitulo: string;
  vazioTexto: string;
  vazioAcao?: string;
  onVazio?: () => void;
  children: ComponentChildren;
}) {
  if (props.carregando) return <Esqueleto />;
  if (props.erro) return <Erro mensagem={props.erro} onTentar={props.onTentar} />;
  if (props.vazio) {
    return (
      <Vazio titulo={props.vazioTitulo} texto={props.vazioTexto} acao={props.vazioAcao} onAcao={props.onVazio} />
    );
  }
  return <>{props.children}</>;
}
