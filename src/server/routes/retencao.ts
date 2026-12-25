import { Hono } from "hono";
import { get, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import { listarRetorno } from "../lib/retencao.ts";
import { retornoMessage, waMeLink } from "../../shared/mensagens.ts";
import { exigirRecursoPago } from "../lib/plg.ts";
import { TEXTO_RECURSO_PAGO } from "../lib/plg-regras.ts";

export const retencaoRoutes = new Hono();

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

async function retornoHandler(c: Parameters<typeof requireOwner>[0] & {
  json: (body: unknown, status?: number) => Response;
  env?: Record<string, unknown>;
}) {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const acesso = await exigirRecursoPago(tenant, "horaDeVoltar");
  if (!acesso.ok) return c.json({ error: TEXTO_RECURSO_PAGO }, 403);
  const settings = await getSettings(tenant);
  const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const rows = await listarRetorno(tenant, settings.retorno_dias, todayISO());
  const clientes = rows.map((r) => {
    const mensagem = retornoMessage({
      shopName,
      clientName: r.client_name,
      diasSemVisita: r.dias_sem_visita,
    });
    return {
      ...r,
      nome: r.client_name,
      telefone: r.client_phone,
      mensagem,
      whatsapp_link: waMeLink(r.client_phone, mensagem),
    };
  });
  return c.json({ retorno_dias: settings.retorno_dias, lista: clientes, clientes });
}

retencaoRoutes.get("/api/retencao/retorno", retornoHandler as never);
retencaoRoutes.get("/api/owner/retencao", retornoHandler as never);

retencaoRoutes.post("/api/orders/:id/sinal-confirmado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const order = await get<{ id: number; sinal_status: string; sinal_valor: number }>(
    "SELECT id, sinal_status, sinal_valor FROM orders WHERE id = ? AND tenant_id = ?",
    [id, tenant],
  );
  if (!order) return c.json({ error: "Ordem de serviço não encontrada." }, 404);
  if (order.sinal_status !== "aguardando" || !(order.sinal_valor > 0)) {
    return c.json({ error: "Esta OS não tem sinal aguardando confirmação." }, 400);
  }
  await run(
    "UPDATE orders SET sinal_status = 'confirmado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [id, tenant],
  );
  return c.json({ ok: true, sinal_status: "confirmado" });
});