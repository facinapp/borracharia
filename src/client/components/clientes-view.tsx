import { useMemo, useState } from "preact/hooks";
import { api, textoErro, type Cliente, type Veiculo } from "../api.ts";
import { formatPhoneBR } from "../../shared/format.ts";
import { useAsync } from "../lib/use-async.ts";
import { Aviso, Cabecalho, Campo, Cartao, Corpo, Lista, Ok, Voltar } from "./ui.tsx";

type Modo = "lista" | "novo" | "detalhe";

export function ClientesView() {
  const [modo, setModo] = useState<Modo>("lista");
  const [busca, setBusca] = useState("");
  const [atual, setAtual] = useState<Cliente | null>(null);
  const [veiculos, setVeiculos] = useState<Veiculo[]>([]);
  const [erroAcao, setErroAcao] = useState("");
  const [ok, setOk] = useState("");
  const [apagando, setApagando] = useState(false);

  const carga = useAsync(async () => {
    const d = await api<{ clients: Cliente[] }>("GET", "/api/clients");
    return d.clients;
  }, []);

  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const todos = carga.data ?? [];
    if (!q) return todos;
    return todos.filter((c) => `${c.name} ${c.phone ?? ""}`.toLowerCase().includes(q));
  }, [carga.data, busca]);

  async function abrir(c: Cliente) {
    setErroAcao("");
    setOk("");
    setApagando(false);
    setAtual(c);
    setModo("detalhe");
    try {
      const d = await api<{ vehicles: Veiculo[] }>("GET", `/api/vehicles?client_id=${c.id}`);
      setVeiculos(d.vehicles);
    } catch {
      setVeiculos([]);
    }
  }

  async function salvar(c: Cliente) {
    setErroAcao("");
    setOk("");
    try {
      const d = await api<{ client: Cliente }>("PATCH", `/api/clients/${c.id}`, {
        name: c.name,
        phone: c.phone ?? "",
        email: c.email ?? "",
        notes: c.notes ?? "",
        nao_receber_whatsapp: c.nao_receber_whatsapp ? 1 : 0,
      });
      setAtual(d.client);
      setOk("Cliente salvo.");
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  async function apagar(id: number) {
    setErroAcao("");
    try {
      await api("DELETE", `/api/clients/${id}`);
      setModo("lista");
      setAtual(null);
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  if (modo === "novo") {
    return <NovoCliente onVoltar={() => setModo("lista")} onCriado={() => { setModo("lista"); carga.recarregar(); }} />;
  }

  if (modo === "detalhe" && atual) {
    return (
      <section>
        <Voltar onClick={() => setModo("lista")} rotulo="Voltar aos clientes" />
        <h1 class="text-title">Cliente</h1>
        {erroAcao ? <div class="mt-3"><Aviso>{erroAcao}</Aviso></div> : null}
        {ok ? <div class="mt-3"><Ok>{ok}</Ok></div> : null}
        <Campo id="cli-nome" rotulo="Nome" value={atual.name} onInput={(v) => setAtual({ ...atual, name: v })} />
        <Campo id="cli-tel" rotulo="Telefone" value={atual.phone ?? ""} inputMode="tel" onInput={(v) => setAtual({ ...atual, phone: formatPhoneBR(v) })} />
        <Campo id="cli-email" rotulo="E-mail" value={atual.email ?? ""} inputMode="email" onInput={(v) => setAtual({ ...atual, email: v })} />
        <div class="mt-3">
          <label class="label" htmlFor="cli-notas">Observação</label>
          <textarea id="cli-notas" class="field" style={{ height: 96, padding: 12 }} value={atual.notes ?? ""} onInput={(e) => setAtual({ ...atual, notes: (e.target as HTMLTextAreaElement).value })} />
        </div>
        <label class="mt-3 flex min-h-12 items-center gap-3 text-label">
          <input
            type="checkbox"
            checked={Boolean(atual.nao_receber_whatsapp)}
            onChange={(e) => setAtual({ ...atual, nao_receber_whatsapp: (e.target as HTMLInputElement).checked ? 1 : 0 })}
            style={{ width: 22, height: 22, accentColor: "#12663D" }}
          />
          Não receber WhatsApp
        </label>
        <button type="button" class="btn-primary mt-4" onClick={() => salvar(atual)}>Salvar cliente</button>
        <h2 class="text-heading mt-6">Veículos</h2>
        <Lista>
          {veiculos.map((v) => (
            <Cartao key={v.id}>
              <p class="text-heading font-mono">{v.plate}</p>
              <p class="text-caption">{v.brand} {v.model} {v.year ?? ""}</p>
            </Cartao>
          ))}
        </Lista>
        {veiculos.length === 0 && <p class="text-caption mt-2">Nenhum veículo neste cliente. Cadastre a placa em Veículos.</p>}
        {!apagando ? (
          <button type="button" class="link-quiet mt-4" onClick={() => setApagando(true)}>Apagar cliente</button>
        ) : (
          <div class="card mt-4">
            <p class="text-label">Apagar este cliente e o histórico ligado a ele?</p>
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
      <Cabecalho titulo="Clientes" detalhe="Quem já passou na borracharia." acao="Novo cliente" onAcao={() => setModo("novo")} />
      <label class="label" htmlFor="busca-cli">Buscar</label>
      <input id="busca-cli" class="field" placeholder="Nome ou telefone" value={busca} onInput={(e) => setBusca((e.target as HTMLInputElement).value)} />
      <div class="mt-4">
        <Corpo
          carregando={carga.carregando}
          erro={carga.erro}
          onTentar={carga.recarregar}
          vazio={!carga.carregando && !carga.erro && lista.length === 0}
          vazioTitulo={busca ? "Ninguém com essa busca" : "Nenhum cliente ainda"}
          vazioTexto={busca ? "Tente outro nome ou telefone." : "O primeiro agendamento cria um cliente, ou você cadastra agora."}
          vazioAcao={busca ? undefined : "Novo cliente"}
          onVazio={busca ? undefined : () => setModo("novo")}
        >
          <Lista>
            {lista.map((c) => (
              <Cartao key={c.id} onClick={() => abrir(c)}>
                <p class="text-heading">{c.name}</p>
                <p class="text-caption">{c.phone || "Sem telefone"}</p>
              </Cartao>
            ))}
          </Lista>
        </Corpo>
      </div>
    </section>
  );
}

function NovoCliente(props: { onVoltar: () => void; onCriado: () => void }) {
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [email, setEmail] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function salvar() {
    setErro("");
    setEnviando(true);
    try {
      await api("POST", "/api/clients", { name: nome.trim(), phone: telefone, email });
      props.onCriado();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section>
      <Voltar onClick={props.onVoltar} rotulo="Voltar aos clientes" />
      <h1 class="text-title">Novo cliente</h1>
      {erro ? <div class="mt-3"><Aviso>{erro}</Aviso></div> : null}
      <Campo id="novo-nome" rotulo="Nome" value={nome} onInput={setNome} />
      <Campo id="novo-tel" rotulo="Telefone" value={telefone} inputMode="tel" onInput={(v) => setTelefone(formatPhoneBR(v))} />
      <Campo id="novo-email" rotulo="E-mail" value={email} inputMode="email" onInput={setEmail} />
      <button type="button" class="btn-primary mt-5" disabled={enviando} onClick={salvar}>
        {enviando ? "Salvando…" : "Cadastrar cliente"}
      </button>
    </section>
  );
}
