import { useEffect, useState } from "preact/hooks";
import { api, setToken, textoErro } from "../api.ts";
import { formatBRL } from "../../shared/format.ts";
import { usePlano } from "../lib/plano.tsx";
import { Aviso, Ok } from "./ui.tsx";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

export function PlanoPainel() {
  const tlp = useThelinkpays();
  const { plano, recarregar } = usePlano();
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [enviando, setEnviando] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nome, setNome] = useState("");
  const [equipe, setEquipe] = useState<Array<{ id: number; email: string; nome: string }>>([]);

  async function carregarEquipe() {
    try {
      const d = await api<{ contas: Array<{ id: number; email: string; nome: string; papel: string }> }>("GET", "/api/owner/usuarios");
      setEquipe(d.contas.filter((c) => c.papel === "equipe"));
    } catch { /* acesso da equipe não vê a lista */ }
  }
  useEffect(() => { void carregarEquipe(); }, []);

  if (!plano) return null;
  const proposta = plano.proposta;

  async function novoAcesso() {
    setErro("");
    setOk("");
    setEnviando("acesso");
    try {
      await api("POST", "/api/owner/usuarios", { email, senha, nome });
      setEmail("");
      setSenha("");
      setNome("");
      setOk("Acesso criado.");
      recarregar();
      void carregarEquipe();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setEnviando("");
    }
  }

  async function removerAcesso(id: number) {
    setErro("");
    setOk("");
    setEnviando(`remover-${id}`);
    try {
      // Remover troca o segredo da borracharia: o token de quem saiu para de
      // valer, e o painel do dono segue com o token novo.
      const d = await api<{ token?: string }>("DELETE", `/api/owner/usuarios/${id}`);
      if (d.token) setToken(d.token);
      setOk("Acesso removido.");
      recarregar();
      void carregarEquipe();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setEnviando("");
    }
  }

  return (
    <section class="mb-8">
      <h2 class="text-heading">Plano da borracharia</h2>
      {!tlp?.ligado && (<>
      <p class="text-caption mt-1">
        Os valores abaixo são proposta. Enquanto a assinatura não está ligada, quem ativa o plano pago é o suporte do facin.
      </p>
      </>)}
      {erro ? <div class="mt-3"><Aviso>{erro}</Aviso></div> : null}
      {ok ? <div class="mt-3"><Ok>{ok}</Ok></div> : null}

      <div class="card mt-3">
        {!tlp?.ligado && (<>
        <p class="text-label">Proposta, sem cobrança</p>
        <ul class="mt-2 grid gap-2 text-body">
          <li>Plano pago: {formatBRL(proposta.planoMensal)} por mês, ou {formatBRL(proposta.planoAnualPorMes)} por mês no anual. Inclui 2 acessos: você e um borracheiro.</li>
          <li>Mês avulso: {formatBRL(proposta.mesAvulso)} por 30 dias.</li>
          <li>Acesso extra: {formatBRL(proposta.usuarioExtraPorMes)} por mês.</li>
        </ul>
        </>)}
        <p class="text-caption mt-3">
          Acessos com e-mail: {plano.usuarios.contas} de {plano.limiteUsuarios}.
          {plano.usuariosExtras ? ` Extras registrados: ${plano.usuariosExtras}.` : ""}
        </p>
      </div>

<AssinarThelinkpays estado={tlp} />
      {equipe.length > 0 ? (<>
        <h3 class="text-heading mt-6">Acessos da equipe</h3>
        <p class="text-caption mt-1">A equipe vê agenda, OS e clientes. Ajustes, Pix, endereço, plano e caixa ficam só com você.</p>
        <ul class="mt-3 grid gap-2">
          {equipe.map((p) => (
            <li key={p.id} class="card flex items-center justify-between gap-3">
              <span class="text-body">{p.nome} · {p.email}</span>
              <button type="button" class="btn-secondary" disabled={enviando !== ""} onClick={() => removerAcesso(p.id)}>
                {enviando === `remover-${p.id}` ? "Removendo…" : "Remover"}
              </button>
            </li>
          ))}
        </ul>
      </>) : null}
      <h3 class="text-heading mt-6">Novo acesso ao painel</h3>
      <p class="text-caption mt-1">No grátis cabe 1. No pago cabem 2, mais os extras que o suporte registrar.</p>
      <div class="mt-3">
        <label class="label" htmlFor="acesso-nome">Nome</label>
        <input id="acesso-nome" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
      </div>
      <div class="mt-3">
        <label class="label" htmlFor="acesso-email">E-mail</label>
        <input id="acesso-email" class="field" inputMode="email" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} />
      </div>
      <div class="mt-3">
        <label class="label" htmlFor="acesso-senha">Senha</label>
        <input id="acesso-senha" class="field" type="password" value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
      </div>
      <button type="button" class="btn-primary mt-4" disabled={enviando !== "" || !email || !senha || nome.trim().length < 2} onClick={novoAcesso}>
        {enviando === "acesso" ? "Criando…" : "Criar acesso"}
      </button>
    </section>
  );
}
