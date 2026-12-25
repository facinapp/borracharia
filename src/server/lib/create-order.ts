/**
 * Criação de OS — agenda pública e painel do dono.
 */
import { get, query, run } from "../db.ts";
import { digitsOnly, isValidPhoneBR, isValidPlacaBR, normalizePlacaBR, isValidTimeBR } from "../../shared/format.ts";
import { addMinutes, findConflicts, describeConflicts, type Busy } from "../scheduling.ts";
import { nextOrderIdentifier } from "./identifiers.ts";
import { getSettings, horarioDoDia, isFolgaMechanic } from "./settings.ts";
import { calcularSinal } from "./retencao.ts";
import { contarAtendimentoAberto } from "./plg.ts";

export interface CreateOrderInput {
  nome: string;
  telefone: string;
  email?: string;
  placa: string;
  marca?: string;
  modelo?: string;
  ano?: number;
  servico_ids: number[];
  mecanico_id?: number | null;
  data: string;
  horario: string;
  notes?: string;
  sinal_pix?: string;
  sinal_valor?: number;
  sinal_status?: string;
  /**
   * Chamado depois de validar tudo (dados, serviços, horário livre) e antes de
   * gravar. Devolve um erro para parar (ex.: limite da agenda pública), ou
   * null para seguir. Assim erro de formulário e horário ocupado não contam.
   */
  antesDeGravar?: () => Promise<{ status: number; error: string } | null>;
}

export type CreateOrderResult =
  | { ok: true; order: Record<string, unknown> }
  | { ok: false; status: number; error: string; conflicts?: Busy[] };

function isPastDate(dateISO: string): boolean {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return dateISO < today;
}

async function busyForMechanic(mechanicId: number, date: string, tenant: string): Promise<Busy[]> {
  // Sem o nome do outro cliente: o 409 da agenda pública volta para quem
  // está marcando, e ele não pode ver quem já ocupa o horário.
  const rows = await query<{ start_time: string; end_time: string }>(
    `SELECT o.start_time, o.end_time
     FROM orders o
     WHERE o.tenant_id = ? AND o.mechanic_id = ? AND o.scheduled_date = ? AND o.status != 'cancelado'`,
    [tenant, mechanicId, date],
  );
  return rows.map((r): Busy => ({
    kind: "order",
    start_time: r.start_time,
    end_time: r.end_time,
    label: "outro agendamento",
  }));
}

