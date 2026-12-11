import { useState } from "preact/hooks";
import { api, textoErro, type Part } from "../api.ts";
import { formatBRL } from "../../shared/format.ts";
import { useAsync } from "../lib/use-async.ts";
import { usePlano } from "../lib/plano.tsx";
import { Aviso, Cabecalho, Campo, Cartao, Corpo, Lista, Ok, Voltar } from "./ui.tsx";
import { Cadeado } from "./cadeado.tsx";

type Modo = "lista" | "novo" | "detalhe";

export function EstoqueView() {
  const [modo, setModo] = useState<Modo>("lista");
  const [atual, setAtual] = useState<Part | null>(null);
  const [erroAcao, setErroAcao] = useState("");
  const [ok, setOk] = useState("");
  const [apagando, setApagando] = useState(false);
  const carga = useAsync(async () => (await api<{ parts: Part[] }>("GET", "/api/parts")).parts, []);

  async function salvar() {
    if (!atual) return;
    setErroAcao("");
    setOk("");
    try {
      const d = await api<{ part: Part }>("PATCH", `/api/parts/${atual.id}`, {
        name: atual.name,
        brand: atual.brand,
        sku: atual.sku,
        medida: atual.medida ?? "",
        price: Number(atual.price),
        cost: Number(atual.cost),
        stock: Number(atual.stock),
        low_stock_alert: Number(atual.low_stock_alert),
      });
      setAtual(d.part);
      setOk("Estoque salvo.");
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  async function apagar(id: number) {
    try {
      await api("DELETE", `/api/parts/${id}`);
      setModo("lista");
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  if (modo === "novo") return <NovaPeca onVoltar={() => setModo("lista")} onCriada={() => { setModo("lista"); carga.recarregar(); }} />;

  if (modo === "detalhe" && atual) {
    const baixo = atual.stock <= atual.low_stock_alert;
    return (
      <section>
        <Voltar onClick={() => setModo("lista")} rotulo="Voltar ao estoque" />
        <h1 class="text-title">{atual.name}</h1>
        {baixo ? <p class="status-warn mt-3 rounded-[12px] p-3 text-label">Estoque baixo</p> : null}
        {erroAcao ? <div class="mt-3"><Aviso>{erroAcao}</Aviso></div> : null}
        {ok ? <div class="mt-3"><Ok>{ok}</Ok></div> : null}
        <Campo id="p-nome" rotulo="Nome" value={atual.name} onInput={(v) => setAtual({ ...atual, name: v })} />
        <Campo id="p-medida" rotulo="Medida" value={atual.medida ?? ""} onInput={(v) => setAtual({ ...atual, medida: v })} placeholder="175/70 R13" />
        <Campo id="p-marca" rotulo="Marca" value={atual.brand ?? ""} onInput={(v) => setAtual({ ...atual, brand: v })} />
        <Campo id="p-sku" rotulo="Código" value={atual.sku ?? ""} onInput={(v) => setAtual({ ...atual, sku: v })} />
        <Campo id="p-preco" rotulo="Preço de venda (R$)" value={String(atual.price)} inputMode="decimal" onInput={(v) => setAtual({ ...atual, price: Number(v.replace(",", ".")) || 0 })} />
        <Campo id="p-custo" rotulo="Custo (R$)" value={String(atual.cost)} inputMode="decimal" onInput={(v) => setAtual({ ...atual, cost: Number(v.replace(",", ".")) || 0 })} />
        <Campo id="p-estoque" rotulo="Quantidade em estoque" value={String(atual.stock)} inputMode="numeric" onInput={(v) => setAtual({ ...atual, stock: Number(v.replace(/\D/g, "")) || 0 })} />
        <Campo id="p-alerta" rotulo="Avisar quando chegar a" value={String(atual.low_stock_alert)} inputMode="numeric" onInput={(v) => setAtual({ ...atual, low_stock_alert: Number(v.replace(/\D/g, "")) || 0 })} />
        <button type="button" class="btn-primary mt-5" onClick={salvar}>Salvar peça</button>
        {!apagando ? (
          <button type="button" class="link-quiet mt-3" onClick={() => setApagando(true)}>Apagar peça</button>
        ) : (
          <div class="card mt-4">
            <p class="text-label">Apagar esta peça do estoque?</p>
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
      <Cabecalho titulo="Estoque" detalhe="Pneus, válvulas e o que entra na ordem." acao="Nova peça" onAcao={() => setModo("novo")} />
      <PorMedida />
      <div class="mt-6">
      <Corpo
        carregando={carga.carregando}
        erro={carga.erro}
        onTentar={carga.recarregar}
        vazio={!carga.carregando && !carga.erro && lista.length === 0}
        vazioTitulo="Estoque vazio"
        vazioTexto="Cadastre o pneu ou a peça para baixar na ordem de serviço."
        vazioAcao="Nova peça"
        onVazio={() => setModo("novo")}
      >
        <Lista>
          {lista.map((p) => {
            const baixo = p.stock <= p.low_stock_alert;
            return (
              <Cartao key={p.id} alerta={baixo} onClick={() => { setAtual(p); setOk(""); setErroAcao(""); setApagando(false); setModo("detalhe"); }}>
                <div class="flex items-start justify-between gap-3">
                  <div>
                    <p class="text-heading">{p.name}</p>
                    <p class="text-caption">{p.medida ? `${p.medida} · ` : ""}{p.brand}{p.sku ? ` · ${p.sku}` : ""}</p>
                    <p class="text-label font-mono mt-1">{formatBRL(p.price)}</p>
                  </div>
                  <p class="font-mono text-title" style={{ fontWeight: 700 }}>{p.stock}</p>
                </div>
                {baixo ? <p class="text-caption mt-2">Abaixo do aviso ({p.low_stock_alert})</p> : null}
              </Cartao>
            );
          })}
        </Lista>
      </Corpo>
      </div>
    </section>
  );
}

function PorMedida() {
  const { plano } = usePlano();
  const [linhas, setLinhas] = useState<{ medida: string; estoque: number; consumo: number; comprar: number }[] | null>(null);
  const [erro, setErro] = useState("");

  async function carregar() {
    setErro("");
    try {
      const d = await api<{ medidas: { medida: string; estoque: number; consumo: number; comprar: number }[] }>("GET", "/api/owner/estoque/medidas");
      setLinhas(d.medidas);
    } catch (e) {
      setErro(textoErro(e));
    }
  }

  if (plano && !plano.recursos.estoquePorMedida) {
    return (
      <Cadeado
        titulo="Estoque por medida"
        texto="Giro de cada medida e a lista do que comprar, a partir do que saiu nas ordens. A lista de peças continua aberta."
        preco={plano.proposta.planoMensal}
      />
    );
  }

  return (
    <div>
      <button type="button" class="btn-secondary" onClick={carregar}>Ver giro por medida</button>
      {erro ? <p class="status-error mt-3 rounded-[12px] p-3 text-label">{erro}</p> : null}
      {linhas && (
        <div class="mt-3">
          <Lista>
            {linhas.map((l) => (
              <Cartao key={l.medida}>
                <p class="text-heading">{l.medida}</p>
                <p class="text-caption">Estoque {l.estoque} · saiu {l.consumo}</p>
                {l.comprar > 0 ? <p class="text-label mt-1">Comprar {l.comprar}</p> : null}
              </Cartao>
            ))}
          </Lista>
        </div>
      )}
    </div>
  );
}

function NovaPeca(props: { onVoltar: () => void; onCriada: () => void }) {
  const [nome, setNome] = useState("");
  const [medida, setMedida] = useState("");
  const [marca, setMarca] = useState("");
  const [preco, setPreco] = useState("");
  const [estoque, setEstoque] = useState("0");
  const [alerta, setAlerta] = useState("5");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function salvar() {
    setErro("");
    setEnviando(true);
    try {
      await api("POST", "/api/parts", {
        name: nome.trim(),
        medida,
        brand: marca,
        price: Number(preco.replace(",", ".")) || 0,
        stock: Number(estoque) || 0,
        low_stock_alert: Number(alerta) || 0,
      });
      props.onCriada();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section>
      <Voltar onClick={props.onVoltar} rotulo="Voltar ao estoque" />
      <h1 class="text-title">Nova peça</h1>
      {erro ? <div class="mt-3"><Aviso>{erro}</Aviso></div> : null}
      <Campo id="np-nome" rotulo="Nome" value={nome} onInput={setNome} placeholder="Pneu montado" />
      <Campo id="np-medida" rotulo="Medida" value={medida} onInput={setMedida} placeholder="185/65 R15" />
      <Campo id="np-marca" rotulo="Marca" value={marca} onInput={setMarca} />
      <Campo id="np-preco" rotulo="Preço de venda (R$)" value={preco} inputMode="decimal" onInput={setPreco} />
      <Campo id="np-qtd" rotulo="Quantidade" value={estoque} inputMode="numeric" onInput={setEstoque} />
      <Campo id="np-alerta" rotulo="Avisar quando chegar a" value={alerta} inputMode="numeric" onInput={setAlerta} />
      <button type="button" class="btn-primary mt-5" disabled={enviando} onClick={salvar}>
        {enviando ? "Salvando…" : "Cadastrar peça"}
      </button>
    </section>
  );
}
