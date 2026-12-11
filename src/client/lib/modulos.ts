export type Modulo =
  | "hoje"
  | "ordens"
  | "clientes"
  | "veiculos"
  | "servicos"
  | "estoque"
  | "borracheiros"
  | "caixa"
  | "relatorios"
  | "mensagens"
  | "retorno"
  | "ajustes";

export const MODULOS: { id: Modulo; nome: string }[] = [
  { id: "hoje", nome: "Hoje" },
  { id: "ordens", nome: "Ordens" },
  { id: "clientes", nome: "Clientes" },
  { id: "veiculos", nome: "Veículos" },
  { id: "servicos", nome: "Serviços" },
  { id: "estoque", nome: "Estoque" },
  { id: "borracheiros", nome: "Borracheiros" },
  { id: "caixa", nome: "Caixa" },
  { id: "relatorios", nome: "Relatórios" },
  { id: "mensagens", nome: "Mensagens" },
  { id: "retorno", nome: "Hora de voltar" },
  { id: "ajustes", nome: "Ajustes" },
];
