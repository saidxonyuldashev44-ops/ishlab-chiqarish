'use strict';
// JSON zaxiradan bazaga yuklaydi: npm run import -- fayl.json [--replace]
// Format: { "mijozlar": { "<id>": {...} }, "ishlab": [ { "id": "...", ... } ], ... }
const fs = require('fs');
const store = require('../server/db');
const file = process.argv[2];
if (!file) { console.error('Foydalanish: npm run import -- fayl.json [--replace]'); process.exit(1); }
const n = store.importAll(JSON.parse(fs.readFileSync(file, 'utf8')), { replace: process.argv.includes('--replace') });
console.log(`${n} ta yozuv yuklandi`);
