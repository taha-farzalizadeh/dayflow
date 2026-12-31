// Serve only the production build. Keep private keys out of the app and dist.
import { preview } from 'vite';
import { networkInterfaces, tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, unlinkSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const ip = networkInterfaces().en0?.find(a => a.family === 'IPv4' && !a.internal)?.address;
if (!ip) throw Error('Connect your Mac to Wi-Fi first.');
process.umask(0o077);
const folder = join(tmpdir(), 'dayflow-iphone', ip);
mkdirSync(folder, { recursive: true });
const run = (...args) => execFileSync('openssl', args, { cwd: folder });
if (!existsSync(join(folder,'server.pem'))) {
  const root = join(mkdtempSync(join(tmpdir(),'dayflow-')), 'root.key');
  try {
    run('req','-new','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes','-keyout',root,'-out','root.pem','-days','365','-subj','/CN=Dayflow Local Install','-addext','basicConstraints=critical,CA:TRUE,pathlen:0','-addext','keyUsage=critical,keyCertSign,cRLSign');
    run('req','-new','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes','-keyout','server.key','-out','server.csr','-subj','/CN='+ip);
    writeFileSync(join(folder,'extensions'),'subjectAltName=IP:'+ip+'\nextendedKeyUsage=serverAuth\nbasicConstraints=critical,CA:FALSE\n');
    run('x509','-req','-in','server.csr','-CA','root.pem','-CAkey',root,'-CAcreateserial','-days','360','-extfile','extensions','-out','server.pem');
  } finally {
    if (existsSync(root)) unlinkSync(root);
  }
}
const certificate = join(process.cwd(),'Dayflow.cer');
run('x509','-in','root.pem','-outform','DER','-out',certificate);
const server = await preview({preview:{host:ip,port:4173,strictPort:true,https:{
  key:readFileSync(join(folder,'server.key')),cert:readFileSync(join(folder,'server.pem'))
}}});
console.log('AirDrop only this public certificate to your iPhone:', certificate);
server.printUrls();
