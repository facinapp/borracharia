/**
 * Rotas do dono — painel da oficina.
 *
 * O PIN (setup/login/status) é público por necessidade; o resto passa
 * pela guarda do index.ts e exige o token do dono do próprio tenant.
 * Todo id que vem do corpo (client_id, mechanic_id, part_id) é conferido
 * contra o tenant do pedido antes de gravar.
 *
 * GET  /api/owner/resumo?data=     Hoje: total do dia, próximas OS, caixa
 * GET  /api/owner/caixa?data=      OS entregues do dia por forma de pagamento
 * GET  /api/orders?data=&status=   lista com cliente, placa, mecânico, serviços
 * GET  /api/orders/:id             detalhe com serviços + peças
 * POST /api/orders                 OS criada pelo dono (mesma regra da pública)
 * PATCH /api/orders/:id/status     { status, forma_pagamento? } — transição
 *      validada; `entregue` exige forma de pagamento e trava a comissão;
 *      `cancelado` devolve as peças ao estoque.
 * PATCH /api/orders/:id            { mechanic_id?, notes? }
 * POST /api/orders/:id/pecas       { part_id, quantity } — baixa de estoque
 * DELETE /api/orders/:id/pecas/:part_id — devolve ao estoque
 * CRUD /api/clients, /api/vehicles, /api/parts, /api/services, /api/mechanics
 */
