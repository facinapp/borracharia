export const FILTROS_OS: { id: string; nome: string }[] = [
  { id: "", nome: "Todas" },
  { id: "agendado", nome: "Agendado" },
  { id: "em_execucao", nome: "Em execução" },
  { id: "aguardando_peca", nome: "Aguardando peça" },
  { id: "pronto", nome: "Pronto" },
  { id: "entregue", nome: "Entregue" },
  { id: "cancelado", nome: "Cancelado" },
];

export const PROXIMA_ACAO: Record<string, { status: string; rotulo: string }[]> = {
  agendado: [
    { status: "em_execucao", rotulo: "Iniciar" },
    { status: "cancelado", rotulo: "Cancelar" },
  ],
  em_execucao: [
    { status: "pronto", rotulo: "Pronto" },
    { status: "aguardando_peca", rotulo: "Aguardando peça" },
    { status: "cancelado", rotulo: "Cancelar" },
  ],
  aguardando_peca: [
    { status: "em_execucao", rotulo: "Voltar à execução" },
    { status: "pronto", rotulo: "Pronto" },
    { status: "cancelado", rotulo: "Cancelar" },
  ],
  pronto: [
    { status: "entregue", rotulo: "Entregar" },
    { status: "cancelado", rotulo: "Cancelar" },
  ],
  entregue: [],
  cancelado: [],
};

export function hojeISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
