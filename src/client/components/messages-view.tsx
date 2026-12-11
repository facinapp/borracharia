/** Avisos manuais. Nada sai sozinho: o WhatsApp abre no celular, com o texto pronto. */
import { useState } from "preact/hooks";
import { api, textoErro } from "../api.ts";
import { useAsync } from "../lib/use-async.ts";
import { usePlano } from "../lib/plano.tsx";
import { Aviso, Cabecalho, Campo, Cartao, Corpo, Lista, Voltar } from "./ui.tsx";
import { Cadeado } from "./cadeado.tsx";

interface Mensagem {
  id: number;
  titulo: string;
  mensagem: string;
  envios: number;
  enviados: number;
}

interface Envio {
  id: number;
  client_name: string;
  client_phone: string;
  status: string;
  mensagem: string;
  whatsapp_link: string;
}

type Modo = "lista" | "nova" | "detalhe";

export function MessagesView() {
  const [modo, setModo] = useState<Modo>("lista");
  const [aberta, setAberta] = useState<null | { id: number; titulo: string; envios: Envio[] }>(null);
  const [erroAcao, setErroAcao] = useState("");
  const carga = useAsync(async () => (await api<{ mensagens: Mensagem[] }>("GET", "/api/mensagens")).mensagens, []);

  async function abrir(id: number, titulo: string) {
    setErroAcao("");
    try {
      const d = await api<{ envios: Envio[] }>("GET", `/api/mensagens/${id}`);
      setAberta({ id, titulo, envios: d.envios });
      setModo("detalhe");
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  async function marcarEnviado(mensagemId: number, envioId: number, titulo: string) {
    setErroAcao("");
    try {
      await api("POST", `/api/mensagens/${mensagemId}/envios/${envioId}/enviado`);
      await abrir(mensagemId, titulo);
      carga.recarregar();
    } catch (e) {
      setErroAcao(textoErro(e));
    }
  }

  if (modo === "nova") {
    return <NovaMensagem onVoltar={() => setModo("lista")} onCriada={() => { setModo("lista"); carga.recarregar(); }} />;
  }

  if (modo === "detalhe" && aberta) {
    return (
      <section>
        <Voltar onClick={() => setModo("lista")} rotulo="Voltar às mensagens" />
        <h1 class="text-title">{aberta.titulo}</h1>
        <p class="text-caption mt-1">Toque em WhatsApp, envie, e marque como enviado.</p>
        {erroAcao ? <div class="mt-3"><Aviso>{erroAcao}</Aviso></div> : null}
        <div class="mt-4">
          {aberta.envios.length === 0 ? (
            <p class="text-caption">Nenhum cliente nesta mensagem.</p>
          ) : (
            <Lista>
              {aberta.envios.map((env) => (
                <Cartao key={env.id}>
                  <p class="text-heading">{env.client_name || "Cliente"}</p>
                  <p class="text-caption">{env.client_phone}</p>
                  <p class="text-body mt-2 text-text-secondary">{env.mensagem}</p>
                  {env.status === "enviado" ? (
                    <p class="status-ok mt-3 inline-block rounded-[12px] px-3 py-2 text-label">Enviado</p>
                  ) : (
                    <div class="mt-3 grid gap-2">
                      <a class="btn-primary" href={env.whatsapp_link} target="_blank" rel="noreferrer">Abrir WhatsApp</a>
                      <button type="button" class="btn-secondary" onClick={() => marcarEnviado(aberta.id, env.id, aberta.titulo)}>
                        Marcar enviado
                      </button>
                    </div>
                  )}
                </Cartao>
              ))}
            </Lista>
          )}
        </div>
      </section>
    );
  }

  const lista = carga.data ?? [];
  return (
    <section>
      <Cabecalho titulo="Mensagens" detalhe="Aviso para os clientes, no WhatsApp, um a um." acao="Nova" onAcao={() => setModo("nova")} />
      <FilaDoDia />
      {erroAcao ? <Aviso>{erroAcao}</Aviso> : null}
      <Corpo
        carregando={carga.carregando}
        erro={carga.erro}
        onTentar={carga.recarregar}
        vazio={!carga.carregando && !carga.erro && lista.length === 0}
        vazioTitulo="Nenhuma mensagem"
        vazioTexto="Escreva um aviso. O WhatsApp abre no seu celular com o texto pronto. Nada é enviado sozinho."
        vazioAcao="Nova mensagem"
        onVazio={() => setModo("nova")}
      >
        <Lista>
          {lista.map((m) => (
            <Cartao key={m.id} onClick={() => abrir(m.id, m.titulo)}>
              <p class="text-heading">{m.titulo}</p>
              <p class="text-caption mt-1">{m.enviados ?? 0} de {m.envios ?? 0} enviados</p>
            </Cartao>
          ))}
        </Lista>
      </Corpo>
    </section>
  );
}

function FilaDoDia() {
  const { plano } = usePlano();
  const [itens, setItens] = useState<{ tipo: string; titulo: string; nome: string; mensagem: string; whatsapp: string }[] | null>(null);
  const [erro, setErro] = useState("");

  async function abrir() {
    setErro("");
    try {
      const d = await api<{ itens: { tipo: string; titulo: string; nome: string; mensagem: string; whatsapp: string }[] }>("GET", "/api/owner/fila");
      setItens(d.itens);
    } catch (e) {
      setErro(textoErro(e));
    }
  }

  if (plano && !plano.recursos.filaDoDia) {
    return (
      <div class="mb-6">
        <Cadeado
          titulo="Fila do dia"
          texto="Confirmações, carro pronto e lembretes numa lista só. Cada toque abre o WhatsApp no seu celular. O aviso avulso continua livre."
          preco={plano.proposta.planoMensal}
        />
      </div>
    );
  }

  return (
    <div class="mb-6">
      <button type="button" class="btn-secondary" onClick={abrir}>Abrir fila do dia</button>
      {erro ? <p class="status-error mt-3 rounded-[12px] p-3 text-label">{erro}</p> : null}
      {itens && itens.length === 0 ? <p class="text-caption mt-3">Nada pendente na fila.</p> : null}
      {itens && itens.length > 0 ? (
        <div class="mt-3">
          <Lista>
            {itens.map((item, i) => (
              <Cartao key={`${item.titulo}-${i}`}>
                <p class="text-label text-brand">{item.tipo === "carro_pronto" ? "Carro pronto" : "Lembrete"}</p>
                <p class="text-heading mt-1">{item.nome}</p>
                <p class="text-caption mt-1">{item.mensagem}</p>
                {item.whatsapp ? <a class="btn-primary mt-3" href={item.whatsapp} target="_blank" rel="noreferrer">Abrir WhatsApp</a> : null}
              </Cartao>
            ))}
          </Lista>
        </div>
      ) : null}
    </div>
  );
}

function NovaMensagem(props: { onVoltar: () => void; onCriada: () => void }) {
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function criar() {
    setErro("");
    setEnviando(true);
    try {
      await api("POST", "/api/mensagens", { titulo, mensagem: texto });
      props.onCriada();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <section>
      <Voltar onClick={props.onVoltar} rotulo="Voltar às mensagens" />
      <h1 class="text-title">Nova mensagem</h1>
      <p class="text-caption mt-1">Use {"{nome}"} para o primeiro nome do cliente.</p>
      {erro ? <div class="mt-3"><Aviso>{erro}</Aviso></div> : null}
      <Campo id="msg-titulo" rotulo="Título" value={titulo} onInput={setTitulo} placeholder="Pneu pronto para retirada" />
      <div class="mt-3">
        <label class="label" htmlFor="msg-texto">Mensagem</label>
        <textarea
          id="msg-texto"
          class="field"
          style={{ height: 120, padding: 12 }}
          placeholder="Oi, {nome}! Seu pneu está pronto."
          value={texto}
          onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)}
        />
      </div>
      <button type="button" class="btn-primary mt-5" disabled={enviando || !titulo || !texto} onClick={criar}>
        {enviando ? "Criando…" : "Criar mensagem"}
      </button>
    </section>
  );
}
