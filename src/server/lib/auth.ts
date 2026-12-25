/**
 * Auth do dono — token por tenant, segredo guardado no D1 (`owner_auth`).
 *
 * Cada tenant tem uma linha em `owner_auth` com o segredo que assina o token
 * dele e, quando o dono usa PIN, o hash do PIN (PBKDF2, core/cripto.ts).
 * Contas de e-mail/senha ou Google têm a linha com `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio tenant, as rotas do
 * dono respondem 401, mesmo que a borracharia ainda não tenha PIN. Também não
 * existe mais Cloudflare Access nem PIN/segredo global por variável de
 * ambiente (FACIN_OWNER_PIN/FACIN_JWT_SECRET): um PIN do Worker valeria para
 * todas as borracharias, e o Access aceitava o tenant de qualquer header.
 *
 * O token só vale se foi assinado com o `jwt_secret` deste tenant e traz
 * este tenant no claim.
 */
import { get, query, run } from "../db.ts";
import {
  signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, isValidPinNovo, generateJwtSecret,
} from "../core/cripto.ts";
import { tenantId, DEFAULT_TENANT } from "./tenancy.ts";

/** `dono`: quem abriu a borracharia (conta principal ou PIN). `equipe`:
 * acesso extra aberto pelo dono (o borracheiro), sem Ajustes, Pix, endereço,
 * plano, caixa nem acessos. */
export type Papel = "dono" | "equipe";

export interface OwnerClaims {
  tenant: string;
  papel: Papel;
  iss?: string;
}

export { isValidPin, isValidPinNovo };

const TEXTO_PIN_NOVO = "PIN inválido. Use de 6 a 8 dígitos.";

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/** O tenant já tem PIN? Uma linha de owner_auth com pin_hash vazio (conta
 * de e-mail/Google) NÃO conta como PIN. */
export async function ownerHasPin(_c: unknown, tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

/** Comparação em tempo constante (segredo do suporte). */
export function segredoConfere(esperado: string, recebido: string): boolean {
  const a = new TextEncoder().encode(esperado);
  const b = new TextEncoder().encode(recebido);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/**
 * O pedido traz o segredo do suporte (`x-facin-suporte` igual a
 * FACIN_SUPORTE_TOKEN)? Sem o segredo configurado no Worker, nunca.
 */
export function pedidoDoSuporte(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): boolean {
  const segredo = c.env?.FACIN_SUPORTE_TOKEN;
  if (typeof segredo !== "string" || !segredo) return false;
  return segredoConfere(segredo, c.req?.header?.("x-facin-suporte") ?? "");
}

/**
 * Primeiro PIN do tenant piloto (`default`), e só pelo suporte (header
 * `x-facin-suporte` com FACIN_SUPORTE_TOKEN). Antes, numa instalação sem
 * nenhuma linha em `owner_auth`, o primeiro anônimo criava o PIN do piloto
 * e lia os clientes dele. Borracharias de verdade nascem no cadastro já com
 * a linha criada, então nunca passam por aqui.
 */
export function podeCriarPrimeiroPin(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
  tenant: string,
): boolean {
  return tenant === DEFAULT_TENANT && pedidoDoSuporte(c);
}

/**
 * Cria o PIN do dono do piloto. `status` 404 quando o tenant não pode criar
 * PIN por aqui (sem o segredo do suporte, ou outro tenant), 409 quando já
 * existe acesso, 400 quando o PIN é inválido. Nunca sobrescreve uma linha
 * existente de `owner_auth`.
 */
export async function setupOwnerPin(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  if (!podeCriarPrimeiroPin(c, tenant)) {
    return { ok: false, status: 404, error: "Borracharia não encontrada. Para criar a sua, faça o cadastro com e-mail e senha." };
  }
  if (await getOwnerAuth(tenant)) return { ok: false, status: 409, error: "O acesso desta borracharia já está criado — entre com o PIN ou com a conta." };
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: TEXTO_PIN_NOVO };
  const res = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)",
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  if (!res.changes) return { ok: false, status: 409, error: "O acesso desta borracharia já está criado — entre com o PIN ou com a conta." };
  return { ok: true };
}

/**
 * O suporte cria ou troca o PIN de uma borracharia (o piloto, ou uma loja
 * antiga que ficou sem entrar). Troca também o `jwt_secret`: todo token
 * emitido antes para ela deixa de valer.
 */