import { Hono, type Context } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner, setupOwnerPin, loginOwnerPin, ownerHasPin, trocarPinDoDono, isValidPinNovo } from "../lib/auth.ts";
import {
  LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { createOrder } from "../lib/create-order.ts";
import { cancelarFilaPendente } from "../lib/lembretes.ts";
import {
  canTransition, isCompletion, isValidFormaPagamento, orderStatusLabel,
  applyStockDecrement, applyStockReturn, summarizeCaixa,
} from "../lib/orders.ts";
import { digitsOnly } from "../../shared/format.ts";
import { situacaoDoTenant } from "../lib/plg.ts";
import { TEXTO_BLOQUEIO } from "../lib/plg-regras.ts";

type Env = {
  Bindings: {
    DB: D1Database;
    FACIN_TENANT_ID?: string;
    FACIN_SHOP_NAME?: string;
  };
};

function todayISO(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

async function orderDetail(tenant: string, id: number) {
  const order = await get<Record<string, unknown>>(
    `SELECT o.*, c.name as client_name, c.phone as client_phone,
            v.plate, v.brand as vehicle_brand, v.model as vehicle_model, v.year as vehicle_year,
            m.name as mechanic_name
     FROM orders o
     LEFT JOIN clients c ON c.id = o.client_id AND c.tenant_id = o.tenant_id
     LEFT JOIN vehicles v ON v.id = o.vehicle_id AND v.tenant_id = o.tenant_id
     LEFT JOIN mechanics m ON m.id = o.mechanic_id AND m.tenant_id = o.tenant_id
     WHERE o.id = ? AND o.tenant_id = ?`,
    [id, tenant],
  );
  if (!order) return null;
  const services = await query(
    `SELECT os.id, os.service_id, s.name, os.price, os.duration
     FROM order_services os JOIN services s ON s.id = os.service_id AND s.tenant_id = os.tenant_id
     WHERE os.tenant_id = ? AND os.order_id = ?`,
    [tenant, id],
  );
  const parts = await query(
    `SELECT op.id, op.part_id, p.name, op.quantity, op.price
     FROM order_parts op JOIN parts p ON p.id = op.part_id AND p.tenant_id = op.tenant_id
     WHERE op.tenant_id = ? AND op.order_id = ?`,
    [tenant, id],
  );
  return { ...order, status_label: orderStatusLabel(String(order.status)), services, parts };
}

async function listOrders(tenant: string, date?: string, status?: string) {
  const where = ["o.tenant_id = ?"];
  const params: unknown[] = [tenant];
  if (date) { where.push("o.scheduled_date = ?"); params.push(date); }
  if (status) { where.push("o.status = ?"); params.push(status); }
  const rows = await query<Record<string, unknown>>(
    `SELECT o.*, c.name as client_name, c.phone as client_phone,
            v.plate, v.brand as vehicle_brand, v.model as vehicle_model,
            m.name as mechanic_name,
            (SELECT GROUP_CONCAT(s.name, ', ') FROM order_services os JOIN services s ON s.id = os.service_id AND s.tenant_id = os.tenant_id WHERE os.order_id = o.id AND os.tenant_id = o.tenant_id) as service_names
     FROM orders o
     LEFT JOIN clients c ON c.id = o.client_id AND c.tenant_id = o.tenant_id
     LEFT JOIN vehicles v ON v.id = o.vehicle_id AND v.tenant_id = o.tenant_id
     LEFT JOIN mechanics m ON m.id = o.mechanic_id AND m.tenant_id = o.tenant_id
     WHERE ${where.join(" AND ")}
     ORDER BY o.scheduled_date DESC, o.start_time ASC`,
    params,
  );
  return rows.map((r) => ({ ...r, status_label: orderStatusLabel(String(r.status)) }));
}

function campoObrigatorio(campo: string): string {
  if (campo === "name") return "Informe o nome.";
  if (campo === "client_id") return "Escolha o cliente.";
  if (campo === "plate") return "Informe a placa.";
  return "Preencha os campos obrigatórios.";
}

/** O id (cliente, borracheiro) é deste tenant? Id de outra borracharia não passa. */
async function doTenant(table: "clients" | "mechanics", id: unknown, tenant: string): Promise<boolean> {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return false;
  const row = await get<{ id: number }>(`SELECT id FROM ${table} WHERE id = ? AND tenant_id = ?`, [n, tenant]);
  return row !== null;
}

/** Tabelas do schema que têm `updated_at`. */
const COM_UPDATED_AT = new Set(["orders", "clients", "vehicles", "parts"]);

/** Atualiza campos de uma tabela com whitelist — nunca muda tenant_id. */
async function patchRow(
  table: string,
  id: number,
  tenant: string,
  body: Record<string, unknown>,
  allowed: string[],
): Promise<boolean> {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const key of allowed) {
    if (body[key] !== undefined) { sets.push(`${key} = ?`); params.push(body[key]); }
  }
  if (sets.length === 0) return false;
  // `services` e `mechanics` não têm a coluna (antes: 500 ao editar).
  if (COM_UPDATED_AT.has(table)) sets.push("updated_at = datetime('now')");
  await run(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`, [...params, id, tenant]);
  return true;
}

export function registerOwnerRoutes(app: Hono<Env>): void {
  // Criar ou trocar o PIN, logado como DONO: pede o PIN atual ou a senha da
  // conta (o palpite conta no mesmo limite do login por PIN). A equipe nunca
  // cria nem troca o PIN do dono.
  async function trocarPin(c: Context) {
    const tenant = tenantId(c);
    const logado = await requireOwner(c as never);
    if (!logado) return c.json({ error: "Login necessário." }, 401);
    if (logado.papel !== "dono") return c.json({ error: "Só o dono da borracharia cria ou troca o PIN." }, 403);
    let body: Record<string, unknown>;
    try { body = await c.req.json(); } catch { return c.json({ error: "Dados inválidos." }, 400); }
    const pinNovo = String(body.pin_novo ?? body.pin ?? "");
    if (!isValidPinNovo(pinNovo)) return c.json({ error: "PIN inválido. Use de 6 a 8 dígitos." }, 400);
    const chaveConta = `pin:${tenant}`;
    const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
    const result = await trocarPinDoDono(tenant, {
      pin_novo: pinNovo,
      pin_atual: typeof body.pin_atual === "string" ? body.pin_atual : "",
      senha: typeof body.senha === "string" ? body.senha : "",
    });
    if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
    await limparTentativas(chaveConta);
    return c.json({ ok: true, token: result.token, tenant });
  }

  app.post("/api/owner/pin", (c) => trocarPin(c));

  // Sem token, o setup só cria o primeiro PIN do piloto (`default`), e só com
  // o segredo do suporte (header x-facin-suporte). Sem ele, 404. Com o token
  // do dono, é a mesma criação/troca de /api/owner/pin.
  app.post("/api/owner/setup", async (c) => {
    if (c.req.header("authorization")) return trocarPin(c);
    const tenant = tenantId(c);
    let body: Record<string, unknown>;
    try { body = await c.req.json(); } catch { return c.json({ error: "Dados inválidos." }, 400); }
    const result = await setupOwnerPin(c as never, tenant, String(body.pin ?? ""));
    if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
    return c.json({ ok: true });
  });

  // Login por PIN: 5 tentativas por borracharia ou 20 por IP em 15 min
  // bloqueiam (e no máximo 20 por dia por borracharia, 100 por IP). Quem
  // ainda tem PIN de 4 dígitos continua entrando; PIN novo tem 6 a 8.
  app.post("/api/owner/login", async (c) => {
    const tenant = tenantId(c);
    let body: Record<string, unknown>;
    try { body = await c.req.json(); } catch { return c.json({ error: "Dados inválidos." }, 400); }
    // Sem PIN não há o que adivinhar: responde sem criar linha de tentativa
    // (antes, cada ?tenant= inventado deixava uma linha em tentativas_login).
    if (!(await ownerHasPin(c, tenant))) return c.json({ error: "Nenhum PIN criado para esta borracharia." }, 401);
    // Conta a tentativa ANTES de conferir: uma rajada em paralelo não passa.
    const chaveConta = `pin:${tenant}`;
    const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
    const result = await loginOwnerPin(c, tenant, String(body.pin ?? ""));
    if (!result.ok) return c.json({ error: result.error }, 401);
    await limparTentativas(chaveConta);
    return c.json({ ok: true, token: result.token, tenant });
  });

  app.get("/api/owner/status", async (c) => {
    const tenant = tenantId(c);
    return c.json({ tenant, hasPin: await ownerHasPin(c, tenant) });
  });

  app.get("/api/owner/resumo", async (c) => {
    const tenant = tenantId(c);
    // A equipe vê a fila do dia, não o dinheiro (como em /api/owner/caixa).
    const quem = await requireOwner(c as never);
    const dono = quem?.papel === "dono";
    const date = c.req.query("data") || todayISO();
    const orders = await listOrders(tenant, date);
    const abertas = orders.filter((o) => ["agendado", "em_execucao", "aguardando_peca"].includes(String(o.status)));
    const totalDia = orders
      .filter((o) => String(o.status) !== "cancelado")
      .reduce((acc, o) => acc + Number(o.total_price ?? 0), 0);
    const entregues = await query<{ forma_pagamento: string; total_price: number; comissao_valor: number; mechanic_name: string | null }>(
      `SELECT o.forma_pagamento, o.total_price, o.comissao_valor, m.name as mechanic_name
       FROM orders o LEFT JOIN mechanics m ON m.id = o.mechanic_id AND m.tenant_id = o.tenant_id
       WHERE o.tenant_id = ? AND o.scheduled_date = ? AND o.status = 'entregue'`,
      [tenant, date],
    );
    return c.json({
      data: date,
      ...(dono ? { total_dia: totalDia } : {}),
      abertas: abertas.length,
      proximas: abertas.slice(0, 10),
      ...(dono ? { caixa: summarizeCaixa(entregues) } : {}),
    });
  });

  app.get("/api/owner/caixa", async (c) => {
    const tenant = tenantId(c);
    const date = c.req.query("data") || todayISO();
    const rows = await query<{ forma_pagamento: string; total_price: number; comissao_valor: number; mechanic_name: string | null }>(
      `SELECT o.forma_pagamento, o.total_price, o.comissao_valor, m.name as mechanic_name
       FROM orders o LEFT JOIN mechanics m ON m.id = o.mechanic_id AND m.tenant_id = o.tenant_id
       WHERE o.tenant_id = ? AND o.scheduled_date = ? AND o.status = 'entregue'`,
      [tenant, date],
    );
    const orders = await listOrders(tenant, date, "entregue");
    return c.json({ data: date, caixa: summarizeCaixa(rows), orders });
  });

  app.get("/api/orders", async (c) => {
    const rows = await listOrders(tenantId(c), c.req.query("data") || undefined, c.req.query("status") || undefined);
    return c.json({ orders: rows });
  });

  app.get("/api/orders/:id", async (c) => {
    const detail = await orderDetail(tenantId(c), Number(c.req.param("id")));
    if (!detail) return c.json({ error: "Ordem de serviço não encontrada." }, 404);
    return c.json({ order: detail });
  });

  app.post("/api/orders", async (c) => {
    const tenant = tenantId(c);
    const situacao = await situacaoDoTenant(tenant);
    if (situacao.bloqueiaNovaAbertura) return c.json({ error: TEXTO_BLOQUEIO }, 403);
    let body: Record<string, unknown>;
    try { body = await c.req.json(); } catch { return c.json({ error: "Dados inválidos. Tente de novo." }, 400); }
    const result = await createOrder(tenant, {
      nome: String(body.nome ?? ""),
      telefone: String(body.telefone ?? ""),
      email: typeof body.email === "string" ? body.email : undefined,
      placa: String(body.placa ?? ""),
      marca: typeof body.marca === "string" ? body.marca : undefined,
      modelo: typeof body.modelo === "string" ? body.modelo : undefined,
      ano: typeof body.ano === "number" ? body.ano : undefined,
      servico_ids: Array.isArray(body.servico_ids) ? body.servico_ids : [],
      mecanico_id: typeof body.mecanico_id === "number" ? body.mecanico_id : null,
      data: String(body.data ?? ""),
      horario: String(body.horario ?? ""),
      notes: typeof body.notes === "string" ? body.notes : undefined,
    });
    if (!result.ok) return c.json({ error: result.error, conflicts: result.conflicts ?? [] }, result.status as 400 | 409);
    return c.json({ order: result.order }, 201);
  });

  app.patch("/api/orders/:id/status", async (c) => {
    const tenant = tenantId(c);
    const id = Number(c.req.param("id"));
    let body: Record<string, unknown>;
    try { body = await c.req.json(); } catch { return c.json({ error: "Dados inválidos. Tente de novo." }, 400); }
    const to = String(body.status ?? "");
    const order = await get<{ status: string; total_price: number; mechanic_id: number | null; forma_pagamento: string }>(
      "SELECT status, total_price, mechanic_id, forma_pagamento FROM orders WHERE id = ? AND tenant_id = ?",
      [id, tenant],
    );
    if (!order) return c.json({ error: "Ordem de serviço não encontrada." }, 404);
    if (!canTransition(order.status, to)) {
      return c.json({ error: `Não dá para mudar de "${orderStatusLabel(order.status)}" para "${orderStatusLabel(to)}".` }, 400);
    }
    if (isCompletion(to)) {
      const forma = String(body.forma_pagamento ?? order.forma_pagamento ?? "");
      if (!isValidFormaPagamento(forma)) {
        return c.json({ error: "Para concluir, informe a forma de pagamento." }, 400);
      }
      let comissao = 0;
      if (order.mechanic_id) {
        const mech = await get<{ comissao_percent: number }>(
          "SELECT comissao_percent FROM mechanics WHERE id = ? AND tenant_id = ?",
          [order.mechanic_id, tenant],
        );
        comissao = (Number(order.total_price) * Number(mech?.comissao_percent ?? 0)) / 100;
      }
      await run(
        "UPDATE orders SET status = ?, forma_pagamento = ?, comissao_valor = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
        [to, forma, comissao, id, tenant],
      );
    } else {
      await run(
        "UPDATE orders SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
        [to, id, tenant],
      );
      if (to === "cancelado") {
        await cancelarFilaPendente(tenant, id);
        // Devolve ao estoque as peças da OS cancelada.
        const parts = await query<{ part_id: number; quantity: number }>(
          "SELECT part_id, quantity FROM order_parts WHERE tenant_id = ? AND order_id = ?",
          [tenant, id],
        );
        for (const p of parts) {
          const row = await get<{ stock: number }>("SELECT stock FROM parts WHERE id = ? AND tenant_id = ?", [p.part_id, tenant]);
          if (row) await run("UPDATE parts SET stock = ? WHERE id = ? AND tenant_id = ?", [applyStockReturn(row.stock, p.quantity), p.part_id, tenant]);
        }
      }
    }
    const detail = await orderDetail(tenant, id);
    return c.json({ order: detail });
  });

  app.patch("/api/orders/:id", async (c) => {
    const tenant = tenantId(c);
    const id = Number(c.req.param("id"));
    let body: Record<string, unknown>;
    try { body = await c.req.json(); } catch { return c.json({ error: "Dados inválidos. Tente de novo." }, 400); }
    if (body.mechanic_id !== undefined && body.mechanic_id !== null && !(await doTenant("mechanics", body.mechanic_id, tenant))) {
      return c.json({ error: "Borracheiro não encontrado." }, 400);
    }
    const ok = await patchRow("orders", id, tenant, body, ["mechanic_id", "notes"]);
    if (!ok) return c.json({ error: "Nada para atualizar." }, 400);
    return c.json({ order: await orderDetail(tenant, id) });
  });

  app.post("/api/orders/:id/pecas", async (c) => {
    const tenant = tenantId(c);
    const id = Number(c.req.param("id"));
    let body: Record<string, unknown>;
    try { body = await c.req.json(); } catch { return c.json({ error: "Dados inválidos. Tente de novo." }, 400); }
    const partId = Number(body.part_id);
    const quantity = Number(body.quantity);
    const order = await get<{ total_price: number }>("SELECT total_price FROM orders WHERE id = ? AND tenant_id = ?", [id, tenant]);
    if (!order) return c.json({ error: "Ordem de serviço não encontrada." }, 404);
    const part = await get<{ stock: number; price: number }>(
      "SELECT stock, price FROM parts WHERE id = ? AND tenant_id = ?",
      [partId, tenant],
    );
    if (!part) return c.json({ error: "Peça não encontrada." }, 404);
    const nextStock = applyStockDecrement(part.stock, quantity);
    if (nextStock === null) {
      return c.json({ error: `Estoque insuficiente: só há ${part.stock} em estoque.` }, 409);
    }
    await run("UPDATE parts SET stock = ? WHERE id = ? AND tenant_id = ?", [nextStock, partId, tenant]);
    const existing = await get<{ id: number; quantity: number }>(
      "SELECT id, quantity FROM order_parts WHERE tenant_id = ? AND order_id = ? AND part_id = ?",
      [tenant, id, partId],
    );
    if (existing) {
      await run("UPDATE order_parts SET quantity = ? WHERE id = ?", [existing.quantity + quantity, existing.id]);
    } else {
      await run(
        "INSERT INTO order_parts (tenant_id, order_id, part_id, quantity, price) VALUES (?, ?, ?, ?, ?)",
        [tenant, id, partId, quantity, part.price],
      );
    }
    await run(
      "UPDATE orders SET total_price = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [Number(order.total_price) + part.price * quantity, id, tenant],
    );
    return c.json({ order: await orderDetail(tenant, id) });
  });

  app.delete("/api/orders/:id/pecas/:part_id", async (c) => {
    const tenant = tenantId(c);
    const id = Number(c.req.param("id"));
    const partId = Number(c.req.param("part_id"));
    const row = await get<{ id: number; quantity: number; price: number }>(
      "SELECT id, quantity, price FROM order_parts WHERE tenant_id = ? AND order_id = ? AND part_id = ?",
      [tenant, id, partId],
    );
    if (!row) return c.json({ error: "Peça não está nesta ordem." }, 404);
    const order = await get<{ total_price: number }>("SELECT total_price FROM orders WHERE id = ? AND tenant_id = ?", [id, tenant]);
    const part = await get<{ stock: number }>("SELECT stock FROM parts WHERE id = ? AND tenant_id = ?", [partId, tenant]);
    if (part) await run("UPDATE parts SET stock = ? WHERE id = ? AND tenant_id = ?", [applyStockReturn(part.stock, row.quantity), partId, tenant]);
    await run("DELETE FROM order_parts WHERE id = ?", [row.id]);
    if (order) {
      await run("UPDATE orders SET total_price = ? WHERE id = ? AND tenant_id = ?", [Math.max(0, Number(order.total_price) - row.price * row.quantity), id, tenant]);
    }
    return c.json({ order: await orderDetail(tenant, id) });
  });

  // ── CRUD genérico do dono (clientes, veículos, peças, serviços, mecânicos)
  const resources: { path: string; table: string; cols: string[]; required: string[] }[] = [
    { path: "clients", table: "clients", cols: ["name", "email", "phone", "notes", "nao_receber_whatsapp"], required: ["name"] },
    { path: "vehicles", table: "vehicles", cols: ["client_id", "brand", "model", "year", "plate"], required: ["client_id", "plate"] },
    { path: "parts", table: "parts", cols: ["name", "brand", "sku", "medida", "price", "cost", "stock", "low_stock_alert"], required: ["name"] },
    { path: "services", table: "services", cols: ["name", "description", "duration", "price", "category", "active"], required: ["name"] },
    { path: "mechanics", table: "mechanics", cols: ["name", "email", "phone", "title", "color", "active", "comissao_percent"], required: ["name"] },
  ];
  for (const r of resources) {
    app.get(`/api/${r.path}`, async (c) => {
      const tenant = tenantId(c);
      let sql = `SELECT * FROM ${r.table} WHERE tenant_id = ?`;
      const params: unknown[] = [tenant];
      if (r.path === "vehicles" && c.req.query("client_id")) {
        sql += " AND client_id = ?";
        params.push(Number(c.req.query("client_id")));
      }
      sql += " ORDER BY id ASC";
      return c.json({ [r.path]: await query(sql, params) });
    });
    app.post(`/api/${r.path}`, async (c) => {
      const tenant = tenantId(c);
      let body: Record<string, unknown>;
      try { body = await c.req.json(); } catch { return c.json({ error: "Dados inválidos. Tente de novo." }, 400); }
      for (const req of r.required) {
        if (body[req] === undefined || body[req] === "") return c.json({ error: campoObrigatorio(req) }, 400);
      }
      if (r.path === "vehicles") {
        body.plate = String(body.plate ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (!(await doTenant("clients", body.client_id, tenant))) return c.json({ error: "Cliente não encontrado." }, 400);
      }
      if (r.path === "clients" && typeof body.phone === "string") {
        body.phone = body.phone.trim();
      }
      const cols = ["tenant_id", ...r.cols.filter((col) => body[col] !== undefined)];
      const vals = [tenant, ...r.cols.filter((col) => body[col] !== undefined).map((col) => body[col])];
      try {
        const inserted = await run(
          `INSERT INTO ${r.table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
          vals,
        );
        const row = await get(`SELECT * FROM ${r.table} WHERE id = ? AND tenant_id = ?`, [Number(inserted.lastInsertRowid), tenant]);
        return c.json({ [r.path.slice(0, -1)]: row }, 201);
      } catch (e) {
        const msg = String((e as Error)?.message ?? "");
        if (msg.includes("UNIQUE")) return c.json({ error: "Já existe um registro com esse valor único (ex.: placa)." }, 409);
        throw e;
      }
    });
    app.patch(`/api/${r.path}/:id`, async (c) => {
      const tenant = tenantId(c);
      let body: Record<string, unknown>;
      try { body = await c.req.json(); } catch { return c.json({ error: "Dados inválidos. Tente de novo." }, 400); }
      if (r.path === "vehicles" && typeof body.plate === "string") {
        body.plate = body.plate.toUpperCase().replace(/[^A-Z0-9]/g, "");
      }
      if (r.path === "vehicles" && body.client_id !== undefined && !(await doTenant("clients", body.client_id, tenant))) {
        return c.json({ error: "Cliente não encontrado." }, 400);
      }
      const ok = await patchRow(r.table, Number(c.req.param("id")), tenant, body, r.cols);
      if (!ok) return c.json({ error: "Nada para atualizar." }, 400);
      const row = await get(`SELECT * FROM ${r.table} WHERE id = ? AND tenant_id = ?`, [Number(c.req.param("id")), tenant]);
      return c.json({ [r.path.slice(0, -1)]: row });
    });
    app.delete(`/api/${r.path}/:id`, async (c) => {
      await run(`DELETE FROM ${r.table} WHERE id = ? AND tenant_id = ?`, [Number(c.req.param("id")), tenantId(c)]);
      return c.json({ ok: true });
    });
  }

  // Busca de cliente por telefone (o painel digita o WhatsApp e acha o cliente).
  app.get("/api/clients/by-phone", async (c) => {
    const tenant = tenantId(c);
    const digits = digitsOnly(c.req.query("telefone") ?? "");
    if (!digits) return c.json({ error: "Informe o telefone." }, 400);
    const clients = await query<{ id: number; phone: string }>("SELECT * FROM clients WHERE tenant_id = ?", [tenant]);
    const found = clients.find((cl) => digitsOnly(cl.phone) === digits);
    if (!found) return c.json({ error: "Cliente não encontrado." }, 404);
    const vehicles = await query("SELECT * FROM vehicles WHERE tenant_id = ? AND client_id = ?", [tenant, found.id]);
    return c.json({ client: found, vehicles });
  });
}
