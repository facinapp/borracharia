/**
 * Rotas públicas — agenda do cliente, sem login.
 *
 * Nada aqui devolve dado de outro cliente: o conflito de horário não traz
 * nome, e Pix, WhatsApp e nome são os da própria borracharia (as variáveis
 * FACIN_* do Worker só valem para o tenant piloto `default`).
 *
 * Borracharia que não existe (sem linha em `tenants` e não é o piloto
 * `default`) responde 404 antes de ler plano ou uso, para nenhuma visita com
 * `?tenant=` qualquer criar linhas soltas. Agendar tem limite por IP em
 * cada borracharia (core/limite.ts, LIMITE_PUBLICO: 30 por hora, contados
 * só quando o pedido é válido e vai ser gravado) e para no teto do grátis.
 */
import { Hono } from "hono";
import { query, get } from "../db.ts";
import { addMinutes, findConflicts, toMinutes, type Busy } from "../scheduling.ts";
import { tenantId, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { LIMITE_PUBLICO, ipDoPedido, tentar, mensagemBloqueio } from "../core/limite.ts";
import { buildPixPayload } from "../core/pix.ts";
import { buildWhatsAppLink, confirmMessage } from "../lib/whatsapp.ts";
import { digitsOnly } from "../../shared/format.ts";
import { getSettings, horarioDoDia, isFolgaMechanic, nomeDaLoja, pixDaLoja, whatsappDaLoja } from "../lib/settings.ts";
import { createOrder } from "../lib/create-order.ts";
import { calcularSinal } from "../lib/retencao.ts";
import { carregarOrderFila, gerarFilaParaOrder } from "../lib/lembretes.ts";
import { situacaoDoTenant } from "../lib/plg.ts";
import { TEXTO_AGENDA_PAUSADA } from "../lib/plg-regras.ts";

type Env = {
  Bindings: {
    DB: D1Database;
    FACIN_TENANT_ID?: string;
    FACIN_SHOP_NAME?: string;
    FACIN_PIX_CHAVE?: string;
    FACIN_PIX_NOME?: string;
    FACIN_PIX_CIDADE?: string;
    FACIN_WHATSAPP?: string;
  };
};

type Ctx = { env?: Record<string, unknown> };

function isPastDate(dateISO: string): boolean {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return dateISO < today;
}

/** Mais que isto num agendamento é pedido inválido (e evita `too many SQL variables`). */
const MAX_SERVICOS = 20;

/** Lista de ids de serviço: só inteiros positivos, sem repetir, até MAX_SERVICOS. `null` se inválida. */
function idsDeServico(valor: unknown): number[] | null {
  if (!Array.isArray(valor)) return [];
  if (valor.length > MAX_SERVICOS) return null;
  if (!valor.every((n) => Number.isInteger(n) && (n as number) > 0)) return null;
  return [...new Set(valor as number[])];
}

/** Rotas que respondem sem tenant (configuração do login) ou com o próprio `?slug=`. */
const SEM_TENANT = ["/api/public/auth-config", "/api/public/tenant"];

export function registerPublicRoutes(app: Hono<Env>): void {
  app.use("/api/public/*", async (c, next) => {
    if (SEM_TENANT.includes(c.req.path)) return next();
    const tenant = tenantId(c);
    if (tenant !== DEFAULT_TENANT) {
      const existe = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]);
      if (!existe) return c.json({ error: "Borracharia não encontrada." }, 404);
    }
    return next();
  });

  app.get("/api/public/loja", async (c) => {
    const tenant = tenantId(c);
    const settings = await getSettings(tenant);
    const nome = await nomeDaLoja(tenant, settings, (c as Ctx).env);
    const situacao = await situacaoDoTenant(tenant);
    return c.json({
      tenant,
      nome,
      whatsapp: settings.whatsapp,
      endereco: settings.endereco,
      horarios: settings.horarios,
      pix: { configurado: pixDaLoja(settings, tenant, (c as Ctx).env, nome) !== null },
      marca_facin: situacao.marcaFacin,
    });
  });

  app.get("/api/public/servicos", async (c) => {
    const rows = await query(
      "SELECT id, name, description, duration, price, category FROM services WHERE tenant_id = ? AND active = 1 ORDER BY id ASC",
      [tenantId(c)],
    );
    return c.json({ servicos: rows });
  });

  app.get("/api/public/mecanicos", async (c) => {
    const rows = await query(
      "SELECT id, name, title FROM mechanics WHERE tenant_id = ? AND active = 1 ORDER BY id ASC",
      [tenantId(c)],
    );
    return c.json({ mecanicos: rows, borracheiros: rows });
  });

  app.get("/api/public/disponibilidade", async (c) => {
    const tenant = tenantId(c);
    const date = c.req.query("data") ?? "";
    const servicoIds = [...new Set((c.req.query("servico_ids") ?? "")
      .split(",")
      .map((s) => Number(s))
      .filter((n) => Number.isInteger(n) && n > 0))];
    if (servicoIds.length > MAX_SERVICOS) return c.json({ error: "Escolha no máximo 20 serviços." }, 400);
    const mecanicoId = Number(c.req.query("mecanico_id") ?? "0") || 0;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isPastDate(date)) {
      return c.json({ error: "Escolha uma data válida, de hoje em diante." }, 400);
    }
    const settings = await getSettings(tenant);
    const dia = horarioDoDia(settings, date);
    if (!dia) return c.json({ horarios: [], fechado: true });

    let duration = 60;
    if (servicoIds.length > 0) {
      const rows = await query<{ duration: number }>(
        `SELECT duration FROM services WHERE tenant_id = ? AND active = 1 AND id IN (${servicoIds.map(() => "?").join(",")})`,
        [tenant, ...servicoIds],
      );
      if (rows.length !== servicoIds.length) {
        return c.json({ error: "Um dos serviços escolhidos não existe." }, 400);
      }
      duration = rows.reduce((acc, r) => acc + r.duration, 0);
    }

    const mechanics = await query<{ id: number; name: string }>(
      "SELECT id, name FROM mechanics WHERE tenant_id = ? AND active = 1 ORDER BY id ASC",
      [tenant],
    );
    const targets = mecanicoId ? mechanics.filter((m) => m.id === mecanicoId) : mechanics;
    if (targets.length === 0) return c.json({ horarios: [] });

    const busyByMechanic = new Map<number, Busy[]>();
    for (const m of targets) {
      if (await isFolgaMechanic(tenant, m.id, date)) {
        busyByMechanic.set(m.id, [{ kind: "blocked", start_time: "00:00", end_time: "23:59", label: "folga" }]);
        continue;
      }
      const rows = await query<{ start_time: string; end_time: string }>(
        `SELECT o.start_time, o.end_time
         FROM orders o
         WHERE o.tenant_id = ? AND o.mechanic_id = ? AND o.scheduled_date = ? AND o.status != 'cancelado'`,
        [tenant, m.id, date],
      );
      busyByMechanic.set(
        m.id,
        rows.map((r): Busy => ({ kind: "order", start_time: r.start_time, end_time: r.end_time, label: "outro agendamento" })),
      );
    }

    const openMin = toMinutes(dia.inicio)!;
    const closeMin = toMinutes(dia.fim)!;
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const minStartToday = date === today ? now.getHours() * 60 + now.getMinutes() + settings.antecedencia_minima_min : 0;

    const horarios: string[] = [];
    for (let start = openMin; start + duration <= closeMin; start += settings.intervalo_min) {
      if (start < minStartToday) continue;
      const hh = `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`;
      const end = addMinutes(hh, duration);
      const free = targets.some((m) => findConflicts(hh, end, busyByMechanic.get(m.id) ?? []).length === 0);
      if (free) horarios.push(hh);
    }
    return c.json({ horarios, fechado: false });
  });

  app.post("/api/public/agendamentos", async (c) => {
    const tenant = tenantId(c);
    // Teto do grátis: passados os atendimentos do mês e a carência, a agenda
    // pública também para (antes, só o painel parava, e um anônimo gastava
    // a cota da borracharia pelo link).
    if ((await situacaoDoTenant(tenant)).bloqueiaNovaAbertura) {
      return c.json({ error: TEXTO_AGENDA_PAUSADA }, 403);
    }
    let body: Record<string, unknown>;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Dados inválidos. Tente de novo." }, 400);
    }
    const settings = await getSettings(tenant);
    const servicoIds = idsDeServico(body.servico_ids);
    if (!servicoIds) return c.json({ error: "Escolha de 1 a 20 serviços válidos." }, 400);
    let previewTotal = 0;
    if (servicoIds.length > 0) {
      const svcs = await query<{ price: number }>(
        `SELECT price FROM services WHERE tenant_id = ? AND id IN (${servicoIds.map(() => "?").join(",")})`,
        [tenant, ...servicoIds],
      );
      previewTotal = svcs.reduce((a, s) => a + s.price, 0);
    }
    const sinalValorCfg = calcularSinal(settings.sinal_tipo, settings.sinal_valor, previewTotal);
    const nomeLoja = await nomeDaLoja(tenant, settings, (c as Ctx).env);
    const pixLoja = pixDaLoja(settings, tenant, (c as Ctx).env, nomeLoja);
    const pixConfigurado = pixLoja !== null;
    let sinalStatus = "";
    let sinalPix: string | null = null;
    if (sinalValorCfg > 0) {
      if (pixLoja) {
        sinalStatus = "aguardando";
        sinalPix = buildPixPayload({
          chave: pixLoja.chave,
          nome: pixLoja.nome,
          cidade: pixLoja.cidade,
          valor: sinalValorCfg,
          txid: "SINAL",
        });
      } else {
        sinalStatus = "isento";
      }
    }

    const result = await createOrder(tenant, {
      nome: String(body.nome ?? ""),
      telefone: String(body.telefone ?? ""),
      email: typeof body.email === "string" ? body.email : undefined,
      placa: String(body.placa ?? ""),
      marca: typeof body.marca === "string" ? body.marca : undefined,
      modelo: typeof body.modelo === "string" ? body.modelo : undefined,
      ano: typeof body.ano === "number" ? body.ano : undefined,
      servico_ids: servicoIds,
      mecanico_id: typeof body.mecanico_id === "number" ? body.mecanico_id : null,
      data: String(body.data ?? ""),
      horario: String(body.horario ?? ""),
      notes: typeof body.notes === "string" ? body.notes : undefined,
      sinal_valor: sinalValorCfg,
      sinal_status: sinalStatus,
      sinal_pix: sinalPix ?? "",
      // Conta no limite por IP desta borracharia só o pedido que vai ser
      // gravado: erro de formulário e horário ocupado não pesam. Sem teto
      // global por loja: isso deixaria qualquer um de fora travar a agenda.
      antesDeGravar: async () => {
        const espera = await tentar([[`pub:${tenant}:${ipDoPedido(c)}`, LIMITE_PUBLICO]]);
        return espera > 0 ? { status: 429, error: mensagemBloqueio(espera) } : null;
      },
    });
    if (!result.ok) {
      return c.json({ error: result.error, conflicts: result.conflicts ?? [] }, result.status as 400 | 409 | 429);
    }
    const order = result.order as Record<string, unknown>;
    const services = await query<{ name: string }>(
      `SELECT s.name FROM order_services os JOIN services s ON s.id = os.service_id AND s.tenant_id = os.tenant_id
       WHERE os.tenant_id = ? AND os.order_id = ?`,
      [tenant, order.id],
    );
    const serviceName = services.map((s) => s.name).join(", ");
    const plate = String(body.placa ?? "").toUpperCase();

    try {
      const ordemFila = await carregarOrderFila(tenant, Number(order.id));
      if (ordemFila) {
        await gerarFilaParaOrder(tenant, nomeLoja, ordemFila, settings.lembrete_janelas);
      }
    } catch { /* fila é regenerável */ }

    const pix = sinalPix ?? (pixLoja && !sinalValorCfg
      ? buildPixPayload({
          chave: pixLoja.chave,
          nome: pixLoja.nome,
          cidade: pixLoja.cidade,
          valor: Number(order.total_price ?? 0),
          txid: String(order.identifier ?? "FACIN"),
        })
      : null);

    const wa = digitsOnly(whatsappDaLoja(settings, tenant, (c as Ctx).env));
    const whatsapp = wa
      ? buildWhatsAppLink(
          wa,
          confirmMessage({
            clientName: String(body.nome ?? ""),
            serviceName,
            staffName: String(order.mechanic_name ?? "a equipe"),
            date: String(order.scheduled_date ?? ""),
            startTime: String(order.start_time ?? ""),
            plate,
          }),
        )
      : "";

    // Só o que o cliente precisa ver da própria OS (o `id` é o número interno
    // que o painel usa). Sem `client_id` nem
    // `vehicle_id`: eles diziam se o telefone ou a placa já eram clientes.
    const resposta = {
      id: order.id,
      identifier: order.identifier,
      status: order.status,
      scheduled_date: order.scheduled_date,
      start_time: order.start_time,
      end_time: order.end_time,
      total_price: order.total_price,
      sinal_valor: order.sinal_valor,
      sinal_status: order.sinal_status,
      mechanic_name: order.mechanic_name,
      plate: order.plate,
    };
    return c.json({
      order: resposta,
      pix,
      whatsapp,
      shop: nomeLoja,
      sinal_valor: sinalValorCfg,
      sinal_status: sinalStatus,
      sinal_indisponivel: sinalValorCfg > 0 && !pixConfigurado,
      marca_facin: (await situacaoDoTenant(tenant)).marcaFacin,
    }, 201);
  });

  app.get("/api/public/tenant", async (c) => {
    const slug = c.req.query("slug") ?? tenantId(c);
    const row = await get<{ tenant_id: string; nome: string }>(
      "SELECT tenant_id, nome FROM tenants WHERE tenant_id = ?", [slug],
    );
    if (!row) return c.json({ error: "Borracharia não encontrada." }, 404);
    const settings = await getSettings(row.tenant_id);
    const situacao = await situacaoDoTenant(row.tenant_id);
    return c.json({ tenant: row.tenant_id, nome: settings.nome || row.nome, marca_facin: situacao.marcaFacin });
  });
}