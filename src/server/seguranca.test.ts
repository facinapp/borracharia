import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { bindDatabase } from "./db.ts";
import { nextOrderIdentifier } from "./lib/identifiers.ts";
import { celulaCsv } from "./routes/plano.ts";
import { hashPin } from "./core/cripto.ts";

// Proteções antes da venda no thelinkpays: um estranho que se cadastra nunca
// alcança os dados de outra borracharia. Aqui o pedido vai SEM o token
// automático dos outros testes: cada chamada leva só o que o teste passa.

function proximoDiaUtil(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  while (d.getDay() === 0) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** N-ésimo dia aberto a partir de amanhã (0 = o primeiro). */
function diaAberto(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  for (let k = 0; ; d.setDate(d.getDate() + 1)) {
    if (d.getDay() === 0) continue;
    if (k++ === n) break;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite, db };
}

type Req = ReturnType<typeof setup>["req"];

let contas = 0;
async function criarBorracharia(req: Req, nome: string) {
  const n = ++contas;
  const email = `dono${n}@borracharia.test`;
  const r = await req("POST", "/api/auth/cadastro", {
    email, senha: "senha123", nome_borracharia: nome,
  }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function primeiros(req: Req, tenant: string) {
  const s = await req("GET", `/api/public/servicos?tenant=${tenant}`);
  const m = await req("GET", `/api/public/mecanicos?tenant=${tenant}`);
  return { servico: s.body.servicos[0].id as number, mecanico: m.body.mecanicos[0].id as number };
}

function agendar(req: Req, tenant: string, ids: { servico: number; mecanico: number }, extra: Record<string, unknown>) {
  return req("POST", `/api/public/agendamentos?tenant=${tenant}`, {
    nome: "Cliente Teste", telefone: "(81) 99999-1000", placa: "ABC1D23",
    servico_ids: [ids.servico], mecanico_id: ids.mecanico, data: proximoDiaUtil(), horario: "09:00",
    ...extra,
  });
}

/** PIN do piloto gravado direto no banco (como o suporte ou o código antigo deixaram). */
async function pinDoPiloto(sqlite: ReturnType<typeof setup>["sqlite"], pin: string) {
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('default', ?, 'segredo-piloto')").run(await hashPin(pin));
}

function contarLinhas(sqlite: ReturnType<typeof setup>["sqlite"], tabela: string): number {
  return (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${tabela}`).get() as { n: number }).n;
}

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail do dono não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", { id_token: jwtSemAssinatura({ sub: "x", email: "a@b.com" }) });
  assert.equal(semId.status, 503);

  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarBorracharia(req, "Borracharia da Vítima");
  const r = await req("POST", "/api/auth/google", {
    id_token: jwtSemAssinatura({ sub: "x", email: vitima.email, email_verified: true }),
  });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
});

test("setup: PIN de outra borracharia dá 404; borracharia cadastrada sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": "borracharia-alheia" });
  assert.equal(naoExiste.status, 404);
  const vitima = await criarBorracharia(req, "Borracharia Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 404);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN da borracharia foi criado sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com outra conta já criada, o piloto `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "123456" });
  assert.equal(piloto.status, 404);
  // Logado na própria conta, o dono cria o PIN dele (com a senha da conta).
  const proprio = await req("POST", "/api/owner/setup", { pin: "432100", senha: "senha123" }, vitima.auth);
  assert.equal(proprio.status, 200, JSON.stringify(proprio.body));
});

test("setup: piloto `default` num banco sem nenhum acesso não é do primeiro anônimo", async () => {
  const { req, sqlite } = setup();
  assert.equal(contarLinhas(sqlite, "owner_auth"), 0);
  const anonimo = await req("POST", "/api/owner/setup", { pin: "123456" });
  assert.equal(anonimo.status, 404);
  const paralelo = await Promise.all(Array.from({ length: 5 }, () => req("POST", "/api/owner/setup", { pin: "654321" })));
  assert.ok(paralelo.every((r) => r.status === 404));
  assert.equal(contarLinhas(sqlite, "owner_auth"), 0, "o setup anônimo criou o PIN do piloto");
  // Com o segredo do suporte, cria (e só uma vez).
  const suporte = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte-bem-longo" });
  const comSegredo = await suporte.req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "segredo-do-suporte-bem-longo" });
  assert.equal(comSegredo.status, 200);
  const semSegredo = await suporte.req("POST", "/api/owner/setup", { pin: "123456" });
  assert.equal(semSegredo.status, 404);
});

