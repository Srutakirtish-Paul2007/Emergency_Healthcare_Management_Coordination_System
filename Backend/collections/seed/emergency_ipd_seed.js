const db = require('../../connection');

/**
 * Non-destructive, idempotent seed script for IPD & Emergency module.
 * - Maps bed rows (GENERAL, ICU, EMERGENCY, OXYGEN) to existing hospitals.
 * - Ensures 5 emergency-ready ambulances exist mapped to existing hospitals/drivers.
 */
async function seedEmergencyModule() {
  console.log('[SEED] Starting non-destructive Emergency/IPD seed...');

  const hospitals = await db('hospitals').select('*').orderBy('id', 'asc');
  if (hospitals.length === 0) {
    console.warn('[SEED] No existing hospitals found. Skipping bed & ambulance seed.');
    return;
  }

  for (const hosp of hospitals) {
    const icuCount = Math.max(Number(hosp.icu_beds_available || 0), 4);
    const generalAvail = Math.max(Number(hosp.available_beds || 0), 12);
    const totalBeds = Math.max(Number(hosp.total_beds || 0), generalAvail + icuCount + 10);

    const bedDefs = [
      {
        hospital_id: hosp.id,
        bed_type: 'GENERAL',
        total_count: Math.max(generalAvail + 5, 20),
        available_count: generalAvail,
        reserved_count: 0,
        occupied_count: Math.max(totalBeds - generalAvail - icuCount, 4),
        status: generalAvail > 0 ? 'AVAILABLE' : 'OCCUPIED',
      },
      {
        hospital_id: hosp.id,
        bed_type: 'ICU',
        total_count: icuCount + 2,
        available_count: icuCount,
        reserved_count: 0,
        occupied_count: 2,
        status: icuCount > 0 ? 'AVAILABLE' : 'OCCUPIED',
      },
      {
        hospital_id: hosp.id,
        bed_type: 'EMERGENCY',
        total_count: 10,
        available_count: 7,
        reserved_count: 0,
        occupied_count: 3,
        status: 'AVAILABLE',
      },
      {
        hospital_id: hosp.id,
        bed_type: 'OXYGEN',
        total_count: 15,
        available_count: 10,
        reserved_count: 0,
        occupied_count: 5,
        status: 'AVAILABLE',
      },
    ];

    for (const def of bedDefs) {
      const existingBed = await db('beds')
        .where({ hospital_id: def.hospital_id, bed_type: def.bed_type })
        .first();

      if (!existingBed) {
        await db('beds').insert(def);
        console.log(`[SEED] Created ${def.bed_type} bed pool for hospital #${hosp.id} (${hosp.hospital_name})`);
      }
    }
  }

  // Ensure at least 5 ambulances exist mapped to existing hospitals & drivers
  const drivers = await db('users').where({ role: 'driver' }).select('id', 'name').orderBy('id', 'asc');
  const seedAmbulances = [
    {
      vehicle_number: 'WB40AB1234',
      type: 'advanced',
      status: 'available',
      hospital_id: hospitals[0].id,
      driver_id: drivers[0]?.id || null,
      current_latitude: hospitals[0].latitude || 23.5204,
      current_longitude: hospitals[0].longitude || 87.3119,
    },
    {
      vehicle_number: 'WB40EM2026',
      type: 'icu',
      status: 'available',
      hospital_id: hospitals[0].id,
      driver_id: drivers[1]?.id || drivers[0]?.id || null,
      current_latitude: Number(hospitals[0].latitude || 23.5204) + 0.008,
      current_longitude: Number(hospitals[0].longitude || 87.3119) + 0.005,
    },
    {
      vehicle_number: 'WB40BS3310',
      type: 'basic',
      status: 'available',
      hospital_id: hospitals[1 % hospitals.length].id,
      driver_id: drivers[0]?.id || null,
      current_latitude: Number(hospitals[1 % hospitals.length].latitude || 23.5304),
      current_longitude: Number(hospitals[1 % hospitals.length].longitude || 87.3219),
    },
    {
      vehicle_number: 'WB40IC4499',
      type: 'icu',
      status: 'available',
      hospital_id: hospitals[1 % hospitals.length].id,
      driver_id: drivers[1]?.id || null,
      current_latitude: Number(hospitals[1 % hospitals.length].latitude || 23.535) - 0.006,
      current_longitude: Number(hospitals[1 % hospitals.length].longitude || 87.318) + 0.007,
    },
    {
      vehicle_number: 'WB40AD5581',
      type: 'advanced',
      status: 'available',
      hospital_id: hospitals[2 % hospitals.length].id,
      driver_id: drivers[0]?.id || null,
      current_latitude: Number(hospitals[2 % hospitals.length].latitude || 23.515),
      current_longitude: Number(hospitals[2 % hospitals.length].longitude || 87.305),
    },
  ];

  for (const amb of seedAmbulances) {
    const existingAmb = await db('ambulances').where({ vehicle_number: amb.vehicle_number }).first();
    if (!existingAmb) {
      await db('ambulances').insert(amb);
      console.log(`[SEED] Added emergency-module ambulance ${amb.vehicle_number} (${amb.type})`);
    }
  }

  console.log('[SEED] Emergency/IPD non-destructive seed complete.');
}

if (require.main === module) {
  seedEmergencyModule()
    .then(() => db.destroy())
    .catch(async (err) => {
      console.error('[SEED] Failed:', err);
      await db.destroy();
      process.exit(1);
    });
}

module.exports = { seedEmergencyModule };
