import { Driver, Vehicle } from '../src/types.js';
import { VEHICLE_TYPES, isAmbulance, isRealPlate } from '../src/utils/vehicle.js';
import { normalizeText } from '../src/lib/normalize.js';

const MAX_ITEMS = 500;
const newId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 11)}`;
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const plateKey = (p: string) => p.toUpperCase().replace(/[^A-Z0-9]/g, '');
const driverKey = (name: string, contact: string) => `${normalizeText(name)}|${contact.replace(/\D/g, '') || contact}`;

export interface BatchResult<T> { items: T[]; errors: string[] }

function parse<T>(data: unknown, build: (o: any, fail: (msg: string) => void) => T): BatchResult<T> {
  const list = Array.isArray(data) ? data : [data];
  if (list.length === 0 || list.length > MAX_ITEMS) {
    return { items: [], errors: [`O arquivo deve ter entre 1 e ${MAX_ITEMS} registros.`] };
  }
  const items: T[] = [];
  const errors: string[] = [];
  list.forEach((o, i) => {
    const before = errors.length;
    const fail = (msg: string) => errors.push(`Registro ${i + 1}: ${msg}`);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return fail('deve ser um objeto JSON.');
    const item = build(o, fail);
    if (errors.length === before) items.push(item);
  });
  return { items, errors };
}

export function parseDrivers(data: unknown, existing: Driver[]): BatchResult<Driver> {
  const seen = new Set(existing.map(d => driverKey(d.fullName, d.contact)));
  const names = new Set(existing.map(d => normalizeText(d.fullName)));
  return parse(data, (o, fail) => {
    const fullName = text(o.nomeCompleto ?? o.fullName);
    const contact = text(o.contato ?? o.contact);
    if (!fullName) fail('"nomeCompleto" é obrigatório.');
    if (fullName.length > 255 || contact.length > 100) fail('nome ou contato longo demais.');
    if (fullName) {
      const key = driverKey(fullName, contact);
      // Sem contato não dá para distinguir homônimos: o nome já basta para recusar
      if (seen.has(key) || (!contact && names.has(normalizeText(fullName)))) fail(`motorista "${fullName}" já cadastrado ou repetido no arquivo.`);
      seen.add(key);
      names.add(normalizeText(fullName));
    }
    return { id: newId('driver'), fullName, contact };
  });
}

// Dados faltantes ou fora do padrão não barram o lote: são completados depois na edição do veículo.
export function parseVehicles(data: unknown, existing: Vehicle[], userName?: string): BatchResult<Vehicle> {
  const seen = new Set(existing.map(v => plateKey(v.plate)));
  return parse(data, (o, fail) => {
    const num = (v: unknown, fallback: number) => {
      const n = Number(v);
      return v !== '' && v !== null && Number.isInteger(n) && n >= 0 && n <= 10000000 ? n : fallback;
    };
    const rawType = normalizeText(text(o.tipo ?? o.type));
    const type = VEHICLE_TYPES.find(t => normalizeText(t) === rawType) ?? 'Passageiro';
    const plate = text(o.placa ?? o.plate).slice(0, 50);
    // Só placas reais não podem repetir (evita carregar o mesmo veículo duas vezes)
    if (isRealPlate(plate)) {
      if (seen.has(plateKey(plate))) fail(`placa "${plate}" já cadastrada ou repetida no arquivo.`);
      seen.add(plateKey(plate));
    }
    return {
      id: newId('vehicle'),
      type,
      plate: isRealPlate(plate) ? plate.toUpperCase() : plate,
      model: text(o.modelo ?? o.model).slice(0, 255),
      brand: text(o.marca ?? o.brand).slice(0, 255),
      maxPassengers: num(o.capacidade ?? o.maxPassengers, 0),
      vagasAcamados: isAmbulance(type) ? num(o.vagasAcamados, 1) : undefined,
      limiteKmTrocaOleo: num(o.limiteKmTrocaOleo, 1000) || 1000,
      ultimoKmTrocaOleo: num(o.ultimoKmTrocaOleo, 0),
      dataUltimaTrocaOleo: new Date().toISOString(),
      registradoPorTrocaOleo: userName
    };
  });
}