test("PIN: novo tem 6 a 8 dígitos e pede o PIN atual ou a senha; equipe nunca mexe; troca derruba tokens", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarBorracharia(req, "Borracharia do PIN");
  // Token sozinho (roubado, 24 h) não cria PIN que dura para sempre.
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "135790" }, loja.auth)).status, 403);
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "1357", senha: "senha123" }, loja.auth)).status, 400);
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "135790", senha: "errada99" }, loja.auth)).status, 403);
  const criou = await req("POST", "/api/owner/pin", { pin_novo: "135790", senha: "senha123" }, loja.auth);
  assert.equal(criou.status, 200, JSON.stringify(criou.body));
  assert.ok(criou.body.token);
  // O token anterior morreu com a troca do segredo.
  assert.equal((await req("GET", "/api/clients", undefined, loja.auth)).status, 401);
  const auth = { authorization: `Bearer ${criou.body.token}`, "x-facin-tenant": loja.tenant };
  assert.equal((await req("GET", "/api/clients", undefined, auth)).status, 200);
  // Trocar um PIN existente: com o PIN atual errado não; com o certo, sim.
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "24681012", pin_atual: "000000" }, auth)).status, 403);
  const trocou = await req("POST", "/api/owner/pin", { pin_novo: "24681012", pin_atual: "135790" }, auth);
  assert.equal(trocou.status, 200);
  assert.equal((await req("POST", "/api/owner/login", { pin: "135790" }, { "x-facin-tenant": loja.tenant })).status, 401);
  assert.equal((await req("POST", "/api/owner/login", { pin: "24681012" }, { "x-facin-tenant": loja.tenant })).status, 200);
  // Equipe: nem com a senha da própria conta.
  const dono = { authorization: `Bearer ${trocou.body.token}`, "x-facin-tenant": loja.tenant };
  assert.equal((await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { acao: "pago" }, { "x-facin-suporte": "segredo-do-suporte" })).status, 200);
  const novo = await req("POST", "/api/owner/usuarios", { email: "equipe-pin@b.test", senha: "senha123", nome: "Borracheiro" }, dono);
  assert.equal(novo.status, 201, JSON.stringify(novo.body));
  const entrou = await req("POST", "/api/auth/login", { email: "equipe-pin@b.test", senha: "senha123" });
  const equipe = { authorization: `Bearer ${entrou.body.token}`, "x-facin-tenant": loja.tenant };
  assert.equal((await req("POST", "/api/owner/pin", { pin_novo: "999999", senha: "senha123" }, equipe)).status, 403);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "999999", senha: "senha123" }, equipe)).status, 403);
  // PIN antigo de 4 dígitos (de antes) continua entrando.
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await hashPin("1234"), loja.tenant);
  assert.equal((await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": loja.tenant })).status, 200);
});

test("guarda: sem token é 401 mesmo sem PIN; token de outra borracharia também", async () => {
  const { req } = setup();
  assert.equal((await req("GET", "/api/owner/resumo")).status, 401);
  assert.equal((await req("GET", "/api/parts")).status, 401);
  const a = await criarBorracharia(req, "Borracharia A");
  const b = await criarBorracharia(req, "Borracharia B");
  assert.equal((await req("GET", "/api/clients", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  assert.equal((await req("GET", "/api/settings", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  const cruzado = await req("GET", "/api/clients", undefined, { authorization: b.auth.authorization, "x-facin-tenant": a.tenant });
  assert.equal(cruzado.status, 401);
  const slugAlheio = await req("POST", "/api/auth/slug", { slug: "tomada" }, { "x-facin-tenant": a.tenant });
  assert.equal(slugAlheio.status, 401);
  assert.equal((await req("GET", "/api/clients", undefined, a.auth)).status, 200);
});

test("limite: 5 PINs errados bloqueiam o 6º, até o certo; senha e cadastro também", async () => {
  const { req, sqlite } = setup();
  await pinDoPiloto(sqlite, "2468");
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "2468" }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(bloqueado.status, 429);
  assert.match(String(bloqueado.body.error), /tentativas|minuto/i);

  const loja = await criarBorracharia(req, "Borracharia Senha");
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "errada99" })).status, 401);
  }
  assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" })).status, 429);

  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `spam${i}@x.com`, senha: "senha123", nome_borracharia: `Spam ${i}` }, { "cf-connecting-ip": "203.0.113.50" });
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "spam9@x.com", senha: "senha123", nome_borracharia: "Spam 9" }, { "cf-connecting-ip": "203.0.113.50" });
  assert.equal(sexto.status, 429);
});

