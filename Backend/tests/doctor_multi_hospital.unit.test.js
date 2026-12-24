const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');

function createMultiHospitalMockDb(seed) {
  const tables = structuredClone(seed);

  const createQueryBuilder = (tableName) => {
    const state = {
      filters: [],
      whereIn: null,
      orRaw: [],
      joins: [],
      selected: null,
      orders: [],
      insertPayload: null,
    };

    const resolveRows = () => {
      let rows = (tables[tableName] || []).map((r) => ({ ...r }));

      // Apply leftJoins
      for (const j of state.joins) {
        const rightRows = tables[j.table] || [];
        const [, leftCol] = j.leftKey.split('.');
        const [, rightCol] = j.rightKey.split('.');
        rows = rows.map((row) => {
          const match = rightRows.find((rr) => rr[rightCol] === row[leftCol]);
          return { ...row, _joined: { ...(row._joined || {}), [j.table]: match || null } };
        });
      }

      const matches = (row) => {
        for (const f of state.filters) {
          if (typeof f === 'function') {
            // Evaluate nested callback filter for patients query
            const subState = { conds: [], orConds: [] };
            const subBuilder = {
              where(col, val) {
                const key = col.includes('.') ? col.split('.')[1] : col;
                subState.conds.push(row[key] === val);
                return subBuilder;
              },
              orWhereRaw(_sql, params) {
                const target = String(params?.[0] || '').trim().toLowerCase();
                const docName = String(row.doctor_name || '').trim().toLowerCase();
                subState.orConds.push(docName === target);
                return subBuilder;
              },
            };
            f.call(subBuilder);
            const passed =
              subState.conds.some(Boolean) || subState.orConds.some(Boolean);
            if (!passed) return false;
          } else {
            for (const [rawKey, val] of Object.entries(f)) {
              const key = rawKey.includes('.') ? rawKey.split('.')[1] : rawKey;
              if (row[key] !== val) return false;
            }
          }
        }
        return true;
      };

      rows = rows.filter(matches);

      // Map joined fields if selected
      rows = rows.map((r) => {
        const out = { ...r };
        const hosp = r._joined?.hospitals;
        if (hosp) {
          out.hospital_name = hosp.hospital_name;
          out.hospital_city = hosp.city;
          out.hospital_address = hosp.address;
          out.hospital_phone = hosp.phone_no;
        }
        delete out._joined;
        return out;
      });

      if (state.orders.length > 0) {
        rows.sort((a, b) => {
          for (const { col, dir } of state.orders) {
            const key = col.includes('.') ? col.split('.')[1] : col;
            const av = a[key] ?? '';
            const bv = b[key] ?? '';
            if (av < bv) return dir === 'desc' ? 1 : -1;
            if (av > bv) return dir === 'desc' ? -1 : 1;
          }
          return 0;
        });
      }

      return rows;
    };

    const builder = {
      leftJoin(table, leftKey, rightKey) {
        state.joins.push({ table, leftKey, rightKey });
        return builder;
      },
      where(colOrObj, val) {
        if (typeof colOrObj === 'function') {
          state.filters.push(colOrObj);
        } else if (typeof colOrObj === 'string') {
          state.filters.push({ [colOrObj]: val });
        } else {
          state.filters.push(colOrObj);
        }
        return builder;
      },
      andWhere(colOrObj, val) {
        return builder.where(colOrObj, val);
      },
      select(...cols) {
        state.selected = cols;
        return builder;
      },
      orderBy(col, dir = 'asc') {
        state.orders.push({ col, dir });
        return builder;
      },
      insert(payload) {
        state.insertPayload = payload;
        return builder;
      },
      async returning() {
        const list = tables[tableName] || (tables[tableName] = []);
        const nextId = list.reduce((max, r) => Math.max(max, Number(r.id) || 0), 0) + 1;
        const row = { id: nextId, ...state.insertPayload };
        list.push(row);
        return [{ ...row }];
      },
      async first() {
        const rows = resolveRows();
        return rows[0] ? { ...rows[0] } : undefined;
      },
      then(resolve, reject) {
        try {
          return Promise.resolve(resolveRows()).then(resolve, reject);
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
    async hasColumn() {
      return true;
    },
  };
  db.raw = async () => ({ rows: [] });
  db._tables = tables;
  return db;
}

function loadModulesWithMock(dbMock) {
  const connPath = require.resolve(path.join(__dirname, '../connection.js'));
  const docHandlePath = require.resolve(path.join(__dirname, '../controllers/doctor_handle.js'));
  const adminSvcPath = require.resolve(path.join(__dirname, '../services/admin.js'));

  delete require.cache[docHandlePath];
  delete require.cache[adminSvcPath];
  require.cache[connPath] = {
    id: connPath,
    filename: connPath,
    loaded: true,
    exports: dbMock,
  };

  return {
    doctorHandle: require(docHandlePath),
    adminService: require(adminSvcPath),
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

test('doctor sitting at multiple hospitals sees all hospitals and switches queue per hospital', async () => {
  const dbMock = createMultiHospitalMockDb({
    users: [{ id: 7, name: 'Dr. Priya Sen', role: 'doctor' }],
    hospitals: [
      { id: 1, hospital_name: 'Apollo Care', city: 'Kolkata', address: 'Salt Lake', phone_no: '9990001111' },
      { id: 2, hospital_name: 'Fortis Trauma', city: 'Durgapur', address: 'City Centre', phone_no: '9990002222' },
    ],
    doctors: [
      {
        id: 11,
        user_id: 7,
        hospital_id: 1,
        doctors_name: 'Dr. Priya Sen',
        specialization: 'Cardiology',
        is_available: true,
        fees: 800,
        queue_status: 'active',
        active_patient_id: null,
      },
      {
        id: 12,
        user_id: 7,
        hospital_id: 2,
        doctors_name: 'Dr. Priya Sen',
        specialization: 'Emergency Medicine',
        is_available: false,
        fees: 600,
        queue_status: 'idle',
        active_patient_id: null,
      },
    ],
    patients: [
      { id: 101, patient_name: 'Patient Apollo', hospital_id: 1, doctor_id: 11, doctor_name: 'Dr. Priya Sen', queue_status: 'waiting' },
      { id: 102, patient_name: 'Patient Fortis', hospital_id: 2, doctor_id: 12, doctor_name: 'Dr. Priya Sen', queue_status: 'on_hold' },
    ],
  });

  const { doctorHandle } = loadModulesWithMock(dbMock);

  // 1. Default hospital load returns both hospital profiles and scopes patients to Hospital 1
  const res1 = createMockRes();
  await doctorHandle.getDoctorQueue({ user: { id: 7, role: 'doctor' }, query: {} }, res1);
  assert.equal(res1.statusCode, 200);
  assert.equal(res1.body.profiles.length, 2);
  assert.equal(res1.body.doctor.hospital_name, 'Apollo Care');
  assert.deepEqual(res1.body.patients.map((p) => p.patient_name), ['Patient Apollo']);
  assert.equal(res1.body.stats.waiting, 1);

  // 2. Switching to Fortis Trauma (doctor_id=12, hospital_id=2) scopes dashboard to Hospital 2
  const res2 = createMockRes();
  await doctorHandle.getDoctorQueue(
    { user: { id: 7, role: 'doctor' }, query: { doctor_id: '12', hospital_id: '2' } },
    res2
  );
  assert.equal(res2.statusCode, 200);
  assert.equal(res2.body.doctor.id, 12);
  assert.equal(res2.body.doctor.hospital_name, 'Fortis Trauma');
  assert.equal(res2.body.doctor.hospital_city, 'Durgapur');
  assert.deepEqual(res2.body.patients.map((p) => p.patient_name), ['Patient Fortis']);
  assert.equal(res2.body.stats.on_hold, 1);
  assert.equal(res2.body.stats.waiting, 0);
});

test('adminService.doctor allows same doctor user_id across different hospitals but prevents duplicate in same hospital', async () => {
  const dbMock = createMultiHospitalMockDb({
    doctors: [
      { id: 1, user_id: 7, hospital_id: 1, doctors_name: 'Dr. Priya Sen', specialization: 'Cardiology', fees: '800' },
    ],
  });

  const { adminService } = loadModulesWithMock(dbMock);

  // Adding same user_id=7 at hospital_id=2 succeeds
  const created = await adminService.doctor({
    user_id: 7,
    hospital_id: 2,
    doctors_name: 'Dr. Priya Sen',
    specialization: 'Cardiology',
    fees: 900,
    is_available: true,
  });
  assert.equal(created.hospital_id, 2);
  assert.equal(dbMock._tables.doctors.length, 2);

  // Adding duplicate user_id=7 at hospital_id=1 rejects with 409
  await assert.rejects(
    () =>
      adminService.doctor({
        user_id: 7,
        hospital_id: 1,
        doctors_name: 'Dr. Priya Sen',
        specialization: 'Cardiology',
        fees: 800,
        is_available: true,
      }),
    (err) => err.statusCode === 409
  );
});
