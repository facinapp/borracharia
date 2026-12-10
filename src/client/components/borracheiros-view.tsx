import { useState } from "preact/hooks";
import { api, textoErro, type Mecanico } from "../api.ts";
import { useAsync } from "../lib/use-async.ts";
import { Aviso, Cabecalho, Campo, Cartao, Corpo, Lista, Ok, Voltar } from "./ui.tsx";

type Modo = "lista" | "novo" | "detalhe";

export function BorracheirosView() {
  const [modo, setModo] = useState<Modo>("lista");
  const [atual, setAtual] = useState<Mecanico | null>(null);
  const [erroAcao, setErroAcao] = useState("");
  const [ok, setOk] = useState("");
  const [apagando, setApagando] = useState(false);
  const carga = useAsync(async () => (await api<{ mechanics: Mecanico[] }>("GET", "/api/mechanics")).mechanics, []);

  async function salvar() {
    if (!atual) return;
    setErroAcao("");
    setOk("");
    try {
      const d = await api<{ mechanic: Mecanico }>("PATCH", `/api/mechanics/${atual.id}`, {
        name: atual.name,
        title: atual.title,
        comissao_percent: Number(atual.comissao_percent ?? 0),
      });
      setAtual(d.mechanic);
      setOk("Borracheiro salvo.");
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  async function apagar(id: number) {
    try {
      await api("DELETE", `/api/mechanics/${id}`);
      setModo("lista");
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  if (modo === "novo") {
    return <NovoBorracheiro onVoltar={() => setModo("lista")} onCriado={() => { setModo("lista"); carga.recarregar(); }} />;
  }

  if (modo === "detalhe" && atual) {
    return (
      <section>
        <Voltar onClick={() => setModo("lista")} rotulo="Voltar à equipe" />
        <h1 class="text-title">Borracheiro</h1>
        {erroAcao ? <div class="mt-3"><Aviso>{erroAcao}</Aviso></div> : null}
        {ok ? <div class="mt-3"><Ok>{ok}</Ok></div> : null}
        <Campo id="b-nome" rotulo="Nome" value={atual.name} onInput={(v) => setAtual({ ...atual, name: v })} />
        <Campo id="b-funcao" rotulo="Função" value={atual.title ?? ""} onInput={(v) => setAtual({ ...atual, title: v })} placeholder="Borracheiro" />
        <Campo
          id="b-comissao"
          rotulo="Comissão (%)"
          value={String(atual.comissao_percent ?? 0)}
          inputMode="decimal"
          onInput={(v) => setAtual({ ...atual, comissao_percent: Number(v.replace(",", ".")) || 0 })}
        />
        <button type="button" class="btn-primary mt-5" onClick={salvar}>Salvar</button>
        {!apagando ? (
          <button type="button" class="link-quiet mt-3" onClick={() => setApagando(true)}>Apagar da equipe</button>
        ) : (
          <div class="card mt-4">
            <p class="text-label">Tirar esta pessoa da equipe?</p>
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
      <Cabecalho titulo="Borracheiros" detalhe="Quem executa o serviço e a comissão de cada um." acao="Novo" onAcao={() => setModo("novo")} />
      <Corpo
        carregando={carga.carregando}
        erro={carga.erro}
        onTentar={carga.recarregar}
        vazio={!carga.carregando && !carga.erro && lista.length === 0}
        vazioTitulo="Ninguém na equipe"
        vazioTexto="Cadastre quem atende para a agenda não marcar horário em cima."
        vazioAcao="Novo borracheiro"
        onVazio={() => setModo("novo")}
      >
        <Lista>
          {lista.map((m) => (
            <Cartao key={m.id} onClick={() => { setAtual(m); setOk(""); setErroAcao(""); setApagando(false); setModo("detalhe"); }}>
              <p class="text-heading">{m.name}</p>
              <p class="text-caption">{m.title || "Borracheiro"}</p>
              <p class="text-label mt-1">{m.comissao_percent ? `${m.comissao_percent}% de comissão` : "Sem comissão"}</p>
            </Cartao>
          ))}
        </Lista>
      </Corpo>
    </section>
  );
}

function NovoBorracheiro(props: { onVoltar: () => void; onCriado: () => void }) {
  const [nome, setNome] = useState("");
  const [funcao, setFuncao] = useState("Borracheiro");
  const [comissao, setComissao] = useState("10");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function salvar() {
    setErro("");
    setEnviando(true);
    try {
      await api("POST", "/api/mechanics", {
        name: nome.trim(),
        title: funcao,
        comissao_percent: Number(comissao.replace(",", ".")) || 0,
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
      <Voltar onClick={props.onVoltar} rotulo="Voltar à equipe" />
      <h1 class="text-title">Novo borracheiro</h1>
      {erro ? <div class="mt-3"><Aviso>{erro}</Aviso></div> : null}
      <Campo id="nb-nome" rotulo="Nome" value={nome} onInput={setNome} />
      <Campo id="nb-funcao" rotulo="Função" value={funcao} onInput={setFuncao} />
      <Campo id="nb-com" rotulo="Comissão (%)" value={comissao} inputMode="decimal" onInput={setComissao} />
      <button type="button" class="btn-primary mt-5" disabled={enviando} onClick={salvar}>
        {enviando ? "Salvando…" : "Cadastrar"}
      </button>
    </section>
  );
}