test("isolamento: cliente e borracheiro de outra borracharia são recusados e nomes alheios não vazam", async () => {
  const { req, sqlite } = setup();
  const a = await criarBorracharia(req, "Borracharia Isola A");
  const b = await criarBorracharia(req, "Borracharia Isola B");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);

  const clienteB = await req("POST", "/api/clients", { name: "Cliente Secreto", phone: "(81) 90000-0000" }, b.auth);
  assert.equal(clienteB.status, 201);
  const veiculo = await req("POST", "/api/vehicles", { client_id: clienteB.body.client.id, plate: "SEC1R23" }, a.auth);
  assert.equal(veiculo.status, 400, "veículo de A apontando para cliente de B foi aceito");

  const marcado = await agendar(req, a.tenant, doA, {});
  assert.equal(marcado.status, 201, JSON.stringify(marcado.body));
  const id = marcado.body.order.id as number;
  const troca = await req("PATCH", `/api/orders/${id}`, { mechanic_id: doB.mecanico }, a.auth);
  assert.equal(troca.status, 400, "OS de A com borracheiro de B foi aceita");
  const salvo = sqlite.prepare("SELECT mechanic_id FROM orders WHERE id = ?").get(id) as { mechanic_id: number };
  assert.equal(salvo.mechanic_id, doA.mecanico);

  // Uma linha antiga que aponte para o borracheiro e o cliente de B não mostra os nomes deles no painel de A.
  sqlite.prepare("UPDATE mechanics SET name = 'Borracheiro Secreto' WHERE id = ?").run(doB.mecanico);
  sqlite.prepare("UPDATE orders SET mechanic_id = ?, client_id = ? WHERE id = ?").run(doB.mecanico, clienteB.body.client.id, id);
  const lista = await req("GET", "/api/orders", undefined, a.auth);
  assert.equal(lista.status, 200);
  const detalhe = await req("GET", `/api/orders/${id}`, undefined, a.auth);
  const texto = JSON.stringify(lista.body) + JSON.stringify(detalhe.body);
  assert.ok(!texto.includes("Borracheiro Secreto"), "nome do borracheiro de outra borracharia vazou");
  assert.ok(!texto.includes("Cliente Secreto"), "nome do cliente de outra borracharia vazou");
});

test("público: horário ocupado (409) não mostra o nome de quem já marcou", async () => {
  const { req } = setup();
  const loja = await criarBorracharia(req, "Borracharia Privada");
  const ids = await primeiros(req, loja.tenant);
  const primeiro = await agendar(req, loja.tenant, ids, { nome: "Maria Sigilo", telefone: "(81) 98888-7777", placa: "MAR1A23" });
  assert.equal(primeiro.status, 201);
  const conflito = await agendar(req, loja.tenant, ids, { nome: "Outro Cliente", telefone: "(81) 97777-6666", placa: "OUT2B34" });
  assert.equal(conflito.status, 409);
  assert.ok(!JSON.stringify(conflito.body).includes("Maria"), "o 409 público mostrou o nome de outro cliente");
});

test("pix: borracharia cadastrada nunca usa o Pix do Worker; usa o dela", async () => {
  const { req } = setup({ FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000", FACIN_PIX_NOME: "FACIN", FACIN_PIX_CIDADE: "RECIFE" });
  const loja = await criarBorracharia(req, "Borracharia Pix");
  assert.equal((await req("PUT", "/api/settings", { sinal_tipo: "fixo", sinal_valor: 10 }, loja.auth)).status, 200);
  const ids = await primeiros(req, loja.tenant);
  const semPix = await agendar(req, loja.tenant, ids, { horario: "08:00", telefone: "(81) 97777-0001", placa: "PIX1A11" });
  assert.equal(semPix.status, 201, JSON.stringify(semPix.body));
  assert.equal(semPix.body.pix, null, "não pode cair no Pix do Worker");
  assert.equal(semPix.body.sinal_status, "isento");
  const vitrine = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(vitrine.body.pix.configurado, false);

  assert.equal((await req("PUT", "/api/settings", { pix_chave: "chave errada" }, loja.auth)).status, 400);
  const salvo = await req("PUT", "/api/settings", { pix_chave: "dono@borrachariapix.com", pix_nome: "Borracharia Pix", pix_cidade: "RECIFE" }, loja.auth);
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body));
  const comPix = await agendar(req, loja.tenant, ids, { horario: "10:00", telefone: "(81) 97777-0002", placa: "PIX2B22" });
  assert.equal(comPix.status, 201);
  assert.ok(String(comPix.body.pix).includes("dono@borrachariapix.com"));
  assert.ok(!String(comPix.body.pix).includes("123e4567"));

  // O piloto `default` segue com o Pix do Worker.
  const piloto = await req("GET", "/api/public/loja");
  assert.equal(piloto.body.pix.configurado, true);
});

test("pix e nome: FACIN_SHOP_NAME não troca o nome de uma borracharia cadastrada", async () => {
  const { req } = setup({ FACIN_SHOP_NAME: "Borracharia Piloto" });
  const loja = await criarBorracharia(req, "Pneus do Bairro");
  const vitrine = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(vitrine.body.nome, "Pneus do Bairro");
});

