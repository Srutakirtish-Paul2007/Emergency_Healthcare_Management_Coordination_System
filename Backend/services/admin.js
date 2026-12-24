const db=require('../connection');
const {
    ensureBloodBankSchema,
    upsertHospitalBloodInventory,
    normalizeInventoryStatus,
} = require('./blood_bank.service');

const hospital=async(data)=>
{
    const { blood_groups, ...hospitalData } = data;
    if (Array.isArray(blood_groups) && blood_groups.length > 0) {
        hospitalData.is_blood_bank = true;
    }
    const [value]=await db('hospitals').insert(hospitalData).returning(['id','hospital_name','address','city','phone_no','latitude','longitude','total_beds','is_blood_bank']);
    if (hospitalData.is_blood_bank && Array.isArray(blood_groups) && blood_groups.length > 0 && value?.id) {
        await upsertHospitalBloodInventory(value.id, blood_groups);
    }
    return value;
}

let multiHospitalSchemaPromise = null;

/**
 * Ensures the `doctors` table permits the same doctor `user_id` across
 * multiple hospitals while still preventing duplicate entries in one hospital.
 */
async function ensureMultiHospitalDoctorSchema() {
    if (!multiHospitalSchemaPromise) {
        multiHospitalSchemaPromise = (async () => {
            try {
                if (!(await db.schema.hasTable('doctors'))) return;
                const res = await db.raw(`
                    SELECT c.conname
                    FROM pg_constraint c
                    JOIN pg_class t ON c.conrelid = t.oid
                    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(c.conkey)
                    WHERE t.relname = 'doctors'
                      AND c.contype = 'u'
                      AND array_length(c.conkey, 1) = 1
                      AND a.attname = 'user_id'
                `);
                for (const row of res.rows || []) {
                    await db.raw(`ALTER TABLE doctors DROP CONSTRAINT IF EXISTS "${row.conname}"`);
                }
                await db.raw('DROP INDEX IF EXISTS doctors_user_id_unique');
                await db.raw('CREATE UNIQUE INDEX IF NOT EXISTS uq_doctors_user_hospital ON doctors (user_id, hospital_id)');
            } catch {
                // Ignore if running against a non-Postgres dialect or read-only test mock
            }
        })();
    }
    return multiHospitalSchemaPromise;
}

const doctor=async(data)=>
{
    await ensureMultiHospitalDoctorSchema();
    const existingAtHospital = await db('doctors')
        .where({ user_id: data.user_id, hospital_id: data.hospital_id })
        .first();
    if (existingAtHospital) {
        const err = new Error('This doctor account is already assigned to the selected hospital');
        err.statusCode = 409;
        throw err;
    }
    const [value]=await db('doctors').insert(data).returning(['id', 'user_id', 'hospital_id', 'specialization','doctors_name','fees']);
    return value;
}


const ambulance=async(data)=>
{
    const [value]=await db('ambulances').insert(data).returning(["vehicle_number","driver_id","hospital_id","type","status","current_latitude","current_longitude"]);
    return value;
}

const getAllUsers = async () => {
    return await db('users')
        .select('id', 'name', 'email', 'phone_number', 'role', 'is_active', 'created_at')
        .orderBy('id', 'desc');
};

const getAllHospitals = async () => {
    await ensureBloodBankSchema();
    const [hospitals, inventory] = await Promise.all([
        db('hospitals').select('*').orderBy('id', 'desc'),
        db('hospital_blood_inventory')
            .select('id', 'hospital_id', 'blood_group', 'status', 'units_available', 'price_per_litre', 'updated_at')
            .orderBy('blood_group', 'asc'),
    ]);

    const invMap = new Map();
    for (const row of inventory) {
        if (!invMap.has(row.hospital_id)) invMap.set(row.hospital_id, []);
        invMap.get(row.hospital_id).push({
            ...row,
            status: normalizeInventoryStatus(row.status),
            price_per_litre: Number(row.price_per_litre || 0),
        });
    }

    return hospitals.map((h) => ({
        ...h,
        blood_inventory: invMap.get(h.id) || [],
    }));
};

const getAllDoctors = async () => {
    return await db('doctors')
        .leftJoin('hospitals', 'doctors.hospital_id', 'hospitals.id')
        .leftJoin('users', 'doctors.user_id', 'users.id')
        .select(
            'doctors.id',
            'doctors.doctors_name',
            'doctors.specialization',
            'doctors.fees',
            'doctors.is_available',
            'doctors.user_id',
            'doctors.hospital_id',
            'hospitals.hospital_name',
            'users.email as doctor_email',
            'users.phone_number as doctor_phone',
            'doctors.no_of_patients_booked'
        )
        .orderBy('doctors.id', 'desc');
};

const getAllAmbulances = async () => {
    return await db('ambulances')
        .leftJoin('hospitals', 'ambulances.hospital_id', 'hospitals.id')
        .leftJoin('users', 'ambulances.driver_id', 'users.id')
        .select(
            'ambulances.id',
            'ambulances.vehicle_number',
            'ambulances.type',
            'ambulances.status',
            'ambulances.driver_id',
            'ambulances.hospital_id',
            'ambulances.current_latitude',
            'ambulances.current_longitude',
            'ambulances.created_at',
            'hospitals.hospital_name',
            'users.name as driver_name',
            'users.email as driver_email',
            'users.phone_number as driver_phone'
        )
        .orderBy('ambulances.id', 'desc');
};

