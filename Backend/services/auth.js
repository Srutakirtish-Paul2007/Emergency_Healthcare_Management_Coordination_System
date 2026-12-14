const jwt=require('jsonwebtoken');

function generatetoken(client)
{
    return jwt.sign({
        id:client.id,
        _user:client.name,
        email:client.email,
        role:client.role,
    },process.env.JWT_SECRET);
}

function checktoken(token)
{
    if(!token)
    {
        return null;
    }
    else
    {
        console.log("Token Matched");
        return jwt.verify(token,process.env.JWT_SECRET);
    }
}

module.exports={generatetoken,checktoken}