test("identificador: OS de duas borracharias ao mesmo tempo não repetem o OS-N", async () => {
  const { req, db } = setup();
  const a = await criarBorracharia(req, "Borracharia Um");
  const b = await criarBorracharia(req, "Borracharia Dois");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  const pedidos = [a, b, a, b].map((loja, i) => agendar(req, loja.tenant, loja === a ? doA : doB, {
    telefone: `(81) 96666-000${i}`, placa: `IDN${i}A1${i}`, horario: i < 2 ? "08:00" : "10:00",
  }));
  const respostas = await Promise.all(pedidos);
  for (const r of respostas) assert.equal(r.status, 201, JSON.stringify(r.body));
  const ids = respostas.map((r) => r.body.order.identifier as string);
  assert.equal(new Set(ids).size, ids.length, `identificadores repetidos: ${ids.join(", ")}`);

  // Corrida dentro de uma borracharia: pedidos simultâneos nunca pegam o mesmo número.
  bindDatabase(db);
  const juntos = await Promise.all(Array.from({ length: 6 }, () => nextOrderIdentifier(a.tenant)));
  assert.equal(new Set(juntos).size, juntos.length, `corrida repetiu: ${juntos.join(", ")}`);
});

test("plano: o dono não marca o pago; só o suporte com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarBorracharia(req, "Borracharia Plano");
  for (const acao of ["pago", "avulso", "usuario_extra"]) {
    const dono = await req("POST", "/api/owner/plano", { acao }, loja.auth);
    assert.equal(dono.status, 403, acao);
  }
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.pagoAtivo, false);
  const semSegredo = await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { acao: "pago" }, { "x-facin-suporte": "chute" });
  assert.equal(semSegredo.status, 401);
  const suporte = await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { acao: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(suporte.status, 200);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.pagoAtivo, true);

  const desligado = setup();
  const semToken = await desligado.req("POST", "/api/suporte/plano", { acao: "pago" }, { "x-facin-suporte": "" });
  assert.equal(semToken.status, 503);
});

