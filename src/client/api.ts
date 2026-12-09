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

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erro ${res.status}`);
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
