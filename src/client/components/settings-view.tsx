/** Ajustes da borracharia: nome, horários, lembretes e sinal. */
import { useEffect, useState } from "preact/hooks";
import { api, setToken, textoErro } from "../api.ts";
import { Erro, Esqueleto } from "./ui.tsx";
import { PlanoPainel } from "./plano-painel.tsx";

interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
  lembrete_janelas: number[];
  retorno_dias: number;
  sinal_tipo: string;
  sinal_valor: number;
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
  dias_semana: string[];
}

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function SettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [inicial, setInicial] = useState(true);

  function carregar() {
    setErro("");
    setInicial(true);
    api<Settings>("GET", "/api/settings")
      .then((dados) => { setSettings(dados); setInicial(false); })
      .catch((e) => { setErro(textoErro(e)); setInicial(false); });
  }

  useEffect(() => { carregar(); }, []);

  async function salvar() {
    if (!settings) return;
    setErro("");
    setOk("");
    setCarregando(true);
    try {
      await api("PUT", "/api/settings", settings);
      setOk("Ajustes salvos.");
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setCarregando(false);
    }
  }

  if (inicial && !settings) return <Esqueleto linhas={4} />;
  if (!settings) return <Erro mensagem={erro || "Não consegui carregar os ajustes."} onTentar={carregar} />;

  return (
    <div>
      <h1 class="text-title">Ajustes</h1>
      <p class="text-caption mt-1 mb-4">Nome, horário de funcionamento, lembretes e sinal.</p>
      {erro && <p class="status-error rounded-[12px] p-3 text-label mb-3">{erro}</p>}
      {ok && <p class="status-ok rounded-[12px] p-3 text-label mb-3">{ok}</p>}

      <PlanoPainel />
      <h2 class="text-heading mb-3">A borracharia</h2>
      <label class="label" htmlFor="cfg-nome">Nome da borracharia</label>
      <input id="cfg-nome" class="field" value={settings.nome} onInput={(e) => setSettings({ ...settings, nome: (e.target as HTMLInputElement).value })} />
      <div class="mt-3">
        <label class="label" htmlFor="cfg-wa">WhatsApp da borracharia</label>
        <input id="cfg-wa" class="field" inputMode="tel" placeholder="(00) 00000-0000" value={settings.whatsapp} onInput={(e) => setSettings({ ...settings, whatsapp: (e.target as HTMLInputElement).value })} />
      </div>
      <div class="mt-3">
        <label class="label" htmlFor="cfg-end">Endereço</label>
        <input id="cfg-end" class="field" placeholder="Rua, número, bairro" value={settings.endereco} onInput={(e) => setSettings({ ...settings, endereco: (e.target as HTMLInputElement).value })} />
      </div>

      <h3 class="text-heading mt-6 mb-3">Horários</h3>
      {DIAS.map((dia, i) => {
        const h = settings.horarios[String(i)] ?? { aberto: false, inicio: "08:00", fim: "18:00" };
        return (
          <div key={dia} class="flex items-center gap-2 mb-2 flex-wrap">
            <label class="flex items-center gap-2 min-w-[100px] text-label">
              <input
                type="checkbox"
                checked={h.aberto}
                onChange={(e) => setSettings({
                  ...settings,
                  horarios: { ...settings.horarios, [String(i)]: { ...h, aberto: (e.target as HTMLInputElement).checked } },
                })}
                style={{ width: 20, height: 20, accentColor: "#12663D" }}
              />
              {dia}
            </label>
            {h.aberto && (
              <span class="flex items-center gap-2">
                <input
                  class="field font-mono"
                  style={{ width: 96, height: 48, padding: "0 8px", textAlign: "center" }}
                  value={h.inicio}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, inicio: (e.target as HTMLInputElement).value } },
                  })}
                />
                <span class="text-caption">às</span>
                <input
                  class="field font-mono"
                  style={{ width: 96, height: 48, padding: "0 8px", textAlign: "center" }}
                  value={h.fim}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, fim: (e.target as HTMLInputElement).value } },
                  })}
                />
              </span>
            )}
          </div>
        );
      })}

      <div class="flex gap-3 mt-4">
        <div class="flex-1">
          <label class="label" htmlFor="cfg-ant">Antecedência mínima (min)</label>
          <input
            id="cfg-ant" class="field" inputMode="numeric" type="number" min={0}
            value={settings.antecedencia_minima_min}
            onInput={(e) => setSettings({ ...settings, antecedencia_minima_min: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
        <div class="flex-1">
          <label class="label" htmlFor="cfg-int">Intervalo entre horários (min)</label>
          <input
            id="cfg-int" class="field" inputMode="numeric" type="number" min={15}
            value={settings.intervalo_min}
            onInput={(e) => setSettings({ ...settings, intervalo_min: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      </div>

      <h3 class="text-heading mt-6 mb-3">Lembretes e retorno</h3>
      <label class="label" htmlFor="cfg-jan">Lembretes antes do horário (minutos, separados por vírgula)</label>
      <input
        id="cfg-jan" class="field" placeholder="1440, 120"
        value={settings.lembrete_janelas.join(", ")}
        onInput={(e) => {
          const nums = (e.target as HTMLInputElement).value.split(",").map((v) => Number(v.trim())).filter((n) => Number.isFinite(n));
          setSettings({ ...settings, lembrete_janelas: nums });
        }}
      />
      <div class="mt-3">
        <label class="label" htmlFor="cfg-ret">Dias sem visita para entrar em Hora de voltar</label>
        <input
          id="cfg-ret" class="field" inputMode="numeric" type="number" min={1}
          value={settings.retorno_dias}
          onInput={(e) => setSettings({ ...settings, retorno_dias: Number((e.target as HTMLInputElement).value) })}
        />
      </div>

      <h3 class="text-heading mt-6 mb-3">Pix da borracharia</h3>
      <p class="text-caption mb-3">É para esta chave que o cliente paga o sinal e o serviço. Sem chave, a agenda não mostra Pix.</p>
      <label class="label" htmlFor="cfg-pix-chave">Chave Pix</label>
      <input
        id="cfg-pix-chave" class="field" placeholder="CPF, CNPJ, celular com +55, e-mail ou chave aleatória"
        value={settings.pix_chave ?? ""}
        onInput={(e) => setSettings({ ...settings, pix_chave: (e.target as HTMLInputElement).value })}
      />
      <div class="flex gap-3 mt-3">
        <div class="flex-1">
          <label class="label" htmlFor="cfg-pix-nome">Nome no Pix</label>
          <input
            id="cfg-pix-nome" class="field" maxLength={25} placeholder="Nome de quem recebe"
            value={settings.pix_nome ?? ""}
            onInput={(e) => setSettings({ ...settings, pix_nome: (e.target as HTMLInputElement).value })}
          />
        </div>
        <div class="flex-1">
          <label class="label" htmlFor="cfg-pix-cidade">Cidade no Pix</label>
          <input
            id="cfg-pix-cidade" class="field" maxLength={15} placeholder="Cidade"
            value={settings.pix_cidade ?? ""}
            onInput={(e) => setSettings({ ...settings, pix_cidade: (e.target as HTMLInputElement).value })}
          />
        </div>
      </div>

      <h3 class="text-heading mt-6 mb-3">Sinal via Pix</h3>
      <label class="label" htmlFor="cfg-sinal-tipo">Tipo de sinal</label>
      <select
        id="cfg-sinal-tipo" class="field"
        value={settings.sinal_tipo}
        onChange={(e) => setSettings({ ...settings, sinal_tipo: (e.target as HTMLSelectElement).value })}
      >
        <option value="nenhum">Sem sinal</option>
        <option value="fixo">Valor fixo (R$)</option>
        <option value="percentual">Percentual do total (%)</option>
      </select>
      {settings.sinal_tipo !== "nenhum" && (
        <div class="mt-3">
          <label class="label" htmlFor="cfg-sinal-v">Valor do sinal</label>
          <input
            id="cfg-sinal-v" class="field" inputMode="decimal" type="number" min={0} step="0.01"
            value={settings.sinal_valor}
            onInput={(e) => setSettings({ ...settings, sinal_valor: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      )}

      <button class="btn-primary mt-6" disabled={carregando} onClick={salvar}>
        {carregando ? "Salvando…" : "Salvar configurações"}
      </button>

      <PinDoDono />
    </div>
  );
}

/**
 * PIN de acesso do dono: cria ou troca. Pede o PIN atual ou a senha da
 * conta; o PIN novo tem de 6 a 8 dígitos. Depois da troca, os outros
 * aparelhos saem do painel e este recebe um login novo.
 */
function PinDoDono() {
  const [temPin, setTemPin] = useState<boolean | null>(null);
  const [pinAtual, setPinAtual] = useState("");
  const [senha, setSenha] = useState("");
  const [pinNovo, setPinNovo] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    api<{ hasPin: boolean }>("GET", "/api/owner/status")
      .then((d) => setTemPin(Boolean(d.hasPin)))
      .catch(() => setTemPin(null));
  }, []);

  async function salvarPin() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      const d = await api<{ token: string; tenant: string }>("POST", "/api/owner/pin", {
        pin_novo: pinNovo, pin_atual: pinAtual || undefined, senha: senha || undefined,
      });
      if (d.token) setToken(d.token, d.tenant);
      setOk(temPin ? "PIN trocado. Os outros aparelhos precisam entrar de novo." : "PIN criado.");
      setTemPin(true);
      setPinAtual("");
      setSenha("");
      setPinNovo("");
    } catch (e) {
      setErro(textoErro(e));
    } finally {
      setSalvando(false);
    }
  }

  const so = (v: string) => v.replace(/\D/g, "").slice(0, 8);
  return (
    <div class="mt-8">
      <h3 class="text-heading mb-1">{temPin ? "Trocar o PIN de acesso" : "Criar o PIN de acesso"}</h3>
      <p class="text-caption mb-3">O PIN abre o painel sem e-mail e senha. Use de 6 a 8 dígitos.</p>
      {erro && <p class="status-error rounded-[12px] p-3 text-label mb-3">{erro}</p>}
      {ok && <p class="status-ok rounded-[12px] p-3 text-label mb-3">{ok}</p>}
      {temPin && (
        <div class="mt-3">
          <label class="label" htmlFor="pin-atual">PIN atual</label>
          <input id="pin-atual" class="field" inputMode="numeric" autoComplete="off" value={pinAtual} onInput={(e) => setPinAtual(so((e.target as HTMLInputElement).value))} />
        </div>
      )}
      <div class="mt-3">
        <label class="label" htmlFor="pin-senha">{temPin ? "Ou a senha da conta" : "Senha da conta"}</label>
        <input id="pin-senha" class="field" type="password" autoComplete="current-password" value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)} />
      </div>
      <div class="mt-3">
        <label class="label" htmlFor="pin-novo">PIN novo</label>
        <input id="pin-novo" class="field" inputMode="numeric" autoComplete="off" placeholder="6 a 8 dígitos" value={pinNovo} onInput={(e) => setPinNovo(so((e.target as HTMLInputElement).value))} />
      </div>
      <button class="btn-secondary mt-4" disabled={salvando || pinNovo.length < 6} onClick={salvarPin}>
        {salvando ? "Salvando…" : temPin ? "Trocar PIN" : "Criar PIN"}
      </button>
    </div>
  );
}
