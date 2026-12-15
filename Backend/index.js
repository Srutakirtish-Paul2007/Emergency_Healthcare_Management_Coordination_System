const path = require('path');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '.env') });

const express=require('express');
const db=require('./connection');
const app=express();

const http = require('http');
const server = http.createServer(app);

const distPath = path.join(__dirname, "../Frontend/dist");

const { initSocket, getIo } = require('./socket');
const io = initSocket(server);


const patientfill=require('./routes/pfillup');
const signup=require('./routes/signup');
const dash=require('./routes/dashboard');
const routing=require('./routes/routing');
const ambGpsRoutes=require('./routes/amb_gps.routes');
const emeBookRoutes=require('./routes/eme_book.routes');
const drvDispatchRoutes=require('./routes/drv_dispatch.routes');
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
app.use(express.json());
app.use(express.urlencoded({extended:true}));

// Attach socket.io to request
app.use((req, res, next) => {
    req.io = io;
    next();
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
app.get('*', (req, res) => {
    console.log(path.join(distPath, 'index.html'));
    res.sendFile(path.join(distPath, 'index.html'));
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


if (require.main === module) {
  startDispatchScheduler(10000);
  server.listen(process.env.PORT, () => {
    console.log(`listening on *:${process.env.PORT}`);
  });
}

module.exports = { app, server };
