/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from 'express';
import { randomUUID } from 'crypto';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import jwt from 'jsonwebtoken';
import { DatabaseManager, getTodayString, DbUser } from './server/db.js';
import { Vehicle, Driver, Hospital, Schedule, HistoryLog, UserProfile, RequestMedicalType, VehicleChecklist, Tutorial } from './src/types.js';
import { validateCPF, formatCPF } from './src/utils/cpf.js';
import { parseDrivers, parseVehicles, BatchResult } from './server/batchImport.js';
import { isAmbulance, isRealPlate } from './src/utils/vehicle.js';
import { isVehicleBlocked } from './src/utils/regulation.js';

const JWT_SECRET = process.env.JWT_SECRET || 'fallback-tfd-super-secret-key-12345';

const PORT = 3000;

const normalizeCity = (value: unknown): string => String(value || '')
  .trim()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('pt-BR');

const hasVehicleCityConflict = (schedules: Schedule[], vehicleIds: string[], startDate: string, endDate: string, city: string, excludeId?: string): Schedule | undefined => {
  const requestedCity = normalizeCity(city);
  if (!requestedCity) return undefined;
  return schedules.find(item => {
    if (item.id === excludeId || item.isDeletionPending || item.vehicleReleasedAt) return false;
    const itemCity = normalizeCity(item.destinationCity);
    if (!itemCity || itemCity === requestedCity) return false;
    const overlaps = item.startDate <= endDate && item.endDate >= startDate;
    const allocatedVehicles = [item.vehicleId, item.returnVehicleId || item.vehicleId];
    return overlaps && allocatedVehicles.some(id => vehicleIds.includes(id));
  });
};

