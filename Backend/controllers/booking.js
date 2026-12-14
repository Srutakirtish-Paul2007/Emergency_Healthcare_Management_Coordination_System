const { z } = require('zod');
const db = require('../connection');
const { broadcastDoctorBookingCount, broadcastDoctorQueueUpdated } = require('../socket');

const opdBookingSchema = z.object({
    hospital_id: z.coerce.number().int().positive('Valid hospital_id is required'),
    doctors_id: z.coerce.number().int().positive('Valid doctors_id is required'),
    patient_id: z.coerce.number().int().positive().optional().nullable(),
    user_id: z.coerce.number().int().positive().optional().nullable(),
    patient_name: z.string().trim().max(200).optional().nullable(),
    blood_group: z.string().trim().optional().nullable(),
    allergies: z.string().trim().optional().nullable(),
    medical_conditions: z.string().trim().optional().nullable(),
});

const booking = async (req, res) => {
    try {
        const rawInput = {
            hospital_id: req.params.hospital_id || req.body?.hospital_id || req.query.hospital_id,
            doctors_id: req.params.doctors_id || req.body?.doctors_id || req.body?.doctor_id || req.query.doctors_id,
            patient_id: req.body?.patient_id || req.params?.patient_id || req.query?.patient_id || undefined,
            user_id: req.body?.user_id || req.user?.id || req.query?.user_id || undefined,
            patient_name: req.body?.patient_name || req.query?.patient_name || undefined,
            blood_group: req.body?.blood_group || undefined,
            allergies: req.body?.allergies || undefined,
            medical_conditions: req.body?.medical_conditions || undefined,
        };

        const parsed = opdBookingSchema.safeParse(rawInput);
        if (!parsed.success) {
            return res.status(400).json({
                message: 'hospital_id and doctors_id are required',
                errors: parsed.error.flatten().fieldErrors,
            });
        }

        const {
            hospital_id,
            doctors_id,
            patient_id,
            user_id,
            patient_name,
            blood_group,
            allergies,
            medical_conditions,
        } = parsed.data;
        console.log(`[BOOKING] Request received: hospital_id=${hospital_id}, doctors_id=${doctors_id}`);

        // Try to find doctor by id, user_id, or name
        let doctor = await db('doctors')
            .where({
                id: Number(doctors_id) || 0,
                hospital_id: Number(hospital_id)
            })
            .first();

        if (!doctor && !isNaN(Number(doctors_id))) {
            doctor = await db('doctors')
                .where({
                    user_id: Number(doctors_id),
                    hospital_id: Number(hospital_id)
                })
                .first();
        }

        if (!doctor) {
            console.log(`[BOOKING] Doctor not found for hospital_id=${hospital_id}, doctors_id=${doctors_id}`);
            return res.status(404).json({ message: 'No doctor found' });
        }

        if (!doctor.is_available) {
            return res.status(400).json({ message: 'Doctor Is Off Duty' });
        }

        // Increment safely with COALESCE to handle initial 0 or NULL
        await db('doctors')
            .where({ id: doctor.id })
            .update({
                no_of_patients_booked: db.raw('COALESCE(no_of_patients_booked, 0) + 1')
            });

        const updated = await db('doctors').where({ id: doctor.id }).select('id', 'doctors_name', 'hospital_id', 'no_of_patients_booked').first();
        // Connect/register patient with this doctor & hospital
        let linkedPatient = null;
        if (patient_id && !isNaN(Number(patient_id))) {
            await db('patients')
                .where({ id: Number(patient_id) })
                .update({
                    doctor_id: doctor.id,
                    hospital_id: Number(hospital_id),
                    doctor_name: doctor.doctors_name,
                    queue_status: 'waiting',
                    called_at: null,
                    consultation_started_at: null,
                    consultation_ended_at: null,
                });
            linkedPatient = await db('patients').where({ id: Number(patient_id) }).first();
        } else if (user_id && !isNaN(Number(user_id))) {
            // Find existing patient profile created by or belonging to this user
            const existingPatient = await db('patients')
                .where({ user_id: Number(user_id) })
                .orWhere({ created_by: Number(user_id) })
                .orderBy('id', 'desc')
                .first();

            if (existingPatient) {
                await db('patients')
                    .where({ id: existingPatient.id })
                    .update({
                        doctor_id: doctor.id,
                        hospital_id: Number(hospital_id),
                        doctor_name: doctor.doctors_name,
                        queue_status: 'waiting',
                        called_at: null,
                        consultation_started_at: null,
                        consultation_ended_at: null,
                    });
                linkedPatient = await db('patients').where({ id: existingPatient.id }).first();
                console.log(`[BOOKING] Linked existing patient ${linkedPatient.patient_name} (ID: ${linkedPatient.id}) to doctor ${doctor.doctors_name}`);
            } else {
                // Auto-register patient using active user details
                const userAcc = await db('users').where({ id: Number(user_id) }).first();
                const [newPatient] = await db('patients')
                    .insert({
                        patient_name: patient_name || userAcc?.name || 'Registered Patient',
                        user_id: Number(user_id),
                        created_by: Number(user_id),
                        date_of_birth: new Date('2000-01-01'),
                        gender: 'others',
                        blood_group: blood_group || null,
                        allergies: allergies || null,
                        medical_conditions: medical_conditions || null,
                        emergency_contact_name: userAcc?.name || 'Self',
                        emergency_contact_phone: userAcc?.phone_number || '0000000000',
                        address: userAcc?.email ? `Account: ${userAcc.email}` : 'Self Registered',
                        doctor_id: doctor.id,
                        hospital_id: Number(hospital_id),
                        doctor_name: doctor.doctors_name,
                        queue_status: 'waiting',
                    })
                    .returning('*');
                linkedPatient = newPatient;
                console.log(`[BOOKING] Registered new patient ${linkedPatient.patient_name} (ID: ${linkedPatient.id}) to doctor ${doctor.doctors_name}`);
            }
        }
        console.log(`[BOOKING] Doctor ${updated.doctors_name} (ID: ${updated.id}) updated! no_of_patients_booked is now: ${updated.no_of_patients_booked}`);

        // Broadcast real-time booking count to all WebSocket clients
        try {
            broadcastDoctorBookingCount({
                doctor_id: updated.id,
                doctors_name: updated.doctors_name,
                hospital_id: updated.hospital_id,
                no_of_patients_booked: updated.no_of_patients_booked,
                timestamp: new Date().toISOString()
            });
            if (linkedPatient) {
                broadcastDoctorQueueUpdated({
                    doctor_id: updated.id,
                    doctors_name: updated.doctors_name,
                    hospital_id: updated.hospital_id,
                    queue_status: doctor.queue_status || 'idle',
                    active_patient_id: doctor.active_patient_id || null,
                    action: 'patient_booked',
                    patient: linkedPatient
                });
            }
        } catch (wsErr) {
            console.warn('[BOOKING] Failed to broadcast real-time doctor booking update:', wsErr.message);
        }

        return res.status(202).json({
            message: 'Doctor Appointed',
            doctor_id: updated.id,
            doctors_name: updated.doctors_name,
            no_of_patients_booked: updated.no_of_patients_booked,
            patient: linkedPatient
        });
    } catch (err) {
        console.error('[BOOKING] Error:', err.message);
        return res.status(500).json({ message: err.message });
    }
};

module.exports = { booking };
