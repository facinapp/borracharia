/**
 * Fila de WhatsApp MANUAL — padrão de nascimento do facin.
 *
 * Sem Cloud API, template Meta ou cron. Cada linha é uma mensagem pronta
 * que o dono envia com 1 toque via wa.me no celular dele.
 */
import { get, query, run } from "../db.ts";
import { confirmacaoDonoMessage, lembreteDonoMessage, waMeLink } from "../../shared/mensagens.ts";

export type TipoFila = "confirmacao" | "lembrete";

export interface FilaItem {
  id: number;
  order_id: number;
  identifier: string;
  client_id: number;
  client_name: string;
  client_phone: string;
  tipo: TipoFila;
  janela_min: number | null;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
  scheduled_date: string;
  start_time: string;
}

/** "2027-01-15" + "10:00" menos `minutos` -> "2027-01-14T10:00" (hora local). */
export function dueISO(dateISO: string, startTime: string, minutos: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = startTime.split(":").map(Number);
  const dt = new Date(y, m - 1, d, hh, mm - minutos, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}T${p(dt.getHours())}:${p(dt.getMinutes())}`;
}

export function parseLocalISO(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value ?? "");
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

export function janelaVencida(enviarApos: string, agora: Date): boolean {
  const p = (n: number) => String(n).padStart(2, "0");
  const agoraISO = `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}T${p(agora.getHours())}:${p(agora.getMinutes())}`;
  return enviarApos <= agoraISO;
}

export interface OrderFila {
  id: number;
  identifier: string;
  client_id: number;
  client_name: string;
  client_phone: string;
  mechanic_name: string;
  service_names: string;
  plate: string;
  scheduled_date: string;
  start_time: string;
  status: string;
  nao_receber_whatsapp: number;
}

export async function carregarOrderFila(tenant: string, orderId: number): Promise<OrderFila | null> {
  const row = await get<Record<string, unknown>>(
    `SELECT o.id, o.identifier, o.client_id, c.name as client_name, c.phone as client_phone,
            COALESCE(m.name, '') as mechanic_name, o.scheduled_date, o.start_time, o.status,
            COALESCE(c.nao_receber_whatsapp, 0) as nao_receber_whatsapp,
            COALESCE(v.plate, '') as plate,
            COALESCE((
              SELECT GROUP_CONCAT(s.name, ', ')
              FROM order_services os
              JOIN services s ON s.id = os.service_id AND s.tenant_id = os.tenant_id
              WHERE os.order_id = o.id AND os.tenant_id = o.tenant_id
            ), '') as service_names
     FROM orders o
     LEFT JOIN clients c ON c.id = o.client_id AND c.tenant_id = o.tenant_id
     LEFT JOIN mechanics m ON m.id = o.mechanic_id AND m.tenant_id = o.tenant_id
     LEFT JOIN vehicles v ON v.id = o.vehicle_id AND v.tenant_id = o.tenant_id
     WHERE o.id = ? AND o.tenant_id = ?`,
    [orderId, tenant],
  );
  if (!row) return null;
  return {
    id: row.id as number,
    identifier: row.identifier as string,
    client_id: row.client_id as number,
    client_name: (row.client_name as string) || "",
    client_phone: (row.client_phone as string) || "",
    mechanic_name: (row.mechanic_name as string) || "",
    service_names: (row.service_names as string) || "",
    plate: (row.plate as string) || "",
    scheduled_date: row.scheduled_date as string,
    start_time: row.start_time as string,
    status: row.status as string,
    nao_receber_whatsapp: Number(row.nao_receber_whatsapp ?? 0),
  };
}

export async function gerarFilaParaOrder(
  tenant: string,
  shopName: string,
  order: OrderFila,
  janelasMin: number[],
): Promise<number> {
  if (order.nao_receber_whatsapp === 1) return 0;
  if (order.status === "cancelado" || order.status === "entregue") return 0;
  const base = {
    shopName,
    clientName: order.client_name,
    serviceName: order.service_names || "serviço",
    staffName: order.mechanic_name || "a equipe",
    date: order.scheduled_date,
    startTime: order.start_time,
    plate: order.plate || "sem placa",
  };
  const confirmacao = confirmacaoDonoMessage(base);
  await run(
    `INSERT OR IGNORE INTO lembretes_fila (tenant_id, order_id, tipo, janela_min, mensagem, enviar_apos)
     VALUES (?, ?, 'confirmacao', 0, ?, datetime('now'))`,
    [tenant, order.id, confirmacao],
  );
  for (const janela of janelasMin) {
    const texto = lembreteDonoMessage(base);
    await run(
      `INSERT OR IGNORE INTO lembretes_fila (tenant_id, order_id, tipo, janela_min, mensagem, enviar_apos)
       VALUES (?, ?, 'lembrete', ?, ?, ?)`,
      [tenant, order.id, janela, texto, dueISO(order.scheduled_date, order.start_time, janela)],
    );
  }
  const count = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM lembretes_fila WHERE tenant_id = ? AND order_id = ?",
    [tenant, order.id],
  );
  return count?.count ?? 0;
}

export async function limparFilaPendente(tenant: string, orderId: number): Promise<void> {
  await run(
    "DELETE FROM lembretes_fila WHERE tenant_id = ? AND order_id = ? AND status = 'pendente'",
    [tenant, orderId],
  );
}

export async function cancelarFilaPendente(tenant: string, orderId: number): Promise<void> {
  await run(
    "UPDATE lembretes_fila SET status = 'cancelado' WHERE tenant_id = ? AND order_id = ? AND status = 'pendente'",
    [tenant, orderId],
  );
}

export async function listarFila(tenant: string): Promise<FilaItem[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT f.id, f.order_id, f.tipo, f.janela_min, f.mensagem, f.enviar_apos, f.status,
            o.identifier, o.client_id, o.scheduled_date, o.start_time,
            c.name as client_name, c.phone as client_phone
     FROM lembretes_fila f
     JOIN orders o ON o.id = f.order_id AND o.tenant_id = f.tenant_id
     LEFT JOIN clients c ON c.id = o.client_id AND c.tenant_id = o.tenant_id
     WHERE f.tenant_id = ? AND f.status IN ('pendente', 'enviado')
     ORDER BY f.enviar_apos ASC, f.id ASC`,
    [tenant],
  );
  return rows.map((r) => {
    const mensagem = (r.mensagem as string) || "";
    return {
      id: r.id as number,
      order_id: r.order_id as number,
      identifier: (r.identifier as string) || "",
      client_id: (r.client_id as number) ?? 0,
      client_name: (r.client_name as string) || "",
      client_phone: (r.client_phone as string) || "",
      tipo: (r.tipo as TipoFila) || "lembrete",
      janela_min: (r.janela_min as number | null) ?? null,
      mensagem,
      enviar_apos: (r.enviar_apos as string) || "",
      status: (r.status as string) || "pendente",
      whatsapp_link: waMeLink((r.client_phone as string) || "", mensagem),
      scheduled_date: (r.scheduled_date as string) || "",
      start_time: (r.start_time as string) || "",
    };
  });
}

export async function marcarFilaEnviada(tenant: string, filaId: number): Promise<boolean> {
  const row = await get<{ id: number; order_id: number; tipo: string }>(
    "SELECT id, order_id, tipo FROM lembretes_fila WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  if (!row) return false;
  await run(
    "UPDATE lembretes_fila SET status = 'enviado', enviado_em = datetime('now') WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  return true;
}
