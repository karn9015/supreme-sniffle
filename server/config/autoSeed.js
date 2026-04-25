// config/autoSeed.js — Shiporax v9 (PostgreSQL)
const bcrypt = require('bcryptjs');
module.exports = async function autoSeed() {
  const { User, Courier, Settings } = require('../models/pg/index');
  const adminEmail = process.env.ADMIN_EMAIL || 'admin@shiporax.com';
  const existing = await User.findOne({ where: { email: adminEmail } });
  if (!existing) {
    const password = process.env.ADMIN_PASSWORD || 'Admin@123';
    const hashed = await bcrypt.hash(password, 12);
    await User.create({ name:'Admin', email:adminEmail, password:hashed, role:'admin', isActive:true, walletBalance:0 });
    console.log(`✅ Admin seeded: ${adminEmail} / ${password}`);
  }
  const defaultCouriers = [
    {name:'Delhivery',code:'DELHIVERY',supportsCOD:true},
    {name:'Bluedart',code:'BLUEDART',supportsCOD:true},
    {name:'DTDC',code:'DTDC',supportsCOD:true},
    {name:'Ecom Express',code:'ECOM',supportsCOD:true},
    {name:'XpressBees',code:'XPRESSBEES',supportsCOD:true},
    {name:'Ekart',code:'EKART',supportsCOD:false}
  ];
  for (const c of defaultCouriers) {
    await Courier.findOrCreate({ where: { code: c.code }, defaults: c });
  }
  console.log('✅ Default couriers seeded');
  await Settings.findOrCreate({ where:{key:'panel_name'}, defaults:{key:'panel_name',value:'Shiporax',category:'general',label:'Panel Name'} });
};
