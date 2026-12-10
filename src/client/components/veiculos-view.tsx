import { useMemo, useState } from "preact/hooks";
import { api, textoErro, type Cliente, type Veiculo } from "../api.ts";
import { formatPlacaBR } from "../../shared/format.ts";
import { useAsync } from "../lib/use-async.ts";
import type { Modulo } from "../lib/modulos.ts";
import { Aviso, Cabecalho, Campo, Cartao, Corpo, Lista, Ok, Voltar } from "./ui.tsx";

type Modo = "lista" | "novo" | "detalhe";

export function VeiculosView(props: { onIr: (id: Modulo) => void }) {
  const [modo, setModo] = useState<Modo>("lista");
  const [busca, setBusca] = useState("");
  const [atual, setAtual] = useState<Veiculo | null>(null);
  const [erroAcao, setErroAcao] = useState("");
  const [ok, setOk] = useState("");
  const [apagando, setApagando] = useState(false);

  const carga = useAsync(async () => {
    const [veiculos, clientes] = await Promise.all([
      api<{ vehicles: Veiculo[] }>("GET", "/api/vehicles"),
      api<{ clients: Cliente[] }>("GET", "/api/clients"),
    ]);
    return { veiculos: veiculos.vehicles, clientes: clientes.clients };
  }, []);

  const nomes = useMemo(() => {
    const mapa = new Map<number, string>();
    for (const c of carga.data?.clientes ?? []) mapa.set(c.id, c.name);
    return mapa;
  }, [carga.data]);

  const lista = useMemo(() => {
    const q = busca.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const todos = carga.data?.veiculos ?? [];
    if (!q) return todos;
    return todos.filter((v) => String(v.plate ?? "").includes(q));
  }, [carga.data, busca]);

  async function salvar() {
    if (!atual) return;
    setErroAcao("");
    setOk("");
    try {
      const d = await api<{ vehicle: Veiculo }>("PATCH", `/api/vehicles/${atual.id}`, {
        plate: atual.plate,
        brand: atual.brand ?? "",
        model: atual.model ?? "",
        year: atual.year ? Number(atual.year) : null,
        client_id: atual.client_id,
      });
      setAtual(d.vehicle);
      setOk("Veículo salvo.");
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  async function apagar(id: number) {
    try {
      await api("DELETE", `/api/vehicles/${id}`);
      setModo("lista");
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  if (modo === "novo") {
    return (
      <NovoVeiculo
        clientes={carga.data?.clientes ?? []}
        onIr={props.onIr}
        onVoltar={() => setModo("lista")}
        onCriado={() => { setModo("lista"); carga.recarregar(); }}
      />
    );
  }

  if (modo === "detalhe" && atual) {
    return (
      <section>
        <Voltar onClick={() => setModo("lista")} rotulo="Voltar aos veículos" />
        <h1 class="text-title">Veículo</h1>
        {erroAcao ? <div class="mt-3"><Aviso>{erroAcao}</Aviso></div> : null}
        {ok ? <div class="mt-3"><Ok>{ok}</Ok></div> : null}
        <Campo id="v-placa" rotulo="Placa" value={atual.plate} onInput={(v) => setAtual({ ...atual, plate: formatPlacaBR(v) })} />
        <Campo id="v-marca" rotulo="Marca" value={atual.brand ?? ""} onInput={(v) => setAtual({ ...atual, brand: v })} />
        <Campo id="v-modelo" rotulo="Modelo" value={atual.model ?? ""} onInput={(v) => setAtual({ ...atual, model: v })} />
        <Campo id="v-ano" rotulo="Ano" value={atual.year ? String(atual.year) : ""} inputMode="numeric" onInput={(v) => setAtual({ ...atual, year: Number(v.replace(/\D/g, "").slice(0, 4)) || null })} />
        <div class="mt-3">
          <label class="label" htmlFor="v-cliente">Cliente</label>
          <select id="v-cliente" class="field" value={atual.client_id} onChange={(e) => setAtual({ ...atual, client_id: Number((e.target as HTMLSelectElement).value) })}>
            {(carga.data?.clientes ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <button type="button" class="btn-primary mt-5" onClick={salvar}>Salvar veículo</button>
        {!apagando ? (
          <button type="button" class="link-quiet mt-3" onClick={() => setApagando(true)}>Apagar veículo</button>
        ) : (
          <div class="card mt-4">
            <p class="text-label">Apagar este veículo?</p>
            <div class="mt-3 grid grid-cols-2 gap-2">
              <button type="button" class="btn-secondary" onClick={() => setApagando(false)}>Cancelar</button>
              <button type="button" class="btn-primary" onClick={() => apagar(atual.id)}>Apagar</button>
            </div>
          </div>
        )}
      </section>
    );
  }

  return (
    <section>
      <Cabecalho titulo="Veículos" detalhe="Placa, marca e dono." acao="Novo veículo" onAcao={() => setModo("novo")} />
      <label class="label" htmlFor="busca-placa">Buscar por placa</label>
      <input id="busca-placa" class="field uppercase" value={busca} placeholder="ABC1D23" onInput={(e) => setBusca((e.target as HTMLInputElement).value)} />
      <div class="mt-4">
        <Corpo
          carregando={carga.carregando}
          erro={carga.erro}
          onTentar={carga.recarregar}
          vazio={!carga.carregando && !carga.erro && lista.length === 0}
          vazioTitulo={busca ? "Nenhuma placa encontrada" : "Nenhum veículo"}
          vazioTexto={busca ? "Confira a placa e tente de novo." : "Cadastre a placa para achar o carro na hora do serviço."}
          vazioAcao={busca ? undefined : "Novo veículo"}
          onVazio={busca ? undefined : () => setModo("novo")}
        >
          <Lista>
            {lista.map((v) => (
              <Cartao key={v.id} onClick={() => { setAtual(v); setOk(""); setErroAcao(""); setApagando(false); setModo("detalhe"); }}>
                <p class="text-heading font-mono">{v.plate}</p>
                <p class="text-caption">{v.brand} {v.model} {v.year ?? ""}</p>
                <p class="text-caption">{nomes.get(v.client_id) ?? "Cliente"}</p>
              </Cartao>
            ))}
          </Lista>
        </Corpo>
      </div>
    </section>
  );
}

function NovoVeiculo(props: {
  clientes: Cliente[];
  onIr: (id: Modulo) => void;
  onVoltar: () => void;
  onCriado: () => void;
}) {
  const [clientId, setClientId] = useState(props.clientes[0]?.id ?? 0);
  const [placa, setPlaca] = useState("");
  const [marca, setMarca] = useState("");
  const [modelo, setModelo] = useState("");
  const [ano, setAno] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function salvar() {
    setErro("");
    setEnviando(true);
    try {
      await api("POST", "/api/vehicles", {
        client_id: clientId,
        plate: placa,
        brand: marca,
        model: modelo,
        year: ano ? Number(ano) : undefined,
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
      <Voltar onClick={props.onVoltar} rotulo="Voltar aos veículos" />
      <h1 class="text-title">Novo veículo</h1>
      {props.clientes.length === 0 ? (
        <div class="mt-4">
          <p class="text-body text-text-secondary">Cadastre o cliente antes da placa.</p>
          <button type="button" class="btn-primary mt-4" onClick={() => props.onIr("clientes")}>Ir para Clientes</button>
        </div>
      ) : (
        <div>
          {erro ? <div class="mt-3"><Aviso>{erro}</Aviso></div> : null}
          <div class="mt-3">
            <label class="label" htmlFor="nv-cli">Cliente</label>
            <select id="nv-cli" class="field" value={clientId} onChange={(e) => setClientId(Number((e.target as HTMLSelectElement).value))}>
              {props.clientes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <Campo id="nv-placa" rotulo="Placa" value={placa} onInput={(v) => setPlaca(formatPlacaBR(v))} placeholder="ABC1D23" />
          <Campo id="nv-marca" rotulo="Marca" value={marca} onInput={setMarca} />
          <Campo id="nv-modelo" rotulo="Modelo" value={modelo} onInput={setModelo} />
          <Campo id="nv-ano" rotulo="Ano" value={ano} inputMode="numeric" onInput={(v) => setAno(v.replace(/\D/g, "").slice(0, 4))} />
          <button type="button" class="btn-primary mt-5" disabled={enviando} onClick={salvar}>
            {enviando ? "Salvando…" : "Cadastrar veículo"}
          </button>
        </div>
      )}
    </section>
  );
}