async function startServer() {
  // Initialize Database
  await DatabaseManager.init();

  const app = express();
  app.use(express.json({ limit: '250mb' }));
  app.use(express.urlencoded({ extended: true, limit: '50mb' }));

  // Disable caching on API endpoints to prevent compression mismatch and decoding issues
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  // Middleware to authenticate user via 'x-user-id' header
  const getRequestUser = (req: express.Request): DbUser | null => {
    const headerValue = req.headers['x-user-id'] as string;
    if (!headerValue) return null;

    const users = DatabaseManager.getUsers();

    try {
      // Try verifying header as JWT token
      const decoded = jwt.verify(headerValue, JWT_SECRET) as any;
      if (decoded && decoded.id) {
        return users.find(u => u.id === decoded.id && u.status === 'aprovado') || null;
      }
    } catch (err) {
      // Fallback: search by plain ID if the header value is not a valid/unexpired JWT
    }

    // Direct match fallback (for bootstrap admin or older sessions)
    return users.find(u => u.id === headerValue && u.status === 'aprovado') || null;
  };

  // Auth endpoints
  app.post('/api/auth/register', (req, res) => {
    try {
      const { username, password, name, profile } = req.body;
      if (!username || !password || !name || !profile) {
        return res.status(400).json({ error: 'Todos os campos são obrigatórios' });
      }

      const users = DatabaseManager.getUsers();
      const exists = users.some(u => u.username.toLowerCase() === username.toLowerCase());
      if (exists) {
        return res.status(400).json({ error: 'Este nome de usuário já está cadastrado' });
      }

      const newUser: DbUser = {
        id: 'user-' + Math.random().toString(36).substr(2, 9),
        username,
        password,
        name,
        profile: profile as UserProfile,
        status: 'pendente', // Starts as pending per specifications
        createdAt: new Date().toISOString()
      };

      DatabaseManager.saveUser(newUser);
      res.status(201).json({ 
        message: 'Cadastro realizado com sucesso! Aguarde a aprovação de um administrador.',
        user: { id: newUser.id, username: newUser.username, name: newUser.name, profile: newUser.profile, status: newUser.status }
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const { username, password } = req.body;
      if (!username || !password) {
        return res.status(400).json({ error: 'Usuário e senha são obrigatórios' });
      }

      const users = DatabaseManager.getUsers();
      const user = users.find(u => u.username.toLowerCase() === username.toLowerCase());

      if (!user || user.password !== password) {
        return res.status(401).json({ error: 'Usuário ou senha incorretos' });
      }

      if (user.status === 'pendente') {
        return res.status(403).json({ error: 'Seu cadastro está pendente de aprovação por um administrador.' });
      }

      if (user.status === 'rejeitado') {
        return res.status(403).json({ error: 'Seu cadastro foi rejeitado por um administrador.' });
      }

      // Sign JWT token
      const token = jwt.sign(
        { id: user.id, username: user.username, profile: user.profile },
        JWT_SECRET,
        { expiresIn: '30d' }
      );

      res.json({
        user: {
          id: user.id,
          token,
          username: user.username,
          name: user.name,
          profile: user.profile,
          status: user.status
        }
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/auth/me', (req, res) => {
    const user = getRequestUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Não autorizado' });
    }
    
    // Refresh JWT token
    const token = jwt.sign(
      { id: user.id, username: user.username, profile: user.profile },
      JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({
      user: {
        id: user.id,
        token,
        username: user.username,
        name: user.name,
        profile: user.profile,
        status: user.status
      }
    });
  });

  // Users Admin Management
  app.get('/api/users', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem acessar a lista de usuários' });
    }

    const allUsers = DatabaseManager.getUsers().map(u => ({
      id: u.id,
      username: u.username,
      name: u.name,
      profile: u.profile,
      status: u.status,
      createdAt: u.createdAt
    }));

    res.json(allUsers);
  });

  app.post('/api/users/:id/approve', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem aprovar usuários' });
    }

    const targetId = req.params.id;
    const users = DatabaseManager.getUsers();
    const targetUser = users.find(u => u.id === targetId);

    if (!targetUser) {
      return res.status(404).json({ error: 'Usuário não encontrado' });
    }

    targetUser.status = 'aprovado';
    DatabaseManager.saveUser(targetUser);

    // If the approved user has 'Motorista' profile, automatically register them in the drivers database
    if (targetUser.profile === 'Motorista') {
      const drivers = DatabaseManager.getDrivers();
      const alreadyExists = drivers.some(
        d => d.fullName.trim().toLowerCase() === targetUser.name.trim().toLowerCase()
      );
      if (!alreadyExists) {
        const newDriver = {
          id: 'driver-' + Math.random().toString(36).substr(2, 9),
          fullName: targetUser.name,
          contact: 'Acesso Web: @' + targetUser.username
        };
        DatabaseManager.saveDriver(newDriver);
        console.log(`Automatically registered approved user "${targetUser.name}" as a driver.`);
      }
    }

    res.json({ message: 'Usuário aprovado com sucesso', user: targetUser });
  });

  app.post('/api/users/:id/reject', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem rejeitar solicitações' });
    }

    const targetId = req.params.id;
    const users = DatabaseManager.getUsers();
    const targetUser = users.find(u => u.id === targetId);

    if (!targetUser) {
      return res.status(404).json({ error: 'Usuário não encontrado' });
    }

    // Don't reject the bootstrap admin or current logged user
    if (targetUser.username === 'admin' || targetUser.id === user.id) {
      return res.status(400).json({ error: 'Não é possível rejeitar ou alterar o status do administrador principal' });
    }

    targetUser.status = 'rejeitado';
    DatabaseManager.saveUser(targetUser);
    res.json({ message: 'Solicitação rejeitada com sucesso' });
  });

  // Carregamento em lote. Com ?preview=1 só confere; sem ele, grava tudo ou nada.
  const registerBatch = <T,>(path: string, parseBatch: (body: unknown, user: DbUser) => BatchResult<T>, save: (item: T) => void) => {
    app.post(path, (req, res) => {
      const user = getRequestUser(req);
      if (!user || (user.profile !== 'Administrador' && user.profile !== 'Coordenador')) {
        return res.status(403).json({ error: 'Permissão negada para carregar em lote' });
      }
      const { items, errors } = parseBatch(req.body, user);
      if (req.query.preview) return res.json({ items, errors });
      if (errors.length) return res.status(400).json({ error: 'Nada foi gravado. Corrija o arquivo.', errors });
      items.forEach(save);
      res.status(201).json({ items, errors });
    });
  };
  registerBatch('/api/drivers/import', body => parseDrivers(body, DatabaseManager.getDrivers()), d => DatabaseManager.saveDriver(d));
  registerBatch('/api/vehicles/import', (body, user) => parseVehicles(body, DatabaseManager.getVehicles(), user.name), v => DatabaseManager.saveVehicle(v));

  // Vehicles endpoints
  app.get('/api/vehicles', (req, res) => {
    // Visible to all authenticated users
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    res.json(DatabaseManager.getVehicles());
  });

  app.put('/api/vehicles/order', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem ordenar os veículos' });
    }
    const ids = req.body?.vehicleIds;
    if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string')) {
      return res.status(400).json({ error: 'Lista de veículos inválida' });
    }
    const current = DatabaseManager.getVehicles();
    if (ids.length !== current.length || new Set(ids).size !== current.length || current.some(v => !ids.includes(v.id))) {
      return res.status(400).json({ error: 'A lista deve conter todos os veículos cadastrados, sem repetição' });
    }
    ids.forEach((id: string, index: number) => {
      const vehicle = current.find(v => v.id === id)!;
      DatabaseManager.saveVehicle({ ...vehicle, orderPosition: index + 1 });
    });
    res.json({ message: 'Ordem dos veículos salva com sucesso', vehicles: DatabaseManager.getVehicles() });
  });

  app.post('/api/vehicles', (req, res) => {
    const user = getRequestUser(req);
    // Permissão: Administradores e Coordenadores
    if (!user || (user.profile !== 'Administrador' && user.profile !== 'Coordenador')) {
      return res.status(403).json({ error: 'Permissão negada para cadastrar veículos' });
    }

    const { type, plate, model, brand, maxPassengers, vagasAcamados, limiteKmTrocaOleo, ultimoKmTrocaOleo } = req.body;
    if (!type || !plate || !model || !brand || !maxPassengers) {
      return res.status(400).json({ error: 'Todos os campos são obrigatórios para o cadastro de veículos' });
    }

    const newVehicle: Vehicle = {
      id: 'vehicle-' + Math.random().toString(36).substr(2, 9),
      type,
      plate: plate.toUpperCase().trim(),
      model: model.trim(),
      brand: brand.trim(),
      maxPassengers: Number(maxPassengers),
      vagasAcamados: isAmbulance(type) ? (Number(vagasAcamados) || 1) : undefined,
      limiteKmTrocaOleo: limiteKmTrocaOleo !== undefined && limiteKmTrocaOleo !== '' ? Number(limiteKmTrocaOleo) : 1000,
      ultimoKmTrocaOleo: ultimoKmTrocaOleo !== undefined && ultimoKmTrocaOleo !== '' ? Number(ultimoKmTrocaOleo) : 0,
      dataUltimaTrocaOleo: new Date().toISOString(),
      registradoPorTrocaOleo: user?.fullName || undefined,
      orderPosition: DatabaseManager.getVehicles().length + 1
    };

    DatabaseManager.saveVehicle(newVehicle);
    res.status(201).json(newVehicle);
  });

  app.put('/api/vehicles/:id', (req, res) => {
    const user = getRequestUser(req);
    if (!user || (user.profile !== 'Administrador' && user.profile !== 'Coordenador')) {
      return res.status(403).json({ error: 'Permissão negada para atualizar veículos' });
    }

    const vehicleId = req.params.id;
    const vehicles = DatabaseManager.getVehicles();
    const existing = vehicles.find(v => v.id === vehicleId);

    if (!existing) {
      return res.status(404).json({ error: 'Veículo não encontrado' });
    }

    const { type, plate, model, brand, maxPassengers, vagasAcamados, limiteKmTrocaOleo, ultimoKmTrocaOleo, inRepair } = req.body;

    const parsedUltimoKm = ultimoKmTrocaOleo !== undefined && ultimoKmTrocaOleo !== '' ? Number(ultimoKmTrocaOleo) : existing.ultimoKmTrocaOleo;
    const kmChanged = parsedUltimoKm !== existing.ultimoKmTrocaOleo;

    const updatedVehicle: Vehicle = {
      ...existing,
      type: type || existing.type,
      plate: plate ? plate.toUpperCase().trim() : existing.plate,
      model: model ? model.trim() : existing.model,
      brand: brand ? brand.trim() : existing.brand,
      maxPassengers: maxPassengers !== undefined ? Number(maxPassengers) : existing.maxPassengers,
      vagasAcamados: isAmbulance(type || existing.type) ? (vagasAcamados !== undefined ? Number(vagasAcamados) : (existing.vagasAcamados || 1)) : undefined,
      limiteKmTrocaOleo: limiteKmTrocaOleo !== undefined && limiteKmTrocaOleo !== '' ? Number(limiteKmTrocaOleo) : existing.limiteKmTrocaOleo,
      ultimoKmTrocaOleo: parsedUltimoKm,
      dataUltimaTrocaOleo: kmChanged ? new Date().toISOString() : (existing.dataUltimaTrocaOleo || new Date().toISOString()),
      registradoPorTrocaOleo: kmChanged ? (user?.fullName || existing.registradoPorTrocaOleo) : existing.registradoPorTrocaOleo,
      inRepair: typeof inRepair === 'boolean' ? inRepair : existing.inRepair
    };

    DatabaseManager.saveVehicle(updatedVehicle);
    res.json(updatedVehicle);
  });

  app.post('/api/vehicles/:id/oil-change', (req, res) => {
    const user = getRequestUser(req);
    if (!user || (user.profile !== 'Administrador' && user.profile !== 'Coordenador')) {
      return res.status(403).json({ error: 'Permissão negada para registrar troca de óleo' });
    }

    const vehicleId = req.params.id;
    const vehicles = DatabaseManager.getVehicles();
    const existing = vehicles.find(v => v.id === vehicleId);

    if (!existing) {
      return res.status(404).json({ error: 'Veículo não encontrado' });
    }

    // Set dataUltimaTrocaOleo to current timestamp and reference KM
    const checklists = DatabaseManager.getChecklists().filter(c => c.vehicleId === vehicleId || (c.vehicleModelPlate && isRealPlate(existing.plate) && c.vehicleModelPlate.includes(existing.plate)));
    const maxChecklistKm = checklists.reduce((max, c) => Math.max(max, Number(c.finalKm) || 0), 0);
    const newOilChangeKm = req.body.km !== undefined && req.body.km !== '' ? Number(req.body.km) : (maxChecklistKm > (existing.ultimoKmTrocaOleo || 0) ? maxChecklistKm : (existing.ultimoKmTrocaOleo || 0));

    existing.dataUltimaTrocaOleo = req.body.date || new Date().toISOString();
    existing.ultimoKmTrocaOleo = newOilChangeKm;
    existing.registradoPorTrocaOleo = user.fullName;
    DatabaseManager.saveVehicle(existing);
    res.json({ message: 'Troca de óleo e filtro registrada com sucesso!', vehicle: existing });
  });

  app.delete('/api/vehicles/:id', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem excluir veículos' });
    }

    const vehicleId = req.params.id;
    const vehicleExists = DatabaseManager.getVehicles().some(vehicle => vehicle.id === vehicleId);
    if (!vehicleExists) {
      return res.status(404).json({ error: 'Veículo não encontrado' });
    }
    DatabaseManager.deleteVehicle(vehicleId);
    res.json({ message: 'Veículo excluído com sucesso' });
  });

  // Motoristas endpoints
  app.get('/api/drivers', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    res.json(DatabaseManager.getDrivers());
  });

  app.post('/api/drivers', (req, res) => {
    const user = getRequestUser(req);
    if (!user || (user.profile !== 'Administrador' && user.profile !== 'Coordenador')) {
      return res.status(403).json({ error: 'Permissão negada para cadastrar motoristas' });
    }

    const { fullName, contact } = req.body;
    if (!fullName?.trim()) {
      return res.status(400).json({ error: 'O nome completo é obrigatório' });
    }

    const newDriver: Driver = {
      id: 'driver-' + Math.random().toString(36).substr(2, 9),
      fullName: fullName.trim(),
      contact: String(contact || '').trim()
    };

    DatabaseManager.saveDriver(newDriver);
    res.status(201).json(newDriver);
  });

  app.put('/api/drivers/:id', (req, res) => {
    const user = getRequestUser(req);
    if (!user || (user.profile !== 'Administrador' && user.profile !== 'Coordenador')) {
      return res.status(403).json({ error: 'Permissão negada para editar motoristas' });
    }
    const existing = DatabaseManager.getDrivers().find(d => d.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Motorista não encontrado' });
    const fullName = String(req.body.fullName || '').trim();
    if (!fullName) return res.status(400).json({ error: 'O nome completo é obrigatório' });

    const updated: Driver = { ...existing, fullName, contact: String(req.body.contact || '').trim() };
    DatabaseManager.saveDriver(updated);
    res.json(updated);
  });

  // Hospitals endpoints
  app.get('/api/hospitals', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    res.json(DatabaseManager.getHospitals());
  });

  app.post('/api/hospitals', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    const { name, address, googleMapsUrl, contacts } = req.body;
    if (!name || !address) {
      return res.status(400).json({ error: 'Nome do hospital e endereço são obrigatórios' });
    }

    const contactArray = Array.isArray(contacts) ? contacts.slice(0, 10) : [];

    const newHospital: Hospital = {
      id: 'hospital-' + Math.random().toString(36).substr(2, 9),
      name,
      address,
      googleMapsUrl,
      contacts: contactArray
    };

    DatabaseManager.saveHospital(newHospital);
    res.status(201).json(newHospital);
  });

  // Bulk import hospitals via JSON
  app.post('/api/hospitals/import', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    try {
      const data = req.body;
      const parsedHospitals: Hospital[] = [];

      const processHospitalObj = (obj: any) => {
        const name = obj.nomeHospital || obj.name;
        const address = obj.endereco || obj.address;
        const googleMaps = obj.googleMaps || obj.googleMapsUrl || '';
        const contacts = Array.isArray(obj.contatos || obj.contacts) ? (obj.contatos || obj.contacts).slice(0, 10) : [];

        if (!name || !address) {
          throw new Error('Nome do hospital e endereço são obrigatórios para todos os registros.');
        }

        return {
          id: 'hospital-' + Math.random().toString(36).substr(2, 9),
          name,
          address,
          googleMapsUrl: googleMaps,
          contacts: contacts.map((c: any) => String(c))
        };
      };

      if (Array.isArray(data)) {
        for (const item of data) {
          parsedHospitals.push(processHospitalObj(item));
        }
      } else if (typeof data === 'object' && data !== null) {
        parsedHospitals.push(processHospitalObj(data));
      } else {
        return res.status(400).json({ error: 'Formato de importação inválido. Deve ser um JSON com objeto ou array.' });
      }

      DatabaseManager.saveHospitalsBulk(parsedHospitals);
      res.json({ message: `${parsedHospitals.length} hospitais importados com sucesso.`, hospitals: parsedHospitals });
    } catch (e: any) {
      res.status(400).json({ error: `Falha na importação: ${e.message}` });
    }
  });

  // Helper function to check vehicle occupancy map for a driver or user
  // Overlapping schedules logic
  const getOccupancyOnDates = (vehicleId: string, startDate: string, endDate: string, excludeScheduleId?: string): { [dateStr: string]: number } => {
    const schedules = DatabaseManager.getSchedules();
    const startObj = new Date(startDate);
    const endObj = new Date(endDate);
    
    // Generate map of dates
    const occupancy: { [dateStr: string]: number } = {};
    const curr = new Date(startObj);
    while (curr <= endObj) {
      const isoYMD = curr.toISOString().split('T')[0];
      occupancy[isoYMD] = 0;
      curr.setDate(curr.getDate() + 1);
    }

    // Fill with overlapping schedules
    for (const s of schedules) {
      if (excludeScheduleId && s.id === excludeScheduleId) continue;
      if (s.vehicleReleasedAt) continue;

      const sStart = new Date(s.startDate);
      const sEnd = new Date(s.endDate);

      const seats = 1 + (s.companionName?.trim() ? 1 : 0) + (s.companion2Name?.trim() ? 1 : 0);

      // Add occupancy to overlapping days
      for (const dateYMD in occupancy) {
        const dObj = new Date(dateYMD);
        if (dObj >= sStart && dObj <= sEnd) {
          const tripType = s.tripType || (s.startDate === s.endDate ? 'ida_e_volta' : 'legacy');
          
          if (tripType === 'apenas_ida') {
            if (s.vehicleId === vehicleId) {
              occupancy[dateYMD] += seats;
            }
          } else if (tripType === 'apenas_retorno') {
            const actualRetVeh = s.returnVehicleId || s.vehicleId;
            if (actualRetVeh === vehicleId) {
              occupancy[dateYMD] += seats;
            }
          } else if (tripType === 'ida_e_volta') {
            if (s.vehicleId === vehicleId) {
              occupancy[dateYMD] += seats;
            } else if (s.returnVehicleId && s.returnVehicleId === vehicleId) {
              occupancy[dateYMD] += seats;
            }
          } else {
            const isReturnDate = dateYMD === s.endDate;
            const assignedVehicleId = isReturnDate ? (s.returnVehicleId || s.vehicleId) : s.vehicleId;
            
            if (assignedVehicleId === vehicleId) {
              occupancy[dateYMD] += seats;
            }
          }
        }
      }
    }

    return occupancy;
  };

  // Helper function to check bedridden occupancy map for ambulances
  const getBedriddenOccupancyOnDates = (vehicleId: string, startDate: string, endDate: string, excludeScheduleId?: string): { [dateStr: string]: number } => {
    const schedules = DatabaseManager.getSchedules();
    const startObj = new Date(startDate);
    const endObj = new Date(endDate);
    
    const occupancy: { [dateStr: string]: number } = {};
    const curr = new Date(startObj);
    while (curr <= endObj) {
      const isoYMD = curr.toISOString().split('T')[0];
      occupancy[isoYMD] = 0;
      curr.setDate(curr.getDate() + 1);
    }

    for (const s of schedules) {
      if (excludeScheduleId && s.id === excludeScheduleId) continue;
      if (s.vehicleReleasedAt) continue;
      if (!s.isBedridden) continue;

      const sStart = new Date(s.startDate);
      const sEnd = new Date(s.endDate);

      for (const dateYMD in occupancy) {
        const dObj = new Date(dateYMD);
        if (dObj >= sStart && dObj <= sEnd) {
          const tripType = s.tripType || (s.startDate === s.endDate ? 'ida_e_volta' : 'legacy');
          
          if (tripType === 'apenas_ida') {
            if (s.vehicleId === vehicleId) {
              occupancy[dateYMD] += 1;
            }
          } else if (tripType === 'apenas_retorno') {
            const actualRetVeh = s.returnVehicleId || s.vehicleId;
            if (actualRetVeh === vehicleId) {
              occupancy[dateYMD] += 1;
            }
          } else if (tripType === 'ida_e_volta') {
            if (s.vehicleId === vehicleId) {
              occupancy[dateYMD] += 1;
            } else if (s.returnVehicleId && s.returnVehicleId === vehicleId) {
              occupancy[dateYMD] += 1;
            }
          } else {
            const isReturnDate = dateYMD === s.endDate;
            const assignedVehicleId = isReturnDate ? (s.returnVehicleId || s.vehicleId) : s.vehicleId;
            
            if (assignedVehicleId === vehicleId) {
              occupancy[dateYMD] += 1;
            }
          }
        }
      }
    }

    return occupancy;
  };

  // Occupancy alert endpoint: Check if ALL vehicles are full on any date of interest
  app.get('/api/occupancy-check', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    const { date } = req.query as { date?: string };
    if (!date) return res.status(400).json({ error: 'Data não informada' });

    const vehicles = DatabaseManager.getVehicles();
    if (vehicles.length === 0) {
      return res.json({ allVehiclesFull: false, message: 'Nenhum veículo cadastrado ainda.' });
    }

    // Check vacancy for each vehicle on this specific date
    let allFull = true;
    const list = [];

    for (const v of vehicles) {
      const occupancy = getOccupancyOnDates(v.id, date, date);
      const blocked = isVehicleBlocked(DatabaseManager.getSchedules(), v.id, date);
      const booked = blocked ? v.maxPassengers : (occupancy[date] || 0);
      const vagasRestantes = v.maxPassengers - booked;
      list.push({
        id: v.id,
        model: v.model,
        plate: v.plate,
        capacity: v.maxPassengers,
        booked,
        full: vagasRestantes <= 0
      });

      if (vagasRestantes > 0) {
        allFull = false;
      }
    }

    res.json({
      allVehiclesFull: allFull,
      vehicles: list,
      date
    });
  });

  // Na regulação o histórico registra origem e destino (limite da coluna: 255)
  const describeRoute = (sched: Schedule, hospitals: Hospital[]): string => {
    const nameOf = (id?: string) => hospitals.find(h => h.id === id)?.name || id || 'Hospital Desconhecido';
    const destination = nameOf(sched.hospitalId);
    if (sched.tripType !== 'regulacao') return destination;
    return `${nameOf(sched.originHospitalId)} → ${destination}`.slice(0, 255);
  };

  const autoArchiveExpiredSchedules = () => {
    const schedules = DatabaseManager.getSchedules();
    const todayStr = getTodayString();

    for (const sched of [...schedules]) {
      if (sched.endDate < todayStr && !sched.isDeletionPending) {
        const vehicles = DatabaseManager.getVehicles();
        const hospitals = DatabaseManager.getHospitals();
        const vehicleObj = vehicles.find(v => v.id === sched.vehicleId);

        const vehicleDetails = vehicleObj ? `${vehicleObj.model} (${vehicleObj.plate})` : 'Veículo Desconhecido';
        const hospitalName = describeRoute(sched, hospitals);

        const historyItem: HistoryLog = {
          id: 'history-auto-' + Math.random().toString(36).substr(2, 9),
          patientName: sched.patientName,
          patientCpf: sched.patientCpf,
          patientContact: sched.patientContact,
          patientAddress: sched.patientAddress,
          appointmentTime: sched.appointmentTime,
          pickupLocation: sched.pickupLocation,
          companionName: sched.companionName,
          companion2Name: sched.companion2Name,
          companionPhone1: sched.companionPhone1,
          companionPhone2: sched.companionPhone2,
          driverName: DatabaseManager.getDrivers().find(d => d.id === sched.driverId)?.fullName,
          startDate: sched.startDate,
          endDate: sched.endDate,
          vehicleDetails,
          hospitalName,
          requestType: sched.recurrentTypeDetails ? `${sched.requestType} (${sched.recurrentTypeDetails})` : sched.requestType,
          createdByUserName: sched.createdByUserName,
          completedAt: new Date().toISOString(),
          completedByUserName: 'Sistema (Automático)',
          confirmationStatus: sched.confirmationStatus || 'pendente',
          confirmationUpdatedBy: sched.confirmationUpdatedBy,
          confirmationUpdatedAt: sched.confirmationUpdatedAt
        };

        DatabaseManager.saveHistory(historyItem);
        DatabaseManager.deleteSchedule(sched.id);
      }
    }
  };

  const checkPendingDeletions = () => {
    autoArchiveExpiredSchedules();
    const schedules = DatabaseManager.getSchedules();
    const now = new Date().getTime();
    const oneDayMs = 24 * 60 * 60 * 1000;

    for (const sched of [...schedules]) {
      if (sched.isDeletionPending && sched.deletionRequestedAt) {
        const requestedTime = new Date(sched.deletionRequestedAt).getTime();
        if (now - requestedTime >= oneDayMs) {
          const adminName = sched.deletedByAdminName || sched.deletionRequestedByUserName || 'Administrador';
          
          const vehicles = DatabaseManager.getVehicles();
          const hospitals = DatabaseManager.getHospitals();
          const vehicleObj = vehicles.find(v => v.id === sched.vehicleId);

          const vehicleDetails = vehicleObj ? `${vehicleObj.model} (${vehicleObj.plate})` : 'Veículo Desconhecido';
          const hospitalName = describeRoute(sched, hospitals);

          const historyItem: HistoryLog = {
            id: 'history-del-' + Math.random().toString(36).substr(2, 9),
            patientName: sched.patientName,
            patientCpf: sched.patientCpf,
            patientContact: sched.patientContact,
          patientAddress: sched.patientAddress,
          appointmentTime: sched.appointmentTime,
          pickupLocation: sched.pickupLocation,
            companionName: sched.companionName,
            companion2Name: sched.companion2Name,
            companionPhone1: sched.companionPhone1,
            companionPhone2: sched.companionPhone2,
            driverName: DatabaseManager.getDrivers().find(d => d.id === sched.driverId)?.fullName,
            startDate: sched.startDate,
            endDate: sched.endDate,
            vehicleDetails,
            hospitalName,
            requestType: sched.recurrentTypeDetails ? `${sched.requestType} (${sched.recurrentTypeDetails}) (EXCLUÍDO)` : `${sched.requestType} (EXCLUÍDO)`,
            createdByUserName: sched.createdByUserName,
            completedAt: new Date().toISOString(),
            completedByUserName: `Excluído por Administrador: ${adminName}`,
            confirmationStatus: sched.confirmationStatus || 'pendente',
            confirmationUpdatedBy: sched.confirmationUpdatedBy,
            confirmationUpdatedAt: sched.confirmationUpdatedAt
          };

          DatabaseManager.saveHistory(historyItem);
          DatabaseManager.deleteSchedule(sched.id);
        }
      }
    }
  };

  // Run pending deletions check
  checkPendingDeletions();
  // Check every minute in background
  setInterval(checkPendingDeletions, 60000);

  // Get active occupancy statistics for overlapping dates
  app.get('/api/schedules', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    checkPendingDeletions();
    res.json(DatabaseManager.getSchedules());
  });

  app.get('/api/schedules/history', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    checkPendingDeletions();
    res.json(DatabaseManager.getHistory());
  });

  app.post('/api/schedules', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    const { patientName, patientCpf, patientAddress, patientContact, pickupLocation, patientAge, patientProblemType, startDate, endDate, appointmentTime, destinationCity, tripType, vehicleId, returnVehicleId, driverId, returnDriverId, hospitalId, requestType, recurrentTypeDetails, companionName, companion2Name, companionPhone1, companionPhone2, isBedridden, originHospitalId, vehicleUnavailable } = req.body;
    
    if (!patientName?.trim() || !startDate || !endDate || !vehicleId || !hospitalId || !requestType) {
      return res.status(400).json({ error: 'Preencha o nome do paciente, a data, o veículo e o hospital.' });
    }

    const cleanCpf = (patientCpf || '').replace(/\D/g, '');
    if (cleanCpf && !validateCPF(cleanCpf)) {
      return res.status(400).json({ error: 'O CPF informado para o paciente é inválido. Por favor, digite um CPF válido com 11 dígitos.' });
    }

    const isRegulation = tripType === 'regulacao';
    if (isRegulation) {
      if (!originHospitalId?.trim()) {
        return res.status(400).json({ error: 'Informe o nome completo do hospital de origem da regulação.' });
      }
      if (originHospitalId.trim().toLocaleLowerCase('pt-BR') === hospitalId.trim().toLocaleLowerCase('pt-BR')) {
        return res.status(400).json({ error: 'O hospital de origem deve ser diferente do destino.' });
      }
      if (startDate !== endDate) {
        return res.status(400).json({ error: 'A regulação deve começar e terminar no mesmo dia.' });
      }
    }
    const blocksVehicle = isRegulation && Boolean(vehicleUnavailable);
    if (blocksVehicle && startDate !== getTodayString()) {
      return res.status(400).json({ error: 'O veículo só pode ser marcado como indisponível para o dia atual.' });
    }

    const vehicles = DatabaseManager.getVehicles();
    const vehicle = vehicles.find(v => v.id === vehicleId);
    if (!vehicle) {
      return res.status(404).json({ error: 'Veículo de ida não encontrado' });
    }
    if (vehicle.inRepair) {
      return res.status(400).json({ error: 'Este veículo está em conserto e não pode receber novos agendamentos.' });
    }

    const finalReturnVehicleId = isRegulation ? vehicleId : (returnVehicleId || vehicleId);
    const returnVehicle = vehicles.find(v => v.id === finalReturnVehicleId);
    if (!returnVehicle) {
      return res.status(404).json({ error: 'Veículo de volta não encontrado' });
    }
    if (returnVehicle.inRepair) {
      return res.status(400).json({ error: 'O veículo selecionado para retorno está em conserto.' });
    }
    if (!destinationCity?.trim()) {
      return res.status(400).json({ error: 'Informe a cidade de destino da viagem.' });
    }
    const cityConflict = hasVehicleCityConflict(DatabaseManager.getSchedules(), [vehicleId, finalReturnVehicleId], startDate, endDate, destinationCity);
    if (cityConflict) {
      return res.status(409).json({ error: `Este veículo já possui viagem para ${cityConflict.destinationCity} nesta data. Não é permitido misturar destinos: escolha outro veículo ou agende para outro dia.` });
    }

    // Veículo que saiu em regulação não recebe novas alocações na data
    const activeSchedules = DatabaseManager.getSchedules();
    if ((isVehicleBlocked(activeSchedules, vehicleId, startDate)) ||
        (isVehicleBlocked(activeSchedules, finalReturnVehicleId, endDate))) {
      return res.status(400).json({ error: 'Veículo indisponível nesta data: saiu em uma regulação.', datesFull: [startDate] });
    }

    // Bedridden checks
    if (isBedridden) {
      if (!isAmbulance(vehicle.type)) {
        return res.status(400).json({ error: 'Apenas ambulâncias possuem suporte para transporte de pacientes acamados. Por favor, selecione uma ambulância como veículo de ida.' });
      }
      if (finalReturnVehicleId !== vehicleId && !isAmbulance(returnVehicle.type)) {
        return res.status(400).json({ error: 'O veículo de volta selecionado deve ser uma ambulância para transportar paciente acamado.' });
      }

      const bedriddenOccupancy = getBedriddenOccupancyOnDates(vehicleId, startDate, endDate);
      const fullBedriddenDates: string[] = [];
      for (const dStr in bedriddenOccupancy) {
        if (finalReturnVehicleId !== vehicleId && startDate !== endDate && dStr === endDate) continue;
        const limit = vehicle.vagasAcamados || 1;
        if (bedriddenOccupancy[dStr] >= limit) {
          fullBedriddenDates.push(dStr);
        }
      }
      if (fullBedriddenDates.length > 0) {
        return res.status(400).json({
          error: `A ambulância selecionada (${vehicle.model}) já atingiu a capacidade máxima de vagas para pacientes acamados (${vehicle.vagasAcamados || 1} leito(s)) em algumas das datas!`,
          datesFull: fullBedriddenDates
        });
      }

      if (finalReturnVehicleId !== vehicleId) {
        const returnBedriddenOcc = getBedriddenOccupancyOnDates(finalReturnVehicleId, endDate, endDate);
        const returnLimit = returnVehicle.vagasAcamados || 1;
        if ((returnBedriddenOcc[endDate] || 0) >= returnLimit) {
          return res.status(400).json({
            error: `A ambulância de retorno (${returnVehicle.model}) já atingiu a capacidade máxima de vagas para acamados (${returnLimit} leito(s)) na data de volta!`,
            datesFull: [endDate]
          });
        }
      }
    }

    // Validate dates range validity
    if (new Date(startDate) > new Date(endDate)) {
      return res.status(400).json({ error: 'A data de ida não pode ser posterior à data de volta' });
    }

    // Calculate seats needed for this request (patient + companion if present)
    const seatsNeeded = 1 + (companionName?.trim() ? 1 : 0) + (companion2Name?.trim() ? 1 : 0);

    // Check outbound vehicle occupancy (on its active days)
    const outboundOccupancy = getOccupancyOnDates(vehicleId, startDate, endDate);
    const outboundFullDates: string[] = [];
    for (const dStr in outboundOccupancy) {
      // If return vehicle is different, we don't occupy outbound vehicle on return date
      if (finalReturnVehicleId !== vehicleId && startDate !== endDate && dStr === endDate) continue;
      
      const booked = outboundOccupancy[dStr];
      if (booked + seatsNeeded > vehicle.maxPassengers) {
        outboundFullDates.push(dStr);
      }
    }

    if (outboundFullDates.length > 0) {
      return res.status(400).json({ 
        error: `O veículo de ida (${vehicle.model}) não possui vagas suficientes (${seatsNeeded} vaga(s) requerida(s) para paciente${seatsNeeded === 2 ? ' e acompanhante' : ''}) em algumas das datas selecionadas!`,
        datesFull: outboundFullDates
      });
    }

    // Check return vehicle occupancy (on the return date, if different)
    if (finalReturnVehicleId !== vehicleId) {
      const returnOccupancy = getOccupancyOnDates(finalReturnVehicleId, endDate, endDate);
      const bookedReturn = returnOccupancy[endDate] || 0;
      if (bookedReturn + seatsNeeded > returnVehicle.maxPassengers) {
        return res.status(400).json({
          error: `O veículo de volta (${returnVehicle.model}) não possui vagas suficientes (${seatsNeeded} vaga(s) requerida(s)) na data de volta (${endDate.split('-').reverse().join('/')})!`,
          datesFull: [endDate]
        });
      }
    }

    const newSchedule: Schedule = {
      id: 'schedule-' + Math.random().toString(36).substr(2, 9),
      patientName: patientName.trim(),
      patientCpf: formatCPF(cleanCpf),
      patientAddress: patientAddress?.trim() || undefined,
      patientContact: patientContact?.trim() || undefined,
      pickupLocation: pickupLocation === 'casa' || pickupLocation === 'casa_apoio' ? pickupLocation : undefined,
      patientAge: patientAge !== undefined && patientAge !== null && patientAge !== '' ? Number(patientAge) : undefined,
      patientProblemType: patientProblemType?.trim() || undefined,
      startDate,
      endDate,
      appointmentTime: appointmentTime || undefined,
      destinationCity: destinationCity.trim(),
      tripType: tripType || 'ida_e_volta',
      vehicleId,
      returnVehicleId: finalReturnVehicleId !== vehicleId ? finalReturnVehicleId : undefined,
      driverId: driverId || undefined,
      returnDriverId: returnDriverId || undefined,
      hospitalId,
      originHospitalId: isRegulation ? originHospitalId : undefined,
      vehicleUnavailable: blocksVehicle,
      requestType: requestType as RequestMedicalType,
      recurrentTypeDetails: requestType === 'Procedimento especializado recorrente' ? recurrentTypeDetails : undefined,
      createdByUserId: user.id,
      createdByUserName: user.name,
      createdAt: new Date().toISOString(),
      companionName: companionName || undefined,
      companion2Name: companion2Name || undefined,
      companionPhone1: companionPhone1 || undefined,
      companionPhone2: companionPhone2 || undefined,
      isBedridden: Boolean(isBedridden)
    };

    DatabaseManager.saveSchedule(newSchedule);
    res.status(201).json(newSchedule);
  });

  // Permite que Administradores e Coordenadores ajustem apenas veículo/motorista
  // quando houver imprevistos no dia da viagem, sem alterar os demais dados do agendamento.
  app.patch('/api/schedules/:id/assignment', (req, res) => {
    const user = getRequestUser(req);
    if (!user || (user.profile !== 'Administrador' && user.profile !== 'Coordenador')) {
      return res.status(403).json({ error: 'Apenas administradores e coordenadores podem alterar veículo e motorista.' });
    }

    const scheduleId = req.params.id;
    const schedule = DatabaseManager.getSchedules().find(item => item.id === scheduleId);
    if (!schedule) {
      return res.status(404).json({ error: 'Agendamento não encontrado.' });
    }
    if (schedule.isDeletionPending) {
      return res.status(400).json({ error: 'Não é possível alterar um agendamento com exclusão pendente.' });
    }

    const { vehicleId, driverId } = req.body;
    if (!vehicleId) {
      return res.status(400).json({ error: 'Selecione um veículo.' });
    }
    const vehicle = DatabaseManager.getVehicles().find(item => item.id === vehicleId);
    if (!vehicle) {
      return res.status(404).json({ error: 'Veículo não encontrado.' });
    }
    if (vehicle.inRepair && vehicle.id !== schedule.vehicleId) {
      return res.status(400).json({ error: 'Este veículo está em conserto e não pode receber novas destinações.' });
    }
    if (driverId && !DatabaseManager.getDrivers().some(item => item.id === driverId)) {
      return res.status(404).json({ error: 'Motorista não encontrado.' });
    }

    const cityConflict = hasVehicleCityConflict(DatabaseManager.getSchedules(), [vehicleId, schedule.returnVehicleId || vehicleId], schedule.startDate, schedule.endDate, schedule.destinationCity || '', schedule.id);
    if (cityConflict) {
      return res.status(409).json({ error: `Este veículo já possui viagem para ${cityConflict.destinationCity} nesta data. Não é permitido misturar destinos.` });
    }

    const previousVehicleId = schedule.vehicleId;
    const previousDriverId = schedule.driverId;
    schedule.vehicleId = vehicleId;
    schedule.driverId = driverId || undefined;
    if (!schedule.returnVehicleId || schedule.returnVehicleId === previousVehicleId) {
      schedule.returnVehicleId = vehicleId;
    }
    if (!schedule.returnDriverId || schedule.returnDriverId === previousDriverId) {
      schedule.returnDriverId = driverId || undefined;
    }

    DatabaseManager.saveSchedule(schedule);
    return res.json({ message: 'Veículo e motorista atualizados com sucesso.', schedule });
  });

  // Permite que coordenadores destinem motorista a viagens já arquivadas no histórico.
  app.patch('/api/history/:id/driver', (req, res) => {
    const user = getRequestUser(req);
    if (!user || (user.profile !== 'Administrador' && user.profile !== 'Coordenador')) return res.status(403).json({ error: 'Apenas coordenadores e administradores podem destinar motorista.' });
    const historyItem = DatabaseManager.getHistory().find(item => item.id === req.params.id);
    if (!historyItem) return res.status(404).json({ error: 'Viagem não encontrada no histórico.' });
    const { driverId } = req.body;
    const driver = DatabaseManager.getDrivers().find(item => item.id === driverId);
    if (!driver) return res.status(404).json({ error: 'Selecione um motorista válido.' });
    historyItem.driverName = driver.fullName;
    historyItem.driverAssignedBy = user.name;
    DatabaseManager.saveHistory(historyItem);
    return res.json({ message: 'Motorista destinado e registrado no histórico.', history: historyItem });
  });

  app.put('/api/schedules/:id', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    const schedId = req.params.id;
    const schedules = DatabaseManager.getSchedules();
    const existingSched = schedules.find(s => s.id === schedId);

    if (!existingSched) {
      return res.status(440).json({ error: 'Agendamento não encontrado' });
    }

    if (user.profile !== 'Administrador' && user.profile !== 'Coordenador' && existingSched.createdByUserId !== user.id) {
      return res.status(403).json({ error: 'Permissão negada para editar este agendamento.' });
    }

    const { patientName, patientCpf, patientAddress, patientContact, pickupLocation, patientAge, patientProblemType, startDate, endDate, appointmentTime, destinationCity, tripType, vehicleId, returnVehicleId, driverId, returnDriverId, hospitalId, requestType, recurrentTypeDetails, companionName, companion2Name, companionPhone1, companionPhone2, isBedridden, originHospitalId, vehicleUnavailable } = req.body;
    
    if (!patientName?.trim() || !startDate || !endDate || !vehicleId || !hospitalId || !requestType) {
      return res.status(400).json({ error: 'Preencha o nome do paciente, a data, o veículo e o hospital.' });
    }

    const cleanCpf = (patientCpf || '').replace(/\D/g, '');
    if (cleanCpf && !validateCPF(cleanCpf)) {
      return res.status(400).json({ error: 'O CPF informado para o paciente é inválido. Por favor, digite um CPF válido com 11 dígitos.' });
    }

    const isRegulation = tripType === 'regulacao';
    if (isRegulation) {
      if (!originHospitalId?.trim()) {
        return res.status(400).json({ error: 'Informe o nome completo do hospital de origem da regulação.' });
      }
      if (originHospitalId.trim().toLocaleLowerCase('pt-BR') === hospitalId.trim().toLocaleLowerCase('pt-BR')) {
        return res.status(400).json({ error: 'O hospital de origem deve ser diferente do destino.' });
      }
      if (startDate !== endDate) {
        return res.status(400).json({ error: 'A regulação deve começar e terminar no mesmo dia.' });
      }
    }
    const blocksVehicle = isRegulation && Boolean(vehicleUnavailable);
    const sameAllocation = existingSched.vehicleId === vehicleId && existingSched.startDate === startDate;
    const keepsBlock = sameAllocation && !!existingSched.vehicleUnavailable;
    if (blocksVehicle && !keepsBlock && startDate !== getTodayString()) {
      return res.status(400).json({ error: 'O veículo só pode ser marcado como indisponível para o dia atual.' });
    }
    // Liberado = esteve bloqueado e voltou; a viagem deixa de ocupar vagas
    const releasedAt = isRegulation && sameAllocation && !blocksVehicle
      ? (existingSched.vehicleUnavailable ? new Date().toISOString() : existingSched.vehicleReleasedAt)
      : undefined;

    const vehicles = DatabaseManager.getVehicles();
    const vehicle = vehicles.find(v => v.id === vehicleId);
    if (!vehicle) {
      return res.status(404).json({ error: 'Veículo de ida não cadastrado' });
    }
    if (vehicle.inRepair && vehicle.id !== existingSched.vehicleId) {
      return res.status(400).json({ error: 'Este veículo está em conserto e não pode receber novos agendamentos.' });
    }

    const finalReturnVehicleId = isRegulation ? vehicleId : (returnVehicleId || vehicleId);
    const returnVehicle = vehicles.find(v => v.id === finalReturnVehicleId);
    if (!returnVehicle) {
      return res.status(404).json({ error: 'Veículo de volta não cadastrado' });
    }
    if (returnVehicle.inRepair && returnVehicle.id !== (existingSched.returnVehicleId || existingSched.vehicleId)) {
      return res.status(400).json({ error: 'O veículo selecionado para retorno está em conserto.' });
    }
    if (!destinationCity?.trim()) {
      return res.status(400).json({ error: 'Informe a cidade de destino da viagem.' });
    }
    const cityConflict = hasVehicleCityConflict(DatabaseManager.getSchedules(), [vehicleId, finalReturnVehicleId], startDate, endDate, destinationCity, schedId);
    if (cityConflict) {
      return res.status(409).json({ error: `Este veículo já possui viagem para ${cityConflict.destinationCity} nesta data. Não é permitido misturar destinos: escolha outro veículo ou agende para outro dia.` });
    }

    // Veículo que saiu em regulação não recebe novas alocações na data
    const activeSchedules = DatabaseManager.getSchedules();
    if ((!(existingSched.vehicleId === vehicleId && existingSched.startDate === startDate) && isVehicleBlocked(activeSchedules, vehicleId, startDate, schedId)) ||
        (!((existingSched.returnVehicleId || existingSched.vehicleId) === finalReturnVehicleId && existingSched.endDate === endDate) && isVehicleBlocked(activeSchedules, finalReturnVehicleId, endDate, schedId))) {
      return res.status(400).json({ error: 'Veículo indisponível nesta data: saiu em uma regulação.', datesFull: [startDate] });
    }

    // Bedridden checks
    if (isBedridden && !releasedAt) {
      if (!isAmbulance(vehicle.type)) {
        return res.status(400).json({ error: 'Apenas ambulâncias possuem suporte para transporte de pacientes acamados. Por favor, selecione uma ambulância como veículo de ida.' });
      }
      if (finalReturnVehicleId !== vehicleId && !isAmbulance(returnVehicle.type)) {
        return res.status(400).json({ error: 'O veículo de volta selecionado deve ser uma ambulância para transportar paciente acamado.' });
      }

      const bedriddenOccupancy = getBedriddenOccupancyOnDates(vehicleId, startDate, endDate, schedId);
      const fullBedriddenDates: string[] = [];
      for (const dStr in bedriddenOccupancy) {
        if (finalReturnVehicleId !== vehicleId && startDate !== endDate && dStr === endDate) continue;
        const limit = vehicle.vagasAcamados || 1;
        if (bedriddenOccupancy[dStr] >= limit) {
          fullBedriddenDates.push(dStr);
        }
      }
      if (fullBedriddenDates.length > 0) {
        return res.status(400).json({
          error: `A ambulância selecionada (${vehicle.model}) já atingiu a capacidade máxima de vagas para pacientes acamados (${vehicle.vagasAcamados || 1} leito(s)) em algumas das datas!`,
          datesFull: fullBedriddenDates
        });
      }

      if (finalReturnVehicleId !== vehicleId) {
        const returnBedriddenOcc = getBedriddenOccupancyOnDates(finalReturnVehicleId, endDate, endDate, schedId);
        const returnLimit = returnVehicle.vagasAcamados || 1;
        if ((returnBedriddenOcc[endDate] || 0) >= returnLimit) {
          return res.status(400).json({
            error: `A ambulância de retorno (${returnVehicle.model}) já atingiu a capacidade máxima de vagas para acamados (${returnLimit} leito(s)) na data de volta!`,
            datesFull: [endDate]
          });
        }
      }
    }

    // Calculate seats needed for this request (patient + companion if present)
    const seatsNeeded = 1 + (companionName?.trim() ? 1 : 0) + (companion2Name?.trim() ? 1 : 0);

    // Check outbound vehicle occupancy, exclude this scheduling
    const outboundOccupancy = getOccupancyOnDates(vehicleId, startDate, endDate, schedId);
    const outboundFullDates: string[] = [];
    for (const dStr in outboundOccupancy) {
      if (finalReturnVehicleId !== vehicleId && startDate !== endDate && dStr === endDate) continue;
      
      const booked = outboundOccupancy[dStr];
      if (!releasedAt && booked + seatsNeeded > vehicle.maxPassengers) {
        outboundFullDates.push(dStr);
      }
    }

    if (outboundFullDates.length > 0) {
      return res.status(400).json({ 
        error: `O veículo de ida (${vehicle.model}) não possui vagas suficientes (${seatsNeeded} vaga(s) requerida(s)) em algumas das datas especificadas!`,
        datesFull: outboundFullDates
      });
    }

    // Check return vehicle occupancy, exclude this scheduling
    if (finalReturnVehicleId !== vehicleId) {
      const returnOccupancy = getOccupancyOnDates(finalReturnVehicleId, endDate, endDate, schedId);
      const bookedReturn = returnOccupancy[endDate] || 0;
      if (bookedReturn + seatsNeeded > returnVehicle.maxPassengers) {
        return res.status(400).json({
          error: `O veículo de volta (${returnVehicle.model}) não possui vagas suficientes (${seatsNeeded} vaga(s) requerida(s)) na data de volta (${endDate.split('-').reverse().join('/')})!`,
          datesFull: [endDate]
        });
      }
    }

    // Registra auditoria apenas dos campos que realmente foram alterados.
    const auditFields: Array<[string, string, unknown, unknown]> = [
      ['Nome do paciente', 'patientName', existingSched.patientName, patientName.trim()],
      ['CPF do paciente', 'patientCpf', existingSched.patientCpf || '', formatCPF(cleanCpf)],
      ['Endereço', 'patientAddress', existingSched.patientAddress || '', patientAddress?.trim() || ''],
      ['Contato do paciente', 'patientContact', existingSched.patientContact || '', patientContact?.trim() || ''],
      ['Local de espera', 'pickupLocation', existingSched.pickupLocation || '', pickupLocation || ''],
      ['Idade do paciente', 'patientAge', existingSched.patientAge ?? '', patientAge !== undefined && patientAge !== null && patientAge !== '' ? Number(patientAge) : ''],
      ['Tipo de problema', 'patientProblemType', existingSched.patientProblemType || '', patientProblemType?.trim() || ''],
      ['Data da viagem', 'startDate', existingSched.startDate, startDate],
      ['Data de retorno', 'endDate', existingSched.endDate, endDate],
      ['Horário de atendimento', 'appointmentTime', existingSched.appointmentTime || '', appointmentTime || ''],
      ['Cidade de destino', 'destinationCity', existingSched.destinationCity || '', destinationCity.trim()],
      ['Tipo de viagem', 'tripType', existingSched.tripType || 'ida_e_volta', tripType || 'ida_e_volta'],
      ['Veículo', 'vehicleId', existingSched.vehicleId, vehicleId],
      ['Veículo de retorno', 'returnVehicleId', existingSched.returnVehicleId || existingSched.vehicleId, finalReturnVehicleId],
      ['Motorista', 'driverId', existingSched.driverId || '', driverId || ''],
      ['Motorista de retorno', 'returnDriverId', existingSched.returnDriverId || '', returnDriverId || ''],
      ['Hospital', 'hospitalId', existingSched.hospitalId, hospitalId],
      ['Tipo de solicitação', 'requestType', existingSched.requestType, requestType],
      ['Detalhes recorrentes', 'recurrentTypeDetails', existingSched.recurrentTypeDetails || '', requestType === 'Procedimento especializado recorrente' ? recurrentTypeDetails : ''],
      ['Acompanhante 1', 'companionName', existingSched.companionName || '', companionName || ''],
      ['Acompanhante 2', 'companion2Name', existingSched.companion2Name || '', companion2Name || ''],
      ['Contato do acompanhante 1', 'companionPhone1', existingSched.companionPhone1 || '', companionPhone1 || ''],
      ['Contato do acompanhante 2', 'companionPhone2', existingSched.companionPhone2 || '', companionPhone2 || ''],
      ['Paciente acamado', 'isBedridden', Boolean(existingSched.isBedridden), Boolean(isBedridden)],
      ['Hospital de origem', 'originHospitalId', existingSched.originHospitalId || '', isRegulation ? originHospitalId : ''],
      ['Veículo indisponível na data', 'vehicleUnavailable', Boolean(existingSched.vehicleUnavailable), blocksVehicle]
    ];
    const changes = auditFields
      .filter(([, , before, after]) => String(before ?? '') !== String(after ?? ''))
      .map(([label, key, before, after]) => {
        const display = (value: unknown, field: string): string => {
          if (value === '' || value === undefined || value === null) return 'Não informado';
          if (field === 'vehicleId' || field === 'returnVehicleId') {
            const v = vehicles.find(item => item.id === String(value));
            return v ? `${v.brand} ${v.model} (${v.plate})` : String(value);
          }
          if (field === 'driverId' || field === 'returnDriverId') {
            return DatabaseManager.getDrivers().find(item => item.id === String(value))?.fullName || String(value);
          }
          if (field === 'hospitalId') return DatabaseManager.getHospitals().find(item => item.id === String(value))?.name || String(value);
          if (field === 'pickupLocation') return value === 'casa' ? 'Em casa' : value === 'casa_apoio' ? 'Casa de Apoio' : 'Não informado';
          if (field === 'startDate' || field === 'endDate') return String(value).split('-').reverse().join('/');
          if (field === 'isBedridden' || field === 'vehicleUnavailable') return value ? 'Sim' : 'Não';
          return String(value);
        };
        return { field: label, before: display(before, key), after: display(after, key) };
      });

    if (changes.length > 0) {
      existingSched.editHistory = [...(existingSched.editHistory || []), {
        editedByUserId: user.id,
        editedByUserName: user.name,
        editedAt: new Date().toISOString(),
        changes
      }];
    }

    // Update fields
    existingSched.patientName = patientName.trim();
    existingSched.patientCpf = formatCPF(cleanCpf);
    existingSched.patientAddress = patientAddress?.trim() || undefined;
    existingSched.patientContact = patientContact?.trim() || undefined;
    existingSched.pickupLocation = pickupLocation === 'casa' || pickupLocation === 'casa_apoio' ? pickupLocation : undefined;
    existingSched.patientAge = patientAge !== undefined && patientAge !== null && patientAge !== '' ? Number(patientAge) : undefined;
    existingSched.patientProblemType = patientProblemType?.trim() || undefined;
    existingSched.startDate = startDate;
    existingSched.endDate = endDate;
    existingSched.appointmentTime = appointmentTime || undefined;
    existingSched.destinationCity = destinationCity.trim();
    existingSched.tripType = tripType || 'ida_e_volta';
    existingSched.vehicleId = vehicleId;
    existingSched.returnVehicleId = finalReturnVehicleId !== vehicleId ? finalReturnVehicleId : undefined;
    existingSched.driverId = driverId || undefined;
    existingSched.returnDriverId = returnDriverId || undefined;
    existingSched.hospitalId = hospitalId;
    existingSched.originHospitalId = isRegulation ? originHospitalId : undefined;
    existingSched.vehicleUnavailable = blocksVehicle;
    existingSched.vehicleReleasedAt = releasedAt;
    existingSched.requestType = requestType as RequestMedicalType;
    existingSched.recurrentTypeDetails = requestType === 'Procedimento especializado recorrente' ? recurrentTypeDetails : undefined;
    existingSched.companionName = companionName || undefined;
    existingSched.companion2Name = companion2Name || undefined;
    existingSched.companionPhone1 = companionPhone1 || undefined;
    existingSched.companionPhone2 = companionPhone2 || undefined;
    existingSched.isBedridden = Boolean(isBedridden);
    
    DatabaseManager.saveSchedule(existingSched);
    res.json(existingSched);
  });

  // Concluir viagem (Dar Baixa)
  app.post('/api/schedules/:id/conclude', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    const schedId = req.params.id;
    const schedules = DatabaseManager.getSchedules();
    const sched = schedules.find(s => s.id === schedId);

    if (!sched) {
      return res.status(404).json({ error: 'Agendamento não encontrado' });
    }

    // Apenas quem criou ou Admin pode dar a baixa
    if (sched.createdByUserId !== user.id && user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Permissão negada. Apenas quem criou este agendamento ou um Administrador pode efetuar a baixa.' });
    }

    // Valida se a viagem já terminou (after return date)
    // "Após a data de retorno da viagem, o responsável deverá receber notificação e dar baixa"
    const todayStr = getTodayString();
    if (sched.endDate > todayStr) {
      return res.status(400).json({ error: `Este agendamento só pode ser baixado após a data de retorno (${sched.endDate})` });
    }

    // Recover vehicle and hospital info for the audit log
    const vehicles = DatabaseManager.getVehicles();
    const hospitals = DatabaseManager.getHospitals();
    const vehicleObj = vehicles.find(v => v.id === sched.vehicleId);

    const vehicleDetails = vehicleObj ? `${vehicleObj.model} (${vehicleObj.plate})` : 'Veículo Desconhecido';
    const hospitalName = describeRoute(sched, hospitals);

    // Move to history
    const historyItem: HistoryLog = {
      id: 'history-' + Math.random().toString(36).substr(2, 9),
      patientName: sched.patientName,
      patientCpf: sched.patientCpf,
      patientContact: sched.patientContact,
          patientAddress: sched.patientAddress,
      appointmentTime: sched.appointmentTime,
      pickupLocation: sched.pickupLocation,
      companionName: sched.companionName,
      companion2Name: sched.companion2Name,
      companionPhone1: sched.companionPhone1,
      companionPhone2: sched.companionPhone2,
      driverName: DatabaseManager.getDrivers().find(d => d.id === sched.driverId)?.fullName,
      startDate: sched.startDate,
      endDate: sched.endDate,
      vehicleDetails,
      hospitalName,
      requestType: sched.recurrentTypeDetails ? `${sched.requestType} (${sched.recurrentTypeDetails})` : sched.requestType,
      createdByUserName: sched.createdByUserName,
      completedAt: new Date().toISOString(),
      completedByUserName: user.name,
      confirmationStatus: sched.confirmationStatus || 'pendente',
      confirmationUpdatedBy: sched.confirmationUpdatedBy,
      confirmationUpdatedAt: sched.confirmationUpdatedAt,
      editHistory: sched.editHistory || []
    };

    // Remove from active schedules
    DatabaseManager.deleteSchedule(schedId);
    // Save to history
    DatabaseManager.saveHistory(historyItem);

    res.json({ message: 'Baixa da viagem realizada com sucesso! Registro armazenado no histórico.', history: historyItem });
  });

  // DELETIONS FOR ALL ENTITY TYPES (ADMIN ONLY)

  // 1. Delete User (Apenas administradores)
  app.delete('/api/users/:id', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem excluir usuários cadastrados.' });
    }

    const targetId = req.params.id;
    const users = DatabaseManager.getUsers();
    const targetUser = users.find(u => u.id === targetId);

    if (!targetUser) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    if (targetUser.username === 'admin' || targetUser.id === user.id) {
      return res.status(400).json({ error: 'Não é possível excluir o administrador principal ou a sua própria conta.' });
    }

    DatabaseManager.deleteUser(targetId);
    res.json({ message: 'Usuário excluído com sucesso.' });
  });

  // 2. Delete Vehicle (Apenas administradores)
  app.delete('/api/vehicles/:id', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem excluir veículos.' });
    }

    const targetId = req.params.id;
    const vehicles = DatabaseManager.getVehicles();
    const targetVehicle = vehicles.find(v => v.id === targetId);

    if (!targetVehicle) {
      return res.status(404).json({ error: 'Veículo não encontrado.' });
    }

    DatabaseManager.deleteVehicle(targetId);
    res.json({ message: 'Veículo excluído com sucesso.' });
  });

  // 3. Delete Driver (Apenas administradores)
  app.delete('/api/drivers/:id', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem excluir motoristas.' });
    }

    const targetId = req.params.id;
    const drivers = DatabaseManager.getDrivers();
    const targetDriver = drivers.find(d => d.id === targetId);

    if (!targetDriver) {
      return res.status(404).json({ error: 'Motorista não encontrado.' });
    }

    DatabaseManager.deleteDriver(targetId);
    res.json({ message: 'Motorista excluído com sucesso.' });
  });

  // 4. Delete Hospital (Apenas administradores)
  app.delete('/api/hospitals/:id', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem excluir hospitais.' });
    }

    const targetId = req.params.id;
    const hospitals = DatabaseManager.getHospitals();
    const targetHospital = hospitals.find(h => h.id === targetId);

    if (!targetHospital) {
      return res.status(404).json({ error: 'Hospital não encontrado.' });
    }

    DatabaseManager.deleteHospital(targetId);
    res.json({ message: 'Hospital excluído com sucesso.' });
  });

  // Vehicle Checklists API Endpoints
  app.get('/api/checklists', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });
    res.json(DatabaseManager.getChecklists());
  });

  // POST /api/checklists - Criar checklist inicial (Saída) ou checklist completo
  app.post('/api/checklists', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    const chk = req.body;
    if (!chk.vehicleId || !chk.vehicleModelPlate || !chk.date || chk.initialKm === undefined) {
      return res.status(400).json({ error: 'Dados obrigatórios da saída do veículo ausentes (Veículo, Data, Quilometragem inicial).' });
    }

    if (!chk.combustivelInicial) {
      return res.status(400).json({ error: 'É OBRIGATÓRIO informar o nível de combustível inicial no momento em que pegou o veículo.' });
    }

    if (!chk.fotoPainelCombustivelInicial) {
      return res.status(400).json({ error: 'É OBRIGATÓRIO enviar a foto do painel de combustível no momento em que pegou o veículo.' });
    }

    if (!chk.fotoFrente || !chk.fotoFundo || !chk.fotoLateralEsquerda || !chk.fotoLateralDireita) {
      return res.status(400).json({ error: 'É OBRIGATÓRIO enviar todas as 4 fotos do veículo na saída (Frente, Fundo/Traseira, Lateral Esquerda e Lateral Direita).' });
    }

    const isCompletingImmediately = chk.finalKm !== undefined && chk.finalKm !== null && chk.finalKm !== '';

    if (isCompletingImmediately) {
      if (Number(chk.finalKm) < Number(chk.initialKm)) {
        return res.status(400).json({ error: 'A quilometragem final não pode ser menor que a quilometragem inicial.' });
      }
      if (!chk.fotoKmFinal) {
        return res.status(400).json({ error: 'É OBRIGATÓRIO enviar a foto do painel/odômetro com a quilometragem final ao devolver o veículo.' });
      }
      if (!chk.combustivelFinal) {
        return res.status(400).json({ error: 'É OBRIGATÓRIO informar o nível de combustível final na devolução do veículo.' });
      }
      if (!chk.fotoPainelCombustivelFinal) {
        return res.status(400).json({ error: 'É OBRIGATÓRIO enviar a foto do painel de combustível final na devolução do veículo.' });
      }
      if (chk.houveAbastecimento && (!chk.abastecimentoLitros || Number(chk.abastecimentoLitros) <= 0)) {
        return res.status(400).json({ error: 'Como houve abastecimento, por favor informe a quantidade em litros (L).' });
      }
      if (chk.houveIncidente && !chk.descricaoIncidente?.trim()) {
        return res.status(400).json({ error: 'Por favor, descreva detalhadamente o incidente ocorrido com o veículo.' });
      }
    }

    const newChecklist: VehicleChecklist = {
      id: chk.id || 'checklist-' + Math.random().toString(36).substr(2, 9),
      vehicleId: chk.vehicleId,
      vehicleModelPlate: chk.vehicleModelPlate,
      date: chk.date,
      status: isCompletingImmediately ? 'concluido' : 'em_andamento',
      initialKm: Number(chk.initialKm),
      combustivelInicial: chk.combustivelInicial,
      fotoPainelCombustivelInicial: chk.fotoPainelCombustivelInicial,
      oleo: !!chk.oleo,
      agua: !!chk.agua,
      oxigenio: !!chk.oxigenio,
      parabrisa: !!chk.parabrisa,
      luzRe: !!chk.luzRe,
      arCondicionado: !!chk.arCondicionado,
      documento: !!chk.documento,
      piscas: !!chk.piscas,
      retrovisores: !!chk.retrovisores,
      sirene: !!chk.sirene,
      marcadorCombustivel: !!chk.marcadorCombustivel,
      chaveRodas: !!chk.chaveRodas,
      macaco: !!chk.macaco,
      buzina: !!chk.buzina,
      farois: !!chk.farois,
      saidaHorario: chk.saidaHorario || '',
      saidaDestino: chk.saidaDestino || '',
      saidaCidade: chk.saidaCidade || '',
      fotoFrente: chk.fotoFrente || '',
      fotoFundo: chk.fotoFundo || '',
      fotoLateralEsquerda: chk.fotoLateralEsquerda || '',
      fotoLateralDireita: chk.fotoLateralDireita || '',
      finalKm: isCompletingImmediately ? Number(chk.finalKm) : undefined,
      fotoKmFinal: chk.fotoKmFinal || undefined,
      combustivelFinal: chk.combustivelFinal || undefined,
      fotoPainelCombustivelFinal: chk.fotoPainelCombustivelFinal || undefined,
      houveAbastecimento: !!chk.houveAbastecimento,
      abastecimentoLitros: chk.abastecimentoLitros ? Number(chk.abastecimentoLitros) : undefined,
      abastecimentoValor: chk.abastecimentoValor ? Number(chk.abastecimentoValor) : undefined,
      abastecimentoPosto: chk.abastecimentoPosto || undefined,
      abastecimentoComprovanteFoto: chk.abastecimentoComprovanteFoto || undefined,
      houveIncidente: !!chk.houveIncidente,
      descricaoIncidente: chk.descricaoIncidente || undefined,
      fotoIncidente: chk.fotoIncidente || undefined,
      retornoHorario: chk.retornoHorario || undefined,
      retornoData: chk.retornoData || (isCompletingImmediately ? chk.date : undefined),
      completedAt: isCompletingImmediately ? new Date().toISOString() : undefined,
      driverUserId: user.id,
      driverUserName: user.name,
      createdAt: new Date().toISOString()
    };

    DatabaseManager.saveChecklist(newChecklist);
    res.status(201).json(newChecklist);
  });

  // PUT /api/checklists/:id/complete - Concluir o checklist no momento da devolução do veículo
  app.put('/api/checklists/:id/complete', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    const id = req.params.id;
    const checklists = DatabaseManager.getChecklists();
    const existingChk = checklists.find(c => c.id === id);

    if (!existingChk) {
      return res.status(404).json({ error: 'Checklist não encontrado.' });
    }

    const {
      finalKm,
      fotoKmFinal,
      combustivelFinal,
      fotoPainelCombustivelFinal,
      houveAbastecimento,
      abastecimentoLitros,
      abastecimentoValor,
      abastecimentoPosto,
      abastecimentoComprovanteFoto,
      houveIncidente,
      descricaoIncidente,
      fotoIncidente,
      retornoHorario,
      retornoData
    } = req.body;

    if (finalKm === undefined || finalKm === null || finalKm === '') {
      return res.status(400).json({ error: 'É OBRIGATÓRIO informar a quilometragem final (KM) na devolução do veículo.' });
    }

    if (Number(finalKm) < Number(existingChk.initialKm)) {
      return res.status(400).json({ error: `A quilometragem final (${finalKm} KM) não pode ser menor que a quilometragem inicial (${existingChk.initialKm} KM).` });
    }

    if (!fotoKmFinal) {
      return res.status(400).json({ error: 'É OBRIGATÓRIO enviar a foto do odômetro/painel com a quilometragem final.' });
    }

    if (!combustivelFinal) {
      return res.status(400).json({ error: 'É OBRIGATÓRIO informar o nível de combustível na devolução do veículo.' });
    }

    if (!fotoPainelCombustivelFinal) {
      return res.status(400).json({ error: 'É OBRIGATÓRIO enviar a foto do painel de combustível no momento da devolução.' });
    }

    if (houveAbastecimento && (!abastecimentoLitros || Number(abastecimentoLitros) <= 0)) {
      return res.status(400).json({ error: 'Como houve abastecimento, por favor informe a quantidade em litros (L).' });
    }

    if (houveIncidente && !descricaoIncidente?.trim()) {
      return res.status(400).json({ error: 'Por favor, descreva detalhadamente o incidente ocorrido com o veículo.' });
    }

    const updatedChecklist: VehicleChecklist = {
      ...existingChk,
      status: 'concluido',
      finalKm: Number(finalKm),
      fotoKmFinal,
      combustivelFinal,
      fotoPainelCombustivelFinal,
      houveAbastecimento: !!houveAbastecimento,
      abastecimentoLitros: abastecimentoLitros ? Number(abastecimentoLitros) : undefined,
      abastecimentoValor: abastecimentoValor ? Number(abastecimentoValor) : undefined,
      abastecimentoPosto: abastecimentoPosto || undefined,
      abastecimentoComprovanteFoto: abastecimentoComprovanteFoto || undefined,
      houveIncidente: !!houveIncidente,
      descricaoIncidente: descricaoIncidente?.trim() || undefined,
      fotoIncidente: fotoIncidente || undefined,
      retornoHorario: retornoHorario || new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
      retornoData: retornoData || new Date().toISOString().split('T')[0],
      completedAt: new Date().toISOString()
    };

    DatabaseManager.saveChecklist(updatedChecklist);
    res.json(updatedChecklist);
  });

  app.delete('/api/checklists/:id', (req, res) => {
    const user = getRequestUser(req);
    if (!user || (user.profile !== 'Administrador' && user.profile !== 'Coordenador')) {
      return res.status(403).json({ error: 'Apenas administradores e coordenadores podem excluir checklists.' });
    }

    const id = req.params.id;
    DatabaseManager.deleteChecklist(id);
    res.json({ message: 'Checklist excluído com sucesso.' });
  });

  // Delete History Log (Apenas administradores)
  app.delete('/api/schedules/history/:id', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem excluir registros do histórico.' });
    }

    const targetId = req.params.id;
    const history = DatabaseManager.getHistory();
    const targetItem = history.find(h => h.id === targetId);

    if (!targetItem) {
      return res.status(404).json({ error: 'Registro de histórico não encontrado.' });
    }

    DatabaseManager.deleteHistory(targetId);
    res.json({ message: 'Registro de histórico excluído com sucesso.' });
  });

  // 5. Delete Schedule (Apenas administradores)
  app.delete('/api/schedules/:id', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem excluir agendamentos.' });
    }

    const schedId = req.params.id;
    const schedules = DatabaseManager.getSchedules();
    const sched = schedules.find(s => s.id === schedId);

    if (!sched) {
      return res.status(404).json({ error: 'Agendamento não encontrado.' });
    }

    // Se o admin for o responsável (quem agendou), deleta imediatamente
    if (sched.createdByUserId === user.id) {
      const vehicles = DatabaseManager.getVehicles();
      const hospitals = DatabaseManager.getHospitals();
      const vehicleObj = vehicles.find(v => v.id === sched.vehicleId);

      const vehicleDetails = vehicleObj ? `${vehicleObj.model} (${vehicleObj.plate})` : 'Veículo Desconhecido';
      const hospitalName = describeRoute(sched, hospitals);

      const historyItem: HistoryLog = {
        id: 'history-del-' + Math.random().toString(36).substr(2, 9),
        patientName: sched.patientName,
        patientCpf: sched.patientCpf,
        patientContact: sched.patientContact,
          patientAddress: sched.patientAddress,
          appointmentTime: sched.appointmentTime,
          pickupLocation: sched.pickupLocation,
        companionName: sched.companionName,
        companion2Name: sched.companion2Name,
        companionPhone1: sched.companionPhone1,
        companionPhone2: sched.companionPhone2,
        driverName: DatabaseManager.getDrivers().find(d => d.id === sched.driverId)?.fullName,
        startDate: sched.startDate,
        endDate: sched.endDate,
        vehicleDetails,
        hospitalName,
        requestType: sched.recurrentTypeDetails ? `${sched.requestType} (${sched.recurrentTypeDetails}) (EXCLUÍDO)` : `${sched.requestType} (EXCLUÍDO)`,
        createdByUserName: sched.createdByUserName,
        completedAt: new Date().toISOString(),
        completedByUserName: `Excluído por Administrador: ${user.name}`,
        confirmationStatus: sched.confirmationStatus || 'pendente',
        confirmationUpdatedBy: sched.confirmationUpdatedBy,
        confirmationUpdatedAt: sched.confirmationUpdatedAt
      };

      DatabaseManager.saveHistory(historyItem);
      DatabaseManager.deleteSchedule(schedId);

      return res.json({ message: 'Agendamento de viagem excluído imediatamente por ser o responsável pelo agendamento.', schedule: sched, deletedImmediately: true });
    } else {
      // Se não for o responsável, entra na fila de exclusão de 24 horas
      sched.isDeletionPending = true;
      sched.deletionRequestedAt = new Date().toISOString();
      sched.deletionRequestedByUserId = user.id;
      sched.deletionRequestedByUserName = user.name;
      sched.deletedByAdminName = user.name;

      DatabaseManager.saveSchedule(sched);

      return res.json({ 
        message: 'Exclusão agendada! Por você não ser o responsável original, o agendamento só será realmente excluído após 24 horas. Durante este período, você ou o responsável original podem cancelar a exclusão.', 
        schedule: sched, 
        deletedImmediately: false 
      });
    }
  });

  // 6. Cancel Pending Schedule Deletion (Admin ou Responsável)
  app.post('/api/schedules/:id/cancel-deletion', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    const schedId = req.params.id;
    const schedules = DatabaseManager.getSchedules();
    const sched = schedules.find(s => s.id === schedId);

    if (!sched) {
      return res.status(404).json({ error: 'Agendamento não encontrado.' });
    }

    if (!sched.isDeletionPending) {
      return res.status(400).json({ error: 'Este agendamento não possui exclusão pendente.' });
    }

    // "nesse intervalo de 24 horas o respectivo admin ou o responsável podem cancelar a exclusão"
    const isRequestedAdmin = sched.deletionRequestedByUserId === user.id;
    const isCreator = sched.createdByUserId === user.id;

    if (!isRequestedAdmin && !isCreator && user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas o administrador que solicitou a exclusão ou o responsável original pelo agendamento podem cancelar a exclusão.' });
    }

    sched.isDeletionPending = false;
    sched.deletionRequestedAt = undefined;
    sched.deletionRequestedByUserId = undefined;
    sched.deletionRequestedByUserName = undefined;
    sched.deletedByAdminName = undefined;

    DatabaseManager.saveSchedule(sched);
    res.json({ message: 'Exclusão do agendamento cancelada com sucesso.', schedule: sched });
  });

  // 7. Register/Update Schedule Trip Confirmation
  app.post('/api/schedules/:id/confirmation', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    const schedId = req.params.id;
    const { status } = req.body;

    if (!['pendente', 'confirmado', 'sem_contato', 'desistencia'].includes(status)) {
      return res.status(400).json({ error: 'Status de confirmação inválido.' });
    }

    const schedules = DatabaseManager.getSchedules();
    const sched = schedules.find(s => s.id === schedId);

    if (!sched) {
      return res.status(404).json({ error: 'Agendamento não encontrado.' });
    }

    sched.confirmationStatus = status;
    sched.confirmationUpdatedBy = user.name;
    sched.confirmationUpdatedAt = new Date().toISOString();

    DatabaseManager.saveSchedule(sched);
    res.json({ message: 'Confirmação do agendamento registrada com sucesso.', schedule: sched });
  });

  // Tutorial library: metadata in PostgreSQL/local DB and videos in MinIO bucket "tutoriais".
  app.get('/api/tutorials', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });
    res.json(DatabaseManager.getTutorials().map(({ id, title, fileName, contentType, createdAt, updatedAt }) => ({ id, title, fileName, contentType, createdAt, updatedAt })));
  });

  app.post('/api/tutorials', async (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') return res.status(403).json({ error: 'Apenas administradores podem adicionar tutoriais.' });
    try {
      const title = String(req.body?.title || '').trim();
      const fileName = String(req.body?.fileName || 'video.mp4').trim();
      const contentType = String(req.body?.contentType || 'video/mp4').trim();
      const dataUrl = String(req.body?.fileData || '');
      const match = dataUrl.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/);
      if (!title || !match) return res.status(400).json({ error: 'Informe o título e selecione um vídeo válido.' });
      if (!match[1].startsWith('video/') && match[1] !== 'application/octet-stream') return res.status(400).json({ error: 'O arquivo precisa ser um vídeo.' });
      const buffer = Buffer.from(match[2], 'base64');
      if (!buffer.length || buffer.length > 180 * 1024 * 1024) return res.status(400).json({ error: 'O vídeo deve ter até 180 MB.' });
      const safeExt = (fileName.match(/\.[a-zA-Z0-9]{1,8}$/)?.[0] || '.mp4').toLowerCase();
      const id = randomUUID();
      const objectKey = `${id}${safeExt}`;
      await DatabaseManager.uploadTutorialVideo(objectKey, buffer, match[1] || contentType);
      const now = new Date().toISOString();
      const tutorial: Tutorial = { id, title, objectKey, contentType: match[1] || contentType, fileName, createdAt: now, updatedAt: now };
      DatabaseManager.saveTutorials([...DatabaseManager.getTutorials(), tutorial]);
      res.status(201).json({ message: 'Tutorial adicionado com sucesso.', tutorial: { id, title, fileName, contentType: tutorial.contentType, createdAt: now, updatedAt: now } });
    } catch (error: any) {
      console.error('Falha ao adicionar tutorial:', error);
      res.status(500).json({ error: error.message || 'Não foi possível enviar o vídeo ao MinIO.' });
    }
  });

  app.put('/api/tutorials/:id', async (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') return res.status(403).json({ error: 'Apenas administradores podem editar tutoriais.' });
    const tutorials = DatabaseManager.getTutorials();
    const existing = tutorials.find(item => item.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Tutorial não encontrado.' });
    try {
      const title = req.body?.title !== undefined ? String(req.body.title).trim() : existing.title;
      if (!title) return res.status(400).json({ error: 'O título do tutorial é obrigatório.' });
      let updated: Tutorial = { ...existing, title, updatedAt: new Date().toISOString() };
      const dataUrl = String(req.body?.fileData || '');
      if (dataUrl) {
        const match = dataUrl.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/);
        if (!match || (!match[1].startsWith('video/') && match[1] !== 'application/octet-stream')) return res.status(400).json({ error: 'Selecione um vídeo válido.' });
        const buffer = Buffer.from(match[2], 'base64');
        if (!buffer.length || buffer.length > 180 * 1024 * 1024) return res.status(400).json({ error: 'O vídeo deve ter até 180 MB.' });
        const fileName = String(req.body?.fileName || existing.fileName).trim();
        const safeExt = (fileName.match(/\.[a-zA-Z0-9]{1,8}$/)?.[0] || '.mp4').toLowerCase();
        const objectKey = `${randomUUID()}${safeExt}`;
        await DatabaseManager.uploadTutorialVideo(objectKey, buffer, match[1]);
        updated = { ...updated, objectKey, contentType: match[1], fileName };
      }
      DatabaseManager.saveTutorials(tutorials.map(item => item.id === existing.id ? updated : item));
      if (updated.objectKey !== existing.objectKey) {
        try { await DatabaseManager.deleteTutorialVideo(existing.objectKey); }
        catch (cleanupError) { console.error('Não foi possível remover o vídeo anterior:', cleanupError); }
      }
      res.json({ message: 'Tutorial atualizado com sucesso.', tutorial: { id: updated.id, title: updated.title, fileName: updated.fileName, contentType: updated.contentType, createdAt: updated.createdAt, updatedAt: updated.updatedAt } });
    } catch (error: any) {
      console.error('Falha ao atualizar tutorial:', error);
      res.status(500).json({ error: error.message || 'Não foi possível atualizar o tutorial.' });
    }
  });

  app.delete('/api/tutorials/:id', async (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') return res.status(403).json({ error: 'Apenas administradores podem apagar tutoriais.' });
    const tutorials = DatabaseManager.getTutorials();
    const existing = tutorials.find(item => item.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Tutorial não encontrado.' });
    try {
      await DatabaseManager.deleteTutorialVideo(existing.objectKey);
      DatabaseManager.saveTutorials(tutorials.filter(item => item.id !== existing.id));
      res.json({ message: 'Tutorial removido com sucesso.' });
    } catch (error: any) {
      console.error('Falha ao apagar tutorial:', error);
      res.status(500).json({ error: error.message || 'Não foi possível apagar o vídeo do MinIO.' });
    }
  });

  app.get('/api/tutorials/:id/video', async (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });
    const tutorial = DatabaseManager.getTutorials().find(item => item.id === req.params.id);
    if (!tutorial) return res.status(404).json({ error: 'Tutorial não encontrado.' });
    try {
      const object = await DatabaseManager.getTutorialVideo(tutorial.objectKey);
      res.setHeader('Content-Type', tutorial.contentType || 'video/mp4');
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(tutorial.fileName)}`);
      res.setHeader('Accept-Ranges', 'bytes');
      if (object.ContentLength !== undefined) res.setHeader('Content-Length', object.ContentLength);
      const body = object.Body as any;
      if (!body || typeof body.pipe !== 'function') return res.status(502).json({ error: 'O MinIO não retornou o arquivo de vídeo.' });
      body.on('error', (error: any) => { console.error('Erro transmitindo tutorial:', error); if (!res.headersSent) res.status(500); else res.destroy(error); });
      body.pipe(res);
    } catch (error: any) {
      console.error('Falha ao carregar vídeo do tutorial:', error);
      res.status(500).json({ error: 'Não foi possível carregar o vídeo do MinIO. Confira o bucket tutoriais.' });
    }
  });

  // System Backup Configuration
  app.get('/api/backup/status', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    const settings = DatabaseManager.getSettings();
    const todayStr = getTodayString();
    const doneToday = settings.lastBackupDate === todayStr;

    res.json({
      doneToday,
      lastBackupDate: settings.lastBackupDate || 'Nenhum backup realizado',
      backupFolder: settings.backupFolder || 'backups'
    });
  });

  app.get('/api/backup/settings', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    res.json(DatabaseManager.getSettings());
  });

  app.post('/api/backup/settings', (req, res) => {
    const user = getRequestUser(req);
    if (!user || user.profile !== 'Administrador') {
      return res.status(403).json({ error: 'Apenas administradores podem atualizar as configurações de backup' });
    }

    const { backupFolder } = req.body;
    if (!backupFolder) {
      return res.status(400).json({ error: 'Caminho da pasta é obrigatório' });
    }

    DatabaseManager.saveSettings({ backupFolder: backupFolder.trim() });
    res.json({ message: 'Configurações de backup atualizadas!', settings: DatabaseManager.getSettings() });
  });

  app.post('/api/backup/run', (req, res) => {
    const user = getRequestUser(req);
    if (!user) return res.status(401).json({ error: 'Não autorizado' });

    const result = DatabaseManager.executeBackup();
    if (result.success) {
      res.json({ 
        message: 'Backup manual diário executado com sucesso!', 
        ...result,
        data: DatabaseManager.getRawState()
      });
    } else {
      res.status(500).json({ error: `Falha ao realizar o backup: ${result.error}`, ...result });
    }
  });


  // --- Vite Dev Server Middleware or Static Client Serving ---

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[SERVER] TFD server running on port ${PORT}`);
  });
}

startServer().catch(err => {
  console.error('[SERVER] Startup failed:', err);
});