const getAllPatients = async () => {
    return await db('patients')
        .leftJoin('users', 'patients.user_id', 'users.id')
        .leftJoin('doctors', 'patients.doctor_id', 'doctors.id')
        .leftJoin('hospitals', 'patients.hospital_id', 'hospitals.id')
        .select(
            'patients.*',
            'users.email as user_email',
            'users.phone_number as user_phone',
            db.raw('COALESCE(doctors.doctors_name, patients.doctor_name) as doctor_name'),
            'doctors.specialization as doctor_specialization',
            'hospitals.hospital_name as hospital_name'
        )
        .orderBy('patients.id', 'desc');
};

const hasTable = (trx, tableName) => trx.schema.hasTable(tableName);
const hasColumn = (trx, tableName, columnName) => trx.schema.hasColumn(tableName, columnName);

const clearDoctorReferences = async (trx, doctorIds) => {
    if (!doctorIds.length) return;

    if (await hasColumn(trx, 'doctors', 'active_patient_id')) {
        await trx('doctors').whereIn('id', doctorIds).update({ active_patient_id: null });
    }

    if (await hasColumn(trx, 'patients', 'doctor_id')) {
        const patientUpdate = { doctor_id: null };
        if (await hasColumn(trx, 'patients', 'doctor_name')) {
            patientUpdate.doctor_name = null;
        }
        await trx('patients').whereIn('doctor_id', doctorIds).update(patientUpdate);
    }

    if (await hasTable(trx, 'ipd_admissions')) {
        await trx('ipd_admissions')
            .whereIn('attending_doctor_id', doctorIds)
            .update({ attending_doctor_id: null });
    }
};

const deletePatientsCascade = async (trx, patientIds) => {
    if (!patientIds.length) return;

    if (await hasColumn(trx, 'doctors', 'active_patient_id')) {
        await trx('doctors').whereIn('active_patient_id', patientIds).update({ active_patient_id: null });
    }

    if (await hasTable(trx, 'ipd_admissions')) {
        await trx('ipd_admissions').whereIn('patient_id', patientIds).del();
    }

    if (await hasTable(trx, 'emergency_bookings')) {
        await trx('emergency_bookings').whereIn('patient_id', patientIds).update({ patient_id: null });
    }

    if (await hasTable(trx, 'emergency_requests')) {
        await trx('emergency_requests').whereIn('patient_id', patientIds).del();
    }

    await trx('patients').whereIn('id', patientIds).del();
};

const deleteHospitalById = async (hospitalId) => {
    return db.transaction(async (trx) => {
        const existing = await trx('hospitals').where({ id: hospitalId }).first();
        if (!existing) return null;

        const docIds = (await trx('doctors').where({ hospital_id: hospitalId }).select('id')).map((d) => d.id);
        const patientIds = (await trx('patients').where({ hospital_id: hospitalId }).select('id')).map((p) => p.id);
        const bedIds = (await hasTable(trx, 'beds'))
            ? (await trx('beds').where({ hospital_id: hospitalId }).select('id')).map((b) => b.id)
            : [];
        const bookingIds = (await hasTable(trx, 'emergency_bookings'))
            ? (await trx('emergency_bookings').where({ hospital_id: hospitalId }).select('id')).map((b) => b.id)
            : [];

        if (await hasTable(trx, 'ipd_admissions')) {
            await trx('ipd_admissions').where({ hospital_id: hospitalId }).del();
            if (bedIds.length > 0) {
                await trx('ipd_admissions').whereIn('bed_id', bedIds).del();
            }
        }

        if (await hasTable(trx, 'bed_reservations')) {
            await trx('bed_reservations').where({ hospital_id: hospitalId }).del();
            if (bookingIds.length > 0) {
                await trx('bed_reservations').whereIn('booking_id', bookingIds).del();
            }
        }

        if (bookingIds.length > 0) {
            if (await hasTable(trx, 'dispatch_offers')) {
                await trx('dispatch_offers').whereIn('booking_id', bookingIds).del();
            }
            if (await hasTable(trx, 'gps_locations')) {
                await trx('gps_locations').whereIn('booking_id', bookingIds).update({ booking_id: null });
            }
        }

        await clearDoctorReferences(trx, docIds);
        await deletePatientsCascade(trx, patientIds);

        if (await hasTable(trx, 'emergency_bookings')) {
            await trx('emergency_bookings').where({ hospital_id: hospitalId }).del();
        }
        if (await hasTable(trx, 'emergency_requests')) {
            await trx('emergency_requests').where({ hospital_id: hospitalId }).update({ hospital_id: null });
        }

        if (docIds.length > 0) {
            await trx('doctors').whereIn('id', docIds).del();
        }

        await trx('ambulances').where({ hospital_id: hospitalId }).update({ hospital_id: null });

        if (await hasTable(trx, 'beds')) {
            await trx('beds').where({ hospital_id: hospitalId }).del();
        }
        if (await hasTable(trx, 'blood_bookings')) {
            await trx('blood_bookings').where({ hospital_id: hospitalId }).del();
        }
        if (await hasTable(trx, 'hospital_blood_inventory')) {
            await trx('hospital_blood_inventory').where({ hospital_id: hospitalId }).del();
        }

        await trx('hospitals').where({ id: hospitalId }).del();
        return existing;
    });
};

