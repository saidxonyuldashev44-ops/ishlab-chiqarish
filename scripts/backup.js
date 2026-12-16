'use strict';
// Bazaning to'liq zaxira nusxasini JSON faylga yozadi: npm run backup [fayl.json]
const fs = require('fs');
const store = require('../server/db');
const out = process.argv[2] || `ishlab-zaxira-${new Date().toISOString().slice(0, 10)}.json`;
fs.writeFileSync(out, JSON.stringify(store.exportAll(), null, 2));
console.log('Zaxira saqlandi:', out);
