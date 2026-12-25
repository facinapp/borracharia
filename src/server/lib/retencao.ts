/**
 * Sinal via Pix e lista "Hora de voltar".
 * Confirmação de sinal é manual pelo dono. Sem cobrança automática.
 */
import { get, query } from "../db.ts";
import type { SinalTipo } from "./settings.ts";

/** Arredonda reais para centavos, sem erro de ponto flutuante. */
export function arredondarCentavos(valor: number): number {
  return Math.round(valor * 100) / 100;
}

/**
 * Valor do sinal para um total: fixo (R$) ou percentual do total.
 * Tipo "nenhum" ou total zerado -> 0.
 */
export function calcularSinal(tipo: SinalTipo, valorConfig: number, total: number): number {
  if (total <= 0) return 0;
  if (tipo === "fixo") return Math.min(arredondarCentavos(valorConfig), total);
  if (tipo === "percentual") return Math.min(arredondarCentavos((total * valorConfig) / 100), total);
  return 0;
}

export interface RetornoRow {
  client_id: number;
  client_name: string;
  client_phone: string;
  ultima_visita: string;
  dias_sem_visita: number;
}

/** Clientes cuja última OS entregue passou de `retornoDias`, sem horário futuro. */
export async function listarRetorno(tenant: string, retornoDias: number, hojeISO: string): Promise<RetornoRow[]> {
  const rows = await query<{
    client_id: number;
    client_name: string;
    client_phone: string;
    ultima_visita: string;
  }>(
    `SELECT o.client_id, c.name as client_name, c.phone as client_phone,
            MAX(o.scheduled_date) as ultima_visita
     FROM orders o
     JOIN clients c ON c.id = o.client_id AND c.tenant_id = o.tenant_id
     WHERE o.tenant_id = ? AND o.status = 'entregue'
       AND COALESCE(c.nao_receber_whatsapp, 0) = 0
     GROUP BY o.client_id`,
    [tenant],
  );
  const hoje = new Date(`${hojeISO}T12:00:00`);
  const out: RetornoRow[] = [];
  for (const r of rows) {
    const ultima = new Date(`${r.ultima_visita}T12:00:00`);
    const dias = Math.floor((hoje.getTime() - ultima.getTime()) / (1000 * 60 * 60 * 24));
    if (dias < retornoDias) continue;
    const futuro = await get<{ count: number }>(
      `SELECT COUNT(*) as count FROM orders
       WHERE tenant_id = ? AND client_id = ?
         AND status IN ('agendado', 'em_execucao', 'aguardando_peca', 'pronto')
         AND scheduled_date >= ?`,
      [tenant, r.client_id, hojeISO],
    );
    if ((futuro?.count ?? 0) > 0) continue;
    out.push({
      client_id: r.client_id,
      client_name: r.client_name,
      client_phone: r.client_phone,
      ultima_visita: r.ultima_visita,
      dias_sem_visita: dias,
    });
  }
  return out.sort((a, b) => b.dias_sem_visita - a.dias_sem_visita);
}
