const fs = require('node:fs');
const path = require('node:path');
function verifyWindowsEngine(file) {
  const b = fs.readFileSync(file);
  if(b.length<256 || b.toString('ascii',0,2)!=='MZ') throw Error('A real Windows native engine is required; refusing to package another platform binary');
  const p = b.readUInt32LE(0x3c);
  if(p+6>b.length || b.toString('ascii',p,p+4)!=='PE\0\0' || b.readUInt16LE(p+4)!==0x8664) throw Error('Expected a Windows x64 PE engine');
}
module.exports = async () => verifyWindowsEngine(path.join(__dirname,'../bridge-agent/src-tauri/target/release/threadflo-bridge.exe'));
module.exports.verifyWindowsEngine = verifyWindowsEngine;
