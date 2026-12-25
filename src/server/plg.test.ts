import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";
import type { Database } from "./db.ts";
import { contarAtendimentoAberto } from "./lib/plg.ts";
import { PLG_MIGRATION_SQL } from "./lib/plg.ts";
import { avaliarPlano, mesSaoPaulo, planoVazio, TEXTO_AGENDA_PAUSADA, TEXTO_BLOQUEIO } from "./lib/plg-regras.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

/** O plano pago vem do thelinkpays ou do suporte, nunca do dono. */
const SUPORTE = { "x-facin-suporte": "suporte-teste" };

function setup() {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: "suporte-teste" };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req, db, sqlite };
}

function payload(placa: string, horario: string) {
  return JSON.stringify({
    nome: "Cliente PLG",
    telefone: "(81) 99999-8888",
    placa,
    servico_ids: [1],
    data: nextWorkday(),
    horario,
  });
}

test("PLG: mês de São Paulo vira à meia-noite local, não em UTC", () => {
  assert.equal(mesSaoPaulo(new Date("2026-03-01T02:30:00.000Z")), "2026-02");
  assert.equal(mesSaoPaulo(new Date("2026-03-01T03:30:00.000Z")), "2026-03");
});

test("PLG: migração versionada é o SQL aplicado no Worker", () => {
  const arquivo = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "migrations/001-plg.sql"), "utf8");
  assert.equal(arquivo.trim(), PLG_MIGRATION_SQL.trim());
  assert.match(arquivo, /tenant_plano/);
  assert.match(arquivo, /uso_mensal/);
  assert.match(arquivo, /uso_registro/);
});

test("PLG: 24 avisa, 30 abre carência sem bloquear, carência vencida bloqueia só abertura nova", () => {
  const base = planoVazio();
  const aviso = avaliarPlano({ plano: base, atendimentos: 24, agora: new Date("2026-12-10T15:00:00.000Z") });
  assert.equal(aviso.situacao.aviso, true);
  assert.equal(aviso.situacao.bloqueiaNovaAbertura, false);
  assert.equal(aviso.carenciaNova, null);

  const noTeto = avaliarPlano({ plano: base, atendimentos: 30, agora: new Date("2026-12-10T15:00:00.000Z") });
  assert.equal(noTeto.situacao.emCarencia, true);
  assert.equal(noTeto.situacao.bloqueiaNovaAbertura, false);
  assert.ok(noTeto.carenciaNova);

  const comCarencia = {
    ...base,
    carenciaMes: "2026-12",
    carenciaAte: "2026-12-10T12:00:00.000Z",
  };
  const depois = avaliarPlano({ plano: comCarencia, atendimentos: 30, agora: new Date("2026-12-14T15:00:00.000Z") });
  assert.equal(depois.situacao.bloqueiaNovaAbertura, true);
  assert.equal(depois.situacao.emCarencia, false);

  const pago = avaliarPlano({
    plano: { ...base, plano: "pago", ativadoEm: "2026-12-01T00:00:00.000Z" },
    atendimentos: 400,
    agora: new Date("2026-12-14T15:00:00.000Z"),
  });
  assert.equal(pago.situacao.bloqueiaNovaAbertura, false);
  assert.equal(pago.situacao.teto, null);
  assert.equal(pago.situacao.marcaFacin, false);
});