test("endereço: troca uma vez só, leva plano e uso junto, e não troca no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarBorracharia(req, "Borracharia Endereço");
  await req("GET", "/api/owner/plano", undefined, loja.auth);
  const ids = await primeiros(req, loja.tenant);
  const r = await agendar(req, loja.tenant, ids, {});
  assert.equal(r.status, 201);
  // Linha solta de plano no endereço novo (as rotas públicas antigas criavam
  // numa visita com ?tenant=): é a única coisa que a troca pode apagar.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id) VALUES ('endereco-novo')").run();
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  for (const tabela of ["tenant_plano", "uso_mensal", "uso_registro", "orders", "owner_auth", "tenant_contas", "mechanics"]) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(loja.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
  }
  const uso = sqlite.prepare("SELECT atendimentos FROM uso_mensal WHERE tenant_id = 'endereco-novo'").get() as { atendimentos: number };
  assert.equal(uso.atendimentos, 1);
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  assert.equal((await req("GET", "/api/orders", undefined, novoAuth)).status, 200);
  const segunda = await req("POST", "/api/auth/slug", { slug: "outro-endereco" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarBorracharia(req, "Borracharia Paga");
  await req("POST", `/api/suporte/plano?tenant=${paga.tenant}`, { acao: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  const noPago = await req("POST", "/api/auth/slug", { slug: "pago-novo" }, paga.auth);
  assert.equal(noPago.status, 403);
});

// ---- Rodada 2 (revisão independente) ----

/** Loja antiga, de antes do cadastro: owner_auth e clientes, sem linha em `tenants`. */
function lojaOrfa(sqlite: ReturnType<typeof setup>["sqlite"], slug: string) {
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)").run(slug, `segredo-${slug}`);
  sqlite.prepare("INSERT INTO clients (tenant_id, name, phone) VALUES (?, 'Cliente Secreto', '81900000000')").run(slug);
  sqlite.prepare("INSERT INTO configuracoes (tenant_id, nome) VALUES (?, 'Loja Antiga')").run(slug);
}

function contar(sqlite: ReturnType<typeof setup>["sqlite"], tabela: string, slug: string): number {
  return (sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(slug) as { n: number }).n;
}

test("endereço: troca para o endereço de uma loja antiga sem linha em tenants dá 409 e não apaga nada", async () => {
  const { req, sqlite } = setup();
  lojaOrfa(sqlite, "pneus-antigos");
  const nova = await criarBorracharia(req, "Borracharia Nova Orfa");
  const troca = await req("POST", "/api/auth/slug", { slug: "pneus-antigos" }, nova.auth);
  assert.equal(troca.status, 409, JSON.stringify(troca.body));
  assert.equal(troca.body.token, undefined);
  assert.equal(contar(sqlite, "owner_auth", "pneus-antigos"), 1, "owner_auth da loja antiga foi apagado");
  assert.equal(contar(sqlite, "clients", "pneus-antigos"), 1, "clientes da loja antiga foram apagados ou movidos");
  assert.equal(contar(sqlite, "configuracoes", "pneus-antigos"), 1, "configurações da loja antiga foram apagadas");
  const segredo = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'pneus-antigos'").get() as { jwt_secret: string };
  assert.equal(segredo.jwt_secret, "segredo-pneus-antigos");
  // Só a linha solta de plano não ocupa o endereço.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id) VALUES ('so-plano-solto')").run();
  const solto = await req("POST", "/api/auth/slug", { slug: "so-plano-solto" }, nova.auth);
  assert.equal(solto.status, 200, JSON.stringify(solto.body));
});

test("cadastro: nome de uma loja antiga sem linha em tenants não entra nela nem recebe o segredo dela", async () => {
  const { req, sqlite } = setup();
  lojaOrfa(sqlite, "pneus-do-ze");
  const r = await req("POST", "/api/auth/cadastro", { email: "intruso@x.com", senha: "senha123", nome_borracharia: "Pneus do Zé" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.notEqual(r.body.tenant, "pneus-do-ze", "o cadastro tomou o endereço da loja antiga");
  const cruzado = await req("GET", "/api/clients", undefined, { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": "pneus-do-ze" });
  assert.equal(cruzado.status, 401);
  const seus = await req("GET", "/api/clients", undefined, { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": r.body.tenant });
  assert.ok(!JSON.stringify(seus.body).includes("Cliente Secreto"));
  const segredo = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'pneus-do-ze'").get() as { jwt_secret: string };
  assert.equal(segredo.jwt_secret, "segredo-pneus-do-ze");
});

test("endereço: o antigo fica reservado depois da troca (cadastro e outra troca não pegam)", async () => {
  const { req } = setup();
  const loja = await criarBorracharia(req, "Pneus Silva");
  assert.equal(loja.tenant, "pneus-silva");
  const troca = await req("POST", "/api/auth/slug", { slug: "silva-novo" }, loja.auth);
  assert.equal(troca.status, 200);
  const outra = await criarBorracharia(req, "Pneus Silva");
  assert.notEqual(outra.tenant, "pneus-silva", "o cadastro pegou o endereço antigo de outra loja");
  const outraTroca = await criarBorracharia(req, "Outra Qualquer");
  assert.equal((await req("POST", "/api/auth/slug", { slug: "pneus-silva" }, outraTroca.auth)).status, 409);
});

test("limite: 30 PINs errados em paralelo deixam passar no máximo 5", async () => {
  const { req, sqlite } = setup();
  await pinDoPiloto(sqlite, "2468");
  const respostas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": `203.0.113.${100 + i}` })));
  const passaram = respostas.filter((r) => r.status !== 429).length;
  assert.ok(passaram <= 5, `${passaram} tentativas passaram do limite`);
});

test("google: e-mail com conta de senha não entra pelo Google nem é ligado (409)", async (t) => {
  const original = globalThis.fetch;
  let email = "";
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email, sub: "google-sub-vitima", name: "Vítima",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  // Alguém cadastrou o e-mail da vítima com senha (o cadastro não confirma e-mail).
  const plantada = await criarBorracharia(req, "Loja Plantada");
  email = plantada.email;
  const r = await req("POST", "/api/auth/google", { id_token: "token-valido" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  const conta = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = ?").get(email) as { google_sub: string };
  assert.equal(conta.google_sub, "", "o Google foi ligado à conta com senha");
  // E-mail novo: cria a borracharia; a segunda entrada acha pelo sub.
  email = "nova.google@x.com";
  const nova = await req("POST", "/api/auth/google", { id_token: "token-valido" });
  assert.equal(nova.status, 201, JSON.stringify(nova.body));
  const deNovo = await req("POST", "/api/auth/google", { id_token: "token-valido" });
  assert.equal(deNovo.status, 200);
  assert.equal(deNovo.body.tenant, nova.body.tenant);
});

test("público: borracharia que não existe dá 404 sem criar linhas; agendar tem limite por IP", async () => {
  const { req, sqlite } = setup();
  for (const rota of ["/api/public/loja", "/api/public/servicos", "/api/public/mecanicos"]) {
    assert.equal((await req("GET", `${rota}?tenant=nao-existe`)).status, 404, rota);
  }
  assert.equal((await req("POST", "/api/public/agendamentos?tenant=nao-existe", { nome: "X" })).status, 404);
  assert.equal(contar(sqlite, "tenant_plano", "nao-existe"), 0);

  const loja = await criarBorracharia(req, "Borracharia Spam");
  const ids = await primeiros(req, loja.tenant);
  const ip = { "cf-connecting-ip": "203.0.113.77" };
  // 30 pedidos válidos por hora do mesmo IP passam (LIMITE_PUBLICO); o 31º é 429.
  const pedidos = [];
  for (let i = 0; i < 31; i++) {
    pedidos.push(await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
      nome: "Spam", telefone: `(81) 95555-00${String(i).padStart(2, "0")}`, placa: `SPM${i % 10}A${Math.floor(i / 10)}${i % 10}`,
      servico_ids: [ids.servico], data: diaAberto(Math.floor(i / 8)), horario: `${String(8 + (i % 8)).padStart(2, "0")}:00`,
    }, ip));
  }
  assert.equal(pedidos[30].status, 429, JSON.stringify(pedidos.map((p) => p.status)));
  assert.ok(pedidos.slice(0, 30).every((p) => p.status === 201), JSON.stringify(pedidos.map((p) => p.status)));
  // Outro IP segue agendando (sem teto global que trave a loja).
  const outro = await agendar(req, loja.tenant, ids, { horario: "16:00", telefone: "(81) 94444-0000", placa: "OUT9Z99" });
  assert.notEqual(outro.status, 429);

  // servico_ids inválido é 400, não 500.
  for (const servico_ids of [[{ id: 1 }], Array.from({ length: 500 }, (_, i) => i + 1), ["1"]]) {
    const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
      nome: "Cliente", telefone: "(81) 93333-0000", placa: "VAL1D00", servico_ids, data: proximoDiaUtil(), horario: "09:00",
    });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  }
  const disp = await req("GET", `/api/public/disponibilidade?tenant=${loja.tenant}&data=${proximoDiaUtil()}&servico_ids=${Array.from({ length: 500 }, (_, i) => i + 1).join(",")}`);
  assert.equal(disp.status, 400);
});

test("csv: célula que começa com = + - @ não vira fórmula na planilha", () => {
  assert.equal(celulaCsv('=HYPERLINK("http://x")'), `'=HYPERLINK("http://x")`);
  for (const v of ["+1", "-2+3", "@SOMA(A1)", "\tx", "\rx"]) assert.ok(celulaCsv(v).startsWith("'"), v);
  assert.equal(celulaCsv("João"), "João");
  assert.equal(celulaCsv(-10), "-10");
});

test("equipe: acesso extra não é dono (sem Ajustes, Pix, endereço, plano, acessos), e o dono remove", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarBorracharia(req, "Borracharia Equipe");
  await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { acao: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  const novo = await req("POST", "/api/owner/usuarios", { email: "borracheiro@x.com", senha: "senha456", nome: "Borracheiro" }, loja.auth);
  assert.equal(novo.status, 201, JSON.stringify(novo.body));
  const login = await req("POST", "/api/auth/login", { email: "borracheiro@x.com", senha: "senha456" });
  assert.equal(login.status, 200);
  assert.equal(login.body.papel, "equipe");
  const equipe = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": loja.tenant };
  assert.equal((await req("GET", "/api/orders", undefined, equipe)).status, 200);
  assert.equal((await req("GET", "/api/clients", undefined, equipe)).status, 200);
  assert.equal((await req("PUT", "/api/settings", { pix_chave: "ladrao@x.com" }, equipe)).status, 403);
  assert.equal((await req("POST", "/api/auth/slug", { slug: "endereco-da-equipe" }, equipe)).status, 403);
  assert.equal((await req("GET", "/api/owner/usuarios", undefined, equipe)).status, 403);
  assert.equal((await req("POST", "/api/owner/usuarios", { email: "mais@x.com", senha: "senha789", nome: "Mais" }, equipe)).status, 403);
  assert.equal((await req("GET", "/api/owner/caixa", undefined, equipe)).status, 403);
  assert.equal((await req("POST", "/api/plano/upgrade", {}, equipe)).status, 403);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "1357" }, equipe)).status, 403);

  const lista = await req("GET", "/api/owner/usuarios", undefined, loja.auth);
  const dela = (lista.body.contas as Array<{ id: number; papel: string }>).find((c) => c.papel === "equipe")!;
  const doDono = (lista.body.contas as Array<{ id: number; papel: string }>).find((c) => c.papel === "dono")!;
  assert.equal((await req("DELETE", `/api/owner/usuarios/${doDono.id}`, undefined, loja.auth)).status, 404, "a conta do dono não sai por aqui");
  const removido = await req("DELETE", `/api/owner/usuarios/${dela.id}`, undefined, loja.auth);
  assert.equal(removido.status, 200);
  assert.equal((await req("GET", "/api/orders", undefined, equipe)).status, 401, "o token de quem saiu continua valendo");
  const donoNovo = { authorization: `Bearer ${removido.body.token}`, "x-facin-tenant": loja.tenant };
  assert.equal((await req("GET", "/api/settings", undefined, donoNovo)).status, 200);
});

test("sem a migração: falha alto (sem login sem limite, sem ajustes trocados pelo padrão)", async () => {
  const { req, sqlite } = setup();
  const loja = await criarBorracharia(req, "Borracharia Sem Migracao");
  assert.equal((await req("PUT", "/api/settings", { whatsapp: "81988887777" }, loja.auth)).status, 200);
  sqlite.exec("ALTER TABLE configuracoes DROP COLUMN pix_chave; DROP TABLE tentativas_login;");
  const vitrine = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.notEqual(vitrine.status, 200, "devolveu os ajustes padrão no lugar dos da loja");
  const login = await req("POST", "/api/auth/login", { email: loja.email, senha: "errada99" });
  assert.notEqual(login.status, 401, "conferiu a senha sem o limite de tentativas");
  assert.notEqual((await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" })).status, 200);
});

// ── Rodada 3 da revisão ────────────────────────────────────────────────

test("google: id plantado na conta de outra pessoa não entra (e-mail do Google diferente → 409)", async (t) => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: "atacante@gmail.com", sub: "sub-do-atacante", name: "Atacante",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarBorracharia(req, "Borracharia Plantada");
  // O código antigo gravava o sub de um token sem assinatura em qualquer conta.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-atacante' WHERE email = ?").run(vitima.email);
  const r = await req("POST", "/api/auth/google", { id_token: "token-verdadeiro-do-atacante" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  // Com o e-mail certo (maiúsculas não importam), entra.
  sqlite.prepare("UPDATE tenant_contas SET email = 'ATACANTE@gmail.com' WHERE email = ?").run(vitima.email);
  const proprio = await req("POST", "/api/auth/google", { id_token: "token-verdadeiro-do-atacante" });
  assert.equal(proprio.status, 200, JSON.stringify(proprio.body));
});

test("público: erro de formulário e horário ocupado não contam no limite; dois pedidos no mesmo horário viram uma OS", async () => {
  const { req, sqlite } = setup();
  const loja = await criarBorracharia(req, "Borracharia Balcão");
  const ids = await primeiros(req, loja.tenant);
  const ip = { "cf-connecting-ip": "203.0.113.200" };
  for (let i = 0; i < 40; i++) {
    const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, { nome: "X", telefone: "1", placa: "?" }, ip);
    assert.equal(r.status, 400);
  }
  const valido = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Cliente Real", telefone: "(81) 98888-0001", placa: "REA1L00", servico_ids: [ids.servico],
    mecanico_id: ids.mecanico, data: diaAberto(0), horario: "10:00",
  }, ip);
  assert.equal(valido.status, 201, "erros de formulário bloquearam o balcão");
  assert.equal(valido.body.order.client_id, undefined);
  assert.equal(valido.body.order.vehicle_id, undefined);

  // Mesmo borracheiro, mesmo horário, ao mesmo tempo: só um ganha.
  const mesmos = await Promise.all(Array.from({ length: 4 }, (_, i) =>
    req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
      nome: `Corrida ${i}`, telefone: `(81) 97777-000${i}`, placa: `COR${i}A0${i}`, servico_ids: [ids.servico],
      mecanico_id: ids.mecanico, data: diaAberto(1), horario: "09:00",
    }, { "cf-connecting-ip": `203.0.113.${210 + i}` })));
  assert.equal(mesmos.filter((r) => r.status === 201).length, 1, JSON.stringify(mesmos.map((r) => r.status)));
  assert.ok(mesmos.every((r) => r.status === 201 || r.status === 409));
  const os = sqlite.prepare("SELECT COUNT(*) AS n FROM orders WHERE tenant_id = ? AND scheduled_date = ? AND mechanic_id = ?")
    .get(loja.tenant, diaAberto(1), ids.mecanico) as { n: number };
  assert.equal(os.n, 1);
  const soltos = sqlite.prepare("SELECT COUNT(*) AS n FROM clients WHERE tenant_id = ? AND name LIKE 'Corrida%'").get(loja.tenant) as { n: number };
  assert.equal(soltos.n, 1, "o pedido que perdeu deixou cliente solto");
});

