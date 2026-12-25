/**
 * Auth de tenants — cadastro, login e Google.
 *
 *   - POST /api/auth/cadastro: conta da borracharia (e-mail + senha), tenant
 *     com slug único e seed próprio. Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant.
 *   - POST /api/auth/google: id_token do Google conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado).
 *     Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/slug: troca o endereço uma vez só, antes do plano
 *     pago, movendo TODAS as tabelas do tenant.
 *
 * Limites (core/limite.ts, contados ANTES de conferir, então uma rajada em
 * paralelo não passa): login com 5 tentativas por e-mail ou 20 por IP em
 * 15 min bloqueia, e cada bloqueio seguido dobra; cadastro (e-mail ou
 * Google) no máximo 5 por IP por hora. Não existe mais entrada pelo
 * Cloudflare Access.
 *
 * Endereço (slug) em uso: tem linha em QUALQUER tabela do tenant, não só
 * em `tenants` (lojas antigas, do setup de PIN ou do modo piloto, têm dados
 * e `owner_auth` sem linha em `tenants`), ou é o endereço antigo de uma loja
 * que já trocou. Endereço em uso nunca é apagado nem reaproveitado: o
 * cadastro pula para o próximo nome livre e a troca responde 409.
 */
import { Hono } from "hono";
import { get, run, emLote } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug } from "../lib/tenancy.ts";
import { hashPin, verifyPin, hashLegado, generateJwtSecret } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { requireOwner, emitirToken, type Papel } from "../lib/auth.ts";
import { situacaoDoTenant } from "../lib/plg.ts";
import { sincronizarPlano, thelinkpaysLigado } from "../lib/thelinkpays.ts";
import { seedTenant } from "../seed.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Todas as tabelas com `tenant_id` (menos `tenants`), na ordem da troca de endereço. */
const TABELAS_DO_TENANT = [
  "tenant_contas", "owner_auth", "configuracoes", "clients", "vehicles", "mechanics", "folgas_mechanic",
  "services", "parts", "orders", "order_services", "order_parts", "lembretes_fila",
  "mensagens_agendadas", "mensagem_envios", "tenant_plano", "uso_mensal", "uso_registro",
];

/**
 * Linhas que as rotas públicas antigas criavam sozinhas para qualquer
 * `?tenant=` (o plano lido numa visita à agenda). São as ÚNICAS que podem ser
 * apagadas para liberar um endereço, e só quando nenhuma outra tabela tem
 * nada dele.
 */
const TABELAS_SOLTAS = ["tenant_plano", "uso_mensal", "uso_registro"];

type EstadoEndereco = "livre" | "solto" | "em_uso";

/** O endereço está livre, só com linhas soltas de plano, ou em uso por alguém? */
async function estadoDoEndereco(slug: string): Promise<EstadoEndereco> {
  if (!isValidTenantSlug(slug)) return "em_uso";
  const dono = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenants WHERE tenant_id = ? OR slug_antigo = ? LIMIT 1", [slug, slug],
  );
  if (dono) return "em_uso";
  // Plano pago registrado para um endereço (à mão, pelo suporte, ou pelo
  // thelinkpays antes da loja existir): nunca é apagado por um cadastro.
  if (await get("SELECT 1 AS x FROM tenant_plano WHERE tenant_id = ? AND plano = 'pago' LIMIT 1", [slug])) return "em_uso";
  for (const tabela of TABELAS_DO_TENANT) {
    if (TABELAS_SOLTAS.includes(tabela)) continue;
    if (await get(`SELECT 1 AS x FROM ${tabela} WHERE tenant_id = ? LIMIT 1`, [slug])) return "em_uso";
  }
  for (const tabela of TABELAS_SOLTAS) {
    if (await get(`SELECT 1 AS x FROM ${tabela} WHERE tenant_id = ? LIMIT 1`, [slug])) return "solto";
  }
  return "livre";
}

function apagarSoltas(slug: string): Array<{ sql: string; params: unknown[] }> {
  return TABELAS_SOLTAS.map((tabela) => ({ sql: `DELETE FROM ${tabela} WHERE tenant_id = ?`, params: [slug] }));
}

