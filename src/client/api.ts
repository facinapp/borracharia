/** Cliente HTTP mínimo do facin-borracharia (fetch + JSON). */

const TOKEN_KEY = "facin_owner_token";
const TENANT_KEY = "facin_owner_tenant";

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? "";
}

export function getStoredTenant(): string {
  return localStorage.getItem(TENANT_KEY) ?? "";
}

export function setToken(token: string, tenant?: string): void {
  localStorage.setItem(TOKEN_KEY, token);
  if (tenant) localStorage.setItem(TENANT_KEY, tenant);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TENANT_KEY);
}

const SEM_SESSAO = [
  "/api/auth/login",
  "/api/auth/cadastro",
  "/api/auth/google",
  "/api/owner/login",
  "/api/owner/setup",
];

const ERROS_INGLES: Record<string, string> = {
  Unauthorized: "Login necessário.",
  Forbidden: "Sem permissão para esta ação.",
  "Not Found": "Não encontrado.",
  "Bad Request": "Dados inválidos. Tente de novo.",
  "Internal Server Error": "Algo deu errado. Tente de novo.",
  "Failed to fetch": "Sem conexão. Tente de novo.",
};

/** Mensagem para a tela. Texto do servidor em português passa; inglês cru não. */
export function textoErro(e: unknown): string {
  const bruto = (e instanceof Error ? e.message : "").trim();
  if (!bruto) return "Algo deu errado. Tente de novo.";
  if (ERROS_INGLES[bruto]) return ERROS_INGLES[bruto];
  if (/^failed to fetch$/i.test(bruto) || /^networkerror/i.test(bruto)) return "Sem conexão. Tente de novo.";
  if (/^erro \d+$/i.test(bruto)) return "Não foi possível concluir. Tente de novo.";
  return bruto;
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new Error(textoErro(e));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !SEM_SESSAO.some((p) => path.startsWith(p))) {
      window.dispatchEvent(new Event("facin-sair"));
    }
    const cru = (data as { error?: string }).error || `Erro ${res.status}`;
    throw new Error(textoErro(new Error(cru)));
  }
  return data as T;
}

export interface Servico {
  id: number;
  name: string;
  description: string;
  duration: number;
  price: number;
  category: string;
}

export interface Mecanico {
  id: number;
  name: string;
  title: string;
  comissao_percent?: number;
}

export type Borracheiro = Mecanico;

export interface Order {
  id: number;
  identifier: string;
  status: string;
  status_label: string;
  scheduled_date: string;
  start_time: string;
  end_time: string;
  total_price: number;
  forma_pagamento: string;
  comissao_valor: number;
  notes: string;
  sinal_status?: string;
  sinal_valor?: number;
  client_name?: string;
  client_phone?: string;
  plate?: string;
  vehicle_brand?: string;
  vehicle_model?: string;
  mechanic_name?: string | null;
  service_names?: string | null;
  services?: { id: number; service_id: number; name: string; price: number; duration: number }[];
  parts?: { id: number; part_id: number; name: string; medida?: string; quantity: number; price: number }[];
}

export interface Cliente {
  id: number;
  name: string;
  email?: string;
  phone?: string;
  notes?: string;
  nao_receber_whatsapp?: number;
}

export interface Veiculo {
  id: number;
  client_id: number;
  brand?: string;
  model?: string;
  year?: number | null;
  plate: string;
}

export interface Part {
  id: number;
  name: string;
  brand: string;
  sku: string;
  medida?: string;
  price: number;
  cost: number;
  stock: number;
  low_stock_alert: number;
}
