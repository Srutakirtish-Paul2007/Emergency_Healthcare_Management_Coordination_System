const express=require('express');
const router=express.Router();

const {dash}=require('../controllers/dashboard');
const {auth}=require('../middlewares/auth');

router.get('/dashboard',auth,dash);

module.exports=router;