test("PLG: contador sobe na abertura, uma vez por OS, e o mês seguinte começa em zero", async () => {
  const { req, db } = setup();
  const aberta = await req("/api/public/agendamentos", { method: "POST", body: payload("ABC1D23", "09:00") });
  assert.equal(aberta.res.status, 201);
  const id = aberta.body.order.id as number;
  const antes = await req("/api/owner/plano");
  assert.equal(antes.body.atendimentos, 1);

  const deNovo = await contarAtendimentoAberto("default", id, new Date());
  assert.equal(deNovo, false);
  const repetido = await req("/api/owner/plano");
  assert.equal(repetido.body.atendimentos, 1);

  for (const status of ["em_execucao", "pronto"]) {
    const passo = await req(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) });
    assert.equal(passo.res.status, 200);
  }
  const entregue = await req(`/api/orders/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "entregue", forma_pagamento: "pix" }),
  });
  assert.equal(entregue.res.status, 200);
  const depois = await req("/api/owner/plano");
  assert.equal(depois.body.atendimentos, 1);

  await contarAtendimentoAberto("default", 900, new Date("2026-11-15T15:00:00.000Z"));
  const novembro = await db.get<{ atendimentos: number }>(
    "SELECT atendimentos FROM uso_mensal WHERE tenant_id = 'default' AND mes = '2026-11'",
  );
  assert.equal(novembro?.atendimentos, 1);
  const dezembro = await req("/api/owner/plano");
  assert.equal(dezembro.body.mes.endsWith("-12") || dezembro.body.mes.endsWith("-11") || dezembro.body.mes.endsWith("-01"), true);
  assert.notEqual(dezembro.body.atendimentos, novembro?.atendimentos + dezembro.body.atendimentos);
  assert.equal(dezembro.body.atendimentos, 1);
});

test("PLG: teto abre carência; o fim bloqueia o painel e a página pública, não o caixa nem a entrega", async () => {
  const { req, db } = setup();
  const primeira = await req("/api/public/agendamentos", { method: "POST", body: payload("ABC1D23", "09:00") });
  assert.equal(primeira.res.status, 201);
  assert.equal(primeira.body.order.client_id, undefined, "a resposta pública não diz se o telefone já é cliente");
  const lista = (await req("/api/orders")).body.orders as Array<{ id: number; identifier: string }>;
  const id = lista.find((o) => o.identifier === primeira.body.order.identifier)!.id;
  const mes = (await req("/api/owner/plano")).body.mes as string;
  await db.run("UPDATE uso_mensal SET atendimentos = 30 WHERE tenant_id = 'default' AND mes = ?", [mes]);

  const naCarencia = await req("/api/owner/plano");
  assert.equal(naCarencia.body.emCarencia, true);
  assert.equal(naCarencia.body.bloqueiaNovaAbertura, false);
  assert.ok(naCarencia.body.carenciaAte);

  const aindaAbre = await req("/api/orders", { method: "POST", body: payload("DEF2E45", "10:00") });
  assert.equal(aindaAbre.res.status, 201);

  await db.run("UPDATE tenant_plano SET carencia_ate = '2000-01-01T00:00:00.000Z' WHERE tenant_id = 'default'");
  const travou = await req("/api/orders", { method: "POST", body: payload("GHI3F67", "11:00") });
  assert.equal(travou.res.status, 403);
  assert.equal(travou.body.error, TEXTO_BLOQUEIO);

  for (const status of ["em_execucao", "pronto"]) {
    assert.equal((await req(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) })).res.status, 200);
  }
  const entrega = await req(`/api/orders/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "entregue", forma_pagamento: "dinheiro" }),
  });
  assert.equal(entrega.res.status, 200);
  assert.equal((await req("/api/orders")).res.status, 200);
  assert.equal((await req("/api/owner/caixa")).res.status, 200);
  const usoAntesDaPublica = (await req("/api/owner/plano")).body.atendimentos as number;

  // A agenda pública também para no teto (antes: 201, e um anônimo gastava a cota).
  const publica = await req("/api/public/agendamentos", { method: "POST", body: payload("JKL4G89", "12:00") });
  assert.equal(publica.res.status, 403);
  assert.equal(publica.body.error, TEXTO_AGENDA_PAUSADA);
  const usoDepois = (await req("/api/owner/plano")).body.atendimentos as number;
  assert.equal(usoDepois, usoAntesDaPublica);

  const pago = await req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ acao: "pago" }) }, SUPORTE);
  assert.equal(pago.res.status, 200);
  assert.equal(pago.body.pagoAtivo, true);
  assert.equal(pago.body.origem, "manual");
  const livre = await req("/api/orders", { method: "POST", body: payload("MNO5H12", "13:00") });
  assert.equal(livre.res.status, 201);
  assert.equal(livre.body.order.status, "agendado");
  const publicaPaga = await req("/api/public/agendamentos", { method: "POST", body: payload("PQR6J34", "14:00") });
  assert.equal(publicaPaga.res.status, 201);
});

