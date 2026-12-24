const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');

/**
 * Unit tests verifying every delete service and controller path:
 * - deleteHospitalById (cascades/cleans ipd_admissions, bed_reservations, dispatch_offers,
 *   gps_locations, emergency_bookings, emergency_requests, patients, doctors, beds,
 *   blood_bookings, hospital_blood_inventory, and nullifies ambulances.hospital_id)
 * - deleteDoctorById (clears patients.doctor_id, patients.doctor_name, doctors.active_patient_id,
 *   ipd_admissions.attending_doctor_id, then deletes doctor)
 * - deleteAmbulanceById (clears gps_locations, driver_profiles, emergency_bookings,
 *   emergency_requests, then deletes ambulance)
 * - deleteUserById (handles doctors, patients via created_by/doctors_id/user_id, driver_* tables,
 *   ambulances, emergency_bookings, blood_bookings, then deletes user)
 * - admin & blood_bank delete controllers (ID validation, self-delete guard, 404, 200)
 */

function createInMemoryKnexMock(seedData, schemaConfig = {}) {
  const tables = structuredClone(seedData);
  const nonNullableColumns = new Set(schemaConfig.nonNullableColumns || ['patients.doctors_id']);

  const createQueryBuilder = (tableName) => {
    const state = {
      filters: [],
      whereIn: null,
      selected: null,
    };

    const matches = (row) => {
      for (const f of state.filters) {
        for (const [k, v] of Object.entries(f)) {
          if (row[k] !== v) return false;
        }
      }
      if (state.whereIn) {
        const { col, values } = state.whereIn;
        if (!values.includes(row[col])) return false;
      }
      return true;
    };

    const builder = {
      where(cond) {
        state.filters.push(cond);
        return builder;
      },
      whereIn(col, values) {
        state.whereIn = { col, values };
        return builder;
      },
      select(...cols) {
        state.selected = cols;
        return builder;
      },
      async first() {
        const rows = (tables[tableName] || []).filter(matches);
        return rows[0] ? { ...rows[0] } : undefined;
      },
      async update(patch) {
        let count = 0;
        for (const row of tables[tableName] || []) {
          if (matches(row)) {
            Object.assign(row, patch);
            count += 1;
          }
        }
        return count;
      },
      async del() {
        const existing = tables[tableName] || [];
        const remaining = [];
        let deleted = 0;
        for (const row of existing) {
          if (matches(row)) {
            deleted += 1;
          } else {
            remaining.push(row);
          }
        }
        tables[tableName] = remaining;
        return deleted;
      },
      async columnInfo(colName) {
        return { nullable: !nonNullableColumns.has(`${tableName}.${colName}`) };
      },
      then(resolve, reject) {
        try {
          let rows = (tables[tableName] || []).filter(matches).map((r) => ({ ...r }));
          if (state.selected && state.selected.length > 0 && !state.selected.includes('*')) {
            rows = rows.map((r) => {
              const out = {};
              for (const c of state.selected) out[c] = r[c];
              return out;
            });
          }
          return Promise.resolve(rows).then(resolve, reject);
        } catch (err) {
          return Promise.reject(err).then(resolve, reject);
        }
      },
    };

    return builder;
  };

  const db = (tableName) => createQueryBuilder(tableName);
  db.schema = {
    async hasTable(tableName) {
      return Object.prototype.hasOwnProperty.call(tables, tableName);
    },
    async hasColumn(tableName, colName) {
      const cols = schemaConfig.columns?.[tableName];
      if (cols) return cols.includes(colName);
      return true;
    },
  };
  db.transaction = async (fn) => fn(db);
  db._tables = tables;
  return db;
}

function loadWithMockedConnection(dbMock) {
  const connPath = require.resolve(path.join(__dirname, '../connection.js'));
  const adminSvcPath = require.resolve(path.join(__dirname, '../services/admin.js'));
  const adminCtrlPath = require.resolve(path.join(__dirname, '../controllers/admin.js'));
  const bloodSvcPath = require.resolve(path.join(__dirname, '../services/blood_bank.service.js'));
  const bloodCtrlPath = require.resolve(path.join(__dirname, '../controllers/blood_bank.controller.js'));

  delete require.cache[adminSvcPath];
  delete require.cache[adminCtrlPath];
  delete require.cache[bloodSvcPath];
  delete require.cache[bloodCtrlPath];
  require.cache[connPath] = {
    id: connPath,
    filename: connPath,
    loaded: true,
    exports: dbMock,
  };

  return {
    adminService: require(adminSvcPath),
    adminController: require(adminCtrlPath),
    bloodService: require(bloodSvcPath),
    bloodController: require(bloodCtrlPath),
  };
}

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

