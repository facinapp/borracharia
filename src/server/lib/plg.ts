/**
 * Plano e uso mensal no D1 do produto. Toda leitura filtra tenant_id.
 * O contador sobe uma vez por OS aberta, no mês de São Paulo em que ela nasceu.
 */
import { get, query, run } from "../db.ts";
import {
  PLG,
  avaliarPlano,
  mesSaoPaulo,
  planoVazio,
  type PlanoPersistido,
  type SituacaoPlano,
} from "./plg-regras.ts";

export const PLG_MIGRATION_ID = "001-plg";

/** Espelho de src/server/migrations/001-plg.sql. O teste exige que os dois sejam iguais. */
export const PLG_MIGRATION_SQL = `CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis',
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'manual',
  expira_em TEXT NOT NULL DEFAULT '',
  usuarios_extras INTEGER NOT NULL DEFAULT 0,
  carencia_ate TEXT NOT NULL DEFAULT '',
  carencia_mes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  atendimentos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, mes)
);

CREATE TABLE IF NOT EXISTS uso_registro (
  tenant_id TEXT NOT NULL,
  order_id INTEGER NOT NULL,
  mes TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, order_id)
);
`;

export function plgMigrationSql(): string {
  return PLG_MIGRATION_SQL;
}

/** Um comando por vez. O exec() do D1 quebra script com várias linhas. */
export function comandosSql(sql: string): string[] {
  return sql.split(";").map((parte) => parte.trim()).filter((parte) => parte.length > 0);
}

/**
 * Garante as tabelas do PLG. Nunca lança: uma falha aqui não pode virar 500
 * na requisição. Cada CREATE vai sozinho no prepare/run, que o D1 executa
 * inteiro. Banco novo recebe as tabelas; banco que já tem segue igual.
 */
export async function ensurePlg(): Promise<void> {
  for (const comando of comandosSql(plgMigrationSql())) {
    try {
      await run(comando);
    } catch {
      // CREATE seguinte ainda roda. A requisição não cai.
    }
  }
  try {
    await run(
      "INSERT OR IGNORE INTO _meta (key, value) VALUES (?, 'ok')",
      [`migration_${PLG_MIGRATION_ID}`],
    );
  } catch {
    // O registro em _meta é só controle. A API segue.
  }
}

interface PlanoDb {
  plano: string;
  ativado_em: string;
  origem: string;
  expira_em: string;
  usuarios_extras: number;
  carencia_ate: string;
  carencia_mes: string;
}

function mapear(row: PlanoDb | null): PlanoPersistido {
  if (!row) return planoVazio();
  return {
    plano: row.plano === "pago" ? "pago" : "gratis",
    ativadoEm: row.ativado_em ?? "",
    origem: row.origem || "manual",
    expiraEm: row.expira_em ?? "",
    usuariosExtras: Number(row.usuarios_extras ?? 0),
    carenciaAte: row.carencia_ate ?? "",
    carenciaMes: row.carencia_mes ?? "",
  };
}

async function lerPlano(tenant: string): Promise<PlanoPersistido> {
  const row = await get<PlanoDb>(
    `SELECT plano, ativado_em, origem, expira_em, usuarios_extras, carencia_ate, carencia_mes
     FROM tenant_plano WHERE tenant_id = ?`,
    [tenant],
  );
  return mapear(row);
}

async function gravarCarencia(tenant: string, ate: string, mes: string, agora: Date): Promise<void> {
  await run(
    `INSERT INTO tenant_plano (
       tenant_id, plano, ativado_em, origem, expira_em, usuarios_extras, carencia_ate, carencia_mes, updated_at
     ) VALUES (?, 'gratis', '', 'manual', '', 0, ?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       carencia_ate = excluded.carencia_ate,
       carencia_mes = excluded.carencia_mes,
       updated_at = excluded.updated_at`,
    [tenant, ate, mes, agora.toISOString()],
  );
}

export async function atendimentosDoMes(tenant: string, mes: string): Promise<number> {
  const row = await get<{ atendimentos: number }>(
    "SELECT atendimentos FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    [tenant, mes],
  );
  return Number(row?.atendimentos ?? 0);
}

export async function situacaoDoTenant(tenant: string, agora = new Date()): Promise<SituacaoPlano> {
  const plano = await lerPlano(tenant);
  const mes = mesSaoPaulo(agora);
  const atendimentos = await atendimentosDoMes(tenant, mes);
  const avaliacao = avaliarPlano({ plano, atendimentos, agora });
  if (avaliacao.carenciaNova) {
    await gravarCarencia(tenant, avaliacao.carenciaNova.carenciaAte, avaliacao.carenciaNova.carenciaMes, agora);
  }
  return avaliacao.situacao;
}

/**
 * Conta a OS no mês em que foi aberta. A mesma OS não conta de novo,
 * nem quando vai para Entregue, nem se a função roda outra vez.
 */