async function issueToken(tenant: string, papel: Papel = "dono"): Promise<string> {
  const token = await emitirToken(tenant, papel);
  if (!token) throw new Error(`owner_auth sem segredo para ${tenant}`);
  return token;
}

/**
 * Cria a borracharia num endereço livre derivado do nome ("-2", "-3"...).
 * O endereço de uma loja que já existe (com ou sem linha em `tenants`) é
 * pulado, nunca tomado: a loja nova nasce com segredo próprio em `owner_auth`.
 */
async function criarBorracharia(
  email: string, nomeLoja: string, senhaHash: string, googleSub: string,
): Promise<string | null> {
  let slug = slugifyTenant(nomeLoja) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `borracharia-${Date.now().toString(36)}`;
  for (let n = 1; n <= 50; n++) {
    const candidato = n === 1 ? slug : `${slug}-${n}`;
    const estado = await estadoDoEndereco(candidato);
    if (estado === "em_uso") continue;
    try {
      // Tudo ou nada: dois cadastros com o mesmo nome ao mesmo tempo nunca
      // dividem o endereço (a chave primária de `tenants`/`owner_auth` barra o segundo).
      await emLote([
        ...(estado === "solto" ? apagarSoltas(candidato) : []),
        { sql: "INSERT INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", params: [candidato, nomeLoja] },
        { sql: "INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)", params: [candidato, generateJwtSecret()] },
        {
          sql: "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub, papel) VALUES (?, ?, ?, ?, ?, 'dono')",
          params: [candidato, email, nomeLoja, senhaHash, googleSub],
        },
      ]);
    } catch (err) {
      if (/UNIQUE|PRIMARY KEY|constraint/i.test(String((err as Error)?.message ?? err))) {
        if (await get("SELECT 1 AS x FROM tenant_contas WHERE email = ?", [email])) return null;
        continue;
      }
      throw err;
    }
    await seedTenant(candidato);
    return candidato;
  }
  return null;
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  // Conta antes de tudo (também o 409 de e-mail repetido, que não pode
  // servir para listar e-mails sem limite).
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_borracharia?: string; nome_estudio?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nomeLoja = String(body?.nome_borracharia ?? body?.nome_estudio ?? body?.nome ?? "").trim();
  if (!EMAIL_RE.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  if (nomeLoja.length < 2) return c.json({ error: "Informe o nome da borracharia." }, 400);
  const dupe = await get<{ email: string }>("SELECT email FROM tenant_contas WHERE email = ?", [email]);
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  const tenant = await criarBorracharia(email, nomeLoja, await hashPin(senha), "");
  if (!tenant) return c.json({ error: "Este e-mail já tem conta." }, 409);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  const chaveConta = `senha:${email}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string; senha_hash: string; papel: string }>(
    "SELECT tenant_id, senha_hash, papel FROM tenant_contas WHERE email = ?", [email],
  );
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  }
  const papel: Papel = conta.papel === "equipe" ? "equipe" : "dono";
  const token = await issueToken(conta.tenant_id, papel);
  return c.json({ ok: true, token, tenant: conta.tenant_id, papel });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_borracharia?: string } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  // Liga só pelo `google_sub`. Um e-mail já cadastrado com senha NÃO entra
  // nem é ligado pelo Google: o cadastro não confirma e-mail, então quem
  // cadastrou o e-mail de outra pessoa com senha não pode receber a conta
  // Google dela (nem ela cair na loja dele).
  const porSub = await get<{ tenant_id: string; papel: string; email: string }>(
    "SELECT tenant_id, papel, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> ''", [claims.sub],
  );
  if (porSub) {
    // O código antigo gravava o `google_sub` de um token sem assinatura em
    // qualquer conta: quem plantou o próprio id na conta de outra pessoa
    // entraria nela com a conta Google verdadeira dele. Só entra se o e-mail
    // confirmado pelo Google é o e-mail da conta.
    if (String(porSub.email ?? "").trim().toLowerCase() !== String(claims.email ?? "").trim().toLowerCase()) {
      return c.json({ error: "Esta conta Google não confere com o e-mail da conta. Entre com e-mail e senha ou fale com o suporte." }, 409);
    }
    const papel: Papel = porSub.papel === "equipe" ? "equipe" : "dono";
    return c.json({ ok: true, token: await issueToken(porSub.tenant_id, papel), tenant: porSub.tenant_id, papel });
  }
  const porEmail = await get<{ tenant_id: string; senha_hash: string; google_sub: string | null; papel: string }>(
    "SELECT tenant_id, senha_hash, google_sub, papel FROM tenant_contas WHERE email = ?", [claims.email],
  );
  if (porEmail) {
    // Conta antiga sem senha e sem Google (criada pelo Cloudflare Access, que
    // já conferia o e-mail): liga agora. Com senha ou com outro Google, não.
    if (porEmail.senha_hash || (porEmail.google_sub ?? "") !== "") {
      return c.json({ error: "Este e-mail já tem conta com senha. Entre com e-mail e senha." }, 409);
    }
    const ligou = await run(
      "UPDATE tenant_contas SET google_sub = ? WHERE email = ? AND senha_hash = '' AND COALESCE(google_sub, '') = ''",
      [claims.sub, claims.email],
    );
    if (!ligou.changes) return c.json({ error: "Este e-mail já tem conta com senha. Entre com e-mail e senha." }, 409);
    const papel: Papel = porEmail.papel === "equipe" ? "equipe" : "dono";
    return c.json({ ok: true, token: await issueToken(porEmail.tenant_id, papel), tenant: porEmail.tenant_id, papel });
  }
  // Primeira entrada pelo Google cria a borracharia: conta como cadastro.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nomeLoja = String(body?.nome_borracharia ?? claims.nome ?? "").trim() || "Minha borracharia";
  const tenant = await criarBorracharia(claims.email, nomeLoja, "", claims.sub);
  if (!tenant) return c.json({ error: "Este e-mail já tem conta com senha. Entre com e-mail e senha." }, 409);
  return c.json({ ok: true, token: await issueToken(tenant), tenant, created: true }, 201);
});

/**
 * Troca o endereço (slug) da borracharia. Uma vez só, e antes do plano
 * pago: depois disso o endereço já está em cartão, anúncio e na conta do
 * thelinkpays (que é o tenant_id), e quem troca é o suporte. Move TODAS as
 * tabelas do tenant, inclusive plano e uso do mês, numa transação só. O
 * endereço antigo fica guardado em `tenants.slug_antigo` e nunca volta a
 * ficar livre (quem tem o link ou o QR antigo não cai na loja de outro).
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const tenant = tenantId(c);
  const quem = await requireOwner(c as never);
  if (!quem) return c.json({ error: "Login necessário." }, 401);
  if (quem.papel !== "dono") return c.json({ error: "Só o dono da borracharia pode fazer isso." }, 403);
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) return c.json({ error: "Slug inválido. Use letras minúsculas, números e hífen." }, 400);
  if (slug === tenant) return c.json({ error: "Este já é o endereço da borracharia." }, 400);
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  );
  if (!atual || atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  // Quem acabou de pagar e ainda não voltou ao painel: o plano local pode
  // estar atrasado em relação ao thelinkpays.
  if (thelinkpaysLigado()) {
    try { await sincronizarPlano(tenant, true); } catch { /* sem resposta: segue com o local */ }
  }
  if ((await situacaoDoTenant(tenant)).pagoAtivo) {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  const estado = await estadoDoEndereco(slug);
  if (estado === "em_uso") return c.json({ error: "Este endereço já está em uso." }, 409);
  await emLote([
    // Só as linhas soltas de plano (de uma visita antiga à agenda com
    // ?tenant=): nada mais existe para este endereço, conferido acima.
    ...(estado === "solto" ? apagarSoltas(slug) : []),
    {
      sql: "UPDATE tenants SET tenant_id = ?, slug_antigo = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ?",
      params: [slug, tenant, tenant],
    },
    ...TABELAS_DO_TENANT.map((tabela) => ({ sql: `UPDATE ${tabela} SET tenant_id = ? WHERE tenant_id = ?`, params: [slug, tenant] })),
  ]);
  const token = await issueToken(slug);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ tenant, shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});

authRoutes.get("/api/public/auth-config", async (c) => {
  const google = Boolean(c.env?.GOOGLE_CLIENT_ID);
  return c.json({ google, email: true });
});