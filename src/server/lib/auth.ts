/**
 * Auth do dono — PIN + Cloudflare Access + modo piloto (mesmo padrão facin).
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, isValidPin } from "./owner-crypto.ts";
import { verifyAccessRequest } from "./access.ts";
import { tenantId } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  email?: string;
  iss?: string;
}

export { isValidPin };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  return row ?? null;
}

function envSecret(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_JWT_SECRET;
  return typeof env === "string" && env.length >= 16 ? env : null;
}

function envPin(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_OWNER_PIN;
  return typeof env === "string" && isValidPin(env) ? env : null;
}

export async function ownerHasPin(c: { env?: Record<string, unknown> }, tenant: string): Promise<boolean> {
  if (envPin(c)) return true;
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

export function accessConfigured(c: { env?: Record<string, unknown> }): boolean {
  const team = c.env?.CF_ACCESS_TEAM_DOMAIN;
  const aud = c.env?.CF_ACCESS_AUD;
  return (
    typeof team === "string" && team.length > 0 &&
    typeof aud === "string" && aud.length > 0 && !aud.startsWith("PREENCHER_")
  );
}

export async function setupOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const existing = await getOwnerAuth(tenant);
  if (existing?.pin_hash) return { ok: false, error: "PIN já criado para esta borracharia." };
  if (envPin(c)) return { ok: false, error: "PIN já criado para esta borracharia." };
  const secret = crypto.randomUUID() + crypto.randomUUID();
  await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = datetime('now')`,
    [tenant, await hashPin(pin), secret],
  );
  return { ok: true };
}

export async function loginOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const env = envPin(c);
  if (env) {
    if (pin !== env) return { ok: false, error: "PIN incorreto." };
    const secret = envSecret(c) ?? `facin:${tenant}:${env}`;
    return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
  }
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para esta borracharia." };
  if (!(await verifyPin(pin, row.pin_hash))) return { ok: false, error: "PIN incorreto." };
  const secret = envSecret(c) ?? row.jwt_secret;
  return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
}

function bearerToken(c: { req?: { header?: (name: string) => string | undefined } }): string {
  const auth = c.req?.header?.("authorization") ?? "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
}

/**
 * Token da conta ou da sessão por PIN. O segredo da linha `owner_auth`
 * do tenant resolvido é a fonte; o segredo do ambiente entra só quando
 * o login por PIN assinou com ele. O claim `tenant` tem de ser o tenant
 * do pedido: token de outra borracharia não passa.
 */
async function claimsFromOwnerToken(
  c: { env?: Record<string, unknown> },
  tenant: string,
  token: string,
): Promise<OwnerClaims | null> {
  const row = await getOwnerAuth(tenant);
  const secrets: string[] = [];
  if (row?.jwt_secret) secrets.push(row.jwt_secret);
  const env = envSecret(c);
  if (env && !secrets.includes(env)) secrets.push(env);
  const pin = envPin(c);
  if (pin) {
    const fallback = `facin:${tenant}:${pin}`;
    if (!secrets.includes(fallback)) secrets.push(fallback);
  }
  for (const secret of secrets) {
    if (await verifyOwnerToken(token, secret, tenant)) return { tenant, iss: "owner" };
  }
  return null;
}

export async function verifyOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const access = await verifyAccessRequest(c);
  if (access) return { tenant, email: access.email, iss: access.iss };
  const token = bearerToken(c);
  if (!token) {
    if (accessConfigured(c)) return null;
    if (await ownerHasPin(c, tenant)) return null;
    return { tenant };
  }
  return claimsFromOwnerToken(c, tenant, token);
}

export async function requireOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

export async function requireOwnerStrict(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const access = await verifyAccessRequest(c);
  if (access) return { tenant, email: access.email, iss: access.iss };
  // Com o Access ligado, o JWT do Access não é a única credencial:
  // conta (e-mail/senha) e sessão por PIN valem do mesmo jeito.
  // Token inválido ou ausente não abre a rota.
  const token = bearerToken(c);
  if (token) return claimsFromOwnerToken(c, tenant, token);
  if (accessConfigured(c)) return null;
  return verifyOwner(c);
}

/** Guarda legada para rotas que esperam Response | null. */
export async function requireOwnerLegacy(
  c: {
    env?: Record<string, unknown>;
    req?: { header?: (name: string) => string | undefined };
    json?: (body: unknown, status: number) => Response;
  },
  _tenant: string,
  opts?: { strict?: boolean },
): Promise<Response | null> {
  const check = opts?.strict ? requireOwnerStrict : requireOwner;
  const owner = await check(c);
  if (owner) return null;
  if (opts?.strict && accessConfigured(c)) {
    return c.json
      ? c.json({ error: "Não autorizado. Faça login como dono." }, 401)
      : new Response(JSON.stringify({ error: "Não autorizado." }), { status: 401 });
  }
  if (await ownerHasPin(c, _tenant)) {
    return c.json
      ? c.json({ error: "Login necessário." }, 401)
      : new Response(JSON.stringify({ error: "Login necessário." }), { status: 401 });
  }
  return null;
}