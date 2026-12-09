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

export async function verifyOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const access = await verifyAccessRequest(c);
  if (access) return { tenant, email: access.email, iss: access.iss };
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) {
    if (accessConfigured(c)) return null;
    if (await ownerHasPin(c, tenant)) return null;
    return { tenant };
  }
  const row = await getOwnerAuth(tenant);
  const secret = envSecret(c) ?? row?.jwt_secret ?? null;
  if (!secret) return null;
  const valid = await verifyOwnerToken(token, secret, tenant);
  if (!valid) return null;
  return { tenant, iss: "pin" };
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
      ? c.json({ error: "Não autorizado — faça login como dono." }, 401)
      : new Response(JSON.stringify({ error: "Não autorizado." }), { status: 401 });
  }
  if (await ownerHasPin(c, _tenant)) {
    return c.json
      ? c.json({ error: "Login necessário." }, 401)
      : new Response(JSON.stringify({ error: "Login necessário." }), { status: 401 });
  }
  return null;
}