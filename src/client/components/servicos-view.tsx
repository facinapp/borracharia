import { useState } from "preact/hooks";
import { api, textoErro, type Servico } from "../api.ts";
import { formatBRL } from "../../shared/format.ts";
import { useAsync } from "../lib/use-async.ts";
import { Aviso, Cabecalho, Campo, Cartao, Corpo, Lista, Ok, Voltar } from "./ui.tsx";

type Modo = "lista" | "novo" | "detalhe";

export function ServicosView() {
  const [modo, setModo] = useState<Modo>("lista");
  const [atual, setAtual] = useState<Servico | null>(null);
  const [erroAcao, setErroAcao] = useState("");
  const [ok, setOk] = useState("");
  const [apagando, setApagando] = useState(false);
  const carga = useAsync(async () => (await api<{ services: Servico[] }>("GET", "/api/services")).services, []);

  async function salvar() {
    if (!atual) return;
    setErroAcao("");
    setOk("");
    try {
      const d = await api<{ service: Servico }>("PATCH", `/api/services/${atual.id}`, {
        name: atual.name,
        description: atual.description,
        duration: Number(atual.duration),
        price: Number(atual.price),
        category: atual.category,
      });
      setAtual(d.service);
      setOk("Serviço salvo.");
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  async function apagar(id: number) {
    try {
      await api("DELETE", `/api/services/${id}`);
      setModo("lista");
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  if (modo === "novo") {
    return <NovoServico onVoltar={() => setModo("lista")} onCriado={() => { setModo("lista"); carga.recarregar(); }} />;
  }

  if (modo === "detalhe" && atual) {
    return (
      <section>
        <Voltar onClick={() => setModo("lista")} rotulo="Voltar aos serviços" />
        <h1 class="text-title">Serviço</h1>
        {erroAcao ? <div class="mt-3"><Aviso>{erroAcao}</Aviso></div> : null}
        {ok ? <div class="mt-3"><Ok>{ok}</Ok></div> : null}
        <Campo id="s-nome" rotulo="Nome" value={atual.name} onInput={(v) => setAtual({ ...atual, name: v })} />
        <Campo id="s-cat" rotulo="Tipo" value={atual.category ?? ""} onInput={(v) => setAtual({ ...atual, category: v })} placeholder="Pneus, suspensão" />
        <div class="mt-3">
          <label class="label" htmlFor="s-desc">Descrição</label>
          <textarea id="s-desc" class="field" style={{ height: 96, padding: 12 }} value={atual.description ?? ""} onInput={(e) => setAtual({ ...atual, description: (e.target as HTMLTextAreaElement).value })} />
        </div>
        <Campo id="s-preco" rotulo="Preço (R$)" value={String(atual.price)} inputMode="decimal" onInput={(v) => setAtual({ ...atual, price: Number(v.replace(",", ".")) || 0 })} />
        <Campo id="s-dur" rotulo="Duração (minutos)" value={String(atual.duration)} inputMode="numeric" onInput={(v) => setAtual({ ...atual, duration: Number(v.replace(/\D/g, "")) || 0 })} />
        <button type="button" class="btn-primary mt-5" onClick={salvar}>Salvar serviço</button>
        {!apagando ? (
          <button type="button" class="link-quiet mt-3" onClick={() => setApagando(true)}>Apagar serviço</button>
        ) : (
          <div class="card mt-4">
            <p class="text-label">Apagar este serviço da lista?</p>
            <div class="mt-3 grid grid-cols-2 gap-2">
              <button type="button" class="btn-secondary" onClick={() => setApagando(false)}>Cancelar</button>
              <button type="button" class="btn-primary" onClick={() => apagar(atual.id)}>Apagar</button>
            </div>
          </div>
        )}
      </section>
    );
  }

  const lista = carga.data ?? [];
  return (
    <section>
      <Cabecalho titulo="Serviços" detalhe="Preço e tempo de cada serviço." acao="Novo serviço" onAcao={() => setModo("novo")} />
      <Corpo
        carregando={carga.carregando}
        erro={carga.erro}
        onTentar={carga.recarregar}
        vazio={!carga.carregando && !carga.erro && lista.length === 0}
        vazioTitulo="Nenhum serviço"
        vazioTexto="Cadastre troca, rodízio, alinhamento ou o que a borracharia faz."
        vazioAcao="Novo serviço"
        onVazio={() => setModo("novo")}
      >
        <Lista>
          {lista.map((s) => (
            <Cartao key={s.id} onClick={() => { setAtual(s); setOk(""); setErroAcao(""); setApagando(false); setModo("detalhe"); }}>
              <p class="text-label text-brand">{s.category || "Serviço"}</p>
              <p class="text-heading mt-1">{s.name}</p>
              <p class="text-caption mt-1">{s.description}</p>
              <p class="text-label font-mono mt-2">{formatBRL(s.price)} · {s.duration} min</p>
            </Cartao>
          ))}
        </Lista>
      </Corpo>
    </section>
  );
}

function NovoServico(props: { onVoltar: () => void; onCriado: () => void }) {
  const [nome, setNome] = useState("");
  const [descricao, setDescricao] = useState("");
  const [categoria, setCategoria] = useState("Pneus");
  const [preco, setPreco] = useState("");
  const [duracao, setDuracao] = useState("30");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function salvar() {
    setErro("");
    setEnviando(true);
    try {
      await api("POST", "/api/services", {
        name: nome.trim(),
        description: descricao,
        category: categoria,
        price: Number(preco.replace(",", ".")) || 0,
        duration: Number(duracao) || 30,
      });
      props.onCriado();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section>
      <Voltar onClick={props.onVoltar} rotulo="Voltar aos serviços" />
      <h1 class="text-title">Novo serviço</h1>
      {erro ? <div class="mt-3"><Aviso>{erro}</Aviso></div> : null}
      <Campo id="ns-nome" rotulo="Nome" value={nome} onInput={setNome} placeholder="Troca de pneu" />
      <Campo id="ns-cat" rotulo="Tipo" value={categoria} onInput={setCategoria} />
      <div class="mt-3">
        <label class="label" htmlFor="ns-desc">Descrição</label>
        <textarea id="ns-desc" class="field" style={{ height: 96, padding: 12 }} value={descricao} onInput={(e) => setDescricao((e.target as HTMLTextAreaElement).value)} />
      </div>
      <Campo id="ns-preco" rotulo="Preço (R$)" value={preco} inputMode="decimal" onInput={setPreco} />
      <Campo id="ns-dur" rotulo="Duração (minutos)" value={duracao} inputMode="numeric" onInput={setDuracao} />
      <button type="button" class="btn-primary mt-5" disabled={enviando} onClick={salvar}>
        {enviando ? "Salvando…" : "Cadastrar serviço"}
      </button>
    </section>
  );
}
