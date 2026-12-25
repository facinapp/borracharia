/**
 * Plano do tenant e recursos pagos. O plano pago vem do thelinkpays ou do
 * registro manual do suporte (FACIN_SUPORTE_TOKEN), nunca do dono.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { hashPin } from "../core/cripto.ts";
import { emitirToken, trocarSegredo, segredoConfere, definirAcessoPeloSuporte } from "../lib/auth.ts";
import { LIMITE_CADASTRO, tentar, mensagemBloqueio } from "../core/limite.ts";
import { DEFAULT_TENANT } from "../lib/tenancy.ts";
import {
  contarContas,
  exigirRecursoPago,
  registrarAcaoPlano,
  resumoPorMedida,
  situacaoDoTenant,
} from "../lib/plg.ts";
import { TEXTO_RECURSO_PAGO, mesSaoPaulo, podeAbrirAcesso, rotuloMes } from "../lib/plg-regras.ts";
import { waMeLink } from "../../shared/mensagens.ts";

export const planoRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Célula do CSV sem fórmula: o nome do cliente vem da agenda pública, e
 * `=HYPERLINK(...)` abriria como fórmula na planilha do dono. Texto que
 * começa com = + - @, tab ou CR ganha um apóstrofo na frente. Número fica
 * como número (o valor negativo de um estorno não vira texto).
 */
export function celulaCsv(v: unknown): string {
  if (typeof v === "number") return String(v);
  const texto = String(v ?? "");
  return /^[=+\-@\t\r]/.test(texto) ? `'${texto}` : texto;
}

function intervaloDoMes(mes: string): { de: string; ate: string } {
  const [ano, numero] = mes.split("-").map(Number);
  const ultimo = new Date(Date.UTC(ano, numero, 0)).getUTCDate();
  return { de: `${mes}-01`, ate: `${mes}-${String(ultimo).padStart(2, "0")}` };
}

function periodo(c: { req: { query: (name: string) => string | undefined } }) {
  const mes = mesSaoPaulo(new Date());
  const padrao = intervaloDoMes(mes);
  const de = c.req.query("de") || padrao.de;
  const ate = c.req.query("ate") || padrao.ate;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate) || de > ate) return null;
  return { de, ate };
}

planoRoutes.get("/api/owner/plano", async (c) => {
  const tenant = tenantId(c);
  const situacao = await situacaoDoTenant(tenant);
  const contas = await contarContas(tenant);
  return c.json({ ...situacao, usuarios: { usados: Math.max(contas, 1), contas, limite: situacao.limiteUsuarios, extras: situacao.usuariosExtras } });
});

/**
 * Registro manual do plano pelo suporte do facin (nunca pelo dono: o
 * POST /api/owner/plano responde 403, ver routes/thelinkpays.ts).
 * Protegida pelo segredo FACIN_SUPORTE_TOKEN no header `x-facin-suporte`;
 * sem o segredo no Worker, a rota fica desligada (503). A borracharia vem
 * de `?tenant=` ou `x-facin-tenant` e tem de existir.
 */
