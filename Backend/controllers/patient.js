const { z } = require('zod');
const db = require('../connection');
const { thisonecreated } = require('../services/patientfillup');

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

const patientDetailsSchema = z.object({
    patient_name: z.string().trim().min(1, 'Patient name is required').max(200),
    date_of_birth: z.string().trim().min(1, 'Date of birth is required'),
    gender: z
        .string()
        .trim()
        .transform((val) => {
            const lower = val.toLowerCase();
            if (lower === 'male' || lower === 'female') return lower;
            return 'others';
        }),
    blood_group: z
        .string()
        .trim()
        .optional()
        .nullable()
        .transform((val) => (val && BLOOD_GROUPS.includes(val) ? val : null)),
    allergies: z.string().trim().optional().nullable().transform((v) => v || null),
    medical_conditions: z.string().trim().optional().nullable().transform((v) => v || null),
    emergency_contact_name: z.string().trim().min(1, 'Emergency contact name is required').max(200),
    emergency_contact_phone: z.string().trim().min(5, 'Emergency contact phone is required').max(30),
    address: z.string().trim().min(1, 'Address is required'),
    is_self: z.boolean().optional().default(false),
    doctor_id: z.coerce.number().int().positive().optional().nullable(),
    hospital_id: z.coerce.number().int().positive().optional().nullable(),
    doctor_name: z.string().trim().optional().nullable(),
});

const patientDetails = async (req, res) => {
    try {
        const user = req.user.id;
        const parsed = patientDetailsSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                message: 'All required fields must be filled',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const patient_details = parsed.data;

        // Check if doctor and hospital details were provided or inherit from user's latest appointment
        let doctor_id = patient_details.doctor_id || null;
        let hospital_id = patient_details.hospital_id || null;
        let doctor_name = patient_details.doctor_name || null;

        if (!doctor_id) {
            const latestAppt = await db('patients')
                .where({ created_by: user })
                .whereNotNull('doctor_id')
                .orderBy('id', 'desc')
                .first();

            if (latestAppt) {
                doctor_id = latestAppt.doctor_id;
                hospital_id = latestAppt.hospital_id;
                doctor_name = latestAppt.doctor_name;
            }
        }

        const data = {
            created_by: user,
            user_id: patient_details.is_self ? user : null,
            patient_name: patient_details.patient_name,
            date_of_birth: patient_details.date_of_birth,
            gender: patient_details.gender,
            blood_group: patient_details.blood_group || null,
            allergies: patient_details.allergies || null,
            medical_conditions: patient_details.medical_conditions || null,
            emergency_contact_name: patient_details.emergency_contact_name,
            emergency_contact_phone: patient_details.emergency_contact_phone,
            address: patient_details.address,
            doctor_id,
            hospital_id,
            doctor_name,
        };
        const patient_party = await thisonecreated(data);
        res.status(201).json({ message: `Patient profile for ${patient_party.patient_name} saved successfully`, patient: patient_party });
    } catch (err) {
        console.error('Patient creation error:', err);
        if (err.code === '23505') {
            return res.status(409).json({ message: 'A self-patient record has already been registered for this account.' });
        }
        res.status(500).json({ message: 'Internal Server Error' });
    }
};

module.exports={patientDetails};