const { db } = require('./server/db.js');
console.log('--- DOCUMENTS ---');
console.log(db.prepare('SELECT * FROM documents').all());
