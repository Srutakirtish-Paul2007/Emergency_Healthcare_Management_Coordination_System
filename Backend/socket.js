const { Server } = require("socket.io");
const { z } = require("zod");
const db = require("./connection");

const getDoctorCountSchema = z.object({
    doctor_id: z.coerce.number().int().positive().optional(),
    id: z.coerce.number().int().positive().optional(),
}).refine((d) => d.doctor_id || d.id, { message: "doctor_id is required" });

const bookDoctorSocketSchema = z.object({
    hospital_id: z.coerce.number().int().positive("hospital_id is required"),
    doctors_id: z.coerce.number().int().positive().optional(),
    doctor_id: z.coerce.number().int().positive().optional(),
    patient_id: z.coerce.number().int().positive().optional().nullable(),
    user_id: z.coerce.number().int().positive().optional().nullable(),
    patient_name: z.string().trim().max(200).optional().nullable(),
    blood_group: z.string().trim().optional().nullable(),
    allergies: z.string().trim().optional().nullable(),
    medical_conditions: z.string().trim().optional().nullable(),
}).refine((d) => d.doctors_id || d.doctor_id, { message: "doctors_id is required" });

let io = null;

/**
 * Fetch current booking counts for all doctors from database
 */
async function getDoctorBookingCountsFromDB() {
    try {
        return await db("doctors")
            .select(
                "id as doctor_id",
                "id",
                "doctors_name",
                "hospital_id",
                "specialization",
                "is_available",
                db.raw("COALESCE(no_of_patients_booked, 0) as no_of_patients_booked")
            )
            .orderBy("id", "asc");
    } catch (err) {
        console.error("[WebSocket] Failed to query doctor booking counts:", err.message);
        return [];
    }
}

/**
 * Helper to send all doctor booking counts to a specific socket
 */
async function sendAllDoctorBookingCounts(socket) {
    try {
        const counts = await getDoctorBookingCountsFromDB();
        socket.emit("doctors_booking_counts", counts);
    } catch (err) {
        console.error("[WebSocket] Failed to send initial doctor booking counts:", err.message);
    }
}

/**
 * Broadcast updated booking count for a doctor to all connected sockets
 */
function broadcastDoctorBookingCount(updateData) {
    if (!io) {
        console.warn("[WebSocket] io is not initialized, cannot broadcast");
        return;
    }

    const payload = {
        doctor_id: Number(updateData.doctor_id || updateData.id),
        id: Number(updateData.doctor_id || updateData.id),
        doctors_name: updateData.doctors_name,
        hospital_id: Number(updateData.hospital_id),
        no_of_patients_booked: Number(updateData.no_of_patients_booked ?? 0),
        timestamp: updateData.timestamp || new Date().toISOString()
    };

    console.log(`[WebSocket] Broadcasting real-time booking count for doctor ${payload.doctors_name || payload.doctor_id}: ${payload.no_of_patients_booked}`);

    // Broadcast globally to all connected clients
    io.emit("doctor_booking_updated", payload);

    // Also emit if any client joined a specific hospital room
    if (payload.hospital_id) {
        io.to(`hospital_${payload.hospital_id}`).emit("hospital_doctor_booking_updated", payload);
    }
}

/**
 * Broadcast doctor patient queue update to all connected clients and doctor/hospital rooms
 */
function broadcastDoctorQueueUpdated(queuePayload) {
    if (!io) {
        return;
    }

    const payload = {
        doctor_id: Number(queuePayload.doctor_id),
        doctors_name: queuePayload.doctors_name,
        hospital_id: Number(queuePayload.hospital_id),
        queue_status: queuePayload.queue_status,
        active_patient_id: queuePayload.active_patient_id || null,
        action: queuePayload.action || "queue_updated",
        patient: queuePayload.patient || null,
        timestamp: queuePayload.timestamp || new Date().toISOString()
    };

    io.emit("doctor_queue_updated", payload);

    if (payload.doctor_id) {
        io.to(`doctor_${payload.doctor_id}`).emit("doctor_queue_updated", payload);
    }
    if (payload.hospital_id) {
        io.to(`hospital_${payload.hospital_id}`).emit("hospital_doctor_queue_updated", payload);
    }
}

/**
 * Broadcast full refresh of all doctors booking counts
 */
