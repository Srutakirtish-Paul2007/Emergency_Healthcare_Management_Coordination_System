const { z } = require('zod');
const { insertdata, logindata } = require('../services/usersignup');
const bcrypt = require('bcrypt');
const { generatetoken } = require('../services/auth');

const signupSchema = z.object({
    name: z.string().trim().min(1, 'Name is required').max(100),
    email: z.string().trim().email('Valid email is required').max(150),
    password: z.string().min(1, 'Password is required'),
    phone_number: z.string().trim().min(5, 'Valid phone number is required').max(20),
    role: z
        .enum(['user', 'patient', 'doctor', 'driver', 'admin', 'hospital', 'hospital_admin', 'ipd_desk'])
        .optional()
        .default('user'),
});

const loginSchema = z.object({
    email: z.string().trim().email('Valid email is required'),
    password: z.string().min(1, 'Password is required'),
});

async function signup(req, res) {
    try {
        const parsed = signupSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                message: 'Name, email, phone number, and password are required',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const req1 = parsed.data;
        const hash = await bcrypt.hash(req1.password, 10);
        const userdata = {
            name: req1.name,
            role: req1.role,
            email: req1.email,
            phone_number: req1.phone_number,
            password_hash: hash,
        };
        const usertoken = await insertdata(userdata);
        const token = generatetoken(usertoken);
        res.status(201).json({ message: `Signed Up Succesfully with token ${token}` });
    } catch (err) {
        console.error('Signup error:', err);
        if (err.code === '23505') {
            return res.status(409).json({ message: 'A user with this email or phone number already exists' });
        }
        res.status(500).json({ message: 'Internal Server Error' });
    }
}

async function login(req, res) {
    try {
        const parsed = loginSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                message: 'Email and password are required',
                errors: parsed.error.flatten().fieldErrors,
            });
        }
        const sea = parsed.data;
        const usercheck = await logindata({ email: sea.email });
        if (!usercheck) {
            return res.status(404).json({ message: 'User not found or invalid credentials' });
        }
        const p_check = await bcrypt.compare(sea.password, usercheck.password_hash);
        if (!p_check) {
            return res.status(401).json({ message: 'Invalid email or password' });
        }
        const tokenno = generatetoken(usercheck);
        res.status(200).json({ message: `User Login Successful with token no ${tokenno}` });
    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ message: 'Internal Server Error' });
    }
}

module.exports = { signup, login };