const names=['Easter','Charles','Sam','Jesse','Allan'];
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
async function setup(db){
 await db.batch([
 db.prepare('CREATE TABLE IF NOT EXISTS meeting_members (name TEXT PRIMARY KEY, salt TEXT, pin_hash TEXT)'),
 db.prepare('CREATE TABLE IF NOT EXISTS meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, created_ms INTEGER NOT NULL)'),
 db.prepare('CREATE TABLE IF NOT EXISTS meeting_attendance (meeting_id TEXT NOT NULL, name TEXT NOT NULL, in_ms INTEGER NOT NULL, out_ms INTEGER, PRIMARY KEY(meeting_id,name))'),
 db.prepare('CREATE TABLE IF NOT EXISTS meeting_pin_attempts (name TEXT PRIMARY KEY, attempts INTEGER NOT NULL, window_ms INTEGER NOT NULL)')]);
 await db.batch(names.map(n=>db.prepare('INSERT OR IGNORE INTO meeting_members(name) VALUES(?)').bind(n)));
}
async function hash(pin,salt){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);const b=await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:100000,hash:'SHA-256'},k,256);return Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('')}
export async function attendance(request,env,admin=false){
 const db=env.DB,u=new URL(request.url),now=Date.now();
 try{
 await setup(db);
 const p=request.method==='POST'?await request.json():{};
 if(admin){
 if(request.method==='GET'){
 const [m,a,n]=await Promise.all([db.prepare('SELECT * FROM meetings ORDER BY start_ms DESC').all(),db.prepare('SELECT * FROM meeting_attendance').all(),db.prepare('SELECT name,pin_hash IS NOT NULL AS configured FROM meeting_members').all()]);
 return reply({meetings:m.results,attendance:a.results,members:n.results});
 }
 if(request.method!=='POST')return reply({error:'Method not allowed'},405);
 if(p.action==='pin'&&names.includes(p.name)){
 const salt=crypto.randomUUID();let pin;do{const v=crypto.getRandomValues(new Uint32Array(1))[0];if(v<4294000000)pin=String(v%1000000).padStart(6,'0')}while(!pin);
 await db.prepare('UPDATE meeting_members SET salt=?,pin_hash=? WHERE name=?').bind(salt,await hash(pin,salt),p.name).run();
 return reply({pin});
 }
 if(p.action==='create'){
 const title=String(p.title||'').trim().slice(0,150),start=Number(p.start),end=Number(p.end);
 if(!title||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||end<=now||end-start>86400000)return reply({error:'Enter a valid meeting title and schedule (maximum 24 hours).'},400);
 const id=crypto.randomUUID();await db.prepare('INSERT INTO meetings VALUES(?,?,?,?,?)').bind(id,title,start,end,now).run();return reply({id});
 }
 return reply({error:'Invalid action'},400);
 }
 const id=u.pathname.split('/').pop();if(!/^[a-f0-9-]{36}$/.test(id))return reply({error:'Invalid meeting link'},404);
 const m=await db.prepare('SELECT * FROM meetings WHERE id=?').bind(id).first();if(!m)return reply({error:'Meeting not found'},404);
 if(request.method==='GET')return reply({title:m.title,start:m.start_ms,end:m.end_ms,members:names});
 if(request.method!=='POST')return reply({error:'Method not allowed'},405);
 if(!names.includes(p.name)||!/^\d{6}$/.test(String(p.pin))||!['in','out'].includes(p.action))return reply({error:'Invalid member, PIN or action'},400);
 const attempt=await db.prepare('INSERT INTO meeting_pin_attempts VALUES(?,1,?) ON CONFLICT(name) DO UPDATE SET attempts=CASE WHEN window_ms<? THEN 1 ELSE attempts+1 END,window_ms=CASE WHEN window_ms<? THEN excluded.window_ms ELSE window_ms END RETURNING attempts').bind(p.name,now,now-900000,now-900000).first();
 if(attempt.attempts>5)return reply({error:'Too many attempts. Try again in 15 minutes.'},429);
 const member=await db.prepare('SELECT * FROM meeting_members WHERE name=?').bind(p.name).first();
 if(!member.pin_hash||await hash(String(p.pin),member.salt)!==member.pin_hash)return reply({error:'Incorrect PIN or PIN not configured'},403);
 await db.prepare('DELETE FROM meeting_pin_attempts WHERE name=?').bind(p.name).run();
 if(p.action==='in'){
 if(now<m.start_ms-900000||now>=m.end_ms)return reply({error:'Clock-in is not open'},409);
 const r=await db.prepare('INSERT OR IGNORE INTO meeting_attendance(meeting_id,name,in_ms) VALUES(?,?,?)').bind(id,p.name,now).run();
 if(!r.meta.changes)return reply({error:'Attendance already registered'},409);
 }else{
 const r=await db.prepare('UPDATE meeting_attendance SET out_ms=? WHERE meeting_id=? AND name=? AND out_ms IS NULL').bind(now,id,p.name).run();
 if(!r.meta.changes)return reply({error:'No open clock-in found'},409);
 }
 return reply({message:p.action==='in'?'Clocked in successfully':'Clocked out successfully',timestamp:now});
 }catch(e){console.error('Attendance failure',e);return reply({error:'Attendance temporarily unavailable'},503)}
}
