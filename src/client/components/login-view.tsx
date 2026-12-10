/** Entrada do dono: conta (e-mail e senha) ou PIN, com a borracharia nomeada. */
import { useEffect, useState } from "preact/hooks";
import { api, setToken } from "../api.ts";
import { Aviso, Campo } from "./ui.tsx";

export function LoginView(props: { onLogin: () => void }) {
  const [modo, setModo] = useState<"pin" | "conta">("conta");
  const [recuperar, setRecuperar] = useState(false);
  const [nomeLoja, setNomeLoja] = useState("");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nomeBorracharia, setNomeBorracharia] = useState("");
  const [cadastro, setCadastro] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [criarPin, setCriarPin] = useState(false);

  useEffect(() => {
    const slug = new URLSearchParams(window.location.search).get("tenant") ?? "";
    const q = slug ? `?tenant=${encodeURIComponent(slug)}` : "";
    api<{ nome?: string }>("GET", `/api/public/tenant${q}`)
      .then((d) => setNomeLoja((d.nome ?? "").trim()))
      .catch(() => setNomeLoja(""));
  }, []);

  async function entrarPin() {
    setErro("");
    setCarregando(true);
    try {
      if (criarPin) await api("POST", "/api/owner/setup", { pin });
      const d = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(d.token, d.tenant);
      props.onLogin();
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("Nenhum PIN criado")) {
        setCriarPin(true);
        setErro("Crie o PIN da borracharia (4 a 8 dígitos). Só na primeira vez.");
      } else {
        setErro(msg);
      }
    } finally {
      setCarregando(false);
    }
  }

  async function entrarConta() {
    setErro("");
    setCarregando(true);
    try {
      const path = cadastro ? "/api/auth/cadastro" : "/api/auth/login";
      const body = cadastro ? { email, senha, nome_borracharia: nomeBorracharia } : { email, senha };
      const d = await api<{ token: string; tenant: string }>("POST", path, body);
      setToken(d.token, d.tenant);
      props.onLogin();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div class="app-shell py-8">
      <div class="flex items-center gap-3">
        <span class="marca-ponto" aria-hidden="true">f</span>
        <div>
          <p class="text-label text-brand">facin.app</p>
          <p class="text-caption">Borracharia</p>
        </div>
      </div>

      <h1 class="text-display mt-8">{nomeLoja || "Painel da borracharia"}</h1>
      <p class="text-body mt-2 text-text-secondary">
        Entre com a conta da borracharia ou com o PIN.
      </p>

      <div class="mt-6 grid grid-cols-2 gap-2">
        <button
          type="button"
          class="chip"
          style={modo === "conta" ? { background: "var(--color-brand)", color: "var(--color-canvas)", borderColor: "var(--color-brand)" } : undefined}
          onClick={() => { setModo("conta"); setRecuperar(false); setErro(""); }}
        >
          Conta
        </button>
        <button
          type="button"
          class="chip"
          style={modo === "pin" ? { background: "var(--color-brand)", color: "var(--color-canvas)", borderColor: "var(--color-brand)" } : undefined}
          onClick={() => { setModo("pin"); setRecuperar(false); setErro(""); }}
        >
          PIN
        </button>
      </div>

      <button type="button" class="link-quiet mt-2" onClick={() => { setRecuperar(true); setErro(""); }}>
        Esqueci a senha
      </button>

      {erro ? <Aviso>{erro}</Aviso> : null}

      {recuperar && (
        <div class="card mt-2">
          <p class="text-heading">Recuperar senha</p>
          <p class="text-body mt-2 text-text-secondary">
            A senha da conta não sai por e-mail. O PIN da borracharia abre o mesmo painel.
            Se ainda não existe PIN, crie um na primeira entrada.
          </p>
          <button
            type="button"
            class="btn-primary mt-4"
            onClick={() => { setModo("pin"); setRecuperar(false); }}
          >
            Entrar com o PIN
          </button>
          <button type="button" class="link-quiet" onClick={() => setRecuperar(false)}>
            Voltar ao login
          </button>
        </div>
      )}

      {!recuperar && modo === "pin" && (
        <div class="mt-2">
          <Campo
            id="pin"
            rotulo={criarPin ? "Crie o PIN de acesso" : "PIN de acesso"}
            value={pin}
            inputMode="numeric"
            placeholder="4 a 8 dígitos"
            autoComplete="off"
            onInput={(v) => setPin(v.replace(/\D/g, "").slice(0, 8))}
          />
          <div class="mt-3 grid grid-cols-3 gap-2">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
              <button key={n} type="button" class="btn-secondary" onClick={() => setPin((p) => (p + String(n)).slice(0, 8))}>
                {n}
              </button>
            ))}
            <button type="button" class="btn-secondary" onClick={() => setPin("")}>Limpar</button>
            <button type="button" class="btn-secondary" onClick={() => setPin((p) => (p + "0").slice(0, 8))}>0</button>
            <button type="button" class="btn-secondary" onClick={() => setPin((p) => p.slice(0, -1))}>Apagar</button>
          </div>
          <button type="button" class="btn-primary mt-4" disabled={carregando || pin.length < 4} onClick={entrarPin}>
            {carregando ? "Entrando…" : criarPin ? "Criar PIN e entrar" : "Entrar"}
          </button>
        </div>
      )}

      {!recuperar && modo === "conta" && (
        <div class="mt-2">
          {cadastro && (
            <Campo
              id="nome-borracharia"
              rotulo="Nome da borracharia"
              value={nomeBorracharia}
              placeholder="Ex.: Borracharia do Marcos"
              onInput={setNomeBorracharia}
            />
          )}
          <Campo id="email" rotulo="E-mail" value={email} inputMode="email" type="email" autoComplete="username" placeholder="voce@email.com" onInput={setEmail} />
          <Campo id="senha" rotulo="Senha" value={senha} type="password" autoComplete={cadastro ? "new-password" : "current-password"} placeholder="Sua senha" onInput={setSenha} />
          <button type="button" class="btn-primary mt-5" disabled={carregando || !email || !senha} onClick={entrarConta}>
            {carregando ? "Entrando…" : cadastro ? "Criar conta e entrar" : "Entrar"}
          </button>
          <button
            type="button"
            class="link-quiet"
            onClick={() => { setCadastro(!cadastro); setErro(""); }}
          >
            {cadastro ? "Já tenho conta" : "Criar conta da borracharia"}
          </button>
        </div>
      )}

      <p class="mt-8 text-center">
        <a href="/" class="link-quiet">Voltar para a página da borracharia</a>
      </p>
    </div>
  );
}
