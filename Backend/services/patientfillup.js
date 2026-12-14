const db = require('../connection');

const thisonecreated = async (data) => {
    const [patientparty] = await db('patients').insert(data).returning('*');
    return patientparty;
};

module.exports = { thisonecreated };