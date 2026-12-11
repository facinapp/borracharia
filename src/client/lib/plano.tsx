import { createContext } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { api, textoErro } from "../api.ts";

export interface PlanoResposta {
  plano: "gratis" | "pago";
  pagoAtivo: boolean;
  mes: string;
  mesRotulo: string;
  atendimentos: number;
  teto: number | null;
  aviso: boolean;
  emCarencia: boolean;
  carenciaAte: string | null;
  bloqueiaNovaAbertura: boolean;
  faixa: string;
  bloqueio: string;
  ativadoEm: string;
  origem: string;
  expiraEm: string | null;
  usuariosExtras: number;
  limiteUsuarios: number;
  marcaFacin: boolean;
  proposta: {
    planoMensal: number;
    planoAnualPorMes: number;
    usuarioExtraPorMes: number;
    mesAvulso: number;
  };
  recursos: {
    relatorios: boolean;
    caixaPeriodo: boolean;
    filaDoDia: boolean;
    estoquePorMedida: boolean;
    horaDeVoltar: boolean;
    semMarca: boolean;
  };
  usuarios: { usados: number; contas: number; limite: number; extras: number };
}

interface PlanoCtx {
  plano: PlanoResposta | null;
  erro: string;
  recarregar: () => void;
}

const Ctx = createContext<PlanoCtx>({ plano: null, erro: "", recarregar: () => {} });

export function PlanoProvider(props: { children: ComponentChildren }) {
  const [plano, setPlano] = useState<PlanoResposta | null>(null);
  const [erro, setErro] = useState("");
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let ativo = true;
    api<PlanoResposta>("GET", "/api/owner/plano")
      .then((dados) => { if (ativo) { setPlano(dados); setErro(""); } })
      .catch((e: unknown) => { if (ativo) setErro(textoErro(e)); });
    return () => { ativo = false; };
  }, [nonce]);

  return (
    <Ctx.Provider value={{ plano, erro, recarregar: () => setNonce((n) => n + 1) }}>
      {props.children}
    </Ctx.Provider>
  );
}

export function usePlano(): PlanoCtx {
  return useContext(Ctx);
}
