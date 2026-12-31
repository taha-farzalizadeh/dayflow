import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const path = 'dist/sw.js';
const worker = readFileSync(path, 'utf8');
const build = createHash('sha256').update(worker).update(readFileSync('dist/index.html')).digest('hex').slice(0,16);
writeFileSync(path, worker.replace('dayflow-v20', 'dayflow-v20-' + build));
