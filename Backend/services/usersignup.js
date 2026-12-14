const db=require('../connection');

//Signup
const insertdata=async(data)=>
{
    const [user]=await db('users').insert(data).returning(['id','name','email','phone_number','role','is_active','created_at','updated_at']);
    return user;
}

//Login
const logindata=async(data)=>
{
    const login=await db('users').select().where({email:data.email}).first();
    return login;
}

module.exports={insertdata,logindata};