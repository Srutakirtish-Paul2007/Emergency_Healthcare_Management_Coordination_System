const jwt = require("jsonwebtoken");
const db = require("../connection");

const dash = async (req, res) => {
    try {
        const userId = req.user.id;
        const user = await db('users').where({ id: userId }).first();
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }
        const token = jwt.sign(
            {
                id: userId,
                role: user.role
            },
            process.env.JWT_SECRET,
            { expiresIn: "1d" }
        );
        res.status(200).json({
            message: `Log In Successful`,
            token,
            user: {
                id: userId,
                name: user.name,
                role: user.role
            }
        });
    } catch (err) {
        console.error("Dashboard error:", err);
        res.status(500).json({ message: err.message || 'Internal Server Error' });
    }
};

module.exports = { dash };