test("PLG: tenant A não vê nem altera o uso do tenant B, e a marca some no pago", async () => {
  const { req, sqlite } = setup();
  // A outra borracharia existe (sem linha em `tenants`, a agenda pública dela dá 404).
  sqlite.prepare("INSERT INTO tenants (tenant_id, nome) VALUES ('outra-borracharia', 'Outra')").run();
  await req("/api/public/agendamentos", { method: "POST", body: payload("ABC1D23", "09:00") });
  const meu = await req("/api/owner/plano");
  assert.equal(meu.body.atendimentos, 1);
  assert.equal(meu.body.marcaFacin, true);

  const outro = await req("/api/owner/plano", undefined, { "x-facin-tenant": "outra-borracharia" });
  assert.equal(outro.body.atendimentos, 0);
  const lojaOutra = await req("/api/public/loja", undefined, { "x-facin-tenant": "outra-borracharia" });
  assert.equal(lojaOutra.body.marca_facin, true);
  assert.equal((await req("/api/owner/plano")).body.atendimentos, 1);

  await req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ acao: "pago" }) }, SUPORTE);
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.marca_facin, false);
  const confirmacao = await req("/api/public/agendamentos", { method: "POST", body: payload("DEF2E45", "10:00") });
  assert.equal(confirmacao.body.marca_facin, false);
  assert.equal((await req("/api/owner/relatorios")).res.status, 200);
  const relOutro = await req("/api/owner/relatorios", undefined, { "x-facin-tenant": "outra-borracharia" });
  assert.equal(relOutro.res.status, 403);
});

test("PLG: exec multilinha do D1 não derruba health, rota pública nem rota do dono", async () => {
  const { db, sqlite } = makeTestDb();
  sqlite.exec("DROP TABLE IF EXISTS uso_registro; DROP TABLE IF EXISTS uso_mensal; DROP TABLE IF EXISTS tenant_plano;");
  let execMultilinha = 0;
  const restrito: Database = {
    all: (sql, params) => db.all(sql, params),
    get: (sql, params) => db.get(sql, params),
    run: (sql, params) => db.run(sql, params),
    batch: (stmts) => db.batch(stmts),
    async exec(sql: string) {
      if (sql.includes("\n")) {
        execMultilinha += 1;
        throw new Error("D1 exec não executa script multilinha");
      }
      await db.exec(sql);
    },
  };
  const app = createApp();
  const env = { DB: restrito as never };
  const pedir = (path: string) => app.request(path, { headers: { "content-type": "application/json" } }, env);

  const health = await pedir("/api/health");
  const publica = await pedir("/api/public/servicos");
  const dono = await pedir("/api/owner/plano");
  assert.equal(health.status, 200);
  assert.equal(publica.status, 200);
  assert.equal(dono.status, 401);
  assert.notEqual(health.status, 500);
  assert.notEqual(publica.status, 500);
  assert.notEqual(dono.status, 500);
  assert.equal(execMultilinha, 0);

  const tabela = sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tenant_plano'",
  ).get() as { name: string } | undefined;
  assert.equal(tabela?.name, "tenant_plano");
  const uso = sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'uso_mensal'",
  ).get() as { name: string } | undefined;
  assert.equal(uso?.name, "uso_mensal");
});

test("PLG: grátis tem 1 acesso, pago inclui 2, extra é registro manual", async () => {
  const { req } = setup();
  const primeiro = await req("/api/owner/usuarios", {
    method: "POST",
    body: JSON.stringify({ email: "dona@pneus.test", senha: "senha-secreta", nome: "Dona" }),
  });
  assert.equal(primeiro.res.status, 201);
  const segundo = await req("/api/owner/usuarios", {
    method: "POST",
    body: JSON.stringify({ email: "paulo@pneus.test", senha: "senha-secreta", nome: "Paulo" }),
  });
  assert.equal(segundo.res.status, 403);

  await req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ acao: "pago" }) }, SUPORTE);
  const noPago = await req("/api/owner/usuarios", {
    method: "POST",
    body: JSON.stringify({ email: "paulo@pneus.test", senha: "senha-secreta", nome: "Paulo" }),
  });
  assert.equal(noPago.res.status, 201);
  const terceiro = await req("/api/owner/usuarios", {
    method: "POST",
    body: JSON.stringify({ email: "ana@pneus.test", senha: "senha-secreta", nome: "Ana" }),
  });
  assert.equal(terceiro.res.status, 403);

  const extra = await req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ acao: "usuario_extra" }) }, SUPORTE);
  assert.equal(extra.body.usuariosExtras, 1);
  assert.equal(extra.body.limiteUsuarios, 3);
  const agoraCabe = await req("/api/owner/usuarios", {
    method: "POST",
    body: JSON.stringify({ email: "ana@pneus.test", senha: "senha-secreta", nome: "Ana" }),
  });
  assert.equal(agoraCabe.res.status, 201);
});