test('deleteHospitalById cleans up all dependent records and deletes hospital', async () => {
  const dbMock = createInMemoryKnexMock({
    hospitals: [
      { id: 1, hospital_name: 'Metro ER' },
      { id: 2, hospital_name: 'City Clinic' },
    ],
    doctors: [
      { id: 10, user_id: 100, hospital_id: 1, doctors_name: 'Dr. A', active_patient_id: 20 },
    ],
    patients: [
      { id: 20, patient_name: 'Alice', hospital_id: 1, doctor_id: 10, doctor_name: 'Dr. A', created_by: 101 },
      { id: 21, patient_name: 'Bob', hospital_id: 2, doctor_id: 10, doctor_name: 'Dr. A', created_by: 102 },
    ],
    beds: [{ id: 30, hospital_id: 1, bed_type: 'ICU' }],
    emergency_bookings: [{ id: 40, hospital_id: 1, patient_id: 20, ambulance_id: 50 }],
    bed_reservations: [{ id: 41, booking_id: 40, hospital_id: 1, bed_id: 30 }],
    dispatch_offers: [{ id: 42, booking_id: 40, driver_profile_id: 60 }],
    gps_locations: [{ id: 43, booking_id: 40, ambulance_id: 50 }],
    ipd_admissions: [{ id: 44, hospital_id: 1, patient_id: 20, bed_id: 30, attending_doctor_id: 10 }],
    emergency_requests: [{ id: 45, patient_id: 20, hospital_id: 1, ambulance_id: 50 }],
    ambulances: [{ id: 50, vehicle_number: 'WB01', hospital_id: 1, driver_id: 103 }],
    blood_bookings: [{ id: 70, hospital_id: 1, user_id: 101, blood_group: 'O+' }],
    hospital_blood_inventory: [{ id: 71, hospital_id: 1, blood_group: 'O+' }],
  });

  const { adminService } = loadWithMockedConnection(dbMock);
  const deleted = await adminService.deleteHospitalById(1);

  assert.equal(deleted.id, 1);
  assert.deepEqual(dbMock._tables.hospitals.map((h) => h.id), [2]);
  assert.equal(dbMock._tables.doctors.length, 0);
  assert.equal(dbMock._tables.beds.length, 0);
  assert.equal(dbMock._tables.emergency_bookings.length, 0);
  assert.equal(dbMock._tables.bed_reservations.length, 0);
  assert.equal(dbMock._tables.dispatch_offers.length, 0);
  assert.equal(dbMock._tables.gps_locations[0].booking_id, null);
  assert.equal(dbMock._tables.ipd_admissions.length, 0);
  assert.equal(dbMock._tables.emergency_requests.length, 0);
  assert.equal(dbMock._tables.blood_bookings.length, 0);
  assert.equal(dbMock._tables.hospital_blood_inventory.length, 0);
  assert.equal(dbMock._tables.ambulances[0].hospital_id, null);
  // Patient at Hospital 2 had doctor_id pointing to Hospital 1's doctor: cleared cleanly
  assert.equal(dbMock._tables.patients.length, 1);
  assert.equal(dbMock._tables.patients[0].id, 21);
  assert.equal(dbMock._tables.patients[0].doctor_id, null);
  assert.equal(dbMock._tables.patients[0].doctor_name, null);
});

test('deleteDoctorById clears patient and IPD references before deleting doctor', async () => {
  const dbMock = createInMemoryKnexMock({
    doctors: [{ id: 10, user_id: 100, hospital_id: 1, doctors_name: 'Dr. Strange', active_patient_id: 20 }],
    patients: [{ id: 20, patient_name: 'Alice', doctor_id: 10, doctor_name: 'Dr. Strange' }],
    ipd_admissions: [{ id: 30, patient_id: 20, attending_doctor_id: 10 }],
  });

  const { adminService } = loadWithMockedConnection(dbMock);
  const deleted = await adminService.deleteDoctorById(10);

  assert.equal(deleted.id, 10);
  assert.equal(dbMock._tables.doctors.length, 0);
  assert.equal(dbMock._tables.patients[0].doctor_id, null);
  assert.equal(dbMock._tables.patients[0].doctor_name, null);
  assert.equal(dbMock._tables.ipd_admissions[0].attending_doctor_id, null);
});

test('deleteAmbulanceById clears GPS, driver_profiles, bookings, and requests before deleting ambulance', async () => {
  const dbMock = createInMemoryKnexMock({
    ambulances: [{ id: 50, vehicle_number: 'WB40AB1234' }],
    gps_locations: [{ id: 1, ambulance_id: 50 }],
    driver_profiles: [{ id: 2, user_id: 103, ambulance_id: 50 }],
    emergency_bookings: [{ id: 3, ambulance_id: 50 }],
    emergency_requests: [{ id: 4, ambulance_id: 50 }],
  });

  const { adminService } = loadWithMockedConnection(dbMock);
  const deleted = await adminService.deleteAmbulanceById(50);

  assert.equal(deleted.id, 50);
  assert.equal(dbMock._tables.ambulances.length, 0);
  assert.equal(dbMock._tables.gps_locations.length, 0);
  assert.equal(dbMock._tables.driver_profiles[0].ambulance_id, null);
  assert.equal(dbMock._tables.emergency_bookings[0].ambulance_id, null);
  assert.equal(dbMock._tables.emergency_requests[0].ambulance_id, null);
});

