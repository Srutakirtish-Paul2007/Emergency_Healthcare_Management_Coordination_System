const { z } = require('zod');
const db = require('../connection');
const { broadcastDoctorBookingCount, broadcastDoctorQueueUpdated } = require('../socket');
const { resolveBookingPatient } = require('../services/booking_patient');

const opdBookingSchema = z.object({
    hospital_id: z.coerce.number().int().positive('Valid hospital_id is required'),
    doctors_id: z.coerce.number().int().positive('Valid doctors_id is required'),
    patient_id: z.coerce.number().int().positive().optional().nullable(),
    user_id: z.coerce.number().int().positive().optional().nullable(),
    booking_for: z.enum(['self', 'other']).optional().default('self'),
    patient_name: z.string().trim().max(200).optional().nullable(),
    date_of_birth: z.string().trim().optional().nullable(),
    gender: z.string().trim().max(20).optional().nullable(),
    blood_group: z.string().trim().optional().nullable(),
    allergies: z.string().trim().optional().nullable(),
    medical_conditions: z.string().trim().optional().nullable(),
    emergency_contact_name: z.string().trim().max(150).optional().nullable(),
    emergency_contact_phone: z.string().trim().max(30).optional().nullable(),
    address: z.string().trim().max(1000).optional().nullable(),
});

const booking = async (req, res) => {
    try {
        const rawInput = {
            hospital_id: req.params.hospital_id || req.body?.hospital_id || req.query.hospital_id,
            doctors_id: req.params.doctors_id || req.body?.doctors_id || req.body?.doctor_id || req.query.doctors_id,
            patient_id: req.body?.patient_id || req.params?.patient_id || req.query?.patient_id || undefined,
            user_id: req.body?.user_id || req.user?.id || req.query?.user_id || undefined,
            booking_for: req.body?.booking_for || undefined,
            patient_name: req.body?.patient_name || req.query?.patient_name || undefined,
            date_of_birth: req.body?.date_of_birth || undefined,
            gender: req.body?.gender || undefined,
            blood_group: req.body?.blood_group || undefined,
            allergies: req.body?.allergies || undefined,
            medical_conditions: req.body?.medical_conditions || undefined,
            emergency_contact_name: req.body?.emergency_contact_name || undefined,
            emergency_contact_phone: req.body?.emergency_contact_phone || undefined,
            address: req.body?.address || undefined,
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
            booking_for,
            ...patientDetails
        } = parsed.data;
        if (booking_for === 'other' && !String(patientDetails.patient_name || '').trim()) {
            return res.status(400).json({ message: 'Patient name is required when booking for someone else' });
        }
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
        const linkedPatient = await resolveBookingPatient(db, {
            doctor,
            hospitalId: hospital_id,
            patientId: patient_id,
            userId: user_id,
            bookingFor: booking_for,
            patientDetails,
        });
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