export async function contarAtendimentoAberto(tenant: string, orderId: number, agora = new Date()): Promise<boolean> {
  const mes = mesSaoPaulo(agora);
  const inseriu = await run(
    "INSERT OR IGNORE INTO uso_registro (tenant_id, order_id, mes, created_at) VALUES (?, ?, ?, ?)",
    [tenant, orderId, mes, agora.toISOString()],
  );
  if (!Number(inseriu.changes)) return false;
  await run(
    `INSERT INTO uso_mensal (tenant_id, mes, atendimentos) VALUES (?, ?, 1)
     ON CONFLICT(tenant_id, mes) DO UPDATE SET atendimentos = atendimentos + 1`,
    [tenant, mes],
  );
  return true;
}

export async function contarContas(tenant: string): Promise<number> {
  const row = await get<{ n: number }>(
    "SELECT COUNT(*) as n FROM tenant_contas WHERE tenant_id = ?",
    [tenant],
  );
  return Number(row?.n ?? 0);
}

async function salvarPlano(tenant: string, plano: PlanoPersistido, agora: Date): Promise<void> {
  await run(
    `INSERT INTO tenant_plano (
       tenant_id, plano, ativado_em, origem, expira_em, usuarios_extras, carencia_ate, carencia_mes, updated_at
     ) VALUES (?, ?, ?, 'manual', ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       plano = excluded.plano,
       ativado_em = excluded.ativado_em,
       origem = 'manual',
       expira_em = excluded.expira_em,
       usuarios_extras = excluded.usuarios_extras,
       carencia_ate = tenant_plano.carencia_ate,
       carencia_mes = tenant_plano.carencia_mes,
       updated_at = excluded.updated_at`,
    [
      tenant,
      plano.plano,
      plano.ativadoEm,
      plano.expiraEm,
      plano.usuariosExtras,
      plano.carenciaAte,
      plano.carenciaMes,
      agora.toISOString(),
    ],
  );
}

export async function registrarAcaoPlano(
  tenant: string,
  acao: "pago" | "gratis" | "avulso" | "usuario_extra",
  agora = new Date(),
): Promise<SituacaoPlano> {
  const atual = await lerPlano(tenant);
  const proximo: PlanoPersistido = { ...atual, origem: "manual" };
  if (acao === "pago") {
    proximo.plano = "pago";
    proximo.ativadoEm = agora.toISOString();
    proximo.expiraEm = "";
  } else if (acao === "gratis") {
    proximo.plano = "gratis";
    proximo.expiraEm = "";
  } else if (acao === "avulso") {
    proximo.plano = "pago";
    proximo.ativadoEm = agora.toISOString();
    proximo.expiraEm = new Date(agora.getTime() + PLG.diasMesAvulso * 24 * 60 * 60 * 1000).toISOString();
  } else {
    proximo.usuariosExtras = atual.usuariosExtras + 1;
  }
  await salvarPlano(tenant, proximo, agora);
  return situacaoDoTenant(tenant, agora);
}

export async function exigirRecursoPago(
  tenant: string,
  recurso: keyof SituacaoPlano["recursos"],
): Promise<{ ok: true; situacao: SituacaoPlano } | { ok: false; situacao: SituacaoPlano }> {
  const situacao = await situacaoDoTenant(tenant);
  if (!situacao.recursos[recurso]) return { ok: false, situacao };
  return { ok: true, situacao };
}

export async function resumoPorMedida(tenant: string, de: string, ate: string) {
  const estoque = await query<{ medida: string; estoque: number; alerta: number }>(
    `SELECT CASE WHEN medida = '' THEN 'Sem medida' ELSE medida END as medida,
            SUM(stock) as estoque, SUM(low_stock_alert) as alerta
     FROM parts WHERE tenant_id = ?
     GROUP BY medida
     ORDER BY medida`,
    [tenant],
  );
  const consumo = await query<{ medida: string; consumo: number }>(
    `SELECT CASE WHEN p.medida = '' THEN 'Sem medida' ELSE p.medida END as medida,
            SUM(op.quantity) as consumo
     FROM order_parts op
     JOIN parts p ON p.id = op.part_id AND p.tenant_id = op.tenant_id
     JOIN orders o ON o.id = op.order_id AND o.tenant_id = op.tenant_id
     WHERE op.tenant_id = ? AND o.status != 'cancelado'
       AND o.scheduled_date >= ? AND o.scheduled_date <= ?
     GROUP BY p.medida`,
    [tenant, de, ate],
  );
  const porMedida = new Map(consumo.map((c) => [c.medida, Number(c.consumo)]));
  return estoque.map((linha) => {
    const gasto = porMedida.get(linha.medida) ?? 0;
    const emEstoque = Number(linha.estoque);
    const comprar = Math.max(0, gasto - emEstoque, emEstoque <= Number(linha.alerta) ? Number(linha.alerta) - emEstoque : 0);
    return {
      medida: linha.medida,
      estoque: emEstoque,
      alerta: Number(linha.alerta),
      consumo: gasto,
      comprar,
    };
  });
}