test("equipe: resumo sem caixa; acessos em paralelo não passam do limite; 409 de e-mail tem limite", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarBorracharia(req, "Borracharia Limite");
  await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { acao: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  const varios = await Promise.all(Array.from({ length: 6 }, (_, i) =>
    req("POST", "/api/owner/usuarios", { email: `equipe${i}@limite.test`, senha: "senha123", nome: `Equipe ${i}` }, loja.auth)));
  assert.equal(varios.filter((r) => r.status === 201).length, 1, JSON.stringify(varios.map((r) => r.status)));
  assert.equal(contar(sqlite, "tenant_contas", loja.tenant), 2);

  const quem = varios.findIndex((r) => r.status === 201);
  const login = await req("POST", "/api/auth/login", { email: `equipe${quem}@limite.test`, senha: "senha123" });
  const equipe = { authorization: `Bearer ${login.body.token}`, "x-facin-tenant": loja.tenant };
  const resumo = await req("GET", "/api/owner/resumo", undefined, equipe);
  assert.equal(resumo.status, 200);
  assert.equal(resumo.body.caixa, undefined);
  assert.equal(resumo.body.total_dia, undefined);
  const doDono = await req("GET", "/api/owner/resumo", undefined, loja.auth);
  assert.ok(doDono.body.caixa !== undefined && doDono.body.total_dia !== undefined);

  const outra = await criarBorracharia(req, "Borracharia Curiosa");
  const respostas = [];
  for (let i = 0; i < 6; i++) {
    respostas.push((await req("POST", "/api/owner/usuarios", { email: loja.email, senha: "senha123", nome: "Sonda" }, outra.auth)).status);
  }
  assert.equal(respostas[5], 429, JSON.stringify(respostas));
});

