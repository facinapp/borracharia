import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import { listarFila, gerarFilaParaOrder, carregarOrderFila, marcarFilaEnviada } from "../lib/lembretes.ts";

export const lembretesRoutes = new Hono();

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

lembretesRoutes.get("/api/lembretes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  return c.json({ fila: await listarFila(tenantId(c)) });
});

lembretesRoutes.post("/api/lembretes/gerar", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { order_id?: number } | null;
  const orderId = Number(body?.order_id ?? 0);
  if (!Number.isInteger(orderId) || orderId <= 0) return c.json({ error: "Informe a ordem de serviço." }, 400);
  const settings = await getSettings(tenant);
  const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const order = await carregarOrderFila(tenant, orderId);
  if (!order) return c.json({ error: "Ordem de serviço não encontrada." }, 404);
  const total = await gerarFilaParaOrder(tenant, shopName, order, settings.lembrete_janelas);
  return c.json({ ok: true, total });
});

lembretesRoutes.post("/api/lembretes/:id/enviado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const ok = await marcarFilaEnviada(tenantId(c), Number(c.req.param("id")));
  if (!ok) return c.json({ error: "Item não encontrado." }, 404);
  return c.json({ ok: true });
});