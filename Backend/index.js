const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '.env') });

const express = require('express');
const db = require('./connection');
const app = express();

const http = require('http');
const server = http.createServer(app);

// Render's load balancer requires keepAliveTimeout/headersTimeout > 60s to avoid 502 Bad Gateway
server.keepAliveTimeout = 120000;
server.headersTimeout = 120000;

const distPath = path.join(__dirname, "../Frontend/dist");
const indexHtmlPath = path.join(distPath, 'index.html');

const { initSocket, getIo } = require('./socket');
const io = initSocket(server);


const patientfill=require('./routes/pfillup');
const signup=require('./routes/signup');
const dash=require('./routes/dashboard');
const routing=require('./routes/routing');
const ambGpsRoutes=require('./routes/amb_gps.routes');
const emeBookRoutes=require('./routes/eme_book.routes');
const drvDispatchRoutes=require('./routes/drv_dispatch.routes');
const bloodBankRoutes=require('./routes/blood_bank.routes');
const { ensureBloodBankSchema } = require('./services/blood_bank.service');
const { startDispatchScheduler } = require('./jobs/dispatchScheduler');

//Middleware
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});
app.use(express.json({ limit: '8mb' }));
app.use(express.urlencoded({ extended: true, limit: '8mb' }));

// Attach socket.io to request
app.use((req, res, next) => {
    req.io = io;
    next();
});

// Health check endpoint for Render / load balancers
app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok' });
});

// Serve React static files
app.use(express.static(distPath));

//ROUTES
app.use('/api',signup);
app.use('/api',patientfill);
app.use('/api',dash);
app.use('/api',routing);
app.use('/api/amb_gps',ambGpsRoutes);
app.use('/api/eme_book',emeBookRoutes);
app.use('/api/drv_dispatch',drvDispatchRoutes);
app.use('/api/blood-banks',bloodBankRoutes);

app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
        return res.status(404).json({ message: 'API route not found' });
    }
    if (!fs.existsSync(indexHtmlPath)) {
        return res.status(503).json({
            message: 'Frontend build not found. Run the frontend build before starting the server.',
        });
    }
    return res.sendFile(indexHtmlPath);
});

app.use((err, req, res, next) => {
    console.error('[EXPRESS] Unhandled route error:', err);
    if (res.headersSent) {
        return next(err);
    }
    return res.status(err.statusCode || 500).json({ message: err.message || 'Internal Server Error' });
});

//DATABASE
db.raw("SELECT NOW()")
.then((result)=>
{
    console.log("PostgreSQL is Connected");
    //console.log(result.rows[0]);
})
.catch((err)=>
{
    console.log("Database Error:",err);
});

process.on('unhandledRejection', (reason) => {
    console.error('[PROCESS] Unhandled promise rejection:', reason);
});

const PORT = Number(process.env.PORT) || 8002;

if (require.main === module) {
  ensureBloodBankSchema().catch((err) => console.error('[BLOOD_BANK] Schema init error:', err.message));
  startDispatchScheduler(10000);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`listening on 0.0.0.0:${PORT}`);
  });
}

module.exports = { app, server };
