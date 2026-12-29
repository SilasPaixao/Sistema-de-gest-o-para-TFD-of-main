import { VehicleType } from '../types.js';

export const VEHICLE_TYPES: VehicleType[] = [
  'Carro de pequeno porte', 'Carro de grande porte', 'Passageiro', 'Micro-ônibus', 'Ambulância', 'Ambulância UTI'
];

export const isAmbulance = (type: string) => type.startsWith('Ambulância');

/** Placa no padrão brasileiro; textos como "Sem Placa" ou "desativada" não identificam um veículo. */
export const isRealPlate = (plate: string) => /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(plate.toUpperCase().replace(/[^A-Z0-9]/g, ''));
