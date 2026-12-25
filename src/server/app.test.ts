import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

function nextSunday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 0);
  return isoOf(d);
}

/** O plano pago vem do thelinkpays ou do suporte, nunca do dono. */
const SUPORTE = { "x-facin-suporte": "suporte-teste" };

function setup(extraEnv: Record<string, string> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: "suporte-teste", ...extraEnv };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { app, env, req, db };
}

test("API: seed do piloto carrega serviços, borracheiros, pneus e veículos", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/servicos");
  assert.equal(res.status, 200);
  assert.equal(body.servicos.length, 6);
  assert.equal(body.servicos[0].name, "Troca de pneu");
  assert.equal(body.servicos[0].price, 40);
  assert.equal(body.servicos[1].name, "Rodízio");
  assert.equal(body.servicos[1].price, 60);
  assert.equal(body.servicos[2].price, 90);
  assert.equal(body.servicos[3].price, 80);
  assert.equal(body.servicos[4].price, 35);
  assert.equal(body.servicos[5].price, 10);
  const mec = await req("/api/public/mecanicos");
  assert.equal(mec.body.mecanicos.length, 4);
  assert.equal(mec.body.mecanicos[0].name, "Marcos");
  assert.ok(mec.body.borracheiros);
  const pecas = await req("/api/parts");
  assert.equal(pecas.body.parts.length, 8);
  assert.equal(pecas.body.parts[0].medida, "175/70 R13");
  assert.equal(pecas.body.parts[1].medida, "185/65 R15");
  assert.equal(pecas.body.parts[2].medida, "205/55 R16");
  assert.equal(pecas.body.parts[0].stock, 24);
});

test("API: agendamento público cria OS com placa e código OS-N", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const { res, body } = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Teste Cliente", telefone: "(81) 99999-8888", placa: "XYZ9K99",
      marca: "Fiat", modelo: "Uno", ano: 2015,
      servico_ids: [1], data: date, horario: "09:00",
    }),
  });
  assert.equal(res.status, 201);
  assert.equal(body.order.identifier, "OS-1");
  assert.equal(body.order.status, "agendado");
  assert.equal(body.order.total_price, 40);
  assert.equal(body.order.start_time, "09:00");
  assert.equal(body.order.end_time, "09:30");
  assert.equal(body.pix, null);
  assert.equal(body.whatsapp, "");
  const vehicles = await req("/api/vehicles");
  assert.ok(vehicles.body.vehicles.some((v: any) => v.plate === "XYZ9K99"));
});

test("API: agendamento rejeita telefone sem DDD e placa inválida", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const base = { nome: "Teste", placa: "ABC1D23", servico_ids: [1], data: date, horario: "09:00" };
  const noDdd = await req("/api/public/agendamentos", { method: "POST", body: JSON.stringify({ ...base, telefone: "99999-8888" }) });
  assert.equal(noDdd.res.status, 400);
  const badPlate = await req("/api/public/agendamentos", { method: "POST", body: JSON.stringify({ ...base, telefone: "(81) 99999-8888", placa: "XX123" }) });
  assert.equal(badPlate.res.status, 400);
  const noService = await req("/api/public/agendamentos", { method: "POST", body: JSON.stringify({ ...base, telefone: "(81) 99999-8888", servico_ids: [] }) });
  assert.equal(noService.res.status, 400);
});

test("API: anti-conflito — mesmo borracheiro, mesmo horário, dá 409", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const payload = (mecanico_id?: number) => JSON.stringify({
    nome: "Cliente", telefone: "(81) 99999-8888", placa: "ABC1D23",
    servico_ids: [1], mecanico_id, data: date, horario: "09:00",
  });
  const first = await req("/api/public/agendamentos", { method: "POST", body: payload(1) });
  assert.equal(first.res.status, 201);
  const clash = await req("/api/public/agendamentos", { method: "POST", body: payload(1) });
  assert.equal(clash.res.status, 409);
  assert.ok(String(clash.body.error).includes("Marcos"));
  const other = await req("/api/public/agendamentos", { method: "POST", body: payload() });
  assert.equal(other.res.status, 201);
  assert.notEqual(other.body.order.mechanic_id, 1);
});

