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

const doctor=async(data)=>
{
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

const deleteHospitalById = async (hospitalId) => {
    return db.transaction(async (trx) => {
        const existing = await trx('hospitals').where({ id: hospitalId }).first();
        if (!existing) return null;

        if (await trx.schema.hasTable('ipd_admissions')) {
            await trx('ipd_admissions').where({ hospital_id: hospitalId }).del();
        }

        const patientRows = await trx('patients').where({ hospital_id: hospitalId }).select('id');
        const patientIds = patientRows.map((p) => p.id);
        if (patientIds.length > 0) {
            if (await trx.schema.hasTable('emergency_requests')) {
                await trx('emergency_requests').whereIn('patient_id', patientIds).del();
            }
            await trx('patients').whereIn('id', patientIds).del();
        }

        await trx('doctors').where({ hospital_id: hospitalId }).del();
        await trx('hospitals').where({ id: hospitalId }).del();
        return existing;
    });
};

const deleteDoctorById = async (doctorId) => {
    return db.transaction(async (trx) => {
        const existing = await trx('doctors').where({ id: doctorId }).first();
        if (!existing) return null;

        if (await trx.schema.hasColumn('patients', 'doctor_id')) {
            await trx('patients').where({ doctor_id: doctorId }).update({ doctor_id: null });
        }

        await trx('doctors').where({ id: doctorId }).del();
        return existing;
    });
};

const deleteAmbulanceById = async (ambulanceId) => {
    return db.transaction(async (trx) => {
        const existing = await trx('ambulances').where({ id: ambulanceId }).first();
        if (!existing) return null;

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

        const docRows = await trx('doctors').where({ user_id: userId }).select('id');
        const docIds = docRows.map((d) => d.id);
        if (docIds.length > 0 && (await trx.schema.hasColumn('patients', 'doctor_id'))) {
            await trx('patients').whereIn('doctor_id', docIds).update({ doctor_id: null });
        }

        const createdPatients = await trx('patients').where({ created_by: userId }).select('id');
        const patientIds = createdPatients.map((p) => p.id);
        if (patientIds.length > 0) {
            if (await trx.schema.hasTable('emergency_requests')) {
                await trx('emergency_requests').whereIn('patient_id', patientIds).del();
            }
            await trx('patients').whereIn('id', patientIds).del();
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

