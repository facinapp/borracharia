import { useEffect, useState } from "preact/hooks";
import { api, clearToken } from "./api.ts";
import { LoginView } from "./components/login-view.tsx";
import { MenuModulos } from "./components/nav.tsx";
import { HojeView } from "./components/hoje-view.tsx";
import { OrdensView } from "./components/ordens-view.tsx";
import { ClientesView } from "./components/clientes-view.tsx";
import { VeiculosView } from "./components/veiculos-view.tsx";
import { ServicosView } from "./components/servicos-view.tsx";
import { EstoqueView } from "./components/estoque-view.tsx";
import { BorracheirosView } from "./components/borracheiros-view.tsx";
import { CaixaView } from "./components/caixa-view.tsx";
import { MessagesView } from "./components/messages-view.tsx";
import { RetornoView } from "./components/retorno-view.tsx";
import { SettingsView } from "./components/settings-view.tsx";
import { RelatoriosView } from "./components/relatorios-view.tsx";
import { PlanoFaixa } from "./components/plano-faixa.tsx";
import { Esqueleto } from "./components/ui.tsx";
import { PlanoProvider } from "./lib/plano.tsx";
import type { Modulo } from "./lib/modulos.ts";

export function App() {
  const [checado, setChecado] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [nome, setNome] = useState("Borracharia");
  const [modulo, setModulo] = useState<Modulo>("hoje");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const sair = () => {
      clearToken();
      setAuthed(false);
    };
    window.addEventListener("facin-sair", sair);
    return () => window.removeEventListener("facin-sair", sair);
  }, []);

  useEffect(() => {
    let ativo = true;
    api<{ shopName?: string }>("GET", "/api/auth/me")
      .then((d) => {
        if (!ativo) return;
        setNome((d.shopName ?? "").trim() || "Borracharia");
        setAuthed(true);
        setChecado(true);
      })
      .catch(() => {
        if (!ativo) return;
        setAuthed(false);
        setChecado(true);
      });
    return () => {
      ativo = false;
    };
  }, [tick]);

  if (!checado) {
    return (
      <div class="app-shell py-8">
        <Esqueleto linhas={4} />
      </div>
    );
  }

  if (!authed) {
    return <LoginView onLogin={() => { setAuthed(true); setTick((n) => n + 1); }} />;
  }

  return (
    <div class="app-shell flex flex-col pb-0">
      <header class="flex items-center justify-between gap-3 py-4">
        <div class="min-w-0">
          <p class="text-label text-brand">facin.app</p>
          <p class="text-heading truncate">{nome}</p>
        </div>
        <button
          type="button"
          class="link-quiet shrink-0"
          onClick={() => { clearToken(); setAuthed(false); }}
        >
          Sair
        </button>
      </header>
      <PlanoProvider>
      <PlanoFaixa />
      <main class="flex-1 pb-6">
        {modulo === "hoje" && <HojeView onIr={setModulo} />}
        {modulo === "ordens" && <OrdensView />}
        {modulo === "clientes" && <ClientesView />}
        {modulo === "veiculos" && <VeiculosView onIr={setModulo} />}
        {modulo === "servicos" && <ServicosView />}
        {modulo === "estoque" && <EstoqueView />}
        {modulo === "borracheiros" && <BorracheirosView />}
        {modulo === "caixa" && <CaixaView />}
        {modulo === "relatorios" && <RelatoriosView />}
        {modulo === "mensagens" && <MessagesView />}
        {modulo === "retorno" && <RetornoView />}
        {modulo === "ajustes" && <SettingsView />}
      </main>
      </PlanoProvider>
      <MenuModulos atual={modulo} onMudar={setModulo} />
    </div>
  );
}
