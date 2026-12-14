const express=require('express');
const router=express.Router();

const {patientDetails}=require('../controllers/patient');
const { auth } = require('../middlewares/auth');

router.post('/patient_form_fillup',auth,patientDetails);

module.exports=router;