import { Driver, Vehicle, VehicleType } from '../src/types.js';
import { normalizeText } from '../src/lib/normalize.js';

const MAX_ITEMS = 500;
const TYPES: VehicleType[] = ['Carro de pequeno porte', 'Carro de grande porte', 'Ambulância'];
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
  return parse(data, (o, fail) => {
    const fullName = text(o.nomeCompleto ?? o.fullName);
    const contact = text(o.contato ?? o.contact);
    if (!fullName) fail('"nomeCompleto" é obrigatório.');
    if (!contact) fail('"contato" é obrigatório.');
    if (fullName.length > 255 || contact.length > 100) fail('nome ou contato longo demais.');
    if (fullName && contact) {
      const key = driverKey(fullName, contact);
      if (seen.has(key)) fail(`motorista "${fullName}" já cadastrado ou repetido no arquivo.`);
      seen.add(key);
    }
    return { id: newId('driver'), fullName, contact };
  });
}

export function parseVehicles(data: unknown, existing: Vehicle[], userName?: string): BatchResult<Vehicle> {
  const seen = new Set(existing.map(v => plateKey(v.plate)));
  return parse(data, (o, fail) => {
    const num = (v: unknown, field: string, fallback: number | undefined, min: number, max: number) => {
      if (v === undefined || v === null || v === '') {
        if (fallback === undefined) fail(`"${field}" é obrigatório.`);
        return fallback ?? 0;
      }
      const n = Number(v);
      if (!Number.isInteger(n) || n < min || n > max) fail(`"${field}" deve ser um número inteiro entre ${min} e ${max}.`);
      return n;
    };
    const rawType = normalizeText(text(o.tipo ?? o.type));
    const type = TYPES.find(t => normalizeText(t) === rawType);
    if (!type) fail(`"tipo" deve ser um destes: ${TYPES.join(', ')}.`);
    const plate = text(o.placa ?? o.plate).toUpperCase();
    const model = text(o.modelo ?? o.model);
    const brand = text(o.marca ?? o.brand);
    if (!plate) fail('"placa" é obrigatória.');
    if (!model) fail('"modelo" é obrigatório.');
    if (!brand) fail('"marca" é obrigatória.');
    if (plate.length > 50 || model.length > 255 || brand.length > 255) fail('placa, modelo ou marca longos demais.');
    if (plate) {
      if (seen.has(plateKey(plate))) fail(`placa "${plate}" já cadastrada ou repetida no arquivo.`);
      seen.add(plateKey(plate));
    }
    return {
      id: newId('vehicle'),
      type: type as VehicleType,
      plate, model, brand,
      maxPassengers: num(o.capacidade ?? o.maxPassengers, 'capacidade', undefined, 1, 99),
      vagasAcamados: type === 'Ambulância' ? num(o.vagasAcamados, 'vagasAcamados', 1, 1, 20) : undefined,
      limiteKmTrocaOleo: num(o.limiteKmTrocaOleo, 'limiteKmTrocaOleo', 1000, 1, 1000000),
      ultimoKmTrocaOleo: num(o.ultimoKmTrocaOleo, 'ultimoKmTrocaOleo', 0, 0, 10000000),
      dataUltimaTrocaOleo: new Date().toISOString(),
      registradoPorTrocaOleo: userName
    };
  });
}