async function broadcastAllDoctorCounts() {
    if (!io) return;
    try {
        const counts = await getDoctorBookingCountsFromDB();
        io.emit("doctors_booking_counts", counts);
    } catch (err) {
        console.error("[WebSocket] Error broadcasting all doctor counts:", err.message);
    }
}

/**
 * Initialize Socket.IO with server instance
 */
function initSocket(server) {
    io = new Server(server, {
        cors: {
            origin: "*",
            methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"]
        }
    });

    io.on("connection", (socket) => {
        console.log(`[WebSocket] Client connected: ${socket.id}`);

        // Send current doctor booking counts immediately to newly connected client
        sendAllDoctorBookingCounts(socket);

        // Client can explicitly request real-time doctor booking counts
        socket.on("get_doctors_booking_counts", async (ack) => {
            try {
                const counts = await getDoctorBookingCountsFromDB();
                socket.emit("doctors_booking_counts", counts);
                if (typeof ack === "function") {
                    ack({ success: true, doctors: counts });
                }
            } catch (error) {
                console.error("[WebSocket] Error in get_doctors_booking_counts:", error.message);
                if (typeof ack === "function") {
                    ack({ success: false, error: error.message });
                }
            }
        });

        // Client can request real-time booking count for a specific doctor
        socket.on("get_doctor_booking_count", async (payload, ack) => {
            try {
                const parsed = getDoctorCountSchema.safeParse(payload || {});
                if (!parsed.success) {
                    if (typeof ack === "function") ack({ success: false, message: "doctor_id is required" });
                    return;
                }
                const doctorId = parsed.data.doctor_id || parsed.data.id;
                const doctor = await db("doctors")
                    .where({ id: Number(doctorId) })
                    .select("id", "doctors_name", "hospital_id", "no_of_patients_booked", "is_available")
                    .first();

                if (!doctor) {
                    if (typeof ack === "function") ack({ success: false, message: "Doctor not found" });
                    return;
                }

                const data = {
                    doctor_id: doctor.id,
                    id: doctor.id,
                    doctors_name: doctor.doctors_name,
                    hospital_id: doctor.hospital_id,
                    no_of_patients_booked: doctor.no_of_patients_booked || 0,
                    is_available: doctor.is_available,
                    timestamp: new Date().toISOString()
                };

                socket.emit("doctor_booking_updated", data);
                if (typeof ack === "function") ack({ success: true, data });
            } catch (error) {
                console.error("[WebSocket] Error in get_doctor_booking_count:", error.message);
                if (typeof ack === "function") ack({ success: false, error: error.message });
            }
        });

        // Real-time booking over WebSocket: books doctor and instantly broadcasts updated count
        socket.on("book_doctor", async (payload, ack) => {
            try {
                const parsed = bookDoctorSocketSchema.safeParse(payload || {});
                if (!parsed.success) {
                    const errMsg = "hospital_id and doctors_id are required";
                    if (typeof ack === "function") ack({ success: false, message: errMsg });
                    return;
                }
                const hospital_id = parsed.data.hospital_id;
                const doctors_id = parsed.data.doctors_id || parsed.data.doctor_id;

                console.log(`[WebSocket] book_doctor event received: hospital_id=${hospital_id}, doctors_id=${doctors_id}`);

                let doctor = await db("doctors")
                    .where({
                        id: Number(doctors_id) || 0,
                        hospital_id: Number(hospital_id)
                    })
                    .first();

                if (!doctor && !isNaN(Number(doctors_id))) {
                    doctor = await db("doctors")
                        .where({
                            user_id: Number(doctors_id),
                            hospital_id: Number(hospital_id)
                        })
                        .first();
                }

                if (!doctor) {
                    const errMsg = "No doctor found";
                    if (typeof ack === "function") ack({ success: false, message: errMsg });
                    return;
                }

                if (!doctor.is_available) {
                    const errMsg = "Doctor Is Off Duty";
                    if (typeof ack === "function") ack({ success: false, message: errMsg });
                    return;
                }

                // Increment booking count atomically
                await db("doctors")
                    .where({ id: doctor.id })
                    .update({
                        no_of_patients_booked: db.raw("COALESCE(no_of_patients_booked, 0) + 1")
                    });

                const updated = await db("doctors")
                    .where({ id: doctor.id })
                    .select("id", "doctors_name", "hospital_id", "no_of_patients_booked")
                    .first();

                const patient_id = parsed.data.patient_id;
                const user_id = parsed.data.user_id;
                const patient_name = parsed.data.patient_name;
                let linkedPatient = null;

                if (patient_id) {
                    await db("patients")
                        .where({ id: Number(patient_id) })
                        .update({
                            doctor_id: doctor.id,
                            hospital_id: Number(hospital_id),
                            doctor_name: doctor.doctors_name,
                            queue_status: "waiting",
                            called_at: null,
                            consultation_started_at: null,
                            consultation_ended_at: null,
                        });
                    linkedPatient = await db("patients").where({ id: Number(patient_id) }).first();
                } else if (user_id) {
                    const existingPatient = await db("patients")
                        .where({ user_id: Number(user_id) })
                        .orWhere({ created_by: Number(user_id) })
                        .orderBy("id", "desc")
                        .first();

                    if (existingPatient) {
                        await db("patients")
                            .where({ id: existingPatient.id })
                            .update({
                                doctor_id: doctor.id,
                                hospital_id: Number(hospital_id),
                                doctor_name: doctor.doctors_name,
                                queue_status: "waiting",
                                called_at: null,
                                consultation_started_at: null,
                                consultation_ended_at: null,
                            });
                        linkedPatient = await db("patients").where({ id: existingPatient.id }).first();
                    } else {
                        const userAcc = await db("users").where({ id: Number(user_id) }).first();
                        const [newPatient] = await db("patients")
                            .insert({
                                patient_name: patient_name || userAcc?.name || "Registered Patient",
                                user_id: Number(user_id),
                                created_by: Number(user_id),
                                date_of_birth: new Date("2000-01-01"),
                                gender: "others",
                                blood_group: parsed.data.blood_group || null,
                                allergies: parsed.data.allergies || null,
                                medical_conditions: parsed.data.medical_conditions || null,
                                emergency_contact_name: userAcc?.name || "Self",
                                emergency_contact_phone: userAcc?.phone_number || "0000000000",
                                address: userAcc?.email ? `Account: ${userAcc.email}` : "Self Registered",
                                doctor_id: doctor.id,
                                hospital_id: Number(hospital_id),
                                doctor_name: doctor.doctors_name,
                                queue_status: "waiting",
                            })
                            .returning("*");
                        linkedPatient = newPatient;
                    }
                }

                const updatePayload = {
                    doctor_id: updated.id,
                    id: updated.id,
                    doctors_name: updated.doctors_name,
                    hospital_id: updated.hospital_id,
                    no_of_patients_booked: updated.no_of_patients_booked,
                    timestamp: new Date().toISOString()
                };

                // Broadcast real-time update to all connected clients
                broadcastDoctorBookingCount(updatePayload);
                if (linkedPatient) {
                    broadcastDoctorQueueUpdated({
                        doctor_id: updated.id,
                        doctors_name: updated.doctors_name,
                        hospital_id: updated.hospital_id,
                        queue_status: doctor.queue_status || "idle",
                        active_patient_id: doctor.active_patient_id || null,
                        action: "patient_booked",
                        patient: linkedPatient
                    });
                }

                if (typeof ack === "function") {
                    ack({
                        success: true,
                        message: "Doctor Appointed successfully via WebSocket",
                        data: updatePayload
                    });
                }
            } catch (error) {
                console.error("[WebSocket] Error in book_doctor handler:", error.message);
                if (typeof ack === "function") {
                    ack({ success: false, error: error.message });
                }
            }
        });

        // Join hospital-specific room
        socket.on("subscribe_hospital", (hospitalId) => {
            if (hospitalId) {
                const room = `hospital_${hospitalId}`;
                socket.join(room);
                console.log(`[WebSocket] Socket ${socket.id} subscribed to room: ${room}`);
            }
        });

        // Leave hospital-specific room
        socket.on("unsubscribe_hospital", (hospitalId) => {
            if (hospitalId) {
                const room = `hospital_${hospitalId}`;
                socket.leave(room);
                console.log(`[WebSocket] Socket ${socket.id} unsubscribed from room: ${room}`);
            }
        });

        // Join doctor-specific room
        socket.on("subscribe_doctor", (doctorId) => {
            if (doctorId) {
                const room = `doctor_${doctorId}`;
                socket.join(room);
                console.log(`[WebSocket] Socket ${socket.id} subscribed to room: ${room}`);
            }
        });

        // Leave doctor-specific room
        socket.on("unsubscribe_doctor", (doctorId) => {
            if (doctorId) {
                const room = `doctor_${doctorId}`;
                socket.leave(room);
                console.log(`[WebSocket] Socket ${socket.id} unsubscribed from room: ${room}`);
            }
        });

        // Join emergency booking live tracking room (booking:<id>)
        socket.on("join_booking", (bookingId) => {
            if (bookingId) {
                const room = `booking:${bookingId}`;
                socket.join(room);
                console.log(`[WebSocket] Socket ${socket.id} joined room: ${room}`);
            }
        });

        // Leave emergency booking live tracking room
        socket.on("leave_booking", (bookingId) => {
            if (bookingId) {
                const room = `booking:${bookingId}`;
                socket.leave(room);
                console.log(`[WebSocket] Socket ${socket.id} left room: ${room}`);
            }
        });

        // Personal driver room for Rapido-style dispatch offers (driver:<userId>)
        socket.on("join_driver", (driverUserId) => {
            if (driverUserId) {
                const room = `driver:${driverUserId}`;
                socket.join(room);
                console.log(`[WebSocket] Socket ${socket.id} joined room: ${room}`);
            }
        });

        socket.on("leave_driver", (driverUserId) => {
            if (driverUserId) {
                const room = `driver:${driverUserId}`;
                socket.leave(room);
            }
        });

        // Dispatch offer lifecycle room (dispatch:<bookingId>)
        socket.on("join_dispatch", (bookingId) => {
            if (bookingId) {
                socket.join(`dispatch:${bookingId}`);
            }
        });

        socket.on("leave_dispatch", (bookingId) => {
            if (bookingId) {
                socket.leave(`dispatch:${bookingId}`);
            }
        });

        // Admin live online drivers room (drivers:online)
        socket.on("join_drivers_online", (payload) => {
            const role = String(payload?.role || "").toLowerCase();
            if (!payload?.role || role === "admin" || role === "hospital" || role === "hospital_admin") {
                socket.join("drivers:online");
            }
        });

        socket.on("leave_drivers_online", () => {
            socket.leave("drivers:online");
        });

        socket.on("disconnect", (reason) => {
            console.log(`[WebSocket] Client disconnected: ${socket.id} (reason: ${reason})`);
        });
    });

    return io;
}