export async function createOrder(tenant: string, input: CreateOrderInput): Promise<CreateOrderResult> {
  const nome = (input.nome ?? "").trim();
  if (nome.length < 2) return { ok: false, status: 400, error: "Informe o nome completo." };
  if (!isValidPhoneBR(input.telefone ?? "")) {
    return { ok: false, status: 400, error: "Informe o telefone com DDD, ex.: (11) 99999-0000." };
  }
  if (!isValidPlacaBR(input.placa ?? "")) {
    return { ok: false, status: 400, error: "Informe a placa do veículo, ex.: ABC1D23." };
  }
  const ids = Array.isArray(input.servico_ids) ? input.servico_ids.filter((n) => Number.isInteger(n)) : [];
  if (ids.length === 0) return { ok: false, status: 400, error: "Escolha ao menos um serviço." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.data ?? "") || isPastDate(input.data)) {
    return { ok: false, status: 400, error: "Escolha uma data válida, de hoje em diante." };
  }
  if (!isValidTimeBR(input.horario ?? "")) {
    return { ok: false, status: 400, error: "Escolha um horário válido." };
  }

  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, input.data);
  if (!dia) return { ok: false, status: 400, error: "A borracharia não abre neste dia." };
  const startMin = Number(input.horario.slice(0, 2)) * 60 + Number(input.horario.slice(3, 5));
  const openMin = Number(dia.inicio.slice(0, 2)) * 60 + Number(dia.inicio.slice(3, 5));
  const closeMin = Number(dia.fim.slice(0, 2)) * 60 + Number(dia.fim.slice(3, 5));
  if (startMin < openMin || startMin >= closeMin) {
    return { ok: false, status: 400, error: `Horário fora do expediente (${dia.inicio}–${dia.fim}).` };
  }
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  if (input.data === today && startMin < now.getHours() * 60 + now.getMinutes() + settings.antecedencia_minima_min) {
    return { ok: false, status: 400, error: "Escolha um horário com pelo menos 1 hora de antecedência." };
  }

  const services = await query<{ id: number; name: string; duration: number; price: number }>(
    `SELECT id, name, duration, price FROM services WHERE tenant_id = ? AND active = 1 AND id IN (${ids.map(() => "?").join(",")})`,
    [tenant, ...ids],
  );
  if (services.length !== ids.length) {
    return { ok: false, status: 400, error: "Um dos serviços escolhidos não existe ou está inativo." };
  }
  const byId = new Map(services.map((s) => [s.id, s]));
  const ordered = ids.map((id) => byId.get(id)!);
  const totalDuration = ordered.reduce((acc, s) => acc + s.duration, 0);
  const totalPrice = ordered.reduce((acc, s) => acc + s.price, 0);
  const endTime = addMinutes(input.horario, totalDuration);
  if (Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3, 5)) > closeMin) {
    return { ok: false, status: 400, error: "O serviço termina depois do fechamento. Escolha um horário mais cedo." };
  }

  const mechanics = await query<{ id: number; name: string }>(
    "SELECT id, name FROM mechanics WHERE tenant_id = ? AND active = 1 ORDER BY id ASC",
    [tenant],
  );
  let mechanic: { id: number; name: string } | null = null;
  if (input.mecanico_id) {
    mechanic = mechanics.find((m) => m.id === input.mecanico_id) ?? null;
    if (!mechanic) return { ok: false, status: 400, error: "Borracheiro não encontrado." };
    if (await isFolgaMechanic(tenant, mechanic.id, input.data)) {
      return { ok: false, status: 400, error: `${mechanic.name} não atende neste dia.` };
    }
    const conflicts = findConflicts(input.horario, endTime, await busyForMechanic(mechanic.id, input.data, tenant));
    if (conflicts.length > 0) {
      return { ok: false, status: 409, error: describeConflicts(mechanic.name, conflicts), conflicts };
    }
  } else {
    for (const m of mechanics) {
      if (await isFolgaMechanic(tenant, m.id, input.data)) continue;
      const conflicts = findConflicts(input.horario, endTime, await busyForMechanic(m.id, input.data, tenant));
      if (conflicts.length === 0) { mechanic = m; break; }
    }
    if (!mechanic) {
      return { ok: false, status: 409, error: "Nenhum borracheiro livre neste horário. Escolha outro horário." };
    }
  }

  if (input.antesDeGravar) {
    const parar = await input.antesDeGravar();
    if (parar) return { ok: false, status: parar.status, error: parar.error };
  }

  const phoneDigits = digitsOnly(input.telefone);
  const plate = normalizePlacaBR(input.placa);

  const existingVehicle = await get<{ id: number; client_id: number }>(
    "SELECT id, client_id FROM vehicles WHERE tenant_id = ? AND plate = ?",
    [tenant, plate],
  );
  let clientId: number;
  let vehicleId: number;
  // Linhas criadas aqui: se o horário for tomado por outro pedido no meio do
  // caminho, saem de novo (não fica cliente ou veículo solto).
  let clienteNovo = 0;
  let veiculoNovo = 0;
  if (existingVehicle) {
    clientId = existingVehicle.client_id;
    vehicleId = existingVehicle.id;
  } else {
    const clients = await query<{ id: number; phone: string }>(
      "SELECT id, phone FROM clients WHERE tenant_id = ?",
      [tenant],
    );
    const byPhone = clients.find((c) => digitsOnly(c.phone) === phoneDigits);
    if (byPhone) {
      clientId = byPhone.id;
    } else {
      const inserted = await run(
        "INSERT INTO clients (tenant_id, name, email, phone) VALUES (?, ?, ?, ?)",
        [tenant, nome, (input.email ?? "").trim(), input.telefone.trim()],
      );
      clientId = Number(inserted.lastInsertRowid);
      clienteNovo = clientId;
    }
    const v = await run(
      "INSERT INTO vehicles (tenant_id, client_id, brand, model, year, plate) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, clientId, (input.marca ?? "").trim(), (input.modelo ?? "").trim(), input.ano ?? null, plate],
    );
    vehicleId = Number(v.lastInsertRowid);
    veiculoNovo = vehicleId;
  }

  const sinalValor = input.sinal_valor ?? calcularSinal(settings.sinal_tipo, settings.sinal_valor, totalPrice);
  const sinalStatus = input.sinal_status ?? (sinalValor > 0 ? "aguardando" : "");
  const sinalPix = input.sinal_pix ?? "";

  const identifier = await nextOrderIdentifier(tenant);
  // Grava só se o borracheiro continua livre, na mesma instrução: dois
  // pedidos ao mesmo tempo para o mesmo horário não viram duas OS (antes, a
  // conferência acima e a gravação eram passos separados).
  const inserted = await run(
    `INSERT INTO orders (tenant_id, identifier, client_id, vehicle_id, mechanic_id, status,
       scheduled_date, start_time, end_time, total_price, notes, sinal_valor, sinal_status, sinal_pix)
     SELECT ?, ?, ?, ?, ?, 'agendado', ?, ?, ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM orders
       WHERE tenant_id = ? AND mechanic_id = ? AND scheduled_date = ? AND status != 'cancelado'
         AND start_time < ? AND end_time > ?
     )`,
    [tenant, identifier, clientId, vehicleId, mechanic.id, input.data, input.horario, endTime, totalPrice,
      (input.notes ?? "").trim(), sinalValor, sinalStatus, sinalPix,
      tenant, mechanic.id, input.data, endTime, input.horario],
  );
  if (!Number(inserted.changes)) {
    if (veiculoNovo) await run("DELETE FROM vehicles WHERE id = ? AND tenant_id = ?", [veiculoNovo, tenant]);
    if (clienteNovo) await run("DELETE FROM clients WHERE id = ? AND tenant_id = ?", [clienteNovo, tenant]);
    return { ok: false, status: 409, error: "Este horário acabou de ser ocupado. Escolha outro horário." };
  }
  const orderId = Number(inserted.lastInsertRowid);
  for (const s of ordered) {
    await run(
      "INSERT INTO order_services (tenant_id, order_id, service_id, price, duration) VALUES (?, ?, ?, ?, ?)",
      [tenant, orderId, s.id, s.price, s.duration],
    );
  }
  await contarAtendimentoAberto(tenant, orderId);
  const order = await get<Record<string, unknown>>("SELECT * FROM orders WHERE id = ? AND tenant_id = ?", [orderId, tenant]);
  return { ok: true, order: { ...(order ?? {}), mechanic_name: mechanic.name, plate } };
}