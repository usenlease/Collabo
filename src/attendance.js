const names=['Easter','Charles','Sam','Jesse','Allan'];
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
async function setup(db){
 await db.batch([
 db.prepare("CREATE TABLE IF NOT EXISTS meeting_excuses (meeting_id TEXT NOT NULL,user_id TEXT NOT NULL,name TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',created_ms INTEGER NOT NULL,PRIMARY KEY(meeting_id,user_id))"),
 db.prepare("CREATE TABLE IF NOT EXISTS meeting_progress (meeting_id TEXT PRIMARY KEY,revisions INTEGER NOT NULL DEFAULT 0,bugs INTEGER NOT NULL DEFAULT 0,messages INTEGER NOT NULL DEFAULT 0,notes TEXT NOT NULL DEFAULT '')"),
 db.prepare('CREATE TABLE IF NOT EXISTS meeting_presence (meeting_id TEXT NOT NULL,name TEXT NOT NULL,user_id TEXT NOT NULL,last_ms INTEGER NOT NULL,active INTEGER NOT NULL,total_ms INTEGER NOT NULL,PRIMARY KEY(meeting_id,name))'),
 db.prepare('CREATE TABLE IF NOT EXISTS meeting_video (meeting_id TEXT PRIMARY KEY, room_id TEXT NOT NULL)'),
 db.prepare('CREATE TABLE IF NOT EXISTS meeting_invites (meeting_id TEXT NOT NULL, name TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(meeting_id,name))'),
 db.prepare('CREATE TABLE IF NOT EXISTS meeting_accounts (name TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE)'),
 db.prepare('CREATE TABLE IF NOT EXISTS meeting_members (name TEXT PRIMARY KEY, salt TEXT, pin_hash TEXT)'),
 db.prepare('CREATE TABLE IF NOT EXISTS meetings (id TEXT PRIMARY KEY, title TEXT NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, created_ms INTEGER NOT NULL)'),
 db.prepare('CREATE TABLE IF NOT EXISTS meeting_attendance (meeting_id TEXT NOT NULL, name TEXT NOT NULL, in_ms INTEGER NOT NULL, out_ms INTEGER, PRIMARY KEY(meeting_id,name))'),
 db.prepare('CREATE TABLE IF NOT EXISTS meeting_pin_attempts (name TEXT PRIMARY KEY, attempts INTEGER NOT NULL, window_ms INTEGER NOT NULL)')]);
 await db.batch(names.map(n=>db.prepare('INSERT OR IGNORE INTO meeting_members(name) VALUES(?)').bind(n)));
}
async function hash(pin,salt){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);const b=await crypto.subtle.deriveBits({name:'PBKDF2',salt:new TextEncoder().encode(salt),iterations:100000,hash:'SHA-256'},k,256);return Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('')}
export async function attendance(request,env,admin=false,user=null){
 const db=env.DB,u=new URL(request.url),now=Date.now();
 try{
 await setup(db);
 const p=request.method==='POST'?await request.json():{};
 if(admin){
 if(request.method==='GET'){
 const [m,a,n]=await Promise.all([db.prepare('SELECT * FROM meetings ORDER BY start_ms DESC').all(),db.prepare('SELECT * FROM meeting_attendance').all(),db.prepare('SELECT m.name,m.pin_hash IS NOT NULL AS configured,a.user_id FROM meeting_members m LEFT JOIN meeting_accounts a ON a.name=m.name').all()]);
 const invites=await db.prepare('SELECT meeting_id,name,user_id FROM meeting_invites').all();const presence=await db.prepare('SELECT meeting_id,name,total_ms,last_ms,active FROM meeting_presence').all();const excuses=await db.prepare('SELECT * FROM meeting_excuses').all();const progress=await db.prepare('SELECT * FROM meeting_progress').all();return reply({meetings:m.results,attendance:a.results,members:n.results,invites:invites.results,presence:presence.results,excuses:excuses.results,progress:progress.results});
 }
 if(request.method!=='POST')return reply({error:'Method not allowed'},405);
 if(p.action==='link'||p.action==='add'){
 p.name=String(p.name||'').trim().slice(0,100);if(!p.name)return reply({error:'Name required'},400);
 const existing=await db.prepare('SELECT name FROM meeting_members WHERE name=?').bind(p.name).first();if(p.action==='add'&&existing)return reply({error:'Name already exists; use link email'},409);if(p.action==='link'&&!existing)return reply({error:'Member not found'},404);
 let uid='';
 const email=String(p.email||'').trim().toLowerCase();
 if(p.action==='add'&&!email)return reply({error:'Registered email required'},400);
 if(email){
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return reply({error:'Enter a valid email address'},400);
 if(!env.CLERK_SECRET_KEY)return reply({error:'Account verification unavailable'},503);
 const q=new URL('https://api.clerk.com/v1/users');q.searchParams.append('email_address',email);
 const response=await fetch(q,{headers:{Authorization:'Bearer '+env.CLERK_SECRET_KEY}});
 if(!response.ok)return reply({error:'Account verification unavailable'},503);
 const users=await response.json();
 const matches=users.filter(u=>u.email_addresses?.some(e=>e.email_address.toLowerCase()===email&&e.verification?.status==='verified'));
 if(matches.length!==1)return reply({error:'Exactly one registered account with this verified email is required'},400);
 uid=matches[0].id;
 }
 if(uid&&!/^user_[A-Za-z0-9]+$/.test(uid))return reply({error:'Enter a valid Clerk user ID'},400);
 if(uid){const other=await db.prepare('SELECT name FROM meeting_accounts WHERE user_id=? AND name<>?').bind(uid,p.name).first();if(other)return reply({error:'Account already assigned'},409);}
 await db.batch([db.prepare('INSERT OR IGNORE INTO meeting_members(name) VALUES(?)').bind(p.name),db.prepare('DELETE FROM meeting_accounts WHERE name=?').bind(p.name),...(uid?[db.prepare('INSERT INTO meeting_accounts VALUES(?,?)').bind(p.name,uid)]:[])]);
 return reply({saved:true});
 }
 if(p.action==='pin'&&(await db.prepare('SELECT name FROM meeting_members WHERE name=?').bind(p.name).first())){
 const salt=crypto.randomUUID();let pin;do{const v=crypto.getRandomValues(new Uint32Array(1))[0];if(v<4294000000)pin=String(v%1000000).padStart(6,'0')}while(!pin);
 await db.prepare('UPDATE meeting_members SET salt=?,pin_hash=? WHERE name=?').bind(salt,await hash(pin,salt),p.name).run();
 return reply({pin});
 }
 if(p.action==='excuseDecision'){
 if(!['approved','declined'].includes(p.status))return reply({error:'Invalid decision'},400);
 const result=await db.prepare("UPDATE meeting_excuses SET status=? WHERE meeting_id=? AND user_id=? AND status='pending'").bind(p.status,p.id,p.user_id).run();return result.meta.changes?reply({saved:true}):reply({error:'Pending request not found'},404);
 }
 if(p.action==='progress'){
 const counts=[p.revisions,p.bugs,p.messages];if(counts.some(v=>!Number.isSafeInteger(v)||v<0||v>1000000))return reply({error:'Invalid counts'},400);
 if(!await db.prepare('SELECT id FROM meetings WHERE id=?').bind(p.id).first())return reply({error:'Meeting not found'},404);
 await db.prepare('INSERT INTO meeting_progress VALUES(?,?,?,?,?) ON CONFLICT(meeting_id) DO UPDATE SET revisions=excluded.revisions,bugs=excluded.bugs,messages=excluded.messages,notes=excluded.notes').bind(p.id,...counts,String(p.notes||'').slice(0,2000)).run();return reply({saved:true});
 }
 if(p.action==='invite'){
 const id=typeof p.id==='string'?p.id:'',name=typeof p.name==='string'?p.name.trim():'',uid=typeof p.user_id==='string'?p.user_id:'';
 if(!/^[a-f0-9-]{36}$/.test(id)||!name||name.length>100||!uid)return reply({error:'Select a meeting and a linked participant'},400);
 // Add only the selected account to this meeting; do not modify attendance or other invitations.
 const result=await db.prepare('INSERT INTO meeting_invites(meeting_id,name,user_id) SELECT m.id,a.name,a.user_id FROM meetings m JOIN meeting_accounts a ON a.name=? AND a.user_id=? JOIN meeting_members n ON n.name=a.name WHERE m.id=? AND m.end_ms>? AND NOT EXISTS (SELECT 1 FROM meeting_invites i WHERE i.meeting_id=m.id AND (i.name=a.name OR i.user_id=a.user_id))').bind(name,uid,id,Date.now()).run();
 if(result.meta.changes)return reply({saved:true});
 const meeting=await db.prepare('SELECT end_ms FROM meetings WHERE id=?').bind(id).first();
 if(!meeting)return reply({error:'Meeting not found'},404);
 if(meeting.end_ms<=Date.now())return reply({error:'This meeting has already ended'},409);
 if(!await db.prepare('SELECT name FROM meeting_accounts WHERE name=? AND user_id=?').bind(name,uid).first())return reply({error:'The selected account is no longer linked. Refresh and select again.'},409);
 return reply({error:'This participant is already invited'},409);
 }
 if(p.action==='rename'){
 const title=typeof p.title==='string'?p.title.trim():'';
 if(!title||title.length>150||typeof p.id!=='string')return reply({error:'Enter a meeting title of 1–150 characters'},400);
 const result=await db.prepare('UPDATE meetings SET title=? WHERE id=?').bind(title,p.id).run();
 if(!result.meta.changes)return reply({error:'Meeting not found'},404);
 return reply({saved:true});
 }
 if(p.action==='create'){
 const title=String(p.title||'').trim().slice(0,150),start=Number(p.start),end=Number(p.end);
 if(!title||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start||end<=now||end-start>86400000)return reply({error:'Enter a valid meeting title and schedule (maximum 24 hours).'},400);
 const selected=Array.isArray(p.participants)?[...new Set(p.participants)]:[];
 if(!selected.length||selected.length>100)return reply({error:'Select 1–100 linked participants'},400);
 const linked=(await db.prepare('SELECT name,user_id FROM meeting_accounts').all()).results;
 const invited=selected.map(n=>linked.find(a=>a.name===n));if(invited.some(a=>!a))return reply({error:'All participants must have linked accounts'},400);
 const id=crypto.randomUUID();await db.batch([db.prepare('INSERT INTO meetings VALUES(?,?,?,?,?)').bind(id,title,start,end,now),...invited.map(a=>db.prepare('INSERT INTO meeting_invites VALUES(?,?,?)').bind(id,a.name,a.user_id))]);return reply({id});
 }
 return reply({error:'Invalid action'},400);
 }
 if(!user)return reply({error:'Sign in required'},401);
 const account=await db.prepare('SELECT name FROM meeting_accounts WHERE user_id=?').bind(user).first();
 if(!account)return reply({error:'Access denied'},403);
 if(u.pathname==='/api/attendance/me'){
 if(request.method==='GET'){const m=await db.prepare('SELECT m.id,m.title,m.start_ms,m.end_ms FROM meetings m JOIN meeting_invites i ON i.meeting_id=m.id WHERE i.name=? AND i.user_id=? ORDER BY m.start_ms DESC').bind(account.name,user).all();const a=await db.prepare('SELECT a.* FROM meeting_attendance a JOIN meeting_invites i ON i.meeting_id=a.meeting_id AND i.name=a.name WHERE a.name=? AND i.user_id=?').bind(account.name,user).all();const presence=await db.prepare('SELECT meeting_id,total_ms,last_ms,active FROM meeting_presence WHERE name=? AND user_id=?').bind(account.name,user).all();const excuses=await db.prepare('SELECT meeting_id,reason,status FROM meeting_excuses WHERE user_id=?').bind(user).all();const progress=await db.prepare('SELECT p.* FROM meeting_progress p JOIN meeting_invites i ON i.meeting_id=p.meeting_id WHERE i.user_id=?').bind(user).all();const comparison=await db.prepare('SELECT i.user_id,COUNT(*) AS invited,AVG(MIN(100.0,100.0*COALESCE(p.total_ms,0)/(m.end_ms-m.start_ms))) AS pct FROM meeting_invites i JOIN meetings m ON m.id=i.meeting_id LEFT JOIN meeting_presence p ON p.meeting_id=i.meeting_id AND p.user_id=i.user_id WHERE m.end_ms<=? GROUP BY i.user_id').bind(now).all();const peers=comparison.results.filter(x=>x.user_id!==user);return reply({name:account.name,meetings:m.results,attendance:a.results,presence:presence.results,excuses:excuses.results,progress:progress.results,comparison:{count:peers.length,average:peers.length>=2?peers.reduce((a,b)=>a+b.pct,0)/peers.length:null}});}
 if(request.method==='POST'&&p.action==='pin'){const salt=crypto.randomUUID();let pin;do{const v=crypto.getRandomValues(new Uint32Array(1))[0];if(v<4294000000)pin=String(v%1000000).padStart(6,'0')}while(!pin);await db.prepare('UPDATE meeting_members SET salt=?,pin_hash=? WHERE name=?').bind(salt,await hash(pin,salt),account.name).run();return reply({pin});}
 return reply({error:'Invalid action'},400);
 }
 p.name=account.name;
 const id=u.pathname.split('/').pop();if(!/^[a-f0-9-]{36}$/.test(id))return reply({error:'Invalid meeting link'},404);
 const m=await db.prepare('SELECT * FROM meetings WHERE id=?').bind(id).first();if(!m)return reply({error:'Meeting not found'},404);
 if(!await db.prepare('SELECT name FROM meeting_invites WHERE meeting_id=? AND name=? AND user_id=?').bind(id,account.name,user).first())return reply({error:'Meeting not available to this account'},403);
 if(request.method==='GET')return reply({title:m.title,start:m.start_ms,end:m.end_ms,name:account.name,serverNow:Date.now()});
 if(request.method!=='POST')return reply({error:'Method not allowed'},405);
 if(p.action==='excuse'){
 const reason=typeof p.reason==='string'?p.reason.trim():'';
 if(!reason||reason.length>1000||now>=m.end_ms)return reply({error:'Enter a reason for an upcoming or ongoing meeting'},400);
 const result=await db.prepare("INSERT INTO meeting_excuses VALUES(?,?,?,?,'pending',?) ON CONFLICT(meeting_id,user_id) DO NOTHING").bind(id,user,account.name,reason,now).run();return result.meta.changes?reply({saved:true}):reply({error:'An excuse has already been submitted for this meeting'},409);
 }
 if(['connected','heartbeat','disconnected'].includes(p.action)){
 const t=Math.min(now,m.end_ms),active=p.action!=='disconnected'&&now<m.end_ms?1:0;
 if(now<m.start_ms)return reply({error:'Attendance starts at the scheduled meeting time'},409);
 if(p.action!=='disconnected'&&now>=m.end_ms)return reply({error:'Meeting ended'},409);
 const prev=await db.prepare('SELECT * FROM meeting_presence WHERE meeting_id=? AND name=? AND user_id=?').bind(id,account.name,user).first();
 if(!prev&&p.action!=='connected')return reply({error:'Join meeting first'},409);
 const row=await db.prepare('INSERT INTO meeting_presence VALUES(?,?,?,?,?,0) ON CONFLICT(meeting_id,name) DO UPDATE SET total_ms=meeting_presence.total_ms+CASE WHEN meeting_presence.active=1 AND excluded.last_ms-meeting_presence.last_ms<=30000 THEN MAX(0,excluded.last_ms-MAX(meeting_presence.last_ms,?)) ELSE 0 END,last_ms=MAX(meeting_presence.last_ms,excluded.last_ms),active=excluded.active WHERE meeting_presence.user_id=excluded.user_id RETURNING total_ms,active').bind(id,account.name,user,t,active,m.start_ms).first();
 if(!row)return reply({error:'Attendance account mismatch'},403);
 await db.prepare('INSERT INTO meeting_attendance(meeting_id,name,in_ms,out_ms) VALUES(?,?,?,?) ON CONFLICT(meeting_id,name) DO UPDATE SET out_ms=excluded.out_ms').bind(id,account.name,t,active?null:t).run();
 return reply({seconds:Math.floor(row.total_ms/1000),score:Math.min(100,100*row.total_ms/(m.end_ms-m.start_ms)),active:!!row.active});
 }
 if(p.action==='video'){
 if(now<m.start_ms||now>=m.end_ms)return reply({error:'Meeting is not open outside its scheduled time'},409);
 if(!env.RTK_ACCOUNT_ID||!env.RTK_APP_ID||!env.RTK_API_TOKEN||!env.RTK_MEMBER_PRESET)return reply({error:'Video service needs administrator configuration'},503);
 const base='https://api.cloudflare.com/client/v4/accounts/'+encodeURIComponent(env.RTK_ACCOUNT_ID)+'/realtime/kit/'+encodeURIComponent(env.RTK_APP_ID);
 const api=async(path,body)=>{const res=await fetch(base+path,{method:'POST',headers:{Authorization:'Bearer '+env.RTK_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(body)});const d=await res.json();if(!res.ok||!d.data){console.error('RealtimeKit API failure',res.status,d.error?.code||d.errors?.[0]?.code||'unknown');throw Error('RealtimeKit request failed');}return d.data};
 let room=await db.prepare('SELECT room_id FROM meeting_video WHERE meeting_id=?').bind(id).first();
 if(!room){const created=await api('/meetings',{title:m.title});await db.prepare('INSERT OR IGNORE INTO meeting_video VALUES(?,?)').bind(id,created.id).run();room=await db.prepare('SELECT room_id FROM meeting_video WHERE meeting_id=?').bind(id).first();}
 const participant=await api('/meetings/'+encodeURIComponent(room.room_id)+'/participants',{name:account.name,preset_name:env.RTK_MEMBER_PRESET,custom_participant_id:user,token:{expires_on:new Date(m.end_ms).toISOString()}});
 if(!participant.token)throw Error('Missing participant token');
 return reply({token:participant.token,end:m.end_ms,title:m.title});
 }
 if(['in','out'].includes(p.action))return reply({error:'Attendance is recorded through the video meeting'},409);
 if(!['in','out'].includes(p.action))return reply({error:'Invalid member, PIN or action'},400);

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
