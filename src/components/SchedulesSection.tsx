/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { Calendar, User, Truck, Landmark, ClipboardList, ShieldAlert, BadgeInfo, CheckCircle, FileText, AlertTriangle, Plus, Edit, CornerDownLeft, Eye, ShieldCheck, Clock, AlertCircle, Printer, X, ExternalLink, Trash2, MapPin } from 'lucide-react';
import { Schedule, Vehicle, Hospital, RequestMedicalType, User as UserType, HistoryLog, Driver } from '../types.js';
import { isAmbulance } from '../utils/vehicle.js';
import { normalizeText } from '../lib/normalize.js';
import { formatCPF, validateCPF } from '../utils/cpf.js';
import ConfirmDialog from './ConfirmDialog.js';
import { todayISO, isVehicleBlocked } from '../utils/regulation.js';

interface SchedulesSectionProps {
  currentUser: UserType;
}

export default function SchedulesSection({ currentUser }: SchedulesSectionProps) {
  // Global States
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [history, setHistory] = useState<HistoryLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Form State
  const [patientName, setPatientName] = useState('');
  const [patientCpf, setPatientCpf] = useState('');
  const [patientAddress, setPatientAddress] = useState('');
  const [patientContact, setPatientContact] = useState('');
  const [pickupLocation, setPickupLocation] = useState<'casa' | 'casa_apoio' | ''>('');
  const [patientAge, setPatientAge] = useState('');
  const [patientProblemType, setPatientProblemType] = useState('');
  const [startDate, setStartDate] = useState('');
  const [appointmentTime, setAppointmentTime] = useState('');
  const [destinationCity, setDestinationCity] = useState('Salvador');
  const [customDestinationCity, setCustomDestinationCity] = useState('');
  const [endDate, setEndDate] = useState('');
  const [tripType, setTripType] = useState<'ida_e_volta' | 'apenas_ida' | 'apenas_retorno' | 'regulacao'>('ida_e_volta');
  const [originHospitalId, setOriginHospitalId] = useState('');
  const [vehicleUnavailable, setVehicleUnavailable] = useState(false);
  const [vehicleId, setVehicleId] = useState('');
  const [returnVehicleId, setReturnVehicleId] = useState('');
  const [driverId, setDriverId] = useState('');
  const [returnDriverId, setReturnDriverId] = useState('');
  const [useDifferentReturnVehicle, setUseDifferentReturnVehicle] = useState(false);
  const [currentCalendarMonth, setCurrentCalendarMonth] = useState(new Date());
  const [hospitalSearch, setHospitalSearch] = useState('');
  const [requestType, setRequestType] = useState<RequestMedicalType>('Consulta/Exame');
  const [recurrentTypeDetails, setRecurrentTypeDetails] = useState('Quimioterapia');
  const [companionName, setCompanionName] = useState('');
  const [companion2Name, setCompanion2Name] = useState('');
  const [showSecondCompanion, setShowSecondCompanion] = useState(false);
  const [companionPhone1, setCompanionPhone1] = useState('');
  const [companionPhone2, setCompanionPhone2] = useState('');
  const [isBedridden, setIsBedridden] = useState(false);

  // Edit State
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [assignmentSchedule, setAssignmentSchedule] = useState<Schedule | null>(null);
  const [assignmentVehicleId, setAssignmentVehicleId] = useState('');
  const [assignmentDriverId, setAssignmentDriverId] = useState('');
  const [savingAssignment, setSavingAssignment] = useState(false);
  const [historyDriverSelections, setHistoryDriverSelections] = useState<Record<string, string>>({});
  const [savingHistoryDriverId, setSavingHistoryDriverId] = useState<string | null>(null);
  const [selectedEditAudit, setSelectedEditAudit] = useState<{ patientName: string; edit: NonNullable<Schedule['editHistory']>[number] } | null>(null);

  // Conclude State
  const [concludingScheduleId, setConcludingScheduleId] = useState<string | null>(null);

  // Global occupancy status for a selected single date (to trigger the fully booked vehicles notice banner)
  const [busyDatesWarning, setBusyDatesWarning] = useState<string | null>(null);

  // Filter & Search states for the travels table
  const [activeTab, setActiveTab] = useState<'ativos' | 'historico' | 'listar'>('ativos');
  const [filterDate, setFilterDate] = useState('');
  const [filterVehicleId, setFilterVehicleId] = useState('');
  const [filterDriverId, setFilterDriverId] = useState('');
  const [listStatusFilter, setListStatusFilter] = useState<'todos' | 'pendentes' | 'concluidas'>('todos');
  const [filterSearchTerm, setFilterSearchTerm] = useState('');
  const [showPrintWarning, setShowPrintWarning] = useState(false);
  const [confirmConfig, setConfirmConfig] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
    type?: 'danger' | 'warning' | 'info';
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  const isUserOnly = currentUser.profile === 'Motorista';

  const handlePrint = () => {
    // Check if running inside an iframe (like AI Studio preview sandboxed frame)
    if (window.self !== window.top) {
      setShowPrintWarning(true);
    } else {
      window.print();
    }
  };

  const fetchData = async () => {
    try {
      setLoading(true);
      setError(null);
      // Fetch vehicles, hospitals, active schedules, and history in parallel
      const headers = { 'x-user-id': currentUser.token || currentUser.id };
      const [resVeh, resDrivers, resHosp, resSched, resHist] = await Promise.all([
        fetch('/api/vehicles', { headers }),
        fetch('/api/drivers', { headers }),
        fetch('/api/hospitals', { headers }),
        fetch('/api/schedules', { headers }),
        fetch('/api/schedules/history', { headers })
      ]);

      if (!resVeh.ok || !resDrivers.ok || !resHosp.ok || !resSched.ok || !resHist.ok) {
        throw new Error('Falha ao obter dados operacionais do servidor.');
      }

      setVehicles(await resVeh.json());
      setDrivers(await resDrivers.json());
      setHospitals(await resHosp.json());
      setSchedules(await resSched.json());
      setHistory(await resHist.json());
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [currentUser.id]);

  // Real-time occupant statistics to notify user if ALL vehicles are booked for a certain date range
  useEffect(() => {
    if (!startDate) {
      setBusyDatesWarning(null);
      return;
    }

    const checkGlobalOccupancy = async () => {
      try {
        const response = await fetch(`/api/occupancy-check?date=${startDate}`, {
          headers: { 'x-user-id': currentUser.token || currentUser.id }
        });
        if (response.ok) {
          const data = await response.json();
          if (data.allVehiclesFull) {
            setBusyDatesWarning(`Atenção: Não há nenhuma vaga de veículo disponível para o dia ${startDate.split('-').reverse().join('/')}! Todos os veículos cadastrados encontram-se lotados nesta data.`);
          } else {
            setBusyDatesWarning(null);
          }
        }
      } catch {
        setBusyDatesWarning(null);
      }
    };

    checkGlobalOccupancy();
  }, [startDate, currentUser.id]);

  const handleFormReset = () => {
    setPatientName('');
    setPatientCpf('');
    setPatientAddress('');
    setPatientContact('');
    setPickupLocation('');
    setPatientAge('');
    setPatientProblemType('');
    setStartDate('');
    setAppointmentTime('');
    setDestinationCity('Salvador');
    setCustomDestinationCity('');
    setEndDate('');
    setTripType('ida_e_volta');
    setOriginHospitalId('');
    setVehicleUnavailable(false);
    setVehicleId('');
    setReturnVehicleId('');
    setDriverId('');
    setReturnDriverId('');
    setUseDifferentReturnVehicle(false);
    setHospitalSearch('');
    setRequestType('Consulta/Exame');
    setRecurrentTypeDetails('Quimioterapia');
    setCompanionName('');
    setCompanion2Name('');
    setShowSecondCompanion(false);
    setCompanionPhone1('');
    setCompanionPhone2('');
    setIsBedridden(false);
    setEditingScheduleId(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUserOnly && !editingScheduleId) return;

    setError(null);
    setSuccess(null);

    const finalDestinationCity = destinationCity === '__outra__' ? customDestinationCity.trim() : destinationCity;
    if (!patientName.trim() || !startDate || !vehicleId || !hospitalSearch.trim() || !requestType || !finalDestinationCity) {
      setError('Por favor, preencha o nome do paciente, a data, o veículo e o hospital.');
      return;
    }

    const cleanCpf = patientCpf.replace(/\D/g, '');
    if (cleanCpf && !validateCPF(cleanCpf)) {
      setError('O CPF informado para o paciente é inválido. Por favor, digite um CPF válido com 11 dígitos.');
      return;
    }

    if (tripType === 'regulacao' && !originHospitalId) {
      setError('Selecione o hospital de origem da regulação.');
      return;
    }

    try {
      const payload = {
        patientName: patientName.trim(),
        patientCpf: formatCPF(cleanCpf),
        patientAddress: patientAddress.trim() || undefined,
        patientContact: patientContact.trim() || undefined,
        pickupLocation: pickupLocation || undefined,
        patientAge: patientAge.trim() ? Number(patientAge) : undefined,
        patientProblemType: patientProblemType.trim() || undefined,
        startDate,
        appointmentTime: appointmentTime || undefined,
        destinationCity: finalDestinationCity,
        endDate: startDate,
        tripType,
        originHospitalId: tripType === 'regulacao' ? originHospitalId.trim() : undefined,
        vehicleUnavailable: tripType === 'regulacao' && vehicleUnavailable && canBlockVehicle,
        vehicleId,
        returnVehicleId: useDifferentReturnVehicle && returnVehicleId ? returnVehicleId : undefined,
        driverId: driverId || undefined,
        returnDriverId: driverId || undefined,
        hospitalId: hospitalSearch.trim(),
        requestType,
        recurrentTypeDetails: requestType === 'Procedimento especializado recorrente' ? recurrentTypeDetails : undefined,
        companionName: companionName.trim() || undefined,
        companion2Name: companion2Name.trim() || undefined,
        companionPhone1: companionPhone1.trim() || undefined,
        companionPhone2: companionPhone2.trim() || undefined,
        isBedridden
      };

      const url = editingScheduleId ? `/api/schedules/${editingScheduleId}` : '/api/schedules';
      const method = editingScheduleId ? 'PUT' : 'POST';

      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser.token || currentUser.id
        },
        body: JSON.stringify(payload)
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Erro ao processar agendamento');
      }

      setSuccess(editingScheduleId ? 'Agendamento atualizado com sucesso!' : 'Agendamento cadastrado com sucesso!');
      handleFormReset();
      fetchData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const startEdit = (s: Schedule) => {
    const hosp = hospitals.find(h => h.id === s.hospitalId);
    setEditingScheduleId(s.id);
    setPatientName(s.patientName);
    setPatientCpf(s.patientCpf || '');
    setPatientAddress(s.patientAddress || '');
    setPatientContact(s.patientContact || '');
    setPickupLocation(s.pickupLocation || '');
    setPatientAge(s.patientAge != null ? String(s.patientAge) : '');
    setPatientProblemType(s.patientProblemType || '');
    setStartDate(s.startDate);
    setAppointmentTime(s.appointmentTime || '');
    const savedCity = s.destinationCity || 'Salvador';
    setDestinationCity(['Salvador', 'Feira de Santana'].includes(savedCity) ? savedCity : '__outra__');
    setCustomDestinationCity(['Salvador', 'Feira de Santana'].includes(savedCity) ? '' : savedCity);
    setEndDate(s.endDate);
    setTripType(s.tripType || (s.startDate === s.endDate ? 'ida_e_volta' : 'ida_e_volta'));
    setVehicleId(s.vehicleId);
    setOriginHospitalId(s.originHospitalId ? getHospitalName(s.originHospitalId) : '');
    setVehicleUnavailable(Boolean(s.vehicleUnavailable));
    setDriverId(s.driverId || s.returnDriverId || '');
    setReturnDriverId(s.driverId || s.returnDriverId || '');
    if (s.returnVehicleId && s.returnVehicleId !== s.vehicleId) {
      setReturnVehicleId(s.returnVehicleId);
      setUseDifferentReturnVehicle(true);
    } else {
      setReturnVehicleId('');
      setUseDifferentReturnVehicle(false);
    }
    setHospitalSearch(hosp ? hosp.name : s.hospitalId);
    setRequestType(s.requestType);
    if (s.recurrentTypeDetails) {
      setRecurrentTypeDetails(s.recurrentTypeDetails);
    }
    setCompanionName(s.companionName || '');
    setCompanion2Name(s.companion2Name || '');
    setShowSecondCompanion(Boolean(s.companion2Name));
    setCompanionPhone1(s.companionPhone1 || '');
    setCompanionPhone2(s.companionPhone2 || '');
    setIsBedridden(Boolean(s.isBedridden));
    setCompanionName(s.companionName || '');
    setCompanion2Name(s.companion2Name || '');
    setShowSecondCompanion(Boolean(s.companion2Name));
    setCompanionPhone1(s.companionPhone1 || '');
    setCompanionPhone2(s.companionPhone2 || '');

    // Smooth scroll to the form container
    setTimeout(() => {
      const formContainer = document.getElementById('scheduling-form-container');
      if (formContainer) {
        formContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }, 100);
  };

  // Excluir Registro do Histórico (Apenas administradores)
  const handleDeleteHistory = async (id: string) => {
    setConfirmConfig({
      isOpen: true,
      title: 'Excluir Registro do Histórico',
      message: 'Tem certeza de que deseja EXCLUIR permanentemente este registro de viagem do histórico? Esta ação é irreversível.',
      type: 'danger',
      onConfirm: async () => {
        setConfirmConfig(prev => ({ ...prev, isOpen: false }));
        setError(null);
        setSuccess(null);
        try {
          const response = await fetch(`/api/schedules/history/${id}`, {
            method: 'DELETE',
            headers: {
              'x-user-id': currentUser.token || currentUser.id
            }
          });
          const data = await response.json();
          if (!response.ok) {
            throw new Error(data.error || 'Erro ao excluir registro do histórico');
          }
          setSuccess('Registro excluído do histórico com sucesso!');
          fetchData();
        } catch (err: any) {
          setError(err.message);
        }
      }
    });
  };

  const openAssignmentEditor = (schedule: Schedule) => {
    setAssignmentSchedule(schedule);
    setAssignmentVehicleId(schedule.vehicleId || '');
    setAssignmentDriverId(schedule.driverId || '');
  };

  const saveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignmentSchedule || !assignmentVehicleId) return;
    setSavingAssignment(true);
    setError(null);
    setSuccess(null);
    try {
      const response = await fetch(`/api/schedules/${assignmentSchedule.id}/assignment`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser.token || currentUser.id
        },
        body: JSON.stringify({
          vehicleId: assignmentVehicleId,
          driverId: assignmentDriverId || undefined
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Falha ao atualizar veículo e motorista.');
      setSuccess('Veículo e motorista do agendamento atualizados com sucesso.');
      setAssignmentSchedule(null);
      await fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSavingAssignment(false);
    }
  };

  const assignHistoryDriver = async (historyId: string) => {
    const selectedDriverId = historyDriverSelections[historyId];
    if (!selectedDriverId) { setError('Selecione um motorista.'); return; }
    setSavingHistoryDriverId(historyId); setError(null); setSuccess(null);
    try {
      const response = await fetch(`/api/history/${historyId}/driver`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-user-id': currentUser.token || currentUser.id }, body: JSON.stringify({ driverId: selectedDriverId }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Não foi possível destinar o motorista.');
      setSuccess('Motorista destinado com sucesso.'); await fetchData();
    } catch (err: any) { setError(err.message); } finally { setSavingHistoryDriverId(null); }
  };

  const handleDeleteSchedule = async (id: string) => {
    const s = schedules.find(item => item.id === id);
    if (!s) return;

    let confirmMsg = 'Tem certeza de que deseja EXCLUIR este agendamento de viagem?';
    if (s.createdByUserId !== currentUser.id) {
      confirmMsg = `Atenção: Você NÃO é o responsável original por este agendamento.\n\nPor você ser Administrador, o agendamento entrará em uma fila de exclusão pendente por 24 horas. Durante este tempo, você ou o responsável original poderão reverter a exclusão.\n\nDeseja prosseguir e agendar a exclusão?`;
    }

    setConfirmConfig({
      isOpen: true,
      title: 'Excluir Agendamento',
      message: confirmMsg,
      type: s.createdByUserId !== currentUser.id ? 'warning' : 'danger',
      onConfirm: async () => {
        setConfirmConfig(prev => ({ ...prev, isOpen: false }));
        setError(null);
        setSuccess(null);
        try {
          const response = await fetch(`/api/schedules/${id}`, {
            method: 'DELETE',
            headers: {
              'x-user-id': currentUser.token || currentUser.id
            }
          });
          const data = await response.json();
          if (!response.ok) {
            throw new Error(data.error || 'Erro ao excluir agendamento');
          }
          setSuccess(data.message || 'Exclusão processada com sucesso!');
          fetchData();
        } catch (err: any) {
          setError(err.message);
        }
      }
    });
  };

  const handleCancelDeletion = async (id: string) => {
    setConfirmConfig({
      isOpen: true,
      title: 'Cancelar Exclusão',
      message: 'Deseja realmente cancelar a exclusão deste agendamento de viagem e mantê-lo ativo?',
      type: 'info',
      onConfirm: async () => {
        setConfirmConfig(prev => ({ ...prev, isOpen: false }));
        setError(null);
        setSuccess(null);
        try {
          const response = await fetch(`/api/schedules/${id}/cancel-deletion`, {
            method: 'POST',
            headers: {
              'x-user-id': currentUser.token || currentUser.id
            }
          });
          const data = await response.json();
          if (!response.ok) {
            throw new Error(data.error || 'Erro ao cancelar exclusão');
          }
          setSuccess(data.message || 'Exclusão cancelada com sucesso!');
          fetchData();
        } catch (err: any) {
          setError(err.message);
        }
      }
    });
  };

  const handleUpdateConfirmation = async (id: string, status: string) => {
    setError(null);
    setSuccess(null);
    try {
      const response = await fetch(`/api/schedules/${id}/confirmation`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': currentUser.token || currentUser.id
        },
        body: JSON.stringify({ status })
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Erro ao registrar confirmação');
      }
      setSuccess(data.message || 'Confirmação registrada com sucesso!');
      fetchData();
    } catch (err: any) {
      setError(err.message);
    }
  };

  const getVehicleName = (vId: string) => {
    const v = vehicles.find(item => item.id === vId);
    return v ? `${v.brand} ${v.model} (${v.plate})` : 'Desconhecido';
  };

  const getDriverName = (dId: string) => {
    const d = drivers.find(item => item.id === dId);
    return d ? d.fullName : 'Não designado';
  };

  const getVehicleOccupancyOnDate = (vId: string, dateStr: string, excludeScheduleId?: string) => {
    if (isVehicleBlocked(schedules, vId, dateStr, excludeScheduleId)) {
      return vehicles.find(v => v.id === vId)?.maxPassengers ?? 0;
    }
    let count = 0;
    const dObj = new Date(dateStr);
    
    for (const s of schedules) {
      if (excludeScheduleId && s.id === excludeScheduleId) continue;
      if (s.vehicleReleasedAt) continue;
      
      const sStart = new Date(s.startDate);
      const sEnd = new Date(s.endDate);
      
      if (dObj >= sStart && dObj <= sEnd) {
        const isReturnDate = dateStr === s.endDate;
        const assignedVehicleId = isReturnDate ? (s.returnVehicleId || s.vehicleId) : s.vehicleId;
        
        if (assignedVehicleId === vId) {
          const seats = 1 + (s.companionName?.trim() ? 1 : 0) + (s.companion2Name?.trim() ? 1 : 0);
          count += seats;
        }
      }
    }
    return count;
  };

  const getBedriddenOccupancyOnDate = (vId: string, dateStr: string, excludeScheduleId?: string) => {
    let count = 0;
    const dObj = new Date(dateStr);
    
    for (const s of schedules) {
      if (excludeScheduleId && s.id === excludeScheduleId) continue;
      if (s.vehicleReleasedAt) continue;
      if (!s.isBedridden) continue;
      
      const sStart = new Date(s.startDate);
      const sEnd = new Date(s.endDate);
      
      if (dObj >= sStart && dObj <= sEnd) {
        const isReturnDate = dateStr === s.endDate;
        const assignedVehicleId = isReturnDate ? (s.returnVehicleId || s.vehicleId) : s.vehicleId;
        
        if (assignedVehicleId === vId) {
          count++;
        }
      }
    }
    return count;
  };

  const getHospitalName = (hId: string) => {
    const h = hospitals.find(item => item.id === hId);
    return h ? h.name : (hId || 'Desconhecido');
  };

  const filteredSchedules = schedules.filter((s) => {
    if (filterDate) {
      const matchesDate = s.startDate <= filterDate && s.endDate >= filterDate;
      if (!matchesDate) return false;
    }
    if (filterVehicleId) {
      const matchesVehicle = s.vehicleId === filterVehicleId || s.returnVehicleId === filterVehicleId;
      if (!matchesVehicle) return false;
    }
    if (filterSearchTerm.trim()) {
      const q = normalizeText(filterSearchTerm);
      const qDigits = filterSearchTerm.replace(/\D/g, '');
      const patient = normalizeText(s.patientName || '');
      const patientCpfNorm = normalizeText(s.patientCpf || '');
      const patientCpfDigits = (s.patientCpf || '').replace(/\D/g, '');
      const hosp = normalizeText(`${getHospitalName(s.hospitalId)} ${s.originHospitalId ? getHospitalName(s.originHospitalId) : ''}`);
      const veh = normalizeText(getVehicleName(s.vehicleId));
      const retVeh = normalizeText(getVehicleName(s.returnVehicleId || ''));
      const driver = normalizeText(getDriverName(s.driverId || ''));
      const retDriver = normalizeText(getDriverName(s.returnDriverId || ''));
      const confStatus = s.confirmationStatus === 'confirmado' ? 'confirmado confirmada' :
                         s.confirmationStatus === 'sem_contato' ? 'sem contato nao confirmada' :
                         s.confirmationStatus === 'desistencia' ? 'desistiu desistencia nao confirmada' : 'pendente';
      const matchesText = patient.includes(q) || patientCpfNorm.includes(q) || (qDigits && patientCpfDigits.includes(qDigits)) || hosp.includes(q) || veh.includes(q) || retVeh.includes(q) || driver.includes(q) || retDriver.includes(q) || confStatus.includes(q);
      if (!matchesText) return false;
    }
    return true;
  });

  const filteredHistory = history.filter((h) => {
    if (filterDate) {
      const matchesDate = h.startDate <= filterDate && h.endDate >= filterDate;
      if (!matchesDate) return false;
    }
    if (filterVehicleId) {
      const vehObj = vehicles.find(v => v.id === filterVehicleId);
      if (vehObj) {
        const qPlate = normalizeText(vehObj.plate);
        const qModel = normalizeText(vehObj.model);
        const hVeh = normalizeText(h.vehicleDetails || '');
        const matchesVehicle = hVeh.includes(qPlate) || hVeh.includes(qModel);
        if (!matchesVehicle) return false;
      }
    }
    if (filterSearchTerm.trim()) {
      const q = normalizeText(filterSearchTerm);
      const qDigits = filterSearchTerm.replace(/\D/g, '');
      const patient = normalizeText(h.patientName || '');
      const patientCpfNorm = normalizeText(h.patientCpf || '');
      const patientCpfDigits = (h.patientCpf || '').replace(/\D/g, '');
      const hosp = normalizeText(h.hospitalName || '');
      const veh = normalizeText(h.vehicleDetails || '');
      const confStatus = h.confirmationStatus === 'confirmado' ? 'confirmado confirmada' :
                         h.confirmationStatus === 'sem_contato' ? 'sem contato nao confirmada' :
                         h.confirmationStatus === 'desistencia' ? 'desistiu desistencia nao confirmada' : 'pendente nao registrada';
      const matchesText = patient.includes(q) || patientCpfNorm.includes(q) || (qDigits && patientCpfDigits.includes(qDigits)) || hosp.includes(q) || veh.includes(q) || confStatus.includes(q);
      if (!matchesText) return false;
    }
    return true;
  });

  const filteredListSchedules = schedules.filter(s => {
    if (listStatusFilter === 'concluidas') return false;
    if (listStatusFilter === 'pendentes' && (s.confirmationStatus || 'pendente') !== 'pendente') return false;
    if (filterDate && !(s.startDate <= filterDate && s.endDate >= filterDate)) return false;
    if (filterVehicleId && s.vehicleId !== filterVehicleId && s.returnVehicleId !== filterVehicleId) return false;
    if (filterDriverId && s.driverId !== filterDriverId && s.returnDriverId !== filterDriverId) return false;
    return !s.isDeletionPending;
  });
  const filteredListHistory = history.filter(h => {
    if (listStatusFilter === 'pendentes') return false;
    if (filterDate && !(h.startDate <= filterDate && h.endDate >= filterDate)) return false;
    if (filterVehicleId) {
      const v = vehicles.find(item => item.id === filterVehicleId);
      if (!v || !normalizeText(h.vehicleDetails || '').includes(normalizeText(v.plate))) return false;
    }
    if (filterDriverId) {
      const d = drivers.find(item => item.id === filterDriverId);
      if (!d || normalizeText(h.driverName || '') !== normalizeText(d.fullName)) return false;
    }
    return true;
  });

  const todayStr = todayISO();
  const editingSchedule = schedules.find(s => s.id === editingScheduleId);
  // Só dá para bloquear hoje (ou manter um bloqueio já gravado para a mesma data)
  const canBlockVehicle = startDate === todayStr ||
    (!!editingSchedule?.vehicleUnavailable && editingSchedule.startDate === startDate);

  return (
    <div className="space-y-8" id="schedules-dashboard">
      
      {/* Printable-only elegant header */}
      <div className="hidden print:block border-b-2 border-slate-950 pb-5 mb-8 text-black">
        <div className="flex justify-between items-start">
          <div>
            <h1 className="text-2xl font-black uppercase tracking-tight text-slate-950">Portal TFD — Relatório de Viagens</h1>
            <p className="text-sm text-slate-600 mt-1">Secretaria Municipal de Saúde — Setor de Transportes e Tratamento Fora do Domicílio</p>
          </div>
          <div className="text-right text-xs font-mono text-slate-600">
            <div>Data: {new Date().toLocaleDateString('pt-BR')}</div>
            <div>Hora: {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</div>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs">
          <div>
            <span className="text-slate-500 block uppercase font-bold text-[10px] tracking-wider mb-1">Tipo de Relatório:</span>
            <span className="font-extrabold text-base text-slate-900">{activeTab === 'ativos' ? 'Agendamentos Ativos' : activeTab === 'historico' ? 'Histórico de Viagens Concluídas' : 'Listar agendamentos'}</span>
          </div>
          <div>
            <span className="text-slate-500 block uppercase font-bold text-[10px] tracking-wider mb-1">Emitido por:</span>
            <span className="font-extrabold text-base text-slate-900">@{currentUser.name} ({currentUser.profile})</span>
          </div>
        </div>
      </div>

      {/* 1. Occupancy & Fully Booked Vehicle Alert (Notice Banner) */}
      {busyDatesWarning && (
        <div id="full-occupancy-alert" className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-2xl flex items-start space-x-3 text-amber-900 animate-fadeIn no-print">
          <ShieldAlert className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs font-semibold leading-relaxed">
            <span className="block font-bold text-sm text-amber-800 mb-0.5">ALERTA DE LOTAÇÃO MÁXIMA</span>
            {busyDatesWarning}
          </div>
        </div>
      )}

      {/* Header */}
      <div className="border-b border-slate-200 pb-4 no-print">
        <h2 id="section-title-schedules" className="text-xl font-bold text-slate-900 tracking-tight flex items-center">
          <ClipboardList className="h-5 w-5 mr-2 text-blue-600" />
          Central de Agendamento de Viagens (TFD)
        </h2>
        <p className="text-sm text-slate-500">
          Pesquise hospitais de destino, controle e programe viagens de pacientes respeitando a capacidade máxima de assentos de cada transporte.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        
        {/* Left: Scheduling form or edit form (for Admin / Coordinator / Active Edit) */}
        {(!isUserOnly || editingScheduleId) && (
          <div id="scheduling-form-container" className="lg:col-span-1 no-print">
            <div className="bg-white p-6 rounded-2xl border border-slate-150 shadow-sm space-y-4">
              <h3 className="font-bold text-slate-900 text-lg">
                {editingScheduleId ? 'Editar Agendamento' : 'Novo Agendamento'}
              </h3>
              <p className="text-xs text-slate-500 pb-1">
                {editingScheduleId ? 'Edite os dados básicos e reagende a viagem.' : 'Agende uma nova viagem e paciente.'}
              </p>

              {error && (
                <div id="schedule-form-error" className="p-3.5 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs flex items-start space-x-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-500 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {success && (
                <div id="schedule-form-success" className="p-3.5 bg-blue-50 border border-blue-200 text-blue-800 rounded-xl text-xs flex items-start space-x-2">
                  <CheckCircle className="h-4 w-4 shrink-0 text-blue-500 mt-0.5" />
                  <span>{success}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                
                {/* Patient name & CPF */}
                <div className="space-y-3">
                  <div>
                    <label htmlFor="sched-patient" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                      Nome Completo do Paciente (Obrigatório)
                    </label>
                    <div className="relative rounded-md shadow-sm">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <User className="h-4 w-4 text-slate-400" />
                      </div>
                      <input
                        id="sched-patient"
                        type="text"
                        required
                        placeholder="Ex: Maria das Neves Pinheiro"
                        value={patientName}
                        onChange={(e) => setPatientName(e.target.value)}
                        className="block w-full pl-10 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="sched-patient-cpf" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1 flex items-center justify-between">
                      <span>CPF do Paciente (Opcional)</span>
                      {patientCpf.replace(/\D/g, '').length === 11 && (
                        <span className={`text-[10px] font-bold ${validateCPF(patientCpf) ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {validateCPF(patientCpf) ? '✓ CPF Válido' : '✗ CPF Inválido'}
                        </span>
                      )}
                    </label>
                    <div className="relative rounded-md shadow-sm">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <FileText className="h-4 w-4 text-slate-400" />
                      </div>
                      <input
                        id="sched-patient-cpf"
                        type="text"
                        maxLength={14}
                        placeholder="000.000.000-00"
                        value={patientCpf}
                        onChange={(e) => setPatientCpf(formatCPF(e.target.value))}
                        className="block w-full pl-10 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-mono font-medium"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="sched-patient-address" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                      Endereço do Paciente
                    </label>
                    <div className="relative rounded-md shadow-sm">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <MapPin className="h-4 w-4 text-slate-400" />
                      </div>
                      <input
                        id="sched-patient-address"
                        type="text"
                        placeholder="Rua, número, bairro e ponto de referência"
                        value={patientAddress}
                        onChange={(e) => setPatientAddress(e.target.value)}
                        className="block w-full pl-10 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium"
                      />
                    </div>
                  </div>
                  <div className="mt-3">
                    <label htmlFor="sched-patient-contact" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                      Contato do Paciente
                    </label>
                    <input
                      id="sched-patient-contact"
                      type="tel"
                      placeholder="Telefone ou WhatsApp para contato"
                      value={patientContact}
                      onChange={(e) => setPatientContact(e.target.value)}
                      className="block w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium"
                    />
                  </div>
                  <div className="mt-3">
                    <label htmlFor="sched-pickup-location" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                      O paciente aguarda o carro em casa ou na Casa de Apoio? <span className="text-slate-400">(opcional)</span>
                    </label>
                    <select id="sched-pickup-location" value={pickupLocation} onChange={e => setPickupLocation(e.target.value as 'casa' | 'casa_apoio' | '')} className="block w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium">
                      <option value="">Selecione onde o paciente aguarda o carro...</option>
                      <option value="casa">Em casa</option>
                      <option value="casa_apoio">Na Casa de Apoio</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                    <div>
                      <label htmlFor="sched-patient-age" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">Idade do Paciente</label>
                      <input
                        id="sched-patient-age"
                        type="number"
                        min="0"
                        max="120"
                        step="1"
                        placeholder="Idade em anos"
                        value={patientAge}
                        onChange={(e) => setPatientAge(e.target.value)}
                        className="block w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium"
                      />
                    </div>
                    <div>
                      <label htmlFor="sched-patient-problem" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">Tipo do Problema do Paciente</label>
                      <textarea
                        id="sched-patient-problem"
                        rows={2}
                        placeholder="Descreva o problema ou a necessidade de atendimento"
                        value={patientProblemType}
                        onChange={(e) => setPatientProblemType(e.target.value)}
                        className="block w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm font-medium resize-y"
                      />
                    </div>
                  </div>
                </div>

                {/* Condição do Paciente: Acamado ou Não Acamado */}
                <div className={`p-4 rounded-2xl border transition-all ${isBedridden ? 'bg-rose-50/80 border-rose-300 ring-2 ring-rose-500/20' : 'bg-slate-50 border-slate-150'}`}>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                      <span className="text-base">🛏️</span> Condição do Paciente
                    </span>
                    {isBedridden && (
                      <span className="text-[10px] font-black bg-rose-600 text-white px-2.5 py-0.5 rounded-full uppercase tracking-widest shadow-sm">
                        Paciente Acamado
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className={`flex items-center space-x-2.5 p-3 rounded-xl border cursor-pointer transition-all ${!isBedridden ? 'bg-white border-blue-500 text-blue-900 font-bold shadow-sm' : 'bg-white/80 border-slate-200 text-slate-700'}`}>
                      <input
                        type="radio"
                        name="patient-condition"
                        checked={!isBedridden}
                        onChange={() => setIsBedridden(false)}
                        className="text-blue-600 focus:ring-blue-500 h-4 w-4"
                      />
                      <div className="text-xs">
                        <span className="font-bold block">Não Acamado</span>
                        <span className="text-[10px] text-slate-500">Senta em poltrona/assento padrão</span>
                      </div>
                    </label>

                    <label className={`flex items-center space-x-2.5 p-3 rounded-xl border cursor-pointer transition-all ${isBedridden ? 'bg-rose-100 border-rose-500 text-rose-950 font-black shadow-sm' : 'bg-white/80 border-slate-200 text-slate-700'}`}>
                      <input
                        type="radio"
                        name="patient-condition"
                        checked={isBedridden}
                        onChange={() => setIsBedridden(true)}
                        className="text-rose-600 focus:ring-rose-500 h-4 w-4"
                      />
                      <div className="text-xs">
                        <span className="font-bold block flex items-center gap-1 text-rose-950">
                          <span>Acamado (Maca/Leito)</span>
                        </span>
                        <span className="text-[10px] text-rose-700">Necessita de vaga/maca na ambulância</span>
                      </div>
                    </label>
                  </div>

                  {isBedridden && (() => {
                    const selVeh = vehicles.find(v => v.id === vehicleId);
                    if (selVeh && !isAmbulance(selVeh.type)) {
                      return (
                        <div className="mt-2.5 p-2.5 bg-rose-100 border border-rose-300 rounded-xl text-xs text-rose-900 flex items-center space-x-2">
                          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                          <span>Atenção: Apenas <strong>Ambulâncias</strong> possuem leitos/macas para pacientes acamados. Selecione uma ambulância como veículo.</span>
                        </div>
                      );
                    }
                    return null;
                  })()}
                </div>

                {/* Companion details (Optional) */}
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-150 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <span className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest">
                      Acompanhante & Contatos (Opcional)
                    </span>
                    <span className="text-[10px] text-blue-700 font-semibold bg-blue-50 px-2 py-0.5 rounded-md border border-blue-150">
                      ℹ️ Cada acompanhante ocupa +1 vaga no veículo
                    </span>
                  </div>
                  
                  <div>
                    <label htmlFor="sched-companion-name" className="block text-xs font-semibold text-slate-700 mb-1">
                      Nome do Acompanhante
                    </label>
                    <input
                      id="sched-companion-name"
                      type="text"
                      placeholder="Nome do acompanhante (se houver)"
                      value={companionName}
                      onChange={(e) => setCompanionName(e.target.value)}
                      className="block w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    />
                  </div>

                  {showSecondCompanion ? (
                    <div>
                      <label htmlFor="sched-companion-2-name" className="block text-xs font-semibold text-slate-700 mb-1">Nome do 2º Acompanhante</label>
                      <input
                        id="sched-companion-2-name"
                        type="text"
                        placeholder="Nome do segundo acompanhante"
                        value={companion2Name}
                        onChange={(e) => setCompanion2Name(e.target.value)}
                        className="block w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                      />
                    </div>
                  ) : (
                    <button type="button" onClick={() => setShowSecondCompanion(true)} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-blue-200 bg-white text-blue-700 text-xs font-bold hover:bg-blue-50">
                      + Adicionar +1 acompanhante
                    </button>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="sched-companion-phone-1" className="block text-xs font-semibold text-slate-700 mb-1">
                        Telefone Contato 1
                      </label>
                      <input
                        id="sched-companion-phone-1"
                        type="text"
                        placeholder="Ex: (00) 00000-0000"
                        value={companionPhone1}
                        onChange={(e) => setCompanionPhone1(e.target.value)}
                        className="block w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs"
                      />
                    </div>
                    <div>
                      <label htmlFor="sched-companion-phone-2" className="block text-xs font-semibold text-slate-700 mb-1">
                        Telefone Contato 2
                      </label>
                      <input
                        id="sched-companion-phone-2"
                        type="text"
                        placeholder="Ex: (00) 00000-0000"
                        value={companionPhone2}
                        onChange={(e) => setCompanionPhone2(e.target.value)}
                        className="block w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* 1. Vehicle and Driver Selection FIRST */}
                <div className="space-y-4 border-l-2 border-blue-500 pl-4 py-1">

                  {/* Tipo de Viagem & Data da Viagem */}
                  <div className="bg-slate-50 p-4 rounded-2xl border border-slate-150 space-y-4">
                    <div>
                      <span className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2">
                        Tipo de Viagem
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className={`flex flex-col p-3 border rounded-xl cursor-pointer transition-all ${tripType === 'ida_e_volta' ? 'border-blue-500 bg-blue-50/50 ring-2 ring-blue-500/20' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                          <div className="flex items-center space-x-2">
                            <input
                              type="radio"
                              name="trip-type"
                              value="ida_e_volta"
                              checked={tripType === 'ida_e_volta'}
                              onChange={() => {
                                setTripType('ida_e_volta');
                                setReturnVehicleId('');
                                setUseDifferentReturnVehicle(false);
                              }}
                              className="text-blue-600 focus:ring-blue-500 h-4 w-4"
                            />
                            <span className="text-xs font-bold text-slate-900">Ida e Volta</span>
                          </div>
                          <span className="text-[10px] text-slate-500 mt-1">Ida e volta no mesmo dia</span>
                        </label>

                        <label className={`flex flex-col p-3 border rounded-xl cursor-pointer transition-all ${tripType === 'apenas_ida' ? 'border-blue-500 bg-blue-50/50 ring-2 ring-blue-500/20' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                          <div className="flex items-center space-x-2">
                            <input
                              type="radio"
                              name="trip-type"
                              value="apenas_ida"
                              checked={tripType === 'apenas_ida'}
                              onChange={() => {
                                setTripType('apenas_ida');
                                setReturnVehicleId('');
                                setUseDifferentReturnVehicle(false);
                              }}
                              className="text-blue-600 focus:ring-blue-500 h-4 w-4"
                            />
                            <span className="text-xs font-bold text-slate-900">Apenas Ida</span>
                          </div>
                          <span className="text-[10px] text-slate-500 mt-1">Viagem só de ida</span>
                        </label>

                        <label className={`flex flex-col p-3 border rounded-xl cursor-pointer transition-all ${tripType === 'apenas_retorno' ? 'border-blue-500 bg-blue-50/50 ring-2 ring-blue-500/20' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                          <div className="flex items-center space-x-2">
                            <input
                              type="radio"
                              name="trip-type"
                              value="apenas_retorno"
                              checked={tripType === 'apenas_retorno'}
                              onChange={() => {
                                setTripType('apenas_retorno');
                                setReturnVehicleId('');
                                setUseDifferentReturnVehicle(false);
                              }}
                              className="text-blue-600 focus:ring-blue-500 h-4 w-4"
                            />
                            <span className="text-xs font-bold text-slate-900">Apenas Retorno</span>
                          </div>
                          <span className="text-[10px] text-slate-500 mt-1">Buscar no hospital (alta)</span>
                        </label>

                        <label className={`flex flex-col p-3 border rounded-xl cursor-pointer transition-all ${tripType === 'regulacao' ? 'border-blue-500 bg-blue-50/50 ring-2 ring-blue-500/20' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                          <div className="flex items-center space-x-2">
                            <input
                              type="radio"
                              name="trip-type"
                              value="regulacao"
                              checked={tripType === 'regulacao'}
                              onChange={() => {
                                setTripType('regulacao');
                                setReturnVehicleId('');
                                setUseDifferentReturnVehicle(false);
                                // Regulação normalmente é para hoje
                                if (!startDate) {
                                  setStartDate(todayStr);
                                  setEndDate(todayStr);
                                }
                              }}
                              className="text-blue-600 focus:ring-blue-500 h-4 w-4"
                            />
                            <span className="text-xs font-bold text-slate-900">Saída de Hospital (Regulação)</span>
                          </div>
                          <span className="text-[10px] text-slate-500 mt-1">Transferência entre hospitais</span>
                        </label>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="sched-travel-date" className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                        Data da Viagem
                      </label>
                      <input
                        id="sched-travel-date"
                        type="date"
                        required
                        value={startDate}
                        onChange={(e) => {
                          setStartDate(e.target.value);
                          setEndDate(e.target.value);
                        }}
                        className="block w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs font-semibold"
                      />
                      {startDate && (
                        <p className="text-[10px] font-bold text-blue-600 mt-1.5 flex items-center space-x-1">
                          <span>Data selecionada:</span>
                          <span className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full text-[10px] font-bold">
                            {startDate.split('-').reverse().join('/')}
                          </span>
                        </p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="sched-appointment-time" className="block text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                        Horário do Atendimento do Paciente
                      </label>
                      <input
                        id="sched-appointment-time"
                        type="time"
                        value={appointmentTime}
                        onChange={(e) => setAppointmentTime(e.target.value)}
                        className="block w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs font-semibold"
                      />
                      <p className="text-[10px] text-slate-500 mt-1">Informe o horário marcado para a consulta ou procedimento.</p>
                    </div>
                  </div>
                  
                  {/* Ida Section */}
                  <div className="space-y-3 bg-slate-50/60 p-4 rounded-2xl border border-slate-150">
                    <span className="text-[10px] font-bold text-blue-600 uppercase tracking-wider block">
                      {tripType === 'regulacao' ? 'Transferência (Regulação)' : tripType === 'apenas_retorno' ? 'Retorno (Buscar no Hospital/Alta)' : tripType === 'apenas_ida' ? 'Viagem de Ida' : 'Ida (Partida)'}
                    </span>
                    
                    {/* Veículo */}
                    <div>
                      <label htmlFor="sched-vehicle" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1 flex items-center justify-between flex-wrap gap-1">
                        <span>{tripType === 'apenas_retorno' ? 'Veículo de Retorno' : 'Veículo'}</span>
                        {vehicleId && startDate && (() => {
                          const v = vehicles.find(x => x.id === vehicleId);
                          if (!v) return null;
                          const count = getVehicleOccupancyOnDate(v.id, startDate, editingScheduleId);
                          const isFull = count >= v.maxPassengers;
                          const bedriddenCount = getBedriddenOccupancyOnDate(v.id, startDate, editingScheduleId);
                          const bedriddenCap = v.vagasAcamados ?? 1;
                          const isBedriddenFull = bedriddenCount >= bedriddenCap;

                          return (
                            <div className="flex flex-wrap items-center gap-1">
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isFull ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                                Geral: {count}/{v.maxPassengers} {isFull ? '(LOTADO)' : ''}
                              </span>
                              {isAmbulance(v.type) && (
                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isBedriddenFull ? 'bg-rose-200 text-rose-900 border border-rose-300' : 'bg-rose-100 text-rose-800 border border-rose-200'}`}>
                                  🛏️ Acamados: {bedriddenCount}/{bedriddenCap} {isBedriddenFull ? '(SEM VAGAS)' : ''}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </label>
                      <select
                        id="sched-vehicle"
                        required
                        value={vehicleId}
                        onChange={(e) => {
                          setVehicleId(e.target.value);
                        }}
                        className="block w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs font-semibold"
                      >
                        <option value="">
                          {tripType === 'apenas_retorno' ? 'Selecione o veículo para o retorno...' : 'Selecione o veículo...'}
                        </option>
                        {vehicles.map((v) => (
                          <option key={v.id} value={v.id} disabled={Boolean(v.inRepair)}>
                            {v.inRepair ? '🔧 EM CONSERTO — ' : ''}{isAmbulance(v.type) ? '🚑 ' : ''}{v.brand} {v.model} ({v.plate}) {startDate && isVehicleBlocked(schedules, v.id, startDate, editingScheduleId) ? ' — INDISPONÍVEL' : ''} — Cap: {v.maxPassengers} pass.{isAmbulance(v.type) ? ` | 🛏️ ${v.vagasAcamados ?? 1} vaga(s) acamados` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Motorista */}
                    <div>
                      <label htmlFor="sched-driver" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                        {tripType === 'apenas_retorno' ? 'Motorista de Retorno' : 'Motorista'}
                      </label>
                      <select
                        id="sched-driver"
                        value={driverId}
                        onChange={(e) => setDriverId(e.target.value)}
                        className="block w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs font-semibold"
                      >
                        <option value="">
                          {tripType === 'apenas_retorno' ? 'Selecione o motorista para o retorno...' : 'Selecione o motorista...'}
                        </option>
                        {drivers.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.fullName} (CNH: {d.cnhType})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Volta options & Customizers */}
                  {tripType === 'ida_e_volta' && (
                    <div className="space-y-3 bg-slate-50/60 p-4 rounded-2xl border border-slate-150">
                      <span className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider block">Volta (Retorno)</span>
                      
                      {/* Use Different Return Vehicle Toggle */}
                      <div className="flex items-center space-x-2 py-1">
                        <input
                          type="checkbox"
                          id="use-different-return-vehicle"
                          checked={useDifferentReturnVehicle}
                          onChange={(e) => {
                            setUseDifferentReturnVehicle(e.target.checked);
                            if (!e.target.checked) {
                              setReturnVehicleId('');
                            }
                          }}
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
                        />
                        <label htmlFor="use-different-return-vehicle" className="text-xs font-bold text-slate-700 cursor-pointer select-none">
                          Utilizar veículo diferente na Volta
                        </label>
                      </div>

                      {useDifferentReturnVehicle && (
                        <div>
                          <label htmlFor="sched-return-vehicle" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1 flex items-center justify-between flex-wrap gap-1">
                            <span>Veículo de Volta</span>
                            {returnVehicleId && endDate && (() => {
                              const v = vehicles.find(x => x.id === returnVehicleId);
                              if (!v) return null;
                              const count = getVehicleOccupancyOnDate(v.id, endDate, editingScheduleId);
                              const isFull = count >= v.maxPassengers;
                              const bedriddenCount = getBedriddenOccupancyOnDate(v.id, endDate, editingScheduleId);
                              const bedriddenCap = v.vagasAcamados ?? 1;
                              const isBedriddenFull = bedriddenCount >= bedriddenCap;

                              return (
                                <div className="flex flex-wrap items-center gap-1">
                                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isFull ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                                    Geral Volta: {count}/{v.maxPassengers} {isFull ? '(LOTADO)' : ''}
                                  </span>
                                  {isAmbulance(v.type) && (
                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isBedriddenFull ? 'bg-rose-200 text-rose-900 border border-rose-300' : 'bg-rose-100 text-rose-800 border border-rose-200'}`}>
                                      🛏️ Acamados Volta: {bedriddenCount}/{bedriddenCap} {isBedriddenFull ? '(SEM VAGAS)' : ''}
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                          </label>
                          <select
                            id="sched-return-vehicle"
                            required={useDifferentReturnVehicle}
                            value={returnVehicleId}
                            onChange={(e) => setReturnVehicleId(e.target.value)}
                            className="block w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs font-semibold"
                          >
                            <option value="">Selecione o veículo para volta...</option>
                            {vehicles.map((v) => (
                              <option key={v.id} value={v.id} disabled={Boolean(v.inRepair)}>
                                {v.inRepair ? '🔧 EM CONSERTO — ' : ''}{isAmbulance(v.type) ? '🚑 ' : ''}{v.brand} {v.model} ({v.plate}) {startDate && isVehicleBlocked(schedules, v.id, startDate, editingScheduleId) ? ' — INDISPONÍVEL' : ''} — Cap: {v.maxPassengers} pass.{isAmbulance(v.type) ? ` | 🛏️ ${v.vagasAcamados ?? 1} vaga(s) acamados` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {/* Motorista de Volta is removed as it is always the same as the outbound driver */}
                    </div>
                  )}

                  {/* Calendars displaying dynamically below choices */}
                  <div className="space-y-4">
                    {/* Calendar Ida */}
                    {(() => {
                      const v = vehicles.find(x => x.id === vehicleId);
                      if (!v) return (
                        <div className="p-4 bg-slate-50 border border-dashed border-slate-200 rounded-xl text-center text-xs text-slate-500">
                          Selecione um <strong>{tripType === 'apenas_retorno' ? 'veículo de retorno' : 'veículo'}</strong> acima para exibir o calendário de vagas.
                        </div>
                      );
                      return (
                        <div className="space-y-1">
                          <span className="text-[10px] font-bold text-blue-600 uppercase tracking-wider block">
                            {tripType === 'apenas_retorno' ? 'Selecione a Data de Retorno no Calendário abaixo:' : 'Selecione a Data de Ida no Calendário abaixo:'}
                          </span>
                          <VehicleCalendar
                            vehicle={v}
                            editingScheduleId={editingScheduleId}
                            getVehicleOccupancyOnDate={getVehicleOccupancyOnDate}
                            startDate={startDate}
                            endDate={endDate}
                            onSelectDate={(date) => {
                              setStartDate(date);
                              setEndDate(date);
                            }}
                          />
                        </div>
                      );
                    })()}

                    {/* Calendar Volta */}
                    {tripType === 'ida_e_volta' && useDifferentReturnVehicle && (() => {
                      const v = vehicles.find(x => x.id === returnVehicleId);
                      if (!v) return (
                        <div className="p-4 bg-slate-50 border border-dashed border-slate-200 rounded-xl text-center text-xs text-slate-500">
                          Selecione um <strong>veículo de volta</strong> acima para exibir o calendário de agendamento de volta.
                        </div>
                      );
                      return (
                        <div className="space-y-1">
                          <span className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider block">
                            Selecione a Data no Calendário de Volta abaixo:
                          </span>
                          <VehicleCalendar
                            vehicle={v}
                            editingScheduleId={editingScheduleId}
                            getVehicleOccupancyOnDate={getVehicleOccupancyOnDate}
                            startDate={startDate}
                            endDate={endDate}
                            onSelectDate={(date) => {
                              setStartDate(date);
                              setEndDate(date);
                            }}
                          />
                        </div>
                      );
                    })()}
                  </div>

                </div>

                {tripType === 'regulacao' && (
                  <div className="p-4 rounded-2xl border border-orange-200 bg-orange-50 space-y-3">
                    <div>
                      <label htmlFor="sched-origin-hospital" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                        Hospital de Origem (onde buscar o paciente)
                      </label>
                      <input
                        id="sched-origin-hospital"
                        type="text"
                        required
                        value={originHospitalId}
                        onChange={(e) => setOriginHospitalId(e.target.value)}
                        placeholder="Digite o nome completo do hospital de origem"
                        className="block w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                      />
                    </div>

                    <label className="flex items-start space-x-2 text-xs text-slate-800">
                      <input
                        type="checkbox"
                        checked={vehicleUnavailable && canBlockVehicle}
                        disabled={!canBlockVehicle}
                        onChange={(e) => setVehicleUnavailable(e.target.checked)}
                        className="mt-0.5 h-4 w-4"
                      />
                      <span>
                        <strong className="block">Tornar veículo indisponível hoje</strong>
                        {canBlockVehicle
                          ? 'O veículo já se deslocou: ficará sem vagas nesta data.'
                          : 'Disponível apenas quando a data da viagem é hoje.'}
                      </span>
                    </label>

                    {editingSchedule?.vehicleUnavailable && (
                      vehicleUnavailable ? (
                        <button
                          type="button"
                          onClick={() => setVehicleUnavailable(false)}
                          className="w-full px-3 py-2 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100"
                        >
                          Tornar veículo disponível novamente
                        </button>
                      ) : (
                        <p className="text-xs font-semibold text-emerald-700">Salve o agendamento para liberar o veículo.</p>
                      )
                    )}

                    {vehicleUnavailable && canBlockVehicle && vehicleId &&
                      getVehicleOccupancyOnDate(vehicleId, startDate, editingScheduleId ?? undefined) > 0 && (
                      <p className="text-xs font-semibold text-rose-700">
                        Atenção: este veículo já tem outros passageiros ou bloqueio nesta data. Remaneje se necessário.
                      </p>
                    )}
                  </div>
                )}

                {/* Hospital destination: always typed manually, without saved suggestions */}
                <div className="relative">
                  <label htmlFor="sched-hospital-search" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-0.5">
                    Hospital de Destino
                  </label>
                  <p className="text-[10px] text-slate-400 mb-1">Digite o nome completo do hospital ou clínica, por extenso.</p>
                  <div className="relative rounded-md shadow-sm">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                      <Landmark className="h-4 w-4 text-slate-400" />
                    </div>
                    <input
                      id="sched-hospital-search"
                      type="text"
                      required
                      placeholder="Ex.: Hospital Geral Roberto Santos"
                      value={hospitalSearch}
                      onChange={(e) => setHospitalSearch(e.target.value)}
                      className="block w-full pl-10 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-950 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    />
                  </div>
                </div>

                {/* Destination city */}
                <div>
                  <label htmlFor="sched-destination-city" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                    Cidade de Destino
                  </label>
                  <select
                    id="sched-destination-city"
                    required
                    value={destinationCity}
                    onChange={(e) => setDestinationCity(e.target.value)}
                    className="block w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs"
                  >
                    <option value="Salvador">Salvador</option>
                    <option value="Feira de Santana">Feira de Santana</option>
                    <option value="__outra__">Outra cidade (informar)</option>
                  </select>
                  {destinationCity === '__outra__' && (
                    <input
                      type="text"
                      required
                      value={customDestinationCity}
                      onChange={(e) => setCustomDestinationCity(e.target.value)}
                      placeholder="Digite o nome da cidade"
                      className="mt-2 block w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-950 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  )}
                  <p className="text-[10px] text-slate-500 mt-1">Cada veículo poderá atender apenas uma cidade por dia. A viagem será direta até o destino.</p>
                </div>

                {/* Request Medical Type */}
                <div>
                  <label htmlFor="sched-request-type" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                    Tipo de Requisição Médica
                  </label>
                  <select
                    id="sched-request-type"
                    value={requestType}
                    onChange={(e) => setRequestType(e.target.value as RequestMedicalType)}
                    className="block w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs"
                  >
                    <option value="Consulta/Exame">Consulta/Exame</option>
                    <option value="Cirurgia">Cirurgia</option>
                    <option value="Procedimento especializado recorrente">Procedimento especializado recorrente</option>
                  </select>
                </div>

                {requestType === 'Procedimento especializado recorrente' && (
                  <div>
                    <label htmlFor="sched-recurrent-type" className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                      Especificar Tratamento Recorrente
                    </label>
                    <select
                      id="sched-recurrent-type"
                      value={recurrentTypeDetails}
                      onChange={(e) => setRecurrentTypeDetails(e.target.value)}
                      className="block w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-950 focus:outline-none focus:ring-2 focus:ring-blue-500 text-xs"
                    >
                      <option value="Quimioterapia">Quimioterapia</option>
                      <option value="Hemodiálise">Hemodiálise</option>
                      <option value="Radioterapia">Radioterapia</option>
                      <option value="Outros">Outras Terapias</option>
                    </select>
                  </div>
                )}

                <div className="flex space-x-2 pt-2">
                  <button
                    id="sched-submit-btn"
                    type="submit"
                    className="flex-1 flex justify-center py-2.5 px-4 border border-transparent rounded-xl shadow-md shadow-blue-100 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-colors pointer-elements-auto focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {editingScheduleId ? 'Salvar Edição' : 'Agendar Viagem'}
                  </button>
                  {editingScheduleId && (
                    <button
                      id="sched-cancel-edit-btn"
                      type="button"
                      onClick={handleFormReset}
                      className="px-4 py-2.5 border border-slate-200 text-slate-600 font-semibold bg-white rounded-xl text-sm hover:bg-slate-50 transition-colors"
                    >
                      Cancelar
                    </button>
                  )}
                </div>

              </form>
            </div>
          </div>
        )}

        {/* Right side: Interactive Tab lists (Ativos vs Históricos de Auditorias) */}
        <div className={(isUserOnly && !editingScheduleId) ? 'lg:col-span-3' : 'lg:col-span-2'}>
          
          {/* Section tab buttons */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 mb-6 font-sans gap-4 no-print">
            <div className="flex overflow-x-auto scrollbar-none">
              <button
                id="tab-schedules-active"
                onClick={() => setActiveTab('ativos')}
                className={`flex items-center space-x-2 border-b-2 py-3 px-6 text-sm font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'ativos'
                    ? 'border-blue-600 text-blue-600 font-bold'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Truck className="h-4 w-4" />
                <span>Agendamentos Ativos ({filteredSchedules.length})</span>
              </button>
              <button
                id="tab-schedules-history"
                onClick={() => setActiveTab('historico')}
                className={`flex items-center space-x-2 border-b-2 py-3 px-6 text-sm font-medium transition-colors whitespace-nowrap ${
                  activeTab === 'historico'
                    ? 'border-blue-600 text-blue-600 font-bold'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <FileText className="h-4 w-4" />
                <span>Histórico de Viagens Concluídas ({filteredHistory.length})</span>
              </button>
              {(currentUser.profile === 'Coordenador' || currentUser.profile === 'Administrador') && (
                <button id="tab-schedules-list" onClick={() => setActiveTab('listar')} className={`flex items-center space-x-2 border-b-2 py-3 px-6 text-sm font-medium transition-colors whitespace-nowrap ${activeTab === 'listar' ? 'border-blue-600 text-blue-600 font-bold' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                  <ClipboardList className="h-4 w-4" />
                  <span>Listar Agendamentos ({filteredListSchedules.length + filteredListHistory.length})</span>
                </button>
              )}
            </div>

          </div>

          {/* A impressão fica abaixo das abas para não disputar espaço com os títulos. */}
          {activeTab === 'listar' && (
            <div className="flex justify-end mb-4 no-print">
              <button
                id="print-schedules-btn"
                type="button"
                onClick={handlePrint}
                className="flex items-center space-x-1.5 px-4 py-2 text-xs font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl shadow-sm transition-all focus:outline-none shrink-0 cursor-pointer pointer-elements-auto"
                title="Abre as opções de impressão da lista de agendamentos"
              >
                <Printer className="h-4 w-4 text-slate-500" />
                <span>Imprimir Lista</span>
              </button>
            </div>
          )}

          {/* Filter Controls Bar */}
          <div className="mb-6 bg-slate-50 p-4 rounded-2xl border border-slate-200 no-print">
            <div className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3 flex items-center space-x-2">
              <Clock className="h-4 w-4 text-blue-600" />
              <span>Filtros de Agendamentos e Viagens</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              {/* Filter by Date */}
              <div>
                <label htmlFor="filter-schedule-date" className="block text-[11px] font-bold text-slate-600 mb-1">
                  Filtrar por Data:
                </label>
                <input
                  id="filter-schedule-date"
                  type="date"
                  value={filterDate}
                  onChange={(e) => setFilterDate(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
                />
              </div>

              {/* Filter by Vehicle (Model & Plate) */}
              <div>
                <label htmlFor="filter-schedule-vehicle" className="block text-[11px] font-bold text-slate-600 mb-1">
                  Filtrar por Veículo (Modelo e Placa):
                </label>
                <select
                  id="filter-schedule-vehicle"
                  value={filterVehicleId}
                  onChange={(e) => setFilterVehicleId(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
                >
                  <option value="">Todos os Veículos</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id} disabled={Boolean(v.inRepair)}>
                      {v.inRepair ? '🔧 EM CONSERTO — ' : ''}{v.brand} {v.model} ({v.plate})
                    </option>
                  ))}
                </select>
              </div>

              {activeTab === 'listar' && (
                <div>
                  <label htmlFor="filter-list-status" className="block text-[11px] font-bold text-slate-600 mb-1">Tipo de lista:</label>
                  <select id="filter-list-status" value={listStatusFilter} onChange={e => setListStatusFilter(e.target.value as 'todos' | 'pendentes' | 'concluidas')} className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-slate-900 text-xs">
                    <option value="todos">Pendentes e concluídas</option><option value="pendentes">Pendentes de confirmação</option><option value="concluidas">Viagens concluídas</option>
                  </select>
                </div>
              )}
              {activeTab === 'listar' && (
                <div>
                  <label htmlFor="filter-schedule-driver" className="block text-[11px] font-bold text-slate-600 mb-1">Filtrar por Motorista:</label>
                  <select id="filter-schedule-driver" value={filterDriverId} onChange={e => setFilterDriverId(e.target.value)} className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-slate-900 text-xs">
                    <option value="">Todos os Motoristas</option>
                    {drivers.map(d => <option key={d.id} value={d.id}>{d.fullName}</option>)}
                  </select>
                </div>
              )}

              {/* Filter by Text Search */}
              <div>
                <label htmlFor="filter-schedule-search" className="block text-[11px] font-bold text-slate-600 mb-1">
                  Buscar por Paciente / Hospital / Motorista:
                </label>
                <input
                  id="filter-schedule-search"
                  type="text"
                  placeholder="Digite para buscar..."
                  value={filterSearchTerm}
                  onChange={(e) => setFilterSearchTerm(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
                />
              </div>
            </div>

            {(filterDate || filterVehicleId || filterSearchTerm) && (
              <div className="mt-3 pt-3 border-t border-slate-200 flex items-center justify-between">
                <span className="text-xs text-blue-700 font-semibold">
                  Filtros ativos. Mostrando {activeTab === 'ativos' ? filteredSchedules.length : activeTab === 'historico' ? filteredHistory.length : filteredListSchedules.length + filteredListHistory.length} resultados.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setFilterDate('');
                    setFilterVehicleId('');
                    setFilterSearchTerm('');
                    setFilterDriverId('');
                    setListStatusFilter('todos');
                  }}
                  className="px-3 py-1 text-xs font-bold text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-all cursor-pointer"
                >
                  Limpar Filtros
                </button>
              </div>
            )}
          </div>

          {/* List specific error and success alert messages */}
          {error && (
            <div id="list-error-alert" className="mb-6 p-4 bg-red-50 border border-red-200 text-red-700 rounded-2xl text-xs flex items-start justify-between space-x-2 no-print">
              <div className="flex items-start space-x-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-500 mt-0.5" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-red-400 hover:text-red-600 focus:outline-none cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {success && (
            <div id="list-success-alert" className="mb-6 p-4 bg-blue-50 border border-blue-200 text-blue-800 rounded-2xl text-xs flex items-start justify-between space-x-2 no-print">
              <div className="flex items-start space-x-2">
                <CheckCircle className="h-4 w-4 shrink-0 text-blue-500 mt-0.5" />
                <span>{success}</span>
              </div>
              <button
                type="button"
                onClick={() => setSuccess(null)}
                className="text-blue-400 hover:text-blue-600 focus:outline-none cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="flex justify-center items-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
            </div>
          ) : activeTab === 'ativos' ? (
            filteredSchedules.length === 0 ? (
              <div className="bg-white rounded-2xl p-8 border border-slate-150 text-center text-slate-400 text-sm">
                {(filterDate || filterVehicleId || filterSearchTerm)
                  ? 'Nenhum agendamento ativo encontrado para os filtros selecionados.'
                  : 'Nenhum agendamento ativo cadastrado.'}
              </div>
            ) : (
              <div className="space-y-4">
                {filteredSchedules.map((s) => {
                  const isCreator = s.createdByUserId === currentUser.id;
                  const isAdmin = currentUser.profile === 'Administrador';
                  const isCoordinator = currentUser.profile === 'Coordenador';
                  const canEdit = (isCreator || isAdmin || isCoordinator) && !s.isDeletionPending;
                  const canChangeAssignment = (isCoordinator || isAdmin) && !s.isDeletionPending;
                  const isPastReturn = s.endDate <= todayStr;

                  return (
                    <div 
                      key={s.id} 
                      className={`bg-white p-6 rounded-2xl border transition-all duration-200 ${
                        s.isDeletionPending
                          ? 'border-red-300 border-dashed bg-red-50/5 shadow-sm'
                          : isPastReturn 
                            ? 'border-amber-200 shadow-sm shadow-amber-50 bg-amber-50/10' 
                            : 'border-slate-150 shadow-sm hover:shadow-md'
                      }`}
                    >
                      {/* Deletion Pending Banner */}
                      {s.isDeletionPending && (
                        <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between text-xs text-red-900 gap-3">
                          <div className="flex items-start space-x-2">
                            <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-bold block">EXCLUSÃO PROGRAMADA (PENDENTE)</span>
                              <span>
                                Solicitada pelo Administrador <strong className="text-red-950">@{s.deletedByAdminName || s.deletionRequestedByUserName}</strong> em {s.deletionRequestedAt ? new Date(s.deletionRequestedAt).toLocaleString('pt-BR') : ''}. O agendamento será excluído permanentemente após 24 horas da solicitação.
                              </span>
                            </div>
                          </div>
                          {(currentUser.profile === 'Administrador' || s.createdByUserId === currentUser.id) && (
                            <button
                              onClick={() => handleCancelDeletion(s.id)}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xxs tracking-wider uppercase shadow transition-all duration-205 pointer-elements-auto focus:outline-none shrink-0 self-start sm:self-center"
                            >
                              Cancelar Exclusão
                            </button>
                          )}
                        </div>
                      )}


                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                        
                        {/* Summary details */}
                        <div className="space-y-3">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap mb-1.5">
                              <span className={`inline-block px-2.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                                s.requestType === 'Cirurgia' ? 'bg-rose-100 text-rose-800 border border-rose-250/30' :
                                s.requestType === 'Consulta/Exame' ? 'bg-blue-100 text-blue-800 border border-blue-200' :
                                'bg-indigo-100 text-indigo-800 border border-indigo-200'
                              }`}>
                                {s.requestType === 'Procedimento especializado recorrente' ? `${s.requestType} (${s.recurrentTypeDetails})` : s.requestType}
                              </span>
                              {s.isBedridden && (
                                <span className="inline-flex items-center gap-1 bg-rose-600 text-white text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider shadow-sm">
                                  🛏️ Paciente Acamado
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="font-extrabold text-slate-950 text-base">{s.patientName}</h4>
                              {s.patientCpf && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200">
                                  CPF: {s.patientCpf}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-y-2 gap-x-6 text-xs text-slate-600">
                            <div className="flex items-center space-x-2 font-medium flex-wrap gap-y-1">
                              <Calendar className="h-4 w-4 text-blue-500 shrink-0" />
                              {s.startDate === s.endDate ? (
                                <span>Data da Viagem: <strong>{s.startDate.split('-').reverse().join('/')}</strong></span>
                              ) : (
                                <span>De: <strong>{s.startDate.split('-').reverse().join('/')}</strong> Até: <strong>{s.endDate.split('-').reverse().join('/')}</strong></span>
                              )}
                              
                              {s.destinationCity && (
                                <span className="inline-flex items-center gap-1 bg-indigo-50 text-indigo-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-indigo-100">
                                  Destino: {s.destinationCity}
                                </span>
                              )}
                              {s.appointmentTime && (
                                <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 text-[10px] font-bold px-2 py-0.5 rounded-full border border-amber-100">
                                  <Clock className="h-3 w-3" /> Atendimento: {s.appointmentTime}
                                </span>
                              )}
                              {s.patientAge != null && (
                                <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-slate-200">Idade: {s.patientAge} anos</span>
                              )}
                              {(() => {
                                const type = s.tripType || (s.startDate === s.endDate ? 'ida_e_volta' : 'legacy');
                                if (type === 'ida_e_volta') return (
                                  <span className="bg-blue-50 text-blue-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-blue-100">
                                    Ida e Volta
                                  </span>
                                );
                                if (type === 'apenas_ida') return (
                                  <span className="bg-amber-50 text-amber-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-amber-100">
                                    Apenas Ida
                                  </span>
                                );
                                if (type === 'apenas_retorno') return (
                                  <span className="bg-purple-50 text-purple-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-purple-100">
                                    Apenas Retorno
                                  </span>
                                );
                                if (type === 'regulacao') return (
                                  <span className="bg-orange-50 text-orange-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-orange-100">
                                    Regulação{s.vehicleUnavailable ? ' • Veículo indisponível' : s.vehicleReleasedAt ? ' • Veículo liberado' : ''}
                                  </span>
                                );
                                return null;
                              })()}
                            </div>
                            <div className="flex items-center space-x-2 font-medium">
                              <Truck className="h-4 w-4 text-blue-500 shrink-0" />
                              {s.returnVehicleId && s.returnVehicleId !== s.vehicleId ? (
                                <span className="truncate">
                                  Transporte — <span className="font-bold text-blue-600">Ida:</span> {getVehicleName(s.vehicleId)} | <span className="font-bold text-indigo-600">Volta:</span> {getVehicleName(s.returnVehicleId)}
                                </span>
                              ) : (
                                <span className="truncate">Transporte: {getVehicleName(s.vehicleId)}</span>
                              )}
                            </div>
                            <div className="flex items-center space-x-2 font-medium">
                              <User className="h-4 w-4 text-blue-500 shrink-0" />
                              {s.returnDriverId && s.returnDriverId !== s.driverId ? (
                                <span className="truncate">
                                  Motorista — <span className="font-bold text-blue-600">Ida:</span> {getDriverName(s.driverId || '')} | <span className="font-bold text-indigo-600">Volta:</span> {getDriverName(s.returnDriverId)}
                                </span>
                              ) : (
                                <span className="truncate">Motorista: {getDriverName(s.driverId || '')}</span>
                              )}
                            </div>
                            <div className="flex items-center space-x-2 font-medium col-span-1 md:col-span-2">
                              <Landmark className="h-4 w-4 text-blue-500 shrink-0" />
                              <span>
                                {s.tripType === 'regulacao' && <>Origem: {getHospitalName(s.originHospitalId || '')} → </>}
                                Destino: {getHospitalName(s.hospitalId)}
                              </span>
                            </div>
                          </div>

                          {(s.patientProblemType || s.patientAddress || s.patientContact || s.pickupLocation) && (
                            <div className="p-3 bg-slate-50 border border-slate-150 rounded-xl space-y-1 text-xs mt-1">
                              {s.patientProblemType && <p className="text-slate-800 font-semibold">Tipo do problema: <span className="font-normal text-slate-600">{s.patientProblemType}</span></p>}
                              {s.patientAddress && <p className="text-slate-800 font-semibold">Endereço do paciente: <span className="font-normal text-slate-600">{s.patientAddress}</span></p>}
                              {s.patientContact && <p className="text-slate-800 font-semibold">Contato do paciente: <span className="font-normal text-slate-600">{s.patientContact}</span></p>}
                              {s.pickupLocation && <p className="text-slate-800 font-semibold">Local de espera: <span className="font-normal text-slate-600">{s.pickupLocation === 'casa_apoio' ? 'Casa de Apoio' : 'Casa do paciente'}</span></p>}
                            </div>
                          )}
                          {(s.companionName || s.companion2Name || s.companionPhone1 || s.companionPhone2) && (
                            <div className="p-3 bg-slate-50 border border-slate-150 rounded-xl space-y-1 text-xs mt-1">
                              <span className="block text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                                Acompanhante / Contatos
                              </span>
                              {s.companionName && (
                                <p className="text-slate-800 font-semibold">
                                  Nome: <span className="font-normal text-slate-600">{s.companionName}</span>
                                </p>
                              )}
                              {s.companion2Name && (
                                <p className="text-slate-800 font-semibold">2º Acompanhante: <span className="font-normal text-slate-600">{s.companion2Name}</span></p>
                              )}
                              {(s.companionPhone1 || s.companionPhone2) && (
                                <p className="text-slate-800 font-semibold">
                                  Telefones: <span className="font-normal text-slate-600">
                                    {[s.companionPhone1, s.companionPhone2].filter(Boolean).join(' | ')}
                                  </span>
                                </p>
                              )}
                            </div>
                          )}

                          {/* Seção de Confirmação da Viagem (Um dia antes) */}
                          <div className="p-3 bg-slate-50 border border-slate-150 rounded-xl space-y-2 mt-1.5 no-print">
                            <div className="flex items-center justify-between flex-wrap gap-2">
                              <span className="block text-[9px] font-bold text-slate-500 uppercase tracking-widest">
                                Confirmação da Viagem (Um dia antes)
                              </span>
                              
                              {/* Badge do Status Atual */}
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                s.confirmationStatus === 'confirmado' ? 'bg-emerald-100 text-emerald-800 border border-emerald-250' :
                                s.confirmationStatus === 'sem_contato' ? 'bg-amber-100 text-amber-800 border border-amber-250' :
                                s.confirmationStatus === 'desistencia' ? 'bg-rose-100 text-rose-800 border border-rose-250' :
                                'bg-slate-100 text-slate-800 border border-slate-200'
                              }`}>
                                {s.confirmationStatus === 'confirmado' ? '✓ Confirmado pelo Solicitante' :
                                 s.confirmationStatus === 'sem_contato' ? '⚠ Não Confirmado: Sem Contato' :
                                 s.confirmationStatus === 'desistencia' ? '✗ Não Confirmado: Desistiu' :
                                 '⌛ Confirmação Pendente'}
                              </span>
                            </div>

                            <div className="flex flex-wrap gap-1.5 pt-1">
                              <button
                                onClick={() => handleUpdateConfirmation(s.id, 'confirmado')}
                                className={`px-2.5 py-1 text-xxs font-bold rounded-lg border transition-all cursor-pointer focus:outline-none ${
                                  s.confirmationStatus === 'confirmado'
                                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm font-black'
                                    : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                                }`}
                              >
                                Confirmado
                              </button>
                              
                              <button
                                onClick={() => handleUpdateConfirmation(s.id, 'sem_contato')}
                                className={`px-2.5 py-1 text-xxs font-bold rounded-lg border transition-all cursor-pointer focus:outline-none ${
                                  s.confirmationStatus === 'sem_contato'
                                    ? 'bg-amber-600 text-white border-amber-600 shadow-sm font-black'
                                    : 'bg-white text-amber-700 border-amber-200 hover:bg-amber-50'
                                }`}
                                title="Sem contato: Coordenador/motorista não conseguiu contato"
                              >
                                Não Confirmou (Sem Contato)
                              </button>
                              
                              <button
                                onClick={() => handleUpdateConfirmation(s.id, 'desistencia')}
                                className={`px-2.5 py-1 text-xxs font-bold rounded-lg border transition-all cursor-pointer focus:outline-none ${
                                  s.confirmationStatus === 'desistencia'
                                    ? 'bg-rose-600 text-white border-rose-600 shadow-sm font-black'
                                    : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50'
                                }`}
                                title="Desistiu: O solicitante desistiu da viagem"
                              >
                                Não Confirmou (Desistiu)
                              </button>

                              {s.confirmationStatus && s.confirmationStatus !== 'pendente' && (
                                <button
                                  onClick={() => handleUpdateConfirmation(s.id, 'pendente')}
                                  className="px-2.5 py-1 text-xxs font-bold rounded-lg border bg-white text-slate-500 border-slate-200 hover:bg-slate-100 cursor-pointer focus:outline-none"
                                  title="Reverter para pendente"
                                >
                                  Reverter
                                </button>
                              )}
                            </div>

                            {s.confirmationUpdatedBy && (
                              <p className="text-[10px] text-slate-500 font-medium pt-0.5">
                                Registrado por: <span className="text-slate-700 font-bold">{s.confirmationUpdatedBy}</span>
                                {s.confirmationUpdatedAt && ` em ${new Date(s.confirmationUpdatedAt).toLocaleString('pt-BR')}`}
                              </p>
                            )}
                          </div>

                          {/* Print-only confirmation indicator */}
                          <div className="hidden print:block mt-2 p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-900">
                            <strong>Confirmação da Viagem:</strong> {
                              s.confirmationStatus === 'confirmado' ? 'CONFIRMADA pelo solicitante' :
                              s.confirmationStatus === 'sem_contato' ? 'NÃO CONFIRMADA (Sem contato com o solicitante)' :
                              s.confirmationStatus === 'desistencia' ? 'NÃO CONFIRMADA (O solicitante desistiu da viagem)' :
                              'CONFIRMAÇÃO PENDENTE'
                            } {s.confirmationUpdatedBy ? `(Registrado por: ${s.confirmationUpdatedBy}${s.confirmationUpdatedAt ? ` em ${new Date(s.confirmationUpdatedAt).toLocaleDateString('pt-BR')}` : ''})` : ''}
                          </div>
                        </div>

                        {/* Actions options */}
                        <div className="flex items-center space-x-2 shrink-0 self-end md:self-start no-print">
                          {canChangeAssignment && !isCreator && !isAdmin && (
                            <button
                              type="button"
                              onClick={() => openAssignmentEditor(s)}
                              className="p-2 text-indigo-600 bg-indigo-50 border border-indigo-100 hover:bg-indigo-100 rounded-xl transition-all"
                              title="Alterar veículo e motorista"
                              aria-label="Alterar veículo e motorista deste agendamento"
                            >
                              <Truck className="h-4 w-4" />
                            </button>
                          )}
                          {canEdit ? (
                            <>
                              <button
                                id={`edit-sched-btn-${s.id}`}
                                onClick={() => startEdit(s)}
                                className="p-2 text-slate-500 bg-slate-50 border border-slate-200 hover:text-blue-600 hover:border-blue-200 hover:bg-blue-50/50 rounded-xl transition-all duration-205 focus:outline-none"
                                title="Editar agendamento"
                              >
                                <Edit className="h-4 w-4" />
                              </button>

                              {isAdmin && (
                                <button
                                  onClick={() => handleDeleteSchedule(s.id)}
                                  className="p-2 text-red-600 bg-red-50 border border-red-100 hover:bg-red-600 hover:text-white rounded-xl transition-all duration-205 focus:outline-none"
                                  title="Excluir Agendamento"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              )}
                            </>
                          ) : (
                            <>
                              {!s.isDeletionPending && (
                                <span className="text-xxs font-semibold bg-slate-100 text-slate-500 border border-slate-200 px-2 py-1 rounded-lg flex items-center">
                                  <Eye className="h-3 w-3 mr-1" /> Somente Visualização
                                </span>
                              )}
                              {s.isDeletionPending && isAdmin && (
                                <button
                                  onClick={() => handleCancelDeletion(s.id)}
                                  className="flex items-center px-3 py-2 text-xs text-emerald-600 bg-emerald-50 border border-emerald-100 rounded-xl hover:bg-emerald-600 hover:text-white transition-all font-semibold focus:outline-none"
                                  title="Reativar e cancelar exclusão pendente"
                                >
                                  Reativar
                                </button>
                              )}
                            </>
                          )}
                        </div>

                      </div>

                      {/* Footer audit creator detail trail */}
                      <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[10px] text-slate-400 font-mono">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <p>Responsável pelo Agendamento: <span className="font-semibold text-slate-700">@{s.createdByUserName}</span></p>
                          {(s.editHistory || []).map((edit, editIndex) => <button key={`${s.id}-edit-${editIndex}`} type="button" onClick={() => setSelectedEditAudit({ patientName: s.patientName, edit })} className="text-blue-700 hover:text-blue-900 underline underline-offset-2 font-semibold" title="Ver campos alterados">Editado por {edit.editedByUserName} em {new Date(edit.editedAt).toLocaleDateString('pt-BR')} às {new Date(edit.editedAt).toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'})}</button>)}
                        </div>
                        <p>Registrado em: {new Date(s.createdAt).toLocaleDateString('pt-BR')} às {new Date(s.createdAt).toLocaleTimeString('pt-BR', {hour: '2-digit', minute:'2-digit'})}</p>
                      </div>

                    </div>
                  );
                })}
              </div>
            )
          ) : activeTab === 'listar' ? (
            filteredListSchedules.length + filteredListHistory.length === 0 ? (
              <div className="bg-white rounded-2xl p-8 border border-slate-150 text-center text-slate-400 text-sm">Nenhum agendamento ou viagem concluída encontrado para os filtros selecionados.</div>
            ) : (
              <div className="overflow-x-auto bg-white rounded-xl border border-slate-300 shadow-sm print:overflow-visible">
                <table className="w-full border-collapse text-[10px] leading-tight">
                  <thead className="bg-slate-100 text-slate-800">
                    <tr>{['Status','Data','Veículo','Motorista','Paciente','CPF do paciente','Contato do paciente','Endereço','Horário de atendimento','Local de espera','Acompanhante(s)','Contatos dos acompanhantes'].map(label => <th key={label} className="border border-slate-300 px-2 py-2 text-left font-extrabold">{label}</th>)}</tr>
                  </thead>
                  <tbody>
                    {filteredListSchedules.map(s => <tr key={`s-${s.id}`} className="break-inside-avoid">
                      <td className="border border-slate-300 px-2 py-1.5 font-bold">{s.confirmationStatus === 'confirmado' ? 'Confirmado' : s.confirmationStatus === 'sem_contato' ? 'Sem contato' : s.confirmationStatus === 'desistencia' ? 'Desistiu' : 'Pendente'}</td>
                      <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{s.startDate.split('-').reverse().join('/')}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{getVehicleName(s.vehicleId)}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{getDriverName(s.driverId || '')}</td>
                      <td className="border border-slate-300 px-2 py-1.5 font-semibold">{s.patientName}</td>
                      <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{s.patientCpf || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{s.patientContact || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{s.patientAddress || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{s.appointmentTime || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{s.pickupLocation === 'casa_apoio' ? 'Casa de Apoio' : s.pickupLocation === 'casa' ? 'Em casa' : '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{[s.companionName, s.companion2Name].filter(Boolean).join(' / ') || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{[s.companionPhone1, s.companionPhone2].filter(Boolean).join(' / ') || '—'}</td>
                    </tr>)}
                    {filteredListHistory.map(h => <tr key={`h-${h.id}`} className="break-inside-avoid bg-slate-50">
                      <td className="border border-slate-300 px-2 py-1.5 font-bold">Concluída</td>
                      <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{h.startDate.split('-').reverse().join('/')}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{h.vehicleDetails}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{h.driverName || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5 font-semibold">{h.patientName}</td>
                      <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{h.patientCpf || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{h.patientContact || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{h.patientAddress || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{h.appointmentTime || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{h.pickupLocation === 'casa_apoio' ? 'Casa de Apoio' : h.pickupLocation === 'casa' ? 'Em casa' : '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{[h.companionName, h.companion2Name].filter(Boolean).join(' / ') || '—'}</td>
                      <td className="border border-slate-300 px-2 py-1.5">{[h.companionPhone1, h.companionPhone2].filter(Boolean).join(' / ') || '—'}</td>
                    </tr>)}
                  </tbody>
                </table>
                <p className="px-3 py-2 text-[10px] text-slate-500 no-print">Lista compacta para impressão: {filteredListSchedules.length} agendamento(s) e {filteredListHistory.length} viagem(ns) concluída(s).</p>
              </div>
            )
          ) : (
            filteredHistory.length === 0 ? (
              <div className="bg-white rounded-2xl p-8 border border-slate-150 text-center text-slate-400 text-sm">
                {(filterDate || filterVehicleId || filterSearchTerm)
                  ? 'Nenhum histórico de viagem encontrado para os filtros selecionados.'
                  : 'Nenhum histórico de viagens concluídas arquivadas.'}
              </div>
            ) : (
              <div className="space-y-4">
                {filteredHistory.map((h) => (
                  <div key={h.id} className="bg-slate-50 p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-slate-200 text-slate-800 border border-slate-300">
                            <ShieldCheck className="h-3 w-3 mr-1 text-blue-600" />
                            Viagem Concluída & Auditada
                          </span>

                          {/* Badge de Status de Confirmação da Viagem no Histórico */}
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            h.confirmationStatus === 'confirmado' ? 'bg-emerald-100 text-emerald-800 border border-emerald-250' :
                            h.confirmationStatus === 'sem_contato' ? 'bg-amber-100 text-amber-800 border border-amber-250' :
                            h.confirmationStatus === 'desistencia' ? 'bg-rose-100 text-rose-800 border border-rose-250' :
                            'bg-slate-100 text-slate-700 border border-slate-200'
                          }`}>
                            {h.confirmationStatus === 'confirmado' ? '✓ Viagem Confirmada' :
                             h.confirmationStatus === 'sem_contato' ? '⚠ Não Confirmada: Sem Contato' :
                             h.confirmationStatus === 'desistencia' ? '✗ Não Confirmada: Desistiu' :
                             '⌛ Confirmação Não Registrada / Pendente'}
                          </span>
                        </div>

                        <div className="flex items-center space-x-2">
                          <span className="text-[10px] font-mono text-slate-400">ID: {h.id}</span>
                          {currentUser.profile === 'Administrador' && (
                            <button
                              onClick={() => handleDeleteHistory(h.id)}
                              className="p-1 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-md transition-colors focus:outline-none"
                              title="Excluir Registro do Histórico (Discreto)"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      
                      <div className="flex items-center gap-2 flex-wrap mb-2.5">
                        <h4 className="font-extrabold text-slate-800 text-base">{h.patientName}</h4>
                        {h.patientCpf && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-slate-200 text-slate-700 border border-slate-300">
                            CPF: {h.patientCpf}
                          </span>
                        )}
                      </div>
                      
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs text-slate-600">
                        <p>Ida/Volta: <strong className="text-slate-800">{h.startDate.split('-').reverse().join('/')} até {h.endDate.split('-').reverse().join('/')}</strong></p>
                        <p>Transporte Utilizado: <strong className="text-slate-800">{h.vehicleDetails}</strong></p>
                        <p className="col-span-1 md:col-span-2">Motorista: <strong className="text-slate-800">{h.driverName || 'Não destinado'}</strong>{h.driverAssignedBy && <span className="ml-1 text-blue-700 font-semibold">(motorista destinado por {h.driverAssignedBy})</span>}</p>
                        {!h.driverName && (currentUser.profile === 'Coordenador' || currentUser.profile === 'Administrador') && (
                          <div className="col-span-1 md:col-span-2 flex flex-wrap items-center gap-2 no-print">
                            <select aria-label="Selecionar motorista para viagem concluída" value={historyDriverSelections[h.id] || ''} onChange={e => setHistoryDriverSelections(prev => ({ ...prev, [h.id]: e.target.value }))} className="px-3 py-2 border border-slate-200 rounded-lg bg-white text-xs">
                              <option value="">Selecione o motorista...</option>{drivers.map(d => <option key={d.id} value={d.id}>{d.fullName}</option>)}
                            </select>
                            <button type="button" disabled={!historyDriverSelections[h.id] || savingHistoryDriverId === h.id} onClick={() => assignHistoryDriver(h.id)} className="px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold disabled:opacity-50">{savingHistoryDriverId === h.id ? 'Salvando...' : 'Destinar motorista'}</button>
                          </div>
                        )}
                        {h.pickupLocation && <p className="col-span-1 md:col-span-2">Local de espera do paciente: <strong className="text-slate-800">{h.pickupLocation === 'casa_apoio' ? 'Casa de Apoio' : 'Casa do paciente'}</strong></p>}
                        <p className="col-span-1 md:col-span-2">Hospital de Tratamento: <strong className="text-slate-800">{h.hospitalName}</strong></p>
                        <p>Tipo: <span className="font-medium">{h.requestType}</span></p>
                        <p>Criado originalmente por: <span className="font-medium text-slate-755">{h.createdByUserName}</span></p>
                        {(h.editHistory || []).map((edit, editIndex) => <p key={`${h.id}-history-edit-${editIndex}`} className="col-span-1 md:col-span-2"> <button type="button" onClick={() => setSelectedEditAudit({ patientName: h.patientName, edit })} className="text-blue-700 hover:text-blue-900 underline underline-offset-2 font-semibold">Editado por {edit.editedByUserName} em {new Date(edit.editedAt).toLocaleDateString('pt-BR')} às {new Date(edit.editedAt).toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'})}</button></p>)}

                        {/* Bloco de Registro do Status de Confirmação no Histórico */}
                        <div className="col-span-1 md:col-span-2 p-2.5 rounded-xl bg-white border border-slate-200/90 flex flex-col sm:flex-row sm:items-center justify-between text-xs gap-1.5 shadow-2xs mt-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-slate-500 font-bold uppercase tracking-wider text-[10px]">Confirmação da viagem:</span>
                            <span className={`font-extrabold ${
                              h.confirmationStatus === 'confirmado' ? 'text-emerald-700' :
                              h.confirmationStatus === 'sem_contato' ? 'text-amber-700' :
                              h.confirmationStatus === 'desistencia' ? 'text-rose-700' : 'text-slate-600'
                            }`}>
                              {h.confirmationStatus === 'confirmado' ? '✓ Viagem confirmada pelo solicitante' :
                               h.confirmationStatus === 'sem_contato' ? '⚠ Não confirmada (Sem contato com o solicitante)' :
                               h.confirmationStatus === 'desistencia' ? '✗ Não confirmada (O solicitante desistiu da viagem)' :
                               '⌛ Confirmação pendente / não informada'}
                            </span>
                          </div>
                          {h.confirmationUpdatedBy && (
                            <span className="text-[10px] text-slate-500 font-medium">
                              Registrado por: <strong className="text-slate-700">{h.confirmationUpdatedBy}</strong>
                              {h.confirmationUpdatedAt && ` em ${new Date(h.confirmationUpdatedAt).toLocaleDateString('pt-BR')}`}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Print-only confirmation indicator */}
                    <div className="hidden print:block mt-2 p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-900">
                      <strong>Status da Confirmação:</strong> {
                        h.confirmationStatus === 'confirmado' ? 'CONFIRMADA pelo solicitante' :
                        h.confirmationStatus === 'sem_contato' ? 'NÃO CONFIRMADA (Sem contato com o solicitante)' :
                        h.confirmationStatus === 'desistencia' ? 'NÃO CONFIRMADA (O solicitante desistiu da viagem)' :
                        'CONFIRMAÇÃO NÃO REGISTRADA'
                      } {h.confirmationUpdatedBy ? `(Registrado por: ${h.confirmationUpdatedBy}${h.confirmationUpdatedAt ? ` em ${new Date(h.confirmationUpdatedAt).toLocaleDateString('pt-BR')}` : ''})` : ''}
                    </div>

                    <div className="mt-4 pt-4 border-t border-slate-200 flex flex-col sm:flex-row justify-between text-[10px] text-slate-400 font-mono">
                      <p>Baixa Efetuada por: <strong className="text-slate-600">{h.completedByUserName}</strong></p>
                      <p>Conclusão finalizada em: {new Date(h.completedAt).toLocaleString('pt-BR')}</p>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}
        </div>

      </div>

      {/* Printable-only footer signature area */}
      <div className="hidden print:block mt-12 pt-8 border-t border-dashed border-slate-350 text-xs text-slate-500">
        <div className="grid grid-cols-2 gap-12 text-center">
          <div className="space-y-12">
            <div className="border-b border-slate-400 mx-auto w-4/5 h-6"></div>
            <p className="font-semibold uppercase text-[10px] tracking-wider text-slate-700">Assinatura do Motorista / Transportador</p>
          </div>
          <div className="space-y-12">
            <div className="border-b border-slate-400 mx-auto w-4/5 h-6"></div>
            <p className="font-semibold uppercase text-[10px] tracking-wider text-slate-700">Visto do Setor de TFD Municipal</p>
          </div>
        </div>
        <p className="text-[10px] text-center mt-12 text-slate-400 font-mono">Documento emitido eletronicamente através do Portal de Gestão TFD.</p>
      </div>

      {/* Smart Print Warning Modal for sandboxed Iframe environments */}
      {showPrintWarning && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm no-print animate-fadeIn">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-100 flex flex-col space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center space-x-2">
                <div className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                  <Printer className="h-5 w-5 animate-none" />
                </div>
                <h3 className="font-bold text-slate-900 text-lg">Opções de Impressão</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPrintWarning(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-100 transition-colors focus:outline-none cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl text-xs leading-relaxed flex items-start space-x-2">
                <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  O navegador bloqueia telas de impressão quando o aplicativo está rodando dentro do painel integrado da plataforma de desenvolvimento.
                </span>
              </div>

              <div className="text-slate-600 text-xs space-y-2.5 leading-relaxed">
                <p className="font-semibold text-slate-800">Para obter uma via impressa perfeitamente formatada em tamanho A4:</p>
                <ol className="list-decimal pl-5 space-y-1.5 font-medium text-slate-755">
                  <li>
                    Clique no botão de compartilhamento ou em <strong className="text-slate-900">"Abrir em nova aba"</strong> no topo superior direito da tela;
                  </li>
                  <li>
                    Na nova aba que se abrirá, clique no botão <strong className="text-blue-600">"Imprimir Lista"</strong> ou use o atalho <kbd className="bg-slate-100 border border-slate-200 px-1 py-0.5 rounded font-mono font-bold text-slate-800 text-[10px]">Ctrl + P</kbd>;
                  </li>
                  <li>
                    A janela oficial de impressão irá se abrir perfeitamente configurada sem elementos de navegação web.
                  </li>
                </ol>
              </div>
            </div>

            <div className="pt-2 flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowPrintWarning(false)}
                className="flex-1 py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md shadow-blue-105 transition-colors cursor-pointer text-center focus:outline-none"
              >
                Entendi, fechar aviso
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPrintWarning(false);
                  try {
                    window.print();
                  } catch (e) {
                    console.error(e);
                  }
                }}
                className="py-2.5 px-3 text-slate-500 hover:text-slate-800 hover:bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold transition-colors cursor-pointer focus:outline-none"
                title="Tentar acionar o comando padrão mesmo assim"
              >
                Tentar imprimir
              </button>
            </div>
          </div>
        </div>
      )}


      {selectedEditAudit && (
        <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 no-print" role="dialog" aria-modal="true" aria-label="Detalhes da edição">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[85vh] overflow-hidden flex flex-col">
            <div className="flex items-start justify-between gap-3 p-5 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">Detalhes da edição</h3>
                <p className="text-xs text-slate-500 mt-1">Paciente: {selectedEditAudit.patientName}</p>
                <p className="text-xs text-slate-600 mt-1">Editado por <strong>{selectedEditAudit.edit.editedByUserName}</strong> em {new Date(selectedEditAudit.edit.editedAt).toLocaleDateString('pt-BR')} às {new Date(selectedEditAudit.edit.editedAt).toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'})}</p>
              </div>
              <button type="button" onClick={() => setSelectedEditAudit(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg" aria-label="Fechar"><X className="h-5 w-5" /></button>
            </div>
            <div className="overflow-y-auto p-5">
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-slate-600"><tr><th className="text-left p-3">Campo editado</th><th className="text-left p-3">Valor anterior</th><th className="text-left p-3">Novo valor</th></tr></thead>
                  <tbody>{selectedEditAudit.edit.changes.map((change, index) => <tr key={`${change.field}-${index}`} className="border-t border-slate-100"><td className="p-3 font-semibold text-slate-700">{change.field}</td><td className="p-3 text-slate-500">{change.before}</td><td className="p-3 text-slate-900">{change.after}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end"><button type="button" onClick={() => setSelectedEditAudit(null)} className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg">Fechar</button></div>
          </div>
        </div>
      )}

      {assignmentSchedule && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">Alterar veículo e motorista</h3>
                <p className="text-xs text-slate-500 mt-1">
                  Agendamento de {assignmentSchedule.patientName} — {assignmentSchedule.startDate.split('-').reverse().join('/')}
                </p>
              </div>
              <button type="button" onClick={() => setAssignmentSchedule(null)} className="p-1.5 text-slate-400 hover:bg-slate-100 rounded-lg" aria-label="Fechar">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={saveAssignment} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Veículo</label>
                <select required value={assignmentVehicleId} onChange={e => setAssignmentVehicleId(e.target.value)} className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm">
                  <option value="">Selecione o veículo...</option>
                  {vehicles.map(v => <option key={v.id} value={v.id} disabled={Boolean(v.inRepair)}>{v.inRepair ? '🔧 EM CONSERTO — ' : ''}{v.brand} {v.model} ({v.plate})</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">Motorista</label>
                <select value={assignmentDriverId} onChange={e => setAssignmentDriverId(e.target.value)} className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm">
                  <option value="">Sem motorista definido</option>
                  {drivers.map(d => <option key={d.id} value={d.id}>{d.fullName}</option>)}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setAssignmentSchedule(null)} className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-100 rounded-lg">Cancelar</button>
                <button type="submit" disabled={savingAssignment || !assignmentVehicleId} className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50">
                  {savingAssignment ? 'Salvando...' : 'Salvar alteração'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmConfig.isOpen}
        title={confirmConfig.title}
        message={confirmConfig.message}
        type={confirmConfig.type}
        onConfirm={confirmConfig.onConfirm}
        onCancel={() => setConfirmConfig(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}

interface VehicleCalendarProps {
  vehicle: Vehicle;
  editingScheduleId: string | null;
  getVehicleOccupancyOnDate: (vId: string, dateStr: string, excludeScheduleId?: string) => number;
  startDate: string;
  endDate: string;
  onSelectDate?: (dateStr: string) => void;
}

function VehicleCalendar({ vehicle, editingScheduleId, getVehicleOccupancyOnDate, startDate, endDate, onSelectDate }: VehicleCalendarProps) {
  const [currentMonth, setCurrentMonth] = useState(new Date());

  const year = currentMonth.getFullYear();
  const month = currentMonth.getMonth();

  const firstDayOfMonth = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const handlePrevMonth = () => {
    setCurrentMonth(new Date(year, month - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentMonth(new Date(year, month + 1, 1));
  };

  const monthNames = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ];

  const weekdays = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

  const days = [];
  for (let i = 0; i < firstDayOfMonth; i++) {
    days.push(null);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    days.push(d);
  }

  return (
    <div className="bg-white p-4 rounded-xl border border-slate-200 mt-2 shadow-sm">
      <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-100">
        <div>
          <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
            Calendário de Vagas
          </h4>
          <p className="text-[10px] text-slate-500 font-medium">
            {vehicle.brand} {vehicle.model} ({vehicle.plate})
          </p>
        </div>
        <div className="flex items-center space-x-2">
          <button
            type="button"
            onClick={handlePrevMonth}
            className="p-1 hover:bg-slate-100 rounded text-slate-600 focus:outline-none text-xs transition-colors"
          >
            &larr;
          </button>
          <span className="text-xs font-bold text-slate-700 min-w-[100px] text-center">
            {monthNames[month]} {year}
          </span>
          <button
            type="button"
            onClick={handleNextMonth}
            className="p-1 hover:bg-slate-100 rounded text-slate-600 focus:outline-none text-xs transition-colors"
          >
            &rarr;
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-slate-400 mb-2">
        {weekdays.map((w, idx) => (
          <div key={idx} className="py-1">{w}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {days.map((day, idx) => {
          if (day === null) {
            return <div key={idx} className="aspect-square"></div>;
          }

          const dayStr = String(day).padStart(2, '0');
          const monthStr = String(month + 1).padStart(2, '0');
          const dateStr = `${year}-${monthStr}-${dayStr}`;

          const booked = getVehicleOccupancyOnDate(vehicle.id, dateStr, editingScheduleId);
          const capacity = vehicle.maxPassengers;
          const isFull = booked >= capacity;

          const isSelectedStart = startDate === dateStr;
          const isSelectedEnd = endDate === dateStr;
          const isSelectedRange = startDate && endDate && dateStr >= startDate && dateStr <= endDate;

          let bgClass = 'bg-slate-50 text-slate-800 hover:bg-slate-100 border-slate-150';
          if (isFull) {
            bgClass = 'bg-red-50 text-red-500 line-through border-red-200 opacity-60 cursor-not-allowed';
          } else if (isSelectedStart || isSelectedEnd) {
            bgClass = 'bg-blue-600 text-white font-bold border-blue-600 hover:bg-blue-700 shadow-sm';
          } else if (isSelectedRange) {
            bgClass = 'bg-blue-50 text-blue-800 border-blue-200';
          }

          const hoverTitle = isFull
            ? `Indisponibilidade: Veículo ${vehicle.model} cheio nesta data (${booked}/${capacity} vagas ocupadas)`
            : `Data: ${dayStr}/${monthStr}/${year}\nOcupação: ${booked}/${capacity} vagas ocupadas`;

          return (
            <button
              key={idx}
              type="button"
              disabled={isFull}
              onClick={() => onSelectDate?.(dateStr)}
              className={`aspect-square flex flex-col items-center justify-center text-xs rounded-lg border transition-all select-none focus:outline-none relative ${bgClass}`}
              title={hoverTitle}
            >
              <span className="font-semibold">{day}</span>
              {!isFull && (
                <span className={`text-[8px] mt-0.5 font-bold ${
                  isSelectedStart || isSelectedEnd 
                    ? 'text-blue-100' 
                    : booked > 0 
                      ? 'text-amber-600' 
                      : 'text-slate-400'
                }`}>
                  {booked}/{capacity}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between text-[9px] text-slate-400 mt-3 pt-2 border-t border-slate-100">
        <span className="flex items-center"><span className="w-2 h-2 rounded bg-blue-600 mr-1"></span>Selecionado</span>
        <span className="flex items-center"><span className="w-2 h-2 rounded bg-red-50 border border-red-200 line-through mr-1"></span>Cheio</span>
        <span className="flex items-center"><span className="w-2 h-2 rounded bg-white border border-slate-200 mr-1 font-bold">X/Y</span>Vagas</span>
      </div>
    </div>
  );
}