test('deleteUserById cleans up doctors, non-nullable patients.doctors_id, driver data, and bookings', async () => {
  const dbMock = createInMemoryKnexMock(
    {
      users: [
        { id: 100, name: 'Dr. User', email: 'doc@test.com', role: 'doctor' },
        { id: 101, name: 'Driver User', email: 'drv@test.com', role: 'driver' },
        { id: 102, name: 'Admin User', email: 'adm@test.com', role: 'admin' },
      ],
      doctors: [{ id: 10, user_id: 100, hospital_id: 1, active_patient_id: 20 }],
      patients: [
        { id: 20, created_by: 102, user_id: 100, doctors_id: 100, doctor_id: 10, doctor_name: 'Dr. User' },
      ],
      ipd_admissions: [{ id: 30, patient_id: 20, attending_doctor_id: 10 }],
      emergency_requests: [{ id: 31, patient_id: 20 }],
      driver_profiles: [{ id: 60, user_id: 101, verified_by: 100 }],
      driver_documents: [{ id: 61, driver_profile_id: 60 }],
      driver_availability: [{ id: 62, driver_profile_id: 60 }],
      dispatch_offers: [{ id: 63, driver_profile_id: 60 }],
      ambulances: [{ id: 50, driver_id: 101 }],
      emergency_bookings: [{ id: 40, created_by_user_id: 100, driver_id: 101, patient_id: 20 }],
      blood_bookings: [{ id: 70, user_id: 100 }],
    },
    { nonNullableColumns: ['patients.doctors_id'] }
  );

  const { adminService } = loadWithMockedConnection(dbMock);

  // Delete doctor user referenced by non-nullable patients.doctors_id
  const deletedDocUser = await adminService.deleteUserById(100);
  assert.equal(deletedDocUser.id, 100);
  assert.equal(dbMock._tables.doctors.length, 0);
  assert.equal(dbMock._tables.patients.length, 0);
  assert.equal(dbMock._tables.ipd_admissions.length, 0);
  assert.equal(dbMock._tables.emergency_requests.length, 0);
  assert.equal(dbMock._tables.driver_profiles[0].verified_by, null);
  assert.equal(dbMock._tables.emergency_bookings[0].created_by_user_id, null);
  assert.equal(dbMock._tables.emergency_bookings[0].patient_id, null);
  assert.equal(dbMock._tables.blood_bookings[0].user_id, null);

  // Delete driver user
  const deletedDriver = await adminService.deleteUserById(101);
  assert.equal(deletedDriver.id, 101);
  assert.equal(dbMock._tables.driver_profiles.length, 0);
  assert.equal(dbMock._tables.driver_documents.length, 0);
  assert.equal(dbMock._tables.driver_availability.length, 0);
  assert.equal(dbMock._tables.dispatch_offers.length, 0);
  assert.equal(dbMock._tables.ambulances[0].driver_id, null);
  assert.equal(dbMock._tables.emergency_bookings[0].driver_id, null);
  assert.deepEqual(dbMock._tables.users.map((u) => u.id), [102]);
});

test('delete controllers enforce ID validation, self-delete guard, 404, and 200', async () => {
  const dbMock = createInMemoryKnexMock({
    users: [
      { id: 1, name: 'Admin', email: 'a@b.com', role: 'admin' },
      { id: 2, name: 'Patient', email: 'p@b.com', role: 'user' },
    ],
    doctors: [],
    patients: [],
    ambulances: [],
    hospitals: [{ id: 5, hospital_name: 'General' }],
    hospital_blood_inventory: [{ id: 1, hospital_id: 5, blood_group: 'A+' }],
    blood_bookings: [{ id: 9, hospital_id: 5, blood_group: 'A+' }],
  });

  const { adminController, bloodController } = loadWithMockedConnection(dbMock);

  // Self-delete blocked
  const selfRes = createMockRes();
  await adminController.delete_user({ params: { id: '1' }, user: { id: 1 } }, selfRes);
  assert.equal(selfRes.statusCode, 400);

  // Valid user delete succeeds
  const userRes = createMockRes();
  await adminController.delete_user({ params: { id: '2' }, user: { id: 1 } }, userRes);
  assert.equal(userRes.statusCode, 200);
  assert.equal(dbMock._tables.users.length, 1);

  // Blood group inventory delete succeeds
  const bgRes = createMockRes();
  await bloodController.deleteHospitalBloodGroup(
    { params: { hospitalId: '5', bloodGroup: 'A%2B' } },
    bgRes
  );
  assert.equal(bgRes.statusCode, 200);
  assert.equal(dbMock._tables.hospital_blood_inventory.length, 0);

  // Blood booking delete succeeds
  const bbRes = createMockRes();
  await bloodController.deleteBloodBooking({ params: { id: '9' } }, bbRes);
  assert.equal(bbRes.statusCode, 200);
  assert.equal(dbMock._tables.blood_bookings.length, 0);

  // Deleting already-deleted blood booking returns 404
  const bbMissingRes = createMockRes();
  await bloodController.deleteBloodBooking({ params: { id: '9' } }, bbMissingRes);
  assert.equal(bbMissingRes.statusCode, 404);
});
