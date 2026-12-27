import { openDb } from './db.js';
import { runPurge } from './purge.js';

const days = Number(process.env.RETENTION_DAYS ?? 30);
const db = openDb(process.env.DB_PATH ?? './data/replay.db');
console.log(`removed ${runPurge(db, Date.now(), days)} sessions older than ${days} days`);
db.close();