test("painel: editar serviço e borracheiro salva (antes 500 por updated_at)", async () => {
  const { req } = setup();
  const loja = await criarBorracharia(req, "Borracharia Edita");
  const ids = await primeiros(req, loja.tenant);
  const s = await req("PATCH", `/api/services/${ids.servico}`, { price: 55 }, loja.auth);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const m = await req("PATCH", `/api/mechanics/${ids.mecanico}`, { name: "Zé Pneu" }, loja.auth);
  assert.equal(m.status, 200, JSON.stringify(m.body));
});

test("endereço: plano pago solto não é apagado por cadastro nem troca; login por PIN de loja inventada não cria linha", async () => {
  const { req, sqlite } = setup();
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('pneus-pagos', 'pago')").run();
  const r = await req("POST", "/api/auth/cadastro", { email: "novo@pagos.test", senha: "senha123", nome_borracharia: "Pneus Pagos" });
  assert.equal(r.status, 201);
  assert.notEqual(r.body.tenant, "pneus-pagos");
  const auth = { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": r.body.tenant };
  assert.equal((await req("POST", "/api/auth/slug", { slug: "pneus-pagos" }, auth)).status, 409);
  assert.equal(contar(sqlite, "tenant_plano", "pneus-pagos"), 1);

  const antes = contarLinhas(sqlite, "tentativas_login");
  for (let i = 0; i < 5; i++) {
    await req("POST", "/api/owner/login", { pin: "123456" }, { "x-facin-tenant": `inventada-${i}` });
  }
  assert.equal(contarLinhas(sqlite, "tentativas_login"), antes);
});

test("suporte: cria ou troca o PIN de uma loja sem acesso, só com o segredo, e derruba os tokens", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarBorracharia(req, "Borracharia Trancada");
  const suporte = { "x-facin-suporte": "segredo-do-suporte" };
  assert.equal((await req("POST", `/api/suporte/acesso?tenant=${loja.tenant}`, { pin: "123456" }, { "x-facin-suporte": "chute" })).status, 401);
  assert.equal((await req("POST", "/api/suporte/acesso?tenant=nao-existe", { pin: "123456" }, suporte)).status, 404);
  assert.equal((await req("POST", `/api/suporte/acesso?tenant=${loja.tenant}`, { pin: "1234" }, suporte)).status, 400);
  assert.equal((await req("POST", `/api/suporte/acesso?tenant=${loja.tenant}`, { pin: "123456" }, suporte)).status, 200);
  assert.equal((await req("GET", "/api/clients", undefined, loja.auth)).status, 401);
  assert.equal((await req("POST", "/api/owner/login", { pin: "123456" }, { "x-facin-tenant": loja.tenant })).status, 200);
  // Loja antiga com dados e sem owner_auth (migração criou a linha em tenants).
  sqlite.prepare("INSERT INTO tenants (tenant_id, nome) VALUES ('loja-velha', '')").run();
  assert.equal((await req("POST", "/api/suporte/acesso?tenant=loja-velha", { pin: "654321" }, suporte)).status, 200);
  assert.equal((await req("POST", "/api/owner/login", { pin: "654321" }, { "x-facin-tenant": "loja-velha" })).status, 200);
  const desligado = setup();
  assert.equal((await desligado.req("POST", "/api/suporte/acesso?tenant=default", { pin: "123456" }, { "x-facin-suporte": "" })).status, 404);
});
