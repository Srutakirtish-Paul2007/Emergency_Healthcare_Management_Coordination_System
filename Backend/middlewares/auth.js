const jwt = require('jsonwebtoken');

const auth = (req, res, next) => {
    const header = req.headers.authorization;
    console.log("HEADER =", header);
    if (!header || !header.startsWith('Bearer')) {
        return res.status(401).json({ message: 'Login required' });
    }
    try {
        req.user = jwt.verify(header.split(' ')[1], process.env.JWT_SECRET);
        next();
    } catch (err) {
        return res.status(401).json({ message: 'Invalid or expired token' });
    }
};



const restriction= function(roles=[])
{
    return function(req,res,next)
    {
        if(!req.user)
        {
            return res.redirect('/login')
        }

        if(!roles.includes(req.user.role))
        {
            return res.end("Unauthorized");
        }

        return next();
    }
}


const ROLE_ALIASES = {
    user: ['user', 'patient'],
    patient: ['patient', 'user'],
    hospital: ['hospital', 'hospital_admin', 'ipd_desk'],
    hospital_admin: ['hospital_admin', 'hospital', 'ipd_desk'],
    ipd_desk: ['ipd_desk', 'hospital', 'hospital_admin'],
    driver: ['driver', 'ambulance_driver'],
    ambulance_driver: ['ambulance_driver', 'driver'],
    doctor: ['doctor'],
    admin: ['admin'],
};

/**
 * Additive RBAC middleware supporting both existing OPD roles and IPD/Emergency role aliases.
 */
const requireRoles = (...allowedRoles) => {
    const normalizedAllowed = new Set(
        allowedRoles.flatMap((role) => {
            const key = String(role || '').toLowerCase();
            return ROLE_ALIASES[key] || [key];
        })
    );

    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ message: 'Login required' });
        }
        const userRole = String(req.user.role || '').toLowerCase();
        if (!normalizedAllowed.has(userRole)) {
            return res.status(403).json({ message: 'Insufficient role permissions for this operation' });
        }
        return next();
    };
};

module.exports = { auth, restriction, requireRoles };