planoRoutes.post("/api/suporte/plano", async (c) => {
  const segredo = (c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN;
  const esperado = typeof segredo === "string" ? segredo : "";
  if (!esperado) return c.json({ error: "O registro manual do plano não está ligado neste ambiente." }, 503);
  if (!segredoConfere(esperado, c.req.header("x-facin-suporte") ?? "")) {
    return c.json({ error: "Acesso do suporte inválido." }, 401);
  }
  const tenant = tenantId(c as never);
  const existe = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
  if (!existe) return c.json({ error: "Borracharia não encontrada." }, 404);
  const body = await c.req.json().catch(() => null) as { acao?: string } | null;
  const acao = body?.acao;
  if (acao !== "pago" && acao !== "gratis" && acao !== "avulso" && acao !== "usuario_extra") {
    return c.json({ error: "Ação inválida. Use pago, grátis, mês avulso ou acesso extra." }, 400);
  }
  const situacao = await registrarAcaoPlano(tenant, acao);
  const contas = await contarContas(tenant);
  return c.json({
    ok: true,
    origem: "manual",
    ...situacao,
    usuarios: { usados: Math.max(contas, 1), contas, limite: situacao.limiteUsuarios, extras: situacao.usuariosExtras },
  });
});

/**
 * O suporte cria ou troca o PIN do dono de uma borracharia: o piloto
 * `default`, uma loja antiga que ficou sem entrar depois do deploy (tinha
 * dados e nenhum acesso), ou quem esqueceu o PIN e a senha. Mesmo segredo e
 * header de /api/suporte/plano; sem o segredo no Worker, 404. Troca o
 * `jwt_secret`: todo token antigo da borracharia para de valer.
 *   curl -X POST "https://<worker>/api/suporte/acesso?tenant=<slug>" \
 *     -H "x-facin-suporte: $FACIN_SUPORTE_TOKEN" -H "content-type: application/json" \
 *     -d '{"pin":"<6 a 8 dígitos>"}'
 */
planoRoutes.post("/api/suporte/acesso", async (c) => {
  const segredo = (c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN;
  const esperado = typeof segredo === "string" ? segredo : "";
  if (!esperado) return c.json({ error: "Não encontrado." }, 404);
  if (!segredoConfere(esperado, c.req.header("x-facin-suporte") ?? "")) {
    return c.json({ error: "Acesso do suporte inválido." }, 401);
  }
  const tenant = tenantId(c as never);
  if (tenant !== DEFAULT_TENANT) {
    const existe = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
    if (!existe) return c.json({ error: "Borracharia não encontrada." }, 404);
  }
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const result = await definirAcessoPeloSuporte(tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true, tenant });
});

planoRoutes.get("/api/owner/usuarios", async (c) => {
  const tenant = tenantId(c);
  const situacao = await situacaoDoTenant(tenant);
  const contas = await contarContas(tenant);
  const linhas = await query<{ id: number; email: string; nome: string; papel: string }>(
    "SELECT id, email, nome, papel FROM tenant_contas WHERE tenant_id = ? ORDER BY id",
    [tenant],
  );
  return c.json({
    limite: situacao.limiteUsuarios,
    contas: linhas,
    podeAdicionar: podeAbrirAcesso(contas, situacao.limiteUsuarios),
  });
});

planoRoutes.post("/api/owner/usuarios", async (c) => {
  const tenant = tenantId(c);
  // O 409 de e-mail repetido vale para e-mail de qualquer borracharia: com
  // limite, não serve para listar quem tem conta.
  const espera = await tentar([[`usuarios:${tenant}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const situacao = await situacaoDoTenant(tenant);
  const textoLimite = situacao.pagoAtivo
    ? "Os acessos inclusos já estão em uso. Para um acesso extra, fale com o suporte."
    : "O plano grátis tem 1 acesso ao painel. O plano pago inclui 2: você e um borracheiro. Ainda não há cobrança.";
  const contas = await contarContas(tenant);
  if (!podeAbrirAcesso(contas, situacao.limiteUsuarios)) return c.json({ error: textoLimite }, 403);
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string; nome?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nome = String(body?.nome ?? "").trim();
  if (!EMAIL_RE.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  if (nome.length < 2) return c.json({ error: "Informe o nome de quem vai acessar." }, 400);
  const dupe = await get("SELECT email FROM tenant_contas WHERE email = ?", [email]);
  if (dupe) return c.json({ error: "Este e-mail já tem acesso." }, 409);
  // Confere o limite e grava numa instrução só: vários pedidos ao mesmo
  // tempo não passam do limite de acessos (antes, 6 em paralelo criavam 6).
  let res: { changes?: number };
  try {
    res = await run(
      `INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub, papel)
       SELECT ?, ?, ?, ?, '', 'equipe'
       WHERE (SELECT COUNT(*) FROM tenant_contas WHERE tenant_id = ?) < ?`,
      [tenant, email, nome, await hashPin(senha), tenant, situacao.limiteUsuarios],
    );
  } catch (err) {
    if (/UNIQUE|constraint/i.test(String((err as Error)?.message ?? err))) {
      return c.json({ error: "Este e-mail já tem acesso." }, 409);
    }
    throw err;
  }
  if (!Number(res.changes)) return c.json({ error: textoLimite }, 403);
  return c.json({ ok: true }, 201);
});

/**
 * Remove um acesso da equipe. A conta do dono não sai por aqui. Troca o
 * segredo do tenant, então o token de quem saiu para de valer na hora; o
 * dono recebe um token novo na resposta.
 */
planoRoutes.delete("/api/owner/usuarios/:id", async (c) => {
  const tenant = tenantId(c as never);
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "Acesso não encontrado." }, 404);
  const res = await run(
    "DELETE FROM tenant_contas WHERE id = ? AND tenant_id = ? AND papel = 'equipe'",
    [id, tenant],
  );
  if (!res.changes) return c.json({ error: "Acesso não encontrado." }, 404);
  await trocarSegredo(tenant);
  return c.json({ ok: true, token: await emitirToken(tenant, "dono") });
});

planoRoutes.get("/api/owner/relatorios", async (c) => {
  const tenant = tenantId(c);
  const acesso = await exigirRecursoPago(tenant, "relatorios");
  if (!acesso.ok) return c.json({ error: TEXTO_RECURSO_PAGO }, 403);
  const janela = periodo(c);
  if (!janela) return c.json({ error: "Informe um período válido." }, 400);
  const porBorracheiro = await query(
    `SELECT COALESCE(m.name, 'Sem borracheiro') as nome,
            COUNT(*) as ordens, SUM(o.total_price) as receita, SUM(o.comissao_valor) as comissao
     FROM orders o LEFT JOIN mechanics m ON m.id = o.mechanic_id AND m.tenant_id = o.tenant_id
     WHERE o.tenant_id = ? AND o.status = 'entregue' AND o.scheduled_date >= ? AND o.scheduled_date <= ?
     GROUP BY COALESCE(m.name, 'Sem borracheiro')
     ORDER BY receita DESC`,
    [tenant, janela.de, janela.ate],
  );
  const porServico = await query(
    `SELECT s.name as nome, COUNT(*) as vezes, SUM(os.price) as receita
     FROM order_services os
     JOIN services s ON s.id = os.service_id AND s.tenant_id = os.tenant_id
     JOIN orders o ON o.id = os.order_id AND o.tenant_id = os.tenant_id
     WHERE os.tenant_id = ? AND o.status = 'entregue' AND o.scheduled_date >= ? AND o.scheduled_date <= ?
     GROUP BY s.name
     ORDER BY vezes DESC`,
    [tenant, janela.de, janela.ate],
  );
  const picos = await query(
    `SELECT substr(start_time, 1, 2) as hora, COUNT(*) as ordens
     FROM orders
     WHERE tenant_id = ? AND status != 'cancelado' AND scheduled_date >= ? AND scheduled_date <= ?
     GROUP BY hora
     ORDER BY ordens DESC, hora ASC`,
    [tenant, janela.de, janela.ate],
  );
  return c.json({ ...janela, mes: rotuloMes(janela.de.slice(0, 7)), porBorracheiro, porServico, picos });
});

planoRoutes.get("/api/owner/caixa/periodo", async (c) => {
  const tenant = tenantId(c);
  const acesso = await exigirRecursoPago(tenant, "caixaPeriodo");
  if (!acesso.ok) return c.json({ error: TEXTO_RECURSO_PAGO }, 403);
  const janela = periodo(c);
  if (!janela) return c.json({ error: "Informe um período válido." }, 400);
  const linhas = await lancamentos(tenant, janela.de, janela.ate);
  const total = linhas.reduce((acc, l) => acc + l.valor, 0);
  const comissao = linhas.reduce((acc, l) => acc + l.comissao, 0);
  return c.json({ ...janela, total, comissao, linhas });
});

planoRoutes.get("/api/owner/caixa/periodo.csv", async (c) => {
  const tenant = tenantId(c);
  const acesso = await exigirRecursoPago(tenant, "caixaPeriodo");
  if (!acesso.ok) return c.json({ error: TEXTO_RECURSO_PAGO }, 403);
  const janela = periodo(c);
  if (!janela) return c.json({ error: "Informe um período válido." }, 400);
  const linhas = await lancamentos(tenant, janela.de, janela.ate);
  const csv = [
    "data,ordem,cliente,forma,valor,borracheiro,comissao",
    ...linhas.map((l) => [l.data, l.ordem, l.cliente, l.forma, l.valor, l.borracheiro, l.comissao]
      .map((v) => `"${celulaCsv(v).replace(/"/g, '""')}"`).join(",")),
  ].join("\n");
  return c.text(csv, 200, { "content-type": "text/csv; charset=utf-8" });
});