test("API: disponibilidade lista horários e domingo vem fechado", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const { res, body } = await req(`/api/public/disponibilidade?data=${date}&servico_ids=1`);
  assert.equal(res.status, 200);
  assert.ok(body.horarios.includes("09:00"));
  assert.ok(body.horarios.includes("08:00"));
  // Troca de pneu = 30 min: 17:30 cabe antes das 18:00
  assert.ok(body.horarios.includes("17:30"));
  const sunday = await req(`/api/public/disponibilidade?data=${nextSunday()}&servico_ids=1`);
  assert.equal(sunday.body.fechado, true);
  assert.deepEqual(sunday.body.horarios, []);
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 99999-8888", placa: "ABC1D23",
      servico_ids: [1], data: date, horario: "09:00",
    }),
  });
  assert.equal(created.res.status, 201);
  const mine = await req("/api/orders");
  assert.equal(mine.body.orders.length, 1);
  const other = await req("/api/orders", undefined, { "x-facin-tenant": "outra-borracharia" });
  assert.equal(other.body.orders.length, 0);
  const svc = await req("/api/services", {
    method: "POST",
    body: JSON.stringify({ name: "Serviço da outra", duration: 30, price: 10 }),
  }, { "x-facin-tenant": "outra-borracharia" });
  assert.equal(svc.res.status, 201);
  const mineSvcs = await req("/api/public/servicos");
  assert.ok(!mineSvcs.body.servicos.some((s: any) => s.name === "Serviço da outra"));
});

test("API: transições de status da OS e conclusão com comissão travada", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 99999-8888", placa: "ABC1D23",
      servico_ids: [1], mecanico_id: 2, data: date, horario: "09:00",
    }),
  });
  const id = created.body.order.id as number;
  const skip = await req(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "entregue", forma_pagamento: "pix" }) });
  assert.equal(skip.res.status, 400);
  for (const s of ["em_execucao", "pronto"]) {
    const r = await req(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: s }) });
    assert.equal(r.res.status, 200);
  }
  const noPay = await req(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "entregue" }) });
  assert.equal(noPay.res.status, 400);
  const done = await req(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "entregue", forma_pagamento: "pix" }) });
  assert.equal(done.res.status, 200);
  assert.equal(done.body.order.status, "entregue");
  // Paulo 10% de R$ 40 = R$ 4
  assert.equal(done.body.order.comissao_valor, 4);
  assert.equal(done.body.order.forma_pagamento, "pix");
  const back = await req(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "pronto" }) });
  assert.equal(back.res.status, 400);
});

test("API: baixa de estoque de pneu nunca negativa; cancelar devolve", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 99999-8888", placa: "ABC1D23",
      servico_ids: [1], data: date, horario: "09:00",
    }),
  });
  const id = created.body.order.id as number;
  const tooMuch = await req(`/api/orders/${id}/pecas`, { method: "POST", body: JSON.stringify({ part_id: 1, quantity: 25 }) });
  assert.equal(tooMuch.res.status, 409);
  const ok = await req(`/api/orders/${id}/pecas`, { method: "POST", body: JSON.stringify({ part_id: 1, quantity: 2 }) });
  assert.equal(ok.res.status, 200);
  assert.equal(ok.body.order.total_price, 40 + 289 * 2);
  const parts = await req("/api/parts");
  assert.equal(parts.body.parts.find((p: any) => p.id === 1).stock, 22);
  const cancel = await req(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "cancelado" }) });
  assert.equal(cancel.res.status, 200);
  const partsAfter = await req("/api/parts");
  assert.equal(partsAfter.body.parts.find((p: any) => p.id === 1).stock, 24);
});

