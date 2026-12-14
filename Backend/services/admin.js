const db=require('../connection');
const hospital=async(data)=>
{
    const [value]=await db('hospitals').insert(data).returning(['hospital_name','address','city','phone_no','latitude','longitude','total_beds']);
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
    return await db('hospitals')
        .select('*')
        .orderBy('id', 'desc');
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

module.exports={
    hospital,
    doctor,
    ambulance,
    getAllUsers,
    getAllHospitals,
    getAllDoctors,
    getAllAmbulances,
    getAllPatients,
};

