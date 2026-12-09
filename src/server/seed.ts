import { get, run } from "./db.ts";
import { saveSettings, defaultSettings } from "./lib/settings.ts";

/**
 * Seed do piloto borracharia — dados de EXEMPLO em PT-BR, sem segredos reais.
 */

type MechanicSeed = [id: number, name: string, title: string, color: string, comissao: number];
type ServiceSeed = [id: number, name: string, description: string, duration: number, price: number, category: string];
type PartSeed = [id: number, name: string, brand: string, sku: string, medida: string, price: number, cost: number, stock: number];
type ClientSeed = [id: number, name: string, phone: string];
type VehicleSeed = [id: number, clientId: number, brand: string, model: string, year: number, plate: string];

const MECHANICS: MechanicSeed[] = [
  [1, "Marcos", "Borracheiro e dono", "#12663D", 0],
  [2, "Paulo", "Borracheiro", "#12663D", 10],
  [3, "André", "Borracheiro", "#35855C", 10],
  [4, "Tiago", "Auxiliar de borracharia", "#0D4F2F", 5],
];

const SERVICES: ServiceSeed[] = [
  [1, "Troca de pneu", "Troca de um pneu, incluso desmontagem e montagem.", 30, 40, "Pneus"],
  [2, "Rodízio", "Rodízio das quatro rodas.", 40, 60, "Pneus"],
  [3, "Alinhamento", "Alinhamento de direção (3D).", 60, 90, "Suspensão"],
  [4, "Balanceamento", "Balanceamento das rodas.", 45, 80, "Suspensão"],
  [5, "Conserto de pneu", "Reparo em pneu furado (casse-te).", 30, 35, "Pneus"],
  [6, "Calibragem", "Calibragem com ar comprimido (4 pneus).", 15, 10, "Pneus"],
];

const PARTS: PartSeed[] = [
  [1, "Pneu montado", "Pirelli", "PN-175-70-13", "175/70 R13", 289, 210, 24],
  [2, "Pneu montado", "Michelin", "PN-185-65-15", "185/65 R15", 359, 265, 12],
  [3, "Pneu montado", "Goodyear", "PN-205-55-16", "205/55 R16", 429, 310, 8],
  [4, "Válvula TR413", "Proma", "VL-TR413", "", 8, 4, 40],
  [5, "Peso adesivo 5 g", "3M", "PS-5G", "", 2, 1, 200],
  [6, "Peso adesivo 10 g", "3M", "PS-10G", "", 3, 1.5, 150],
  [7, "Pneu estepe", "Firestone", "PN-EST-13", "175/70 R13", 249, 180, 6],
  [8, "Kit reparo pneu", "Marchetti", "KR-PNEU", "", 18, 9, 30],
];

const CLIENTS: ClientSeed[] = [
  [1, "João Silva", "(11) 98765-4321"],
  [2, "Maria Santos", "(11) 97654-3210"],
  [3, "Carlos Oliveira", "(21) 96543-2109"],
  [4, "Ana Souza", "(31) 95432-1098"],
];

const VEHICLES: VehicleSeed[] = [
  [1, 1, "Volkswagen", "Gol 1.0", 2018, "ABC1D23"],
  [2, 1, "Fiat", "Argo 1.3", 2021, "DEF2E45"],
  [3, 2, "Chevrolet", "Onix 1.0", 2020, "GHI3F67"],
  [4, 3, "Toyota", "Corolla 2.0", 2019, "JKL4G89"],
  [5, 4, "Hyundai", "HB20 1.0", 2022, "MNO5H12"],
];

async function seedIfEmpty(table: string, columns: string[], rows: readonly unknown[][]): Promise<void> {
  const existing = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((existing?.count ?? 0) > 0) return;
  const placeholders = rows.map(() => `(${columns.map(() => "?").join(", ")})`).join(", ");
  await run(
    `INSERT OR IGNORE INTO ${table} (${columns.join(", ")}) VALUES ${placeholders}`,
    rows.flat(),
  );
}

export async function ensureSeeded(): Promise<void> {
  try {
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('order_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('order_prefix', 'OS')");
    await run("INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES ('default', 'Borracharia Piloto', '')");
    await seedIfEmpty("mechanics", ["id", "name", "title", "color", "comissao_percent"], MECHANICS);
    await seedIfEmpty("services", ["id", "name", "description", "duration", "price", "category"], SERVICES);
    await seedIfEmpty(
      "parts",
      ["id", "name", "brand", "sku", "medida", "price", "cost", "stock"],
      PARTS,
    );
    await seedIfEmpty("clients", ["id", "name", "phone"], CLIENTS);
    await seedIfEmpty("vehicles", ["id", "client_id", "brand", "model", "year", "plate"], VEHICLES);
    const cfg = await get<{ tenant_id: string }>("SELECT tenant_id FROM configuracoes WHERE tenant_id = 'default'");
    if (!cfg) await saveSettings("default", defaultSettings());
  } catch {
    // O seed nunca pode falhar uma request; tenta de novo na próxima.
  }
}

/** Seed de tenant novo (cadastro público). */
export async function seedTenant(tenant: string): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM mechanics WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  for (const [, name, title, color, comissao] of MECHANICS) {
    await run(
      "INSERT INTO mechanics (tenant_id, name, title, color, comissao_percent) VALUES (?, ?, ?, ?, ?)",
      [tenant, name, title, color, comissao],
    );
  }
  for (const [, name, description, duration, price, category] of SERVICES) {
    await run(
      "INSERT INTO services (tenant_id, name, description, duration, price, category) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, name, description, duration, price, category],
    );
  }
  for (const [, name, brand, sku, medida, price, cost, stock] of PARTS) {
    await run(
      "INSERT INTO parts (tenant_id, name, brand, sku, medida, price, cost, stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, brand, sku, medida, price, cost, stock],
    );
  }
  await run("INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, '', '')", [tenant]);
  const cfg = await get<{ tenant_id: string }>("SELECT tenant_id FROM configuracoes WHERE tenant_id = ?", [tenant]);
  if (!cfg) await saveSettings(tenant, defaultSettings());
}