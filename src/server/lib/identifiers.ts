/**
 * Identificador da OS (`OS-123`).
 *
 * O número vem de um contador ÚNICO do D1 (`_meta.order_counter`),
 * incrementado numa instrução só (UPDATE ... RETURNING), sem corrida entre
 * dois pedidos. Antes era leitura e depois gravação, numa chave por tenant:
 * duas OS ao mesmo tempo pegavam o mesmo número e uma delas falhava com 500
 * no índice único (tenant_id, identifier).
 *
 * Na primeira chamada de cada isolate, o contador é alinhado ao maior número
 * já usado (em qualquer borracharia), para nunca repetir um identificador
 * emitido antes.
 */
import { get, run } from "../db.ts";

let alinhado = false;

async function alinharContador(): Promise<void> {
  await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('order_counter', '0')");
  const maior = await get<{ n: number | null }>(
    "SELECT MAX(CAST(SUBSTR(identifier, INSTR(identifier, '-') + 1) AS INTEGER)) as n FROM orders",
  );
  const n = Number(maior?.n ?? 0);
  if (Number.isFinite(n) && n > 0) {
    await run(
      "UPDATE _meta SET value = CAST(? AS TEXT) WHERE key = 'order_counter' AND CAST(value AS INTEGER) < ?",
      [n, n],
    );
  }
  alinhado = true;
}

/** Próximo identificador de OS (único no D1 inteiro). O tenant fica na assinatura por compatibilidade. */
export async function nextOrderIdentifier(_tenant?: string): Promise<string> {
  if (!alinhado) await alinharContador();
  const row = await get<{ value: string }>(
    "UPDATE _meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'order_counter' RETURNING value",
  );
  const next = parseInt(row?.value ?? "", 10);
  if (!Number.isFinite(next)) throw new Error("Contador de ordens de serviço indisponível.");
  const prefix = await get<{ value: string }>("SELECT value FROM _meta WHERE key = 'order_prefix'");
  return `${prefix?.value || "OS"}-${next}`;
}
