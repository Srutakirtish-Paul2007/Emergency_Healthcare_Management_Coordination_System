const { z } = require('zod');
const {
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
} = require('../services/admin');

const { BLOOD_GROUPS, INVENTORY_STATUSES } = require('../services/blood_bank.service');

const hospitalBloodGroupSchema = z.object({
    blood_group: z.enum(BLOOD_GROUPS),
    status: z.string().transform((v) => v.toUpperCase()).pipe(z.enum(INVENTORY_STATUSES)).optional().default('AVAILABLE'),
    units_available: z.coerce.number().int().min(0).max(9999).optional().default(1),
    price_per_litre: z.coerce.number().min(0).max(1000000).optional().default(0),
});

const hospitalCreateSchema = z.object({
    hospital_name: z.string().trim().min(1, 'Hospital name is required').max(200),
    address: z.string().trim().min(1, 'Address is required'),
    city: z.string().trim().min(1, 'City is required').max(100),
    phone_no: z.string().trim().min(5, 'Phone number is required').max(30),
    latitude: z.coerce.number().min(-90).max(90).optional().default(0),
    longitude: z.coerce.number().min(-180).max(180).optional().default(0),
    total_beds: z.coerce.number().int().min(0).optional().default(0),
    available_beds: z.coerce.number().int().min(0).optional().default(0),
    icu_beds_available: z.coerce.number().int().min(0).optional().default(0),
    has_emergency_unit: z.boolean().optional().default(true),
    is_active: z.boolean().optional().default(true),
    is_blood_bank: z.boolean().optional().default(false),
    blood_groups: z.array(hospitalBloodGroupSchema).optional().default([]),
});

const doctorCreateSchema = z.object({
    doctors_name: z.string().trim().min(1, 'Doctor name is required').max(200),
    user_id: z.coerce.number().int().positive(),
    hospital_id: z.coerce.number().int().positive(),
    specialization: z.string().trim().min(1, 'Specialization is required').max(150),
    fees: z.coerce.number().min(0).optional().default(0),
    is_available: z.boolean().optional().default(true),
});

const ambulanceCreateSchema = z.object({
    vehicle_number: z.string().trim().min(2, 'Vehicle number is required').max(30),
    driver_id: z.coerce.number().int().positive().nullable().optional(),
    hospital_id: z.coerce.number().int().positive().nullable().optional(),
    type: z
        .string()
        .trim()
        .transform((v) => v.toLowerCase())
        .pipe(z.enum(['basic', 'advanced', 'icu'])),
    status: z
        .string()
        .trim()
        .transform((v) => v.toLowerCase())
        .pipe(z.enum(['available', 'busy', 'maintenance']))
        .optional()
        .default('available'),
    current_latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
    current_longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
});

const add = async (req, res) => {
    try {
        const parsed = hospitalCreateSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                message: 'Fill up the Details properly',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const asd = await hospital(parsed.data);
        res.status(201).json({ message: `Hospital Details Added Sucessfully`, asd });
    } catch (err) {
        console.error(err);
        res.status(500).json({ message: err.message });
    }
};

const add_doctors = async (req, res) => {
    try {
        const parsed = doctorCreateSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                message: 'Fill up the details properly',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const doc = await doctor(parsed.data);
        console.log(doc);
        return res.status(201).json({ message: `Doctors Details Updated Sucessfully`, doc });
    } catch (err) {
        console.error(err);
        if (err.code === '23505') {
            return res.status(409).json({ message: 'This doctor is already assigned to the selected hospital' });
        }
        res.status(err.statusCode || 500).json({ message: err.message });
    }
};

const add_ambulance = async (req, res) => {
    try {
        const parsed = ambulanceCreateSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                message: 'Fill up the details properly',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const add = await ambulance(parsed.data);
        return res.status(201).json({ message: `Deatils Updates Sucessfully`, add });
    } catch (err) {
        console.log(err);
        return res.status(500).json({ message: err.message });
    }
};
const get_users = async (req, res) => {
    try {
        const users = await getAllUsers();
        return res.status(200).json({ message: 'Users retrieved successfully', users });
    } catch (err) {
        console.error('Error fetching users:', err);
        return res.status(500).json({ message: err.message });
    }
};

const get_hospitals = async (req, res) => {
    try {
        const hospitals = await getAllHospitals();
        return res.status(200).json({ message: 'Hospitals retrieved successfully', hospitals });
    } catch (err) {
        console.error('Error fetching hospitals:', err);
        return res.status(500).json({ message: err.message });
    }
};

const get_doctors = async (req, res) => {
    try {
        const doctors = await getAllDoctors();
        return res.status(200).json({ message: 'Doctors retrieved successfully', doctors });
    } catch (err) {
        console.error('Error fetching doctors:', err);
        return res.status(500).json({ message: err.message });
    }
};

const get_ambulances = async (req, res) => {
    try {
        const ambulances = await getAllAmbulances();
        return res.status(200).json({ message: 'Ambulances retrieved successfully', ambulances });
    } catch (err) {
        console.error('Error fetching ambulances:', err);
        return res.status(500).json({ message: err.message });
    }
};

const get_patients = async (req, res) => {
    try {
        const patients = await getAllPatients();
        return res.status(200).json({ message: 'Patients retrieved successfully', patients });
    } catch (err) {
        console.error('Error fetching patients:', err);
        return res.status(500).json({ message: err.message });
    }
};

const idParamSchema = z.coerce.number().int().positive();

const createDeleteHandler = ({ deleteById, entityName, onBeforeDelete }) => async (req, res) => {
    try {
        const parsedId = idParamSchema.safeParse(req.params.id);
        if (!parsedId.success) {
            return res.status(400).json({ message: `Invalid ${entityName} ID` });
        }

        const id = parsedId.data;
        if (onBeforeDelete) {
            const rejection = onBeforeDelete(req, id);
            if (rejection) {
                return res.status(rejection.status).json({ message: rejection.message });
            }
        }

        const deleted = await deleteById(id);
        if (!deleted) {
            return res.status(404).json({ message: `${entityName} not found` });
        }

        return res.status(200).json({
            message: `${entityName} deleted permanently`,
            deleted,
        });
    } catch (err) {
        console.error(`Error deleting ${entityName.toLowerCase()}:`, err);
        return res.status(500).json({ message: err.message });
    }
};

const delete_hospital = createDeleteHandler({
    deleteById: deleteHospitalById,
    entityName: 'Hospital',
});

const delete_doctor = createDeleteHandler({
    deleteById: deleteDoctorById,
    entityName: 'Doctor',
});

const delete_ambulance = createDeleteHandler({
    deleteById: deleteAmbulanceById,
    entityName: 'Ambulance',
});

const delete_user = createDeleteHandler({
    deleteById: deleteUserById,
    entityName: 'User',
    onBeforeDelete: (req, id) => {
        if (req.user && Number(req.user.id) === id) {
            return {
                status: 400,
                message: 'You cannot delete your own active admin account',
            };
        }
        return null;
    },
});

module.exports = {
    add,
    add_doctors,
    add_ambulance,
    get_users,
    get_hospitals,
    get_doctors,
    get_ambulances,
    get_patients,
    delete_hospital,
    delete_doctor,
    delete_ambulance,
    delete_user,
};