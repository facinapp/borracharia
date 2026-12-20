import { useState } from "preact/hooks";
import { api, textoErro } from "../api.ts";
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

  if (!plano) return null;
  const proposta = plano.proposta;

  async function acao(nomeAcao: "pago" | "gratis" | "avulso" | "usuario_extra", aviso: string) {
    setErro("");
    setOk("");
    setEnviando(nomeAcao);
    try {
      await api("POST", "/api/owner/plano", { acao: nomeAcao });
      setOk(aviso);
      recarregar();
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setEnviando("");
    }
  }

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
        Registro manual. Os valores abaixo são proposta e ainda não cobram ninguém.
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
      {!tlp?.ligado && (<>
      <div class="mt-3 grid gap-2">
        <button type="button" class="btn-primary" disabled={enviando !== ""} onClick={() => acao("pago", "Plano pago registrado. Nada foi cobrado.")}>
          {enviando === "pago" ? "Registrando…" : "Registrar plano pago"}
        </button>
        <button type="button" class="btn-secondary" disabled={enviando !== ""} onClick={() => acao("avulso", "Mês avulso registrado por 30 dias. Nada foi cobrado.")}>
          {enviando === "avulso" ? "Registrando…" : "Registrar mês avulso"}
        </button>
        <button type="button" class="btn-secondary" disabled={enviando !== ""} onClick={() => acao("usuario_extra", "Acesso extra anotado. Ele vale com o plano pago.")}>
          {enviando === "usuario_extra" ? "Registrando…" : "Registrar acesso extra"}
        </button>
        {plano.pagoAtivo ? (
          <button type="button" class="btn-secondary" disabled={enviando !== ""} onClick={() => acao("gratis", "Plano voltou ao grátis.")}>
            Voltar ao grátis
          </button>
        ) : null}
      </div>
      </>)}
      <h3 class="text-heading mt-6">Novo acesso ao painel</h3>
      <p class="text-caption mt-1">No grátis cabe 1. No pago cabem 2, mais os extras registrados.</p>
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