export async function definirAcessoPeloSuporte(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400; error?: string }> {
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: TEXTO_PIN_NOVO };
  await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, jwt_secret = excluded.jwt_secret, updated_at = datetime('now')`,
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). Hash antigo é refeito em PBKDF2. */
export async function loginOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para esta borracharia." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(pin), tenant])
      .catch(() => undefined);
  }
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

/**
 * O token da equipe é assinado com um segredo derivado do `jwt_secret` do
 * tenant, então nunca passa como token de dono, e trocar o `jwt_secret`
 * derruba os dois. O papel vem da assinatura, não de um campo que o
 * portador possa editar (o token do núcleo só tem `tenant` e `exp`).
 */
function segredoDoPapel(jwtSecret: string, papel: Papel): string {
  return papel === "dono" ? jwtSecret : `${jwtSecret}:equipe`;
}

/** Token de 24 h para o papel pedido, com o segredo atual do tenant. */
export async function emitirToken(tenant: string, papel: Papel): Promise<string | null> {
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  return await signOwnerToken(segredoDoPapel(row.jwt_secret, papel), tenant, 24 * 60 * 60);
}

/** Troca o segredo do tenant: todo token antigo (dono e equipe) para de valer. */
export async function trocarSegredo(tenant: string): Promise<void> {
  await run(
    "UPDATE owner_auth SET jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ?",
    [generateJwtSecret(), tenant],
  );
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Só o Bearer assinado com o segredo do tenant do pedido passa.
 */
export async function verifyOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (await verifyOwnerToken(token, row.jwt_secret, tenant)) return { tenant, papel: "dono", iss: "facin" };
  if (await verifyOwnerToken(token, segredoDoPapel(row.jwt_secret, "equipe"), tenant)) {
    return { tenant, papel: "equipe", iss: "facin" };
  }
  return null;
}

/**
 * Rotas que a equipe não alcança (403): endereço, Ajustes (Pix, horários,
 * folgas), acessos, plano/assinatura, caixa e relatórios. O resto do painel
 * (agenda, OS, clientes, veículos, peças, lembretes) é o trabalho do dia.
 */
export function rotaSoDoDono(method: string, path: string): boolean {
  if (path === "/api/auth/slug") return true;
  if (path === "/api/settings" || path.startsWith("/api/settings/")) return method !== "GET";
  if (path.startsWith("/api/owner/usuarios")) return true;
  if (path.startsWith("/api/owner/caixa") || path.startsWith("/api/owner/relatorios")) return true;
  if (path.startsWith("/api/owner/plano")) return method !== "GET";
  if (path.startsWith("/api/plano/")) return true;
  return false;
}

/** Guarda de rota do dono: sem login válido, null (a rota responde 401). */
export async function requireOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Guarda das rotas `/api/owner/*`. Mesma regra de `requireOwner`. */
export async function requireOwnerStrict(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/**
 * O dono confirma quem é com o PIN atual ou com a senha de uma conta de
 * dono desta borracharia. Sem PIN e sem conta com senha (só Google), não
 * há o que conferir: vale o token do dono.
 */
async function confereDono(tenant: string, pinAtual: string, senha: string): Promise<boolean | "sem_segredo"> {
  const auth = await getOwnerAuth(tenant);
  const contas = await query<{ senha_hash: string }>(
    "SELECT senha_hash FROM tenant_contas WHERE tenant_id = ? AND papel = 'dono' AND senha_hash <> ''",
    [tenant],
  );
  const temPin = Boolean(auth?.pin_hash);
  if (!temPin && contas.length === 0) return "sem_segredo";
  if (pinAtual && temPin && isValidPin(pinAtual) && (await verifyPin(pinAtual, auth!.pin_hash))) return true;
  if (senha) {
    for (const conta of contas) if (await verifyPin(senha, conta.senha_hash)) return true;
  }
  return false;
}

/**
 * Cria ou troca o PIN do dono, já logado com o token de DONO (a guarda da
 * rota barra a equipe). Pede o PIN atual ou a senha da conta: um token
 * roubado (24 h) não vira um PIN que dura para sempre. O PIN novo tem de 6
 * a 8 dígitos. Troca o `jwt_secret`: todo token anterior para de valer, e
 * quem chamou recebe um token novo.
 */
export async function trocarPinDoDono(
  tenant: string,
  entrada: { pin_novo: string; pin_atual?: string; senha?: string },
): Promise<{ ok: boolean; status?: 400 | 403 | 404; error?: string; token?: string }> {
  if (!isValidPinNovo(entrada.pin_novo)) return { ok: false, status: 400, error: TEXTO_PIN_NOVO };
  if (!(await getOwnerAuth(tenant))) return { ok: false, status: 404, error: "Borracharia não encontrada." };
  const confere = await confereDono(tenant, String(entrada.pin_atual ?? ""), String(entrada.senha ?? ""));
  if (confere === false) {
    // 403, não 401: o login continua valendo, só a confirmação falhou.
    return { ok: false, status: 403, error: "Confirme com o PIN atual ou com a senha da conta." };
  }
  await run(
    "UPDATE owner_auth SET pin_hash = ?, jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ?",
    [await hashPin(entrada.pin_novo), generateJwtSecret(), tenant],
  );
  return { ok: true, token: (await emitirToken(tenant, "dono")) ?? undefined };
}
