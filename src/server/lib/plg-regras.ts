/**
 * PLG da borracharia. Um único lugar para teto, carência e preços em proposta.
 * O radar deste segmento conta atendimento aberto (não a entrega) e o teto é 30.
 * A entrega, o caixa e a leitura nunca entram nesta conta.
 */

export const PLG = {
  tetoAtendimentosGratis: 30,
  /** Aviso quando o uso chega nesta fração do teto. */
  avisoAPartirDe: 0.8,
  carenciaHoras: 72,
  usuariosNoGratis: 1,
  usuariosInclusosNoPago: 2,
  diasMesAvulso: 30,
  proposta: {
    planoMensal: 39.9,
    planoAnualPorMes: 29.9,
    usuarioExtraPorMes: 9.9,
    mesAvulso: 49.9,
  },
} as const;

export const TEXTO_RECURSO_PAGO =
  "Este recurso abre no plano pago. A proposta é R$ 39,90 por mês, ainda sem cobrança. O registro é manual, em Ajustes.";

export const TEXTO_BLOQUEIO =
  "Este mês já abriu os 30 atendimentos e a carência de 72 horas terminou. " +
  "Atendimento já aberto segue até o caixa. Para abrir outro no painel ou receber agendamento pela página de horário, registre o plano pago.";

/** O que o cliente vê na página de horário quando a borracharia passou do teto do grátis. */
export const TEXTO_AGENDA_PAUSADA =
  "A agenda online desta borracharia está pausada neste mês. Fale com ela pelo WhatsApp para marcar.";

const MESES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

export type PlanoCodigo = "gratis" | "pago";

export interface PlanoPersistido {
  plano: PlanoCodigo;
  ativadoEm: string;
  origem: string;
  expiraEm: string;
  usuariosExtras: number;
  carenciaAte: string;
  carenciaMes: string;
}

export interface RecursosPagos {
  relatorios: boolean;
  caixaPeriodo: boolean;
  filaDoDia: boolean;
  estoquePorMedida: boolean;
  horaDeVoltar: boolean;
  semMarca: boolean;
}

export interface SituacaoPlano {
  plano: PlanoCodigo;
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
  recursos: RecursosPagos;
  marcaFacin: boolean;
  proposta: typeof PLG.proposta;
}

export interface AvaliacaoPlano {
  situacao: SituacaoPlano;
  /** Preencher a carência deste mês, se ainda não existir. */
  carenciaNova: { carenciaAte: string; carenciaMes: string } | null;
}

export function planoVazio(): PlanoPersistido {
  return {
    plano: "gratis",
    ativadoEm: "",
    origem: "manual",
    expiraEm: "",
    usuariosExtras: 0,
    carenciaAte: "",
    carenciaMes: "",
  };
}

/** Mês civil em America/Sao_Paulo, no formato AAAA-MM. */
export function mesSaoPaulo(agora: Date): string {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(agora);
  const ano = partes.find((p) => p.type === "year")?.value ?? "1970";
  const mes = partes.find((p) => p.type === "month")?.value ?? "01";
  return `${ano}-${mes}`;
}

export function rotuloMes(mes: string): string {
  const [ano, numero] = mes.split("-");
  const nome = MESES[Number(numero) - 1] ?? mes;
  return `${nome} de ${ano}`;
}

export function formatarQuando(iso: string): string {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(data);
}

export function avisoAPartirDe(teto: number): number {
  return Math.ceil(teto * PLG.avisoAPartirDe);
}

function pagoEstaAtivo(plano: PlanoPersistido, agora: Date): boolean {
  if (plano.plano !== "pago") return false;
  if (!plano.expiraEm) return true;
  const fim = Date.parse(plano.expiraEm);
  return Number.isFinite(fim) && fim > agora.getTime();
}

function recursosDe(pago: boolean): RecursosPagos {
  return {
    relatorios: pago,
    caixaPeriodo: pago,
    filaDoDia: pago,
    estoquePorMedida: pago,
    horaDeVoltar: pago,
    semMarca: pago,
  };
}

