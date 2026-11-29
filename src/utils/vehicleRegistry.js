// src/utils/vehicleRegistry.js
// Centralised Vehicle Registry Store & Helpers for FLEETGATE Admin

const VEHICLES_STORAGE_KEY = 'fleetgate_vehicle_registry_v1';

const INITIAL_REGISTERED_VEHICLES = [
  {
    plate_number: 'TN 20 BV 4231',
    transporter: 'KPR Logistics',
    vehicle_type: '12-Wheeler',
    driver_name: 'S. Ramanathan',
    driver_phone: '+91 98401 23456',
    status: 'ACTIVE',
    notes: 'Regular transport tipper - authorized round-the-clock entry',
    registered_at: '2026-10-15T09:00:00Z'
  },
  {
    plate_number: 'TN 21 H 1234',
    transporter: 'Sri Murugan Transports',
    vehicle_type: '10-Wheeler',
    driver_name: 'K. Velusamy',
    driver_phone: '+91 98422 67890',
    status: 'ACTIVE',
    notes: 'Standard sand & aggregate carrier',
    registered_at: '2026-10-20T11:30:00Z'
  },
  {
    plate_number: 'TN 45 AB 9988',
    transporter: 'Salem Express Fleet',
    vehicle_type: '12-Wheeler',
    driver_name: 'P. Arumugam',
    driver_phone: '+91 94433 11223',
    status: 'ACTIVE',
    notes: 'Bulk carrier unit',
    registered_at: '2026-11-01T08:15:00Z'
  }
];

export const getRegisteredVehicles = () => {
  try {
    const raw = localStorage.getItem(VEHICLES_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(VEHICLES_STORAGE_KEY, JSON.stringify(INITIAL_REGISTERED_VEHICLES));
      return INITIAL_REGISTERED_VEHICLES;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : INITIAL_REGISTERED_VEHICLES;
  } catch (err) {
    console.error('Failed to read vehicle registry:', err);
    return INITIAL_REGISTERED_VEHICLES;
  }
};

export const saveRegisteredVehicle = (vehicleData) => {
  try {
    const registry = getRegisteredVehicles();
    const cleanPlate = (vehicleData.plate_number || '').trim().toUpperCase();
    if (!cleanPlate) return { success: false, error: 'Vehicle plate number is required' };

    const index = registry.findIndex(
      v => v.plate_number.toUpperCase().replace(/\s+/g, '') === cleanPlate.replace(/\s+/g, '')
    );

    const updatedVehicle = {
      plate_number: cleanPlate,
      transporter: vehicleData.transporter || 'General Transport',
      vehicle_type: vehicleData.vehicle_type || '12-Wheeler',
      driver_name: vehicleData.driver_name || '',
      driver_phone: vehicleData.driver_phone || '',
      status: vehicleData.status || 'ACTIVE', // 'ACTIVE' | 'FLAGGED' | 'IN_YARD'
      notes: vehicleData.notes || '',
      updated_at: new Date().toISOString()
    };

    let updatedList;
    if (index >= 0) {
      updatedList = [...registry];
      updatedList[index] = { ...registry[index], ...updatedVehicle };
    } else {
      updatedVehicle.registered_at = new Date().toISOString();
      updatedList = [updatedVehicle, ...registry];
    }

    localStorage.setItem(VEHICLES_STORAGE_KEY, JSON.stringify(updatedList));

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fleetgate_vehicles_updated'));
    }

    return { success: true, vehicle: updatedVehicle };
  } catch (err) {
    console.error('Failed to save vehicle:', err);
    return { success: false, error: err.message };
  }
};

export const deleteRegisteredVehicle = (plateNumber) => {
  try {
    const clean = plateNumber.toUpperCase().replace(/\s+/g, '');
    const registry = getRegisteredVehicles();
    const filtered = registry.filter(v => v.plate_number.toUpperCase().replace(/\s+/g, '') !== clean);
    localStorage.setItem(VEHICLES_STORAGE_KEY, JSON.stringify(filtered));

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fleetgate_vehicles_updated'));
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
};
