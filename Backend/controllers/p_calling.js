const { z } = require('zod');
const db = require('../connection');

const hospitalParamsSchema = z.object({
    hospital_id: z.coerce.number().int().positive(),
});

const control = async (req, res) => {
    try {
        const parsed = hospitalParamsSchema.safeParse(req.params);
        if (!parsed.success) {
            return res.status(400).json({
                message: 'Valid hospital_id is required',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const { hospital_id } = parsed.data;
        const hospital = await db('hospitals').where({ id: hospital_id }).first();
        if (!hospital) {
            return res.status(404).json({ message: 'Hospital not found' });
        }
        return res.status(200).json({ hospital });
    } catch (err) {
        return res.status(500).json({ message: err.message });
    }
};

module.exports = { control };