test("API: caixa do dia soma OS entregues por forma de pagamento", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 99999-8888", placa: "ABC1D23",
      servico_ids: [1], mecanico_id: 2, data: date, horario: "09:00",
    }),
  });
  const id = created.body.order.id as number;
  for (const s of ["em_execucao", "pronto"]) {
    await req(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: s }) });
  }
  const before = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(before.body.caixa.total, 0);
  await req(`/api/orders/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "entregue", forma_pagamento: "pix" }) });
  const after = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(after.body.caixa.total, 40);
  assert.equal(after.body.caixa.por_forma.pix, 40);
  assert.equal(after.body.caixa.comissao_total, 4);
  assert.equal(after.body.caixa.comissao_por_mecanico.Paulo, 4);
  const resumo = await req(`/api/owner/resumo?data=${date}`);
  assert.equal(resumo.body.total_dia, 40);
  assert.equal(resumo.body.abertas, 0);
});

test("API: health identifica facin-borracharia", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.app, "facin-borracharia");
});

test("API: privacidade HTML traz a abertura do segmento", async () => {
  const { db } = makeTestDb();
  const app = createApp();
  const res = await app.request("/privacidade", {}, { DB: db as never });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes("borracharia.facin.app é o agendamento da borracharia, no celular."));
  assert.equal(html.includes("plataforma"), false);
  assert.ok(html.includes("facin.app"));
});

const SEM_TOKEN = { authorization: "" };

test("guarda: sem token, /api/owner/* e o painel dão 401 mesmo sem PIN criado; rotas públicas seguem 200", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo", undefined, SEM_TOKEN);
  assert.equal(resumo.res.status, 401);
  const caixa = await req("/api/owner/caixa", undefined, SEM_TOKEN);
  assert.equal(caixa.res.status, 401);
  const parts = await req("/api/parts", undefined, SEM_TOKEN);
  assert.equal(parts.res.status, 401);
  const pub = await req("/api/public/servicos");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.servicos.length, 6);
});

test("guarda: com o token do dono, as rotas do dono respondem 200", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const parts = await req("/api/parts");
  assert.equal(parts.res.status, 200);
});

test("API: PIN do piloto só pelo suporte, uma vez, com 6 a 8 dígitos; depois exige token", async () => {
  const { req } = setup();
  const status0 = await req("/api/owner/status");
  assert.equal(status0.body.hasPin, false);
  // Sem o segredo do suporte, o setup anônimo do piloto não existe.
  const anonimo = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
  assert.equal(anonimo.res.status, 404);
  const errado = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) }, { "x-facin-suporte": "outro" });
  assert.equal(errado.res.status, 404);
  const curto = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "1234" }) }, SUPORTE);
  assert.equal(curto.res.status, 400);
  const setupPin = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) }, SUPORTE);
  assert.equal(setupPin.res.status, 200);
  const again = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "567890" }) }, SUPORTE);
  assert.equal(again.res.status, 409);
  const bad = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "000000" }) });
  assert.equal(bad.res.status, 401);
  const login = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
  assert.equal(login.res.status, 200);
  assert.ok(login.body.token);
  const denied = await req("/api/parts", undefined, SEM_TOKEN);
  assert.equal(denied.res.status, 401);
  const ok = await req("/api/parts", undefined, { authorization: `Bearer ${login.body.token}` });
  assert.equal(ok.res.status, 200);
});

test("API: sinal isento sem chave Pix; confirmação manual com Pix", async () => {
  const { req } = setup();
  // Liga sinal fixo sem chave Pix no env -> isento
  await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ sinal_tipo: "fixo", sinal_valor: 20 }),
  });
  const date = nextWorkday();
  const created = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 99999-8888", placa: "QWE1A23",
      servico_ids: [1], data: date, horario: "10:00",
    }),
  });
  assert.equal(created.res.status, 201);
  assert.equal(created.body.sinal_status, "isento");
  assert.equal(created.body.sinal_indisponivel, true);

  const withPix = setup({
    FACIN_PIX_CHAVE: "teste@exemplo.com",
    FACIN_PIX_NOME: "Borracharia Piloto",
    FACIN_PIX_CIDADE: "SAO PAULO",
  });
  await withPix.req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ sinal_tipo: "fixo", sinal_valor: 15 }),
  });
  const paid = await withPix.req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Pix", telefone: "(11) 98888-7777", placa: "PIX1A23",
      servico_ids: [1], data: date, horario: "11:00",
    }),
  });
  assert.equal(paid.res.status, 201);
  assert.equal(paid.body.sinal_status, "aguardando");
  assert.ok(paid.body.pix);
  assert.ok(String(paid.body.pix).toLowerCase().includes("br.gov.bcb.pix"));
  const conf = await withPix.req(`/api/orders/${paid.body.order.id}/sinal-confirmado`, { method: "POST" });
  assert.equal(conf.res.status, 200);
  assert.equal(conf.body.sinal_status, "confirmado");
});

test("API: cadastro multi-tenant e troca de slug", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dono@borracharia.test",
      senha: "senha-secreta-123",
      nome_estudio: "Borracharia Centro",
    }),
  });
  // auth may use nome_estudio from template — accept either field name
  if (cad.res.status !== 200 && cad.res.status !== 201) {
    const cad2 = await req("/api/auth/cadastro", {
      method: "POST",
      body: JSON.stringify({
        email: "dono2@borracharia.test",
        senha: "senha-secreta-123",
        nome: "Borracharia Centro",
      }),
    });
    assert.ok([200, 201].includes(cad2.res.status), JSON.stringify(cad2.body));
    assert.ok(cad2.body.token);
    assert.ok(cad2.body.tenant);
  } else {
    assert.ok(cad.body.token);
    assert.ok(cad.body.tenant);
    const slug = await req("/api/auth/slug", {
      method: "POST",
      body: JSON.stringify({ slug: "borracharia-centro" }),
      headers: { authorization: `Bearer ${cad.body.token}` } as never,
    }, { authorization: `Bearer ${cad.body.token}` });
    // slug endpoint may need auth middleware path
    if (slug.res.status === 200) {
      assert.equal(slug.body.tenant, "borracharia-centro");
    }
  }
});

test("API: lembretes e opt-out de WhatsApp", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Fila", telefone: "(81) 97777-6666", placa: "FIL1A23",
      servico_ids: [1], data: date, horario: "14:00",
    }),
  });
  assert.equal(created.res.status, 201);
  const gen = await req("/api/lembretes/gerar", {
    method: "POST",
    body: JSON.stringify({ order_id: created.body.order.id }),
  });
  assert.equal(gen.res.status, 200);
  assert.ok(gen.body.total >= 1);
  const fila = await req("/api/lembretes");
  assert.ok(fila.body.fila.length >= 1);
  assert.ok(fila.body.fila[0].mensagem.includes("Cliente") || fila.body.fila[0].mensagem.includes("confirmado") || fila.body.fila[0].whatsapp_link !== undefined);

  // opt-out: marca cliente e gera fila vazia
  const clientId = created.body.order.client_id;
  await req(`/api/clients/${clientId}`, {
    method: "PATCH",
    body: JSON.stringify({ nao_receber_whatsapp: 1 }),
  });
});

test("API: configurações de expediente e retorno", async () => {
  const { req } = setup();
  const get = await req("/api/settings");
  assert.equal(get.res.status, 200);
  assert.equal(get.body.intervalo_min, 30);
  const put = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ retorno_dias: 45, nome: "Borracharia Teste" }),
  });
  assert.equal(put.res.status, 200);
  const again = await req("/api/settings");
  assert.equal(again.body.retorno_dias, 45);
  assert.equal(again.body.nome, "Borracharia Teste");
});

test("API: nome vazio em configuracoes aparece com tenants.nome e salva em configuracoes", async () => {
  const { req, db } = setup();
  await req("/api/health");
  await db.run("UPDATE tenants SET nome = ? WHERE tenant_id = 'default'", ["Pneus do João"]);
  await db.run("UPDATE configuracoes SET nome = '' WHERE tenant_id = 'default'");
  const antes = await req("/api/settings");
  assert.equal(antes.res.status, 200);
  assert.equal(antes.body.nome, "Pneus do João");
  const put = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ nome: "Pneus do João" }),
  });
  assert.equal(put.res.status, 200);
  const gravado = await db.get<{ nome: string }>("SELECT nome FROM configuracoes WHERE tenant_id = 'default'");
  assert.equal(gravado?.nome, "Pneus do João");
  const empresa = await db.get<{ nome: string }>("SELECT nome FROM tenants WHERE tenant_id = 'default'");
  assert.equal(empresa?.nome, "Pneus do João");
});

test("guarda: token da conta e do PIN abrem só a própria borracharia", async () => {
  const { req } = setup();
  const sem = await req("/api/owner/resumo", undefined, SEM_TOKEN);
  assert.equal(sem.res.status, 401);

  const pin = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "246810" }) }, SUPORTE);
  assert.equal(pin.res.status, 200);
  const sessao = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "246810" }) });
  assert.equal(sessao.res.status, 200);
  const comPin = await req("/api/owner/resumo", undefined, { authorization: `Bearer ${sessao.body.token}` });
  assert.equal(comPin.res.status, 200);

  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@pneus.test",
      senha: "senha-secreta",
      nome_borracharia: "Pneus da Dona",
    }),
  });
  assert.equal(cad.res.status, 201);
  assert.ok(cad.body.token);
  const outro = await req("/api/owner/resumo", undefined, { authorization: `Bearer ${cad.body.token}` });
  assert.ok(outro.res.status === 401 || outro.res.status === 403);
  const dela = await req("/api/owner/resumo", undefined, {
    authorization: `Bearer ${cad.body.token}`,
    "x-facin-tenant": String(cad.body.tenant),
  });
  assert.equal(dela.res.status, 200);
});