planoRoutes.get("/api/owner/estoque/medidas", async (c) => {
  const tenant = tenantId(c);
  const acesso = await exigirRecursoPago(tenant, "estoquePorMedida");
  if (!acesso.ok) return c.json({ error: TEXTO_RECURSO_PAGO }, 403);
  const janela = periodo(c);
  if (!janela) return c.json({ error: "Informe um período válido." }, 400);
  const medidas = await resumoPorMedida(tenant, janela.de, janela.ate);
  return c.json({ ...janela, medidas });
});

planoRoutes.get("/api/owner/fila", async (c) => {
  const tenant = tenantId(c);
  const acesso = await exigirRecursoPago(tenant, "filaDoDia");
  if (!acesso.ok) return c.json({ error: TEXTO_RECURSO_PAGO }, 403);
  const lembretes = await query<{
    id: number; tipo: string; mensagem: string; nome: string; telefone: string; identifier: string;
  }>(
    `SELECT l.id, l.tipo, l.mensagem, c.name as nome, c.phone as telefone, o.identifier
     FROM lembretes_fila l
     JOIN orders o ON o.id = l.order_id AND o.tenant_id = l.tenant_id
     LEFT JOIN clients c ON c.id = o.client_id AND c.tenant_id = l.tenant_id
     WHERE l.tenant_id = ? AND l.status = 'pendente'
     ORDER BY l.enviar_apos`,
    [tenant],
  );
  const prontos = await query<{ id: number; identifier: string; nome: string; telefone: string; plate: string }>(
    `SELECT o.id, o.identifier, c.name as nome, c.phone as telefone, v.plate
     FROM orders o
     LEFT JOIN clients c ON c.id = o.client_id AND c.tenant_id = o.tenant_id
     LEFT JOIN vehicles v ON v.id = o.vehicle_id AND v.tenant_id = o.tenant_id
     WHERE o.tenant_id = ? AND o.status = 'pronto'
     ORDER BY o.updated_at DESC`,
    [tenant],
  );
  const itens = [
    ...lembretes.map((l) => ({
      tipo: l.tipo || "lembrete",
      titulo: l.identifier,
      nome: l.nome || "Cliente",
      mensagem: l.mensagem,
      whatsapp: waMeLink(l.telefone ?? "", l.mensagem),
    })),
    ...prontos.map((p) => {
      const mensagem = `Oi, ${(p.nome || "cliente").split(" ")[0]}! O veículo ${p.plate || ""} está pronto para retirada.`;
      return {
        tipo: "carro_pronto",
        titulo: p.identifier,
        nome: p.nome || "Cliente",
        mensagem,
        whatsapp: waMeLink(p.telefone ?? "", mensagem),
      };
    }),
  ];
  return c.json({ itens });
});

async function lancamentos(tenant: string, de: string, ate: string) {
  const rows = await query<{
    data: string; ordem: string; cliente: string; forma: string; valor: number; borracheiro: string; comissao: number;
  }>(
    `SELECT o.scheduled_date as data, o.identifier as ordem, COALESCE(c.name, '') as cliente,
            COALESCE(o.forma_pagamento, '') as forma, o.total_price as valor,
            COALESCE(m.name, '') as borracheiro, o.comissao_valor as comissao
     FROM orders o
     LEFT JOIN clients c ON c.id = o.client_id AND c.tenant_id = o.tenant_id
     LEFT JOIN mechanics m ON m.id = o.mechanic_id AND m.tenant_id = o.tenant_id
     WHERE o.tenant_id = ? AND o.status = 'entregue' AND o.scheduled_date >= ? AND o.scheduled_date <= ?
     ORDER BY o.scheduled_date, o.start_time`,
    [tenant, de, ate],
  );
  return rows.map((r) => ({ ...r, valor: Number(r.valor), comissao: Number(r.comissao) }));
}