const deleteDoctorById = async (doctorId) => {
    return db.transaction(async (trx) => {
        const existing = await trx('doctors').where({ id: doctorId }).first();
        if (!existing) return null;

        await clearDoctorReferences(trx, [doctorId]);
        await trx('doctors').where({ id: doctorId }).del();
        return existing;
    });
};

const deleteAmbulanceById = async (ambulanceId) => {
    return db.transaction(async (trx) => {
        const existing = await trx('ambulances').where({ id: ambulanceId }).first();
        if (!existing) return null;

        if (await hasTable(trx, 'gps_locations')) {
            await trx('gps_locations').where({ ambulance_id: ambulanceId }).del();
        }
        if (await hasTable(trx, 'driver_profiles')) {
            await trx('driver_profiles').where({ ambulance_id: ambulanceId }).update({ ambulance_id: null });
        }
        if (await hasTable(trx, 'emergency_bookings')) {
            await trx('emergency_bookings').where({ ambulance_id: ambulanceId }).update({ ambulance_id: null });
        }
        if (await hasTable(trx, 'emergency_requests')) {
            await trx('emergency_requests').where({ ambulance_id: ambulanceId }).update({ ambulance_id: null });
        }

        await trx('ambulances').where({ id: ambulanceId }).del();
        return existing;
    });
};

const deleteUserById = async (userId) => {
    return db.transaction(async (trx) => {
        const existing = await trx('users')
            .where({ id: userId })
            .select('id', 'name', 'email', 'role')
            .first();
        if (!existing) return null;

        const docIds = (await trx('doctors').where({ user_id: userId }).select('id')).map((d) => d.id);
        await clearDoctorReferences(trx, docIds);

        const createdPatients = await trx('patients').where({ created_by: userId }).select('id');
        const patientIdSet = new Set(createdPatients.map((p) => p.id));

        if (await hasColumn(trx, 'patients', 'doctors_id')) {
            const colInfo = await trx('patients').columnInfo('doctors_id');
            if (colInfo && colInfo.nullable) {
                await trx('patients').where({ doctors_id: userId }).update({ doctors_id: null });
            } else {
                const refPatients = await trx('patients').where({ doctors_id: userId }).select('id');
                for (const p of refPatients) patientIdSet.add(p.id);
            }
        }

        if (await hasColumn(trx, 'patients', 'user_id')) {
            const colInfo = await trx('patients').columnInfo('user_id');
            if (colInfo && colInfo.nullable) {
                await trx('patients').where({ user_id: userId }).update({ user_id: null });
            } else {
                const selfPatients = await trx('patients').where({ user_id: userId }).select('id');
                for (const p of selfPatients) patientIdSet.add(p.id);
            }
        }

        await deletePatientsCascade(trx, Array.from(patientIdSet));

        if (docIds.length > 0) {
            await trx('doctors').whereIn('id', docIds).del();
        }

        if (await hasTable(trx, 'driver_profiles')) {
            const profileIds = (await trx('driver_profiles').where({ user_id: userId }).select('id')).map((p) => p.id);
            if (profileIds.length > 0) {
                if (await hasTable(trx, 'dispatch_offers')) {
                    await trx('dispatch_offers').whereIn('driver_profile_id', profileIds).del();
                }
                if (await hasTable(trx, 'driver_availability')) {
                    await trx('driver_availability').whereIn('driver_profile_id', profileIds).del();
                }
                if (await hasTable(trx, 'driver_documents')) {
                    await trx('driver_documents').whereIn('driver_profile_id', profileIds).del();
                }
                await trx('driver_profiles').whereIn('id', profileIds).del();
            }
            await trx('driver_profiles').where({ verified_by: userId }).update({ verified_by: null });
        }

        await trx('ambulances').where({ driver_id: userId }).update({ driver_id: null });

        if (await hasTable(trx, 'emergency_bookings')) {
            await trx('emergency_bookings').where({ created_by_user_id: userId }).update({ created_by_user_id: null });
            if (await hasColumn(trx, 'emergency_bookings', 'driver_id')) {
                await trx('emergency_bookings').where({ driver_id: userId }).update({ driver_id: null });
            }
        }

        if (await hasTable(trx, 'blood_bookings')) {
            await trx('blood_bookings').where({ user_id: userId }).update({ user_id: null });
        }

        await trx('users').where({ id: userId }).del();
        return existing;
    });
};

module.exports={
    hospital,
    doctor,
    ambulance,
    getAllUsers,
    getAllHospitals,
    getAllDoctors,
    getAllAmbulances,
    getAllPatients,
    deleteHospitalById,
    deleteDoctorById,
    deleteAmbulanceById,
    deleteUserById,
};