export function avaliarPlano(entrada: {
  plano: PlanoPersistido;
  atendimentos: number;
  agora: Date;
}): AvaliacaoPlano {
  const agora = entrada.agora;
  const mes = mesSaoPaulo(agora);
  const mesRotulo = rotuloMes(mes);
  const atendimentos = Math.max(0, Math.floor(entrada.atendimentos));
  const pago = pagoEstaAtivo(entrada.plano, agora);
  const extras = Math.max(0, Math.floor(entrada.plano.usuariosExtras));
  const base: Omit<SituacaoPlano, "faixa" | "aviso" | "emCarencia" | "carenciaAte" | "bloqueiaNovaAbertura" | "teto"> = {
    plano: entrada.plano.plano === "pago" ? "pago" : "gratis",
    pagoAtivo: pago,
    mes,
    mesRotulo,
    atendimentos,
    bloqueio: TEXTO_BLOQUEIO,
    ativadoEm: entrada.plano.ativadoEm,
    origem: entrada.plano.origem || "manual",
    expiraEm: entrada.plano.expiraEm || null,
    usuariosExtras: extras,
    limiteUsuarios: pago ? PLG.usuariosInclusosNoPago + extras : PLG.usuariosNoGratis,
    recursos: recursosDe(pago),
    marcaFacin: !pago,
    proposta: PLG.proposta,
  };

  if (pago) {
    const situacao: SituacaoPlano = {
      ...base,
      teto: null,
      aviso: false,
      emCarencia: false,
      carenciaAte: null,
      bloqueiaNovaAbertura: false,
      faixa: `Plano pago. ${atendimentos} atendimentos abertos em ${mesRotulo}, sem teto. O registro é manual e não cobra o cliente.`,
    };
    return { situacao, carenciaNova: null };
  }

  const teto = PLG.tetoAtendimentosGratis;
  const expirado = entrada.plano.plano === "pago" && !pago;
  if (atendimentos < teto) {
    const aviso = atendimentos >= avisoAPartirDe(teto);
    const faixa = expirado
      ? `O mês avulso terminou. O plano voltou ao grátis: ${atendimentos} de ${teto} atendimentos abertos em ${mesRotulo}.`
      : aviso
        ? `${atendimentos} de ${teto} atendimentos abertos em ${mesRotulo}. Falta pouco para a carência de 72 horas.`
        : `${atendimentos} de ${teto} atendimentos abertos em ${mesRotulo}.`;
    return {
      situacao: {
        ...base,
        teto,
        aviso,
        emCarencia: false,
        carenciaAte: null,
        bloqueiaNovaAbertura: false,
        faixa,
      },
      carenciaNova: null,
    };
  }

  const carenciaDesteMes = entrada.plano.carenciaMes === mes && Boolean(entrada.plano.carenciaAte);
  if (!carenciaDesteMes) {
    const ate = new Date(agora.getTime() + PLG.carenciaHoras * 60 * 60 * 1000).toISOString();
    return {
      situacao: {
        ...base,
        teto,
        aviso: false,
        emCarencia: true,
        carenciaAte: ate,
        bloqueiaNovaAbertura: false,
        faixa: `Os ${teto} atendimentos grátis de ${mesRotulo} foram abertos. Até ${formatarQuando(ate)} dá para abrir outro no painel. Depois, só os já abertos seguem até o caixa.`,
      },
      carenciaNova: { carenciaAte: ate, carenciaMes: mes },
    };
  }

  const fim = Date.parse(entrada.plano.carenciaAte);
  if (Number.isFinite(fim) && agora.getTime() < fim) {
    return {
      situacao: {
        ...base,
        teto,
        aviso: false,
        emCarencia: true,
        carenciaAte: entrada.plano.carenciaAte,
        bloqueiaNovaAbertura: false,
        faixa: `Os ${teto} atendimentos grátis de ${mesRotulo} foram abertos. Até ${formatarQuando(entrada.plano.carenciaAte)} dá para abrir outro no painel. Depois, só os já abertos seguem até o caixa.`,
      },
      carenciaNova: null,
    };
  }

  return {
    situacao: {
      ...base,
      teto,
      aviso: false,
      emCarencia: false,
      carenciaAte: entrada.plano.carenciaAte || null,
      bloqueiaNovaAbertura: true,
      faixa: `Os ${teto} atendimentos de ${mesRotulo} foram abertos e a carência de 72 horas terminou. Os já abertos seguem até o caixa. A página de horário não recebe novos agendamentos até o plano pago.`,
    },
    carenciaNova: null,
  };
}

export function podeAbrirAcesso(contas: number, limite: number): boolean {
  return Math.max(0, contas) < limite;
}
