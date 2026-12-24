const { z } = require('zod');
const db = require('../connection');
const { broadcastDoctorBookingCount, broadcastDoctorQueueUpdated } = require('../socket');

const doctorContextQuerySchema = z.object({
    doctor_id: z.coerce.number().int().positive().optional().nullable(),
    hospital_id: z.coerce.number().int().positive().optional().nullable(),
});

const callPatientBodySchema = doctorContextQuerySchema.extend({
    patient_id: z.coerce.number().int().positive('patient_id is required to call a patient'),
});

const optionalPatientBodySchema = doctorContextQuerySchema.extend({
    patient_id: z.coerce.number().int().positive().optional().nullable(),
    outcome: z.enum(['completed', 'on_hold', 'waiting', 'skipped']).optional(),
    mode: z.enum(['queue', 'patient']).optional(),
    is_available: z.boolean().optional(),
});

const ACTIVE_QUEUE_STATUSES = ['waiting', 'calling', 'in_consultation', 'on_hold'];

/**
 * Normalize a doctor's name for resilient matching across users and doctors tables.
 */
function normalizeDoctorName(name) {
    return String(name || '')
        .toLowerCase()
        .replace(/\./g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Resolve all doctor profiles associated with the authenticated user (or all for admin).
 */
async function getAccessibleDoctorProfiles(user) {
    const baseQuery = () =>
        db('doctors')
            .leftJoin('hospitals', 'doctors.hospital_id', 'hospitals.id')
            .select(
                'doctors.*',
                'hospitals.hospital_name',
                'hospitals.city as hospital_city',
                'hospitals.address as hospital_address',
                'hospitals.phone_no as hospital_phone'
            )
            .orderBy('hospitals.hospital_name', 'asc')
            .orderBy('doctors.id', 'asc');

    if (user.role === 'admin' || user.role === 'hospital') {
        return await baseQuery();
    }

    const allDocs = await baseQuery();
    const userRow = await db('users').where({ id: user.id }).select('name').first();
    const targetName = userRow?.name ? normalizeDoctorName(userRow.name) : '';

    // Combine direct user_id matches and name matches across multiple hospitals, deduplicated by profile id
    const seen = new Set();
    const profiles = [];
    for (const doc of allDocs) {
        const matchesUserId = Number(doc.user_id) === Number(user.id);
        const matchesName = targetName && normalizeDoctorName(doc.doctors_name) === targetName;
        if ((matchesUserId || matchesName) && !seen.has(doc.id)) {
            seen.add(doc.id);
            profiles.push(doc);
        }
    }

    return profiles;
}

/**
 * Resolve the active doctor profile based on user permissions and optional doctor_id / hospital_id.
 */
async function resolveDoctorContext(req) {
    const user = req.user;
    if (!user || !['doctor', 'admin', 'hospital'].includes(user.role)) {
        const err = new Error('Access restricted to doctors and clinical administrators');
        err.statusCode = 403;
        throw err;
    }

    const parsedCtx = doctorContextQuerySchema.safeParse({
        doctor_id: req.body?.doctor_id || req.query?.doctor_id || undefined,
        hospital_id: req.body?.hospital_id || req.query?.hospital_id || undefined,
    });
    const reqDoctorId = parsedCtx.success ? parsedCtx.data.doctor_id || null : null;
    const reqHospitalId = parsedCtx.success ? parsedCtx.data.hospital_id || null : null;

    const profiles = await getAccessibleDoctorProfiles(user);
    if (profiles.length === 0) {
        return { doctor: null, profiles: [] };
    }

    let doctor = null;
    if (reqDoctorId) {
        doctor = profiles.find((p) => p.id === reqDoctorId && (!reqHospitalId || p.hospital_id === reqHospitalId));
    }
    if (!doctor && reqHospitalId) {
        doctor = profiles.find((p) => p.hospital_id === reqHospitalId);
    }
    if (!doctor) {
        doctor = profiles[0];
    }

    return { doctor, profiles };
}

/**
 * Fetch all patients stored for a specific doctor's name/id in that hospital.
 */
async function fetchDoctorPatientsInHospital(doctor) {
    if (!doctor) return [];

    const normalizedName = String(doctor.doctors_name || '').trim().toLowerCase();

    return await db('patients')
        .leftJoin('users', 'patients.user_id', 'users.id')
        .leftJoin('hospitals', 'patients.hospital_id', 'hospitals.id')
        .where('patients.hospital_id', doctor.hospital_id)
        .andWhere(function () {
            this.where('patients.doctor_id', doctor.id);
            if (normalizedName) {
                this.orWhereRaw("LOWER(TRIM(COALESCE(patients.doctor_name, ''))) = ?", [normalizedName]);
            }
        })
        .select(
            'patients.*',
            'users.email as user_email',
            'users.phone_number as user_phone',
            'hospitals.hospital_name'
        )
        .orderBy('patients.id', 'asc');
}

/**
 * Verify a target patient belongs to the resolved doctor in that hospital.
 */
async function findDoctorPatientById(doctor, patientId) {
    if (!doctor || !patientId) return null;
    const normalizedName = String(doctor.doctors_name || '').trim().toLowerCase();

    return await db('patients')
        .where('id', Number(patientId))
        .andWhere('hospital_id', doctor.hospital_id)
        .andWhere(function () {
            this.where('doctor_id', doctor.id);
            if (normalizedName) {
                this.orWhereRaw("LOWER(TRIM(COALESCE(doctor_name, ''))) = ?", [normalizedName]);
            }
        })
        .first();
}

/**
 * Build complete queue summary & stats payload for a doctor.
 */
async function buildQueuePayload(doctor, profiles = []) {
    const freshDoctor = await db('doctors')
        .leftJoin('hospitals', 'doctors.hospital_id', 'hospitals.id')
        .where('doctors.id', doctor.id)
        .select(
            'doctors.*',
            'hospitals.hospital_name',
            'hospitals.city as hospital_city',
            'hospitals.address as hospital_address',
            'hospitals.phone_no as hospital_phone'
        )
        .first();

    const patients = await fetchDoctorPatientsInHospital(freshDoctor);

    const currentPatient =
        patients.find((p) => p.id === freshDoctor.active_patient_id && ['calling', 'in_consultation'].includes(p.queue_status)) ||
        patients.find((p) => p.queue_status === 'in_consultation') ||
        patients.find((p) => p.queue_status === 'calling') ||
        null;

    const nextWaitingPatient = patients.find((p) => (p.queue_status || 'waiting') === 'waiting') || null;

    const stats = {
        total: patients.length,
        waiting: patients.filter((p) => (p.queue_status || 'waiting') === 'waiting').length,
        calling: patients.filter((p) => p.queue_status === 'calling').length,
        in_consultation: patients.filter((p) => p.queue_status === 'in_consultation').length,
        on_hold: patients.filter((p) => p.queue_status === 'on_hold').length,
        completed: patients.filter((p) => p.queue_status === 'completed').length,
    };

    return {
        doctor: freshDoctor,
        profiles,
        patients,
        currentPatient,
        nextWaitingPatient,
        stats,
    };
}

/**
 * Sync doctor's no_of_patients_booked with remaining active patients and emit socket updates.
 */
async function syncAndBroadcastDoctorState(doctor, action, activePatient = null) {
    const patients = await fetchDoctorPatientsInHospital(doctor);
    const remainingCount = patients.filter((p) => ACTIVE_QUEUE_STATUSES.includes(p.queue_status || 'waiting')).length;

    await db('doctors')
        .where({ id: doctor.id })
        .update({ no_of_patients_booked: remainingCount });

    const freshDoctor = await db('doctors').where({ id: doctor.id }).first();

    broadcastDoctorBookingCount({
        doctor_id: freshDoctor.id,
        doctors_name: freshDoctor.doctors_name,
        hospital_id: freshDoctor.hospital_id,
        no_of_patients_booked: freshDoctor.no_of_patients_booked,
    });

    broadcastDoctorQueueUpdated({
        doctor_id: freshDoctor.id,
        doctors_name: freshDoctor.doctors_name,
        hospital_id: freshDoctor.hospital_id,
        queue_status: freshDoctor.queue_status,
        active_patient_id: freshDoctor.active_patient_id,
        action,
        patient: activePatient,
    });
}

/**
 * Demote any currently active patient before switching to another patient.
 */
async function clearCurrentActivePatients(doctor) {
    const now = new Date();
    const activePatients = await fetchDoctorPatientsInHospital(doctor);

    for (const p of activePatients) {
        if (p.queue_status === 'in_consultation') {
            await db('patients').where({ id: p.id }).update({
                queue_status: 'completed',
                consultation_ended_at: now,
            });
        } else if (p.queue_status === 'calling') {
            await db('patients').where({ id: p.id }).update({
                queue_status: 'waiting',
            });
        }
    }
}

/**
 * GET /api/doctor/queue
 * Load doctor profile, hospital info, and patient queue stored for this doctor in this hospital.
 */
const getDoctorQueue = async (req, res) => {
    try {
        const { doctor, profiles } = await resolveDoctorContext(req);
        if (!doctor) {
            return res.status(404).json({
                message: 'No doctor profile found for this account. Please ask an admin to register you under a hospital.',
                profiles: [],
                patients: [],
            });
        }

        const payload = await buildQueuePayload(doctor, profiles);
        return res.status(200).json(payload);
    } catch (err) {
        console.error('[DOCTOR_HANDLE] getDoctorQueue error:', err.message);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

/**
 * POST /api/doctor/queue/call
 * Call a specific patient from the doctor's hospital queue.
 */
const callPatient = async (req, res) => {
    try {
        const { doctor, profiles } = await resolveDoctorContext(req);
        if (!doctor) {
            return res.status(404).json({ message: 'Doctor profile not found' });
        }

        const parsed = callPatientBodySchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                message: 'patient_id is required to call a patient',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const { patient_id } = parsed.data;

        const target = await findDoctorPatientById(doctor, patient_id);
        if (!target) {
            return res.status(404).json({ message: 'Patient not found in your hospital queue' });
        }

        await clearCurrentActivePatients(doctor);

        const now = new Date();
        await db('patients').where({ id: target.id }).update({
            queue_status: 'calling',
            called_at: now,
            consultation_ended_at: null,
        });

        await db('doctors').where({ id: doctor.id }).update({
            queue_status: 'active',
            active_patient_id: target.id,
        });

        const updatedPatient = await db('patients').where({ id: target.id }).first();
        await syncAndBroadcastDoctorState(doctor, 'patient_called', updatedPatient);

        const payload = await buildQueuePayload(doctor, profiles);
        return res.status(200).json({
            message: `Calling ${updatedPatient.patient_name}`,
            ...payload,
        });
    } catch (err) {
        console.error('[DOCTOR_HANDLE] callPatient error:', err.message);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

/**
 * POST /api/doctor/queue/next
 * Complete current consultation (if any) and call the next waiting patient in FIFO order.
 */
const callNextPatient = async (req, res) => {
    try {
        const { doctor, profiles } = await resolveDoctorContext(req);
        if (!doctor) {
            return res.status(404).json({ message: 'Doctor profile not found' });
        }

        const now = new Date();
        const currentPatients = await fetchDoctorPatientsInHospital(doctor);

        // Complete any currently calling or in_consultation patient before advancing
        for (const p of currentPatients) {
            if (p.queue_status === 'calling' || p.queue_status === 'in_consultation') {
                await db('patients').where({ id: p.id }).update({
                    queue_status: 'completed',
                    consultation_ended_at: now,
                });
            }
        }

        // Find next waiting patient
        const updatedList = await fetchDoctorPatientsInHospital(doctor);
        const nextPatient = updatedList.find((p) => (p.queue_status || 'waiting') === 'waiting');

        if (!nextPatient) {
            await db('doctors').where({ id: doctor.id }).update({
                queue_status: 'idle',
                active_patient_id: null,
            });
            await syncAndBroadcastDoctorState(doctor, 'queue_empty', null);

            const payload = await buildQueuePayload(doctor, profiles);
            return res.status(200).json({
                message: 'No waiting patients remaining in queue.',
                ...payload,
            });
        }

        await db('patients').where({ id: nextPatient.id }).update({
            queue_status: 'calling',
            called_at: now,
            consultation_ended_at: null,
        });

        await db('doctors').where({ id: doctor.id }).update({
            queue_status: 'active',
            active_patient_id: nextPatient.id,
        });

        const calledPatient = await db('patients').where({ id: nextPatient.id }).first();
        await syncAndBroadcastDoctorState(doctor, 'next_patient_called', calledPatient);

        const payload = await buildQueuePayload(doctor, profiles);
        return res.status(200).json({
            message: `Called next patient: ${calledPatient.patient_name}`,
            ...payload,
        });
    } catch (err) {
        console.error('[DOCTOR_HANDLE] callNextPatient error:', err.message);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

/**
 * POST /api/doctor/queue/start-call
 * Start consultation call with the currently called or specified patient.
 */
const startCall = async (req, res) => {
    try {
        const { doctor, profiles } = await resolveDoctorContext(req);
        if (!doctor) {
            return res.status(404).json({ message: 'Doctor profile not found' });
        }

        const requestedId = req.body?.patient_id || doctor.active_patient_id;
        let target = requestedId ? await findDoctorPatientById(doctor, requestedId) : null;

        if (!target) {
            const patients = await fetchDoctorPatientsInHospital(doctor);
            target =
                patients.find((p) => p.queue_status === 'calling') ||
                patients.find((p) => (p.queue_status || 'waiting') === 'waiting') ||
                null;
        }

        if (!target) {
            return res.status(404).json({ message: 'No patient selected or waiting to start call' });
        }

        // Complete any other patient currently in consultation
        const patients = await fetchDoctorPatientsInHospital(doctor);
        const now = new Date();
        for (const p of patients) {
            if (p.id !== target.id && p.queue_status === 'in_consultation') {
                await db('patients').where({ id: p.id }).update({
                    queue_status: 'completed',
                    consultation_ended_at: now,
                });
            }
        }

        await db('patients').where({ id: target.id }).update({
            queue_status: 'in_consultation',
            called_at: target.called_at || now,
            consultation_started_at: now,
            consultation_ended_at: null,
        });

        await db('doctors').where({ id: doctor.id }).update({
            queue_status: 'active',
            active_patient_id: target.id,
        });

        const startedPatient = await db('patients').where({ id: target.id }).first();
        await syncAndBroadcastDoctorState(doctor, 'call_started', startedPatient);

        const payload = await buildQueuePayload(doctor, profiles);
        return res.status(200).json({
            message: `Call started with ${startedPatient.patient_name}`,
            ...payload,
        });
    } catch (err) {
        console.error('[DOCTOR_HANDLE] startCall error:', err.message);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

/**
 * POST /api/doctor/queue/stop-call
 * Stop the active consultation call with the patient (and optionally mark skipped/on_hold/completed).
 */
const stopCall = async (req, res) => {
    try {
        const { doctor, profiles } = await resolveDoctorContext(req);
        if (!doctor) {
            return res.status(404).json({ message: 'Doctor profile not found' });
        }

        const parsed = optionalPatientBodySchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: 'Invalid stop call payload',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const requestedId = parsed.data.patient_id || doctor.active_patient_id;
        const outcomeStatus = parsed.data.outcome || 'completed';

        let target = requestedId ? await findDoctorPatientById(doctor, requestedId) : null;
        if (!target) {
            const patients = await fetchDoctorPatientsInHospital(doctor);
            target =
                patients.find((p) => p.queue_status === 'in_consultation') ||
                patients.find((p) => p.queue_status === 'calling') ||
                null;
        }

        if (!target) {
            await db('doctors').where({ id: doctor.id }).update({
                active_patient_id: null,
                queue_status: doctor.queue_status === 'stopped' ? 'stopped' : 'idle',
            });
            const payload = await buildQueuePayload(doctor, profiles);
            return res.status(200).json({
                message: 'No active call to stop.',
                ...payload,
            });
        }

        const now = new Date();
        await db('patients').where({ id: target.id }).update({
            queue_status: outcomeStatus,
            consultation_ended_at: outcomeStatus === 'completed' ? now : null,
        });

        await db('doctors').where({ id: doctor.id }).update({
            active_patient_id: null,
            queue_status: 'active',
        });

        const updatedPatient = await db('patients').where({ id: target.id }).first();
        await syncAndBroadcastDoctorState(doctor, 'call_stopped', updatedPatient);

        const payload = await buildQueuePayload(doctor, profiles);
        return res.status(200).json({
            message: `Call stopped for ${updatedPatient.patient_name} (${outcomeStatus.replace('_', ' ')})`,
            ...payload,
        });
    } catch (err) {
        console.error('[DOCTOR_HANDLE] stopCall error:', err.message);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

/**
 * POST /api/doctor/queue/hold
 * Put the entire queue on hold, or place a specific patient on hold.
 */
const holdQueue = async (req, res) => {
    try {
        const { doctor, profiles } = await resolveDoctorContext(req);
        if (!doctor) {
            return res.status(404).json({ message: 'Doctor profile not found' });
        }

        const parsed = optionalPatientBodySchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: 'Invalid hold queue payload',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const { patient_id, mode } = parsed.data;

        if (patient_id || mode === 'patient') {
            const targetId = patient_id || doctor.active_patient_id;
            const target = targetId ? await findDoctorPatientById(doctor, targetId) : null;
            if (!target) {
                return res.status(404).json({ message: 'Patient not found in your queue' });
            }

            await db('patients').where({ id: target.id }).update({ queue_status: 'on_hold' });

            if (doctor.active_patient_id === target.id) {
                await db('doctors').where({ id: doctor.id }).update({ active_patient_id: null });
            }

            const heldPatient = await db('patients').where({ id: target.id }).first();
            await syncAndBroadcastDoctorState(doctor, 'patient_held', heldPatient);

            const payload = await buildQueuePayload(doctor, profiles);
            return res.status(200).json({
                message: `${heldPatient.patient_name} placed on hold`,
                ...payload,
            });
        }

        // Hold entire queue
        const patients = await fetchDoctorPatientsInHospital(doctor);
        for (const p of patients) {
            if (p.queue_status === 'calling') {
                await db('patients').where({ id: p.id }).update({ queue_status: 'on_hold' });
            }
        }

        await db('doctors').where({ id: doctor.id }).update({
            queue_status: 'on_hold',
        });

        await syncAndBroadcastDoctorState(doctor, 'queue_held', null);

        const payload = await buildQueuePayload(doctor, profiles);
        return res.status(200).json({
            message: 'Queue placed on hold',
            ...payload,
        });
    } catch (err) {
        console.error('[DOCTOR_HANDLE] holdQueue error:', err.message);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

/**
 * POST /api/doctor/queue/resume
 * Resume a held or stopped queue, or move an on-hold/completed patient back to waiting.
 */
const resumeQueue = async (req, res) => {
    try {
        const { doctor, profiles } = await resolveDoctorContext(req);
        if (!doctor) {
            return res.status(404).json({ message: 'Doctor profile not found' });
        }

        const parsed = optionalPatientBodySchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: 'Invalid resume queue payload',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const { patient_id } = parsed.data;
        let resumedPatient = null;

        if (patient_id) {
            const target = await findDoctorPatientById(doctor, patient_id);
            if (!target) {
                return res.status(404).json({ message: 'Patient not found in your queue' });
            }
            await db('patients').where({ id: target.id }).update({
                queue_status: 'waiting',
                consultation_ended_at: null,
            });
            resumedPatient = await db('patients').where({ id: target.id }).first();
        }

        await db('doctors').where({ id: doctor.id }).update({
            queue_status: 'active',
        });

        await syncAndBroadcastDoctorState(doctor, patient_id ? 'patient_requeued' : 'queue_resumed', resumedPatient);

        const payload = await buildQueuePayload(doctor, profiles);
        return res.status(200).json({
            message: resumedPatient ? `${resumedPatient.patient_name} returned to waiting queue` : 'Queue resumed and active',
            ...payload,
        });
    } catch (err) {
        console.error('[DOCTOR_HANDLE] resumeQueue error:', err.message);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

/**
 * POST /api/doctor/queue/stop
 * Stop the doctor's calling queue session completely.
 */
const stopQueue = async (req, res) => {
    try {
        const { doctor, profiles } = await resolveDoctorContext(req);
        if (!doctor) {
            return res.status(404).json({ message: 'Doctor profile not found' });
        }

        await clearCurrentActivePatients(doctor);

        await db('doctors').where({ id: doctor.id }).update({
            queue_status: 'stopped',
            active_patient_id: null,
        });

        await syncAndBroadcastDoctorState(doctor, 'queue_stopped', null);

        const payload = await buildQueuePayload(doctor, profiles);
        return res.status(200).json({
            message: 'Calling queue stopped',
            ...payload,
        });
    } catch (err) {
        console.error('[DOCTOR_HANDLE] stopQueue error:', err.message);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

/**
 * POST /api/doctor/queue/availability
 * Toggle doctor's duty availability (is_available).
 */
const toggleAvailability = async (req, res) => {
    try {
        const { doctor, profiles } = await resolveDoctorContext(req);
        if (!doctor) {
            return res.status(404).json({ message: 'Doctor profile not found' });
        }

        const parsed = optionalPatientBodySchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                message: 'Invalid availability payload',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const nextAvailability =
            typeof parsed.data.is_available === 'boolean' ? parsed.data.is_available : !doctor.is_available;

        await db('doctors').where({ id: doctor.id }).update({
            is_available: nextAvailability,
        });

        await syncAndBroadcastDoctorState(doctor, 'availability_changed', null);

        const payload = await buildQueuePayload(doctor, profiles);
        return res.status(200).json({
            message: `Doctor status updated to ${nextAvailability ? 'On Duty' : 'Off Duty'}`,
            ...payload,
        });
    } catch (err) {
        console.error('[DOCTOR_HANDLE] toggleAvailability error:', err.message);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

module.exports = {
    getDoctorQueue,
    callPatient,
    callNextPatient,
    startCall,
    stopCall,
    holdQueue,
    resumeQueue,
    stopQueue,
    toggleAvailability,
};