function getIo() {
    return io;
}

/**
 * Emit ambulance live GPS coordinate update to booking:${bookingId} room.
 */
function emitBookingLocation(bookingId, locationPayload) {
    if (!io) return;
    if (bookingId) {
        io.to(`booking:${bookingId}`).emit("ambulance_location_updated", locationPayload);
    }
    if (locationPayload?.ambulanceId) {
        io.emit("ambulance_telemetry", locationPayload);
    }
}

/**
 * Emit emergency booking status, bed reservation, or IPD conversion updates.
 */
function emitBookingUpdate(bookingId, hospitalId, payload) {
    if (!io) return;
    if (bookingId) {
        io.to(`booking:${bookingId}`).emit("emergency_booking_updated", payload);
    }
    if (hospitalId) {
        io.to(`hospital_${hospitalId}`).emit("hospital_emergency_updated", payload);
    }
    io.emit("emergency_system_updated", payload);
}

function emitToDriver(driverUserId, eventName, payload) {
    if (!io || !driverUserId) return;
    io.to(`driver:${driverUserId}`).emit(eventName, payload);
}

function emitToBooking(bookingId, eventName, payload) {
    if (!io || !bookingId) return;
    io.to(`booking:${bookingId}`).emit(eventName, payload);
}

function emitToDispatch(bookingId, eventName, payload) {
    if (!io || !bookingId) return;
    io.to(`dispatch:${bookingId}`).emit(eventName, payload);
}

function emitToDriversOnline(eventName, payload) {
    if (!io) return;
    io.to("drivers:online").emit(eventName, payload);
}

module.exports = {
    initSocket,
    getIo,
    broadcastDoctorBookingCount,
    broadcastDoctorQueueUpdated,
    broadcastAllDoctorCounts,
    getDoctorBookingCountsFromDB,
    emitBookingLocation,
    emitBookingUpdate,
    emitToDriver,
    emitToBooking,
    emitToDispatch,
    emitToDriversOnline,
};
