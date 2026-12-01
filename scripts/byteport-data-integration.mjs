import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { prepareIntegration, applyIntegration, ingestActivityObservations, activityIntegrationStatus } from '../src/byteportDataIntegration.js';
const [mode, ...args] = process.argv.slice(2);
const arg = k => args[args.indexOf(k) + 1];
const required = k => { if (!args.includes(k) || !arg(k)) throw new Error(`Required ${k}`); return arg(k); };
if (mode === 'prepare') {
  const sourcePath = required('--source'); const enginePath = required('--engine');
  const source = new DatabaseSync(sourcePath,{readOnly:true}); const engine = new DatabaseSync(enginePath,{readOnly:true});
  const owners = args.includes('--owners') ? JSON.parse(fs.readFileSync(arg('--owners'),'utf8')) : {};
  const packet = prepareIntegration(source,engine,JSON.parse(fs.readFileSync(required('--drafts'),'utf8')),owners);
  packet.source_path = sourcePath; packet.engine_path = enginePath;
  fs.writeFileSync(required('--output'),JSON.stringify(packet,null,2)); source.close(); engine.close();
  console.log(JSON.stringify({prepared:packet.records.filter(r=>r.status==='PREPARED').length,total:packet.records.length}));
} else if (mode === 'apply') {
  if (!args.includes('--approved')) throw new Error('Apply requires --approved after bounded approval');
  const packet = JSON.parse(fs.readFileSync(required('--packet'),'utf8'));
  const engine = new DatabaseSync(required('--engine')); engine.exec('PRAGMA busy_timeout=5000'); engine.exec('PRAGMA foreign_keys=ON');
  applyIntegration(engine,packet,{approved:true}); engine.close(); console.log('Local import applied; no external writes');
} else if (mode === 'ingest-activities') {
  if (!args.includes('--approved')) throw new Error('Ingestion requires exact batch approval');
  const batch=JSON.parse(fs.readFileSync(required('--approved-batch'),'utf8'));
  if(batch.batch_sha256!==required('--batch-sha256'))throw new Error('Approved batch differs');
  const observations=JSON.parse(fs.readFileSync(required('--observations'),'utf8'));
  const engine=new DatabaseSync(required('--engine'));engine.exec('PRAGMA busy_timeout=5000');engine.exec('PRAGMA foreign_keys=ON');
  try {console.log(JSON.stringify(ingestActivityObservations(engine,batch,observations,{approved:true})));}finally{engine.close();}
} else if (mode === 'status') {
  const engine=new DatabaseSync(required('--engine'),{readOnly:true});
  try{console.log(JSON.stringify(activityIntegrationStatus(engine,required('--batch-sha256')),null,2));}finally{engine.close();}
} else throw new Error('Usage: prepare --source PATH --engine PATH --drafts PATH --owners PATH --output PATH | apply --packet PATH --engine PATH --approved');
