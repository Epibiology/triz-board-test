const PROJECT = "triz-board";
const API_KEY = "AIzaSyCdUN8ZYTgBy7T4VZMeItRhaV-Ql64euL8";
const APP_ORIGIN = "https://epibiology.github.io";
const APP_URL = "https://epibiology.github.io/triz-board-test/";
const OWNER_UID = "5mpEao6Xf1d0LlKZ3ZEYQQF43iD3";
const MEMBER_LIMIT = 12;
const OAUTH = "https://oauth2.googleapis.com/token";
const DB = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const FCM = `https://fcm.googleapis.com/v1/projects/${PROJECT}/messages:send`;
const ALLOWED_TYPES = new Set(["chat", "calendar", "task", "survey"]);

function response(data, status = 200, origin = APP_ORIGIN) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Vary": "Origin"
    }
  });
}
function b64(data) {
  const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(data);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function accessToken(env) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) throw new Error("Missing Worker secret: FIREBASE_SERVICE_ACCOUNT");
  const a = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = [
    b64(JSON.stringify({alg:"RS256",typ:"JWT"})),
    b64(JSON.stringify({
      iss:a.client_email,
      scope:"https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging",
      aud:OAUTH, iat:now, exp:now+3600
    }))
  ].join(".");
  const pem = a.private_key.replace(/-----[^-]+-----/g,"").replace(/\s/g,"");
  const raw = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8",raw,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,new TextEncoder().encode(unsigned));
  const r = await fetch(OAUTH,{
    method:"POST",
    headers:{"Content-Type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({
      grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion:unsigned+"."+b64(new Uint8Array(sig))
    })
  });
  const result = await r.json();
  if (!r.ok) throw new Error("Google OAuth: "+JSON.stringify(result));
  return result.access_token;
}
async function getDoc(path, token) {
  const r = await fetch(DB+"/"+path,{headers:{Authorization:"Bearer "+token}});
  if (r.status===404) return null;
  const data=await r.json();
  if(!r.ok) throw new Error("Firestore read "+path+": "+JSON.stringify(data));
  return data;
}
async function listDocs(name,token) {
  const out=[]; let page="";
  do {
    const u=new URL(DB+"/"+name); u.searchParams.set("pageSize","1000");
    if(page)u.searchParams.set("pageToken",page);
    const r=await fetch(u,{headers:{Authorization:"Bearer "+token}});
    const d=await r.json();
    if(!r.ok)throw new Error("Firestore list "+name+": "+JSON.stringify(d));
    out.push(...(d.documents||[])); page=d.nextPageToken||"";
  } while(page);
  return out;
}
function str(doc,key){return doc?.fields?.[key]?.stringValue||"";}
async function verifyUser(idToken) {
  const r=await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key="+API_KEY,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({idToken})
  });
  const d=await r.json(), u=d.users?.[0];
  if(!r.ok||!u?.localId||u.disabled)throw new Error("Firebase authentication failed");
  return u;
}
async function sendPush(device,title,body,data,token) {
  const r=await fetch(FCM,{
    method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
    body:JSON.stringify({message:{
      token:device,
      data:Object.fromEntries(Object.entries({...data,title,body}).map(([k,v])=>[k,String(v??"")])),
      webpush:{
        headers:{Urgency:"high",TTL:"86400"}
      }
    }})
  });
  const result=await r.json().catch(()=>({}));
  return r.ok?{ok:true}:{ok:false,status:r.status,error:result.error?.message||JSON.stringify(result)};
}
async function handle(request,env,origin) {
  const auth=request.headers.get("Authorization")||"";
  const idToken=auth.startsWith("Bearer ")?auth.slice(7):"";
  if(!idToken)return response({error:"Unauthorized"},401,origin);
  let body; try{body=await request.json();}catch{return response({error:"Invalid JSON"},400,origin);}
  // Accept both app tab names and canonical notification names.
  const incomingType=String(body.type||"").toLowerCase();
  const typeAliases={tasks:"task",polls:"survey",poll:"survey",events:"calendar"};
  body.type=typeAliases[incomingType]||incomingType;
  const user=await verifyUser(idToken),uid=user.localId,token=await accessToken(env);
  const member=await getDoc("members/"+uid,token);
  const root=DB.slice(DB.indexOf("/projects/")+1);
  const commit=async writes=>{const r=await fetch(DB+":commit",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({writes})});if(!r.ok)throw Error("Операция не выполнена: "+r.status);};
  if(body.type==="inviteaccept"){
    if(member?.fields?.active?.booleanValue===true)return response({ok:true},200,origin);
    const id=String(body.invite||"");if(!/^[a-f0-9-]{36}$/.test(id)||member)return response({error:"Недействительное приглашение"},403,origin);
    const inv=await getDoc("invitations/"+id,token);
    if(!inv||inv.fields.used?.booleanValue||Date.parse(str(inv,"expires"))<=Date.now()||str(inv,"email")!==String(user.email||"").toLowerCase())return response({error:"Приглашение недействительно или почта не совпадает"},403,origin);
    const gate=await getDoc("teamControl/admissions",token);
    const roster=await listDocs("members",token);
    if(roster.filter(m=>m.fields?.active?.booleanValue===true).length>=MEMBER_LIMIT)return response({error:"Команда заполнена: максимум "+MEMBER_LIMIT+" участников"},409,origin);
    await commit([{update:{name:root+"/teamControl/admissions",fields:{revision:{stringValue:crypto.randomUUID()}}},currentDocument:gate?{updateTime:gate.updateTime}:{exists:false}},{update:{name:inv.name,fields:{...inv.fields,used:{booleanValue:true}}},currentDocument:{updateTime:inv.updateTime}},{update:{name:root+"/members/"+uid,fields:{active:{booleanValue:true},email:{stringValue:user.email},role:{stringValue:"member"},nickname:{stringValue:""}}},currentDocument:{exists:false}}]);return response({ok:true},200,origin);
  }
  if(member?.fields?.active?.booleanValue!==true)return response({error:"Inactive member"},403,origin);

  // The configured owner is fixed server-side. A client cannot assign itself this role.
  if(uid===OWNER_UID && str(member,"role")!=="owner"){
    const fresh=await getDoc("members/"+uid,token);
    if(fresh?.fields?.active?.booleanValue===true){
      await commit([{update:{name:fresh.name,fields:{...fresh.fields,role:{stringValue:"owner"},nickname:fresh.fields.nickname||{stringValue:"organizer"}},currentDocument:{updateTime:fresh.updateTime}}}]);
    }
  }

  if(body.type==="profileget"){
    const current=await getDoc("members/"+uid,token);
    return response({ok:true,uid,nickname:str(current,"nickname"),displayName:str(current,"displayName")||str(current,"email"),role:uid===OWNER_UID?"owner":(str(current,"role")||"member"),active:true,memberLimit:MEMBER_LIMIT},200,origin);
  }

  if(body.type==="profileset"){
    const nickname=String(body.nickname||"").trim().replace(/^@/,"");
    if(!/^[a-zA-Z0-9_]{3,24}$/.test(nickname))return response({error:"Ник: 3–24 символа, латинские буквы, цифры и _"},400,origin);
    const roster=await listDocs("members",token);
    const duplicate=roster.find(m=>m.name.split("/").pop()!==uid && m.fields?.active?.booleanValue===true && str(m,"nickname").toLowerCase()===nickname.toLowerCase());
    if(duplicate)return response({error:"Этот ник уже занят"},409,origin);
    const current=await getDoc("members/"+uid,token);
    await commit([{update:{name:current.name,fields:{...current.fields,nickname:{stringValue:nickname},role:{stringValue:uid===OWNER_UID?"owner":(str(current,"role")||"member")}},currentDocument:{updateTime:current.updateTime}}}]);
    return response({ok:true,nickname,role:uid===OWNER_UID?"owner":(str(current,"role")||"member")},200,origin);
  }

  if(body.type==="memberslist"){
    const roster=await listDocs("members",token);
    const members=roster.filter(m=>m.fields?.active?.booleanValue===true).map(m=>({
      uid:m.name.split("/").pop(),
      nickname:str(m,"nickname"),
      displayName:str(m,"displayName")||str(m,"nickname")||"Участник",
      role:m.name.endsWith("/"+OWNER_UID)?"owner":(str(m,"role")||"member")
    }));
    return response({ok:true,members,memberLimit:MEMBER_LIMIT,activeCount:members.length},200,origin);
  }

  if(body.type==="invitecreate"){
    if(uid!==OWNER_UID)return response({error:"Только главный организатор может приглашать участников"},403,origin);
    const email=String(body.email||"").trim().toLowerCase();if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))return response({error:"Укажите почту"},400,origin);
    if((await listDocs("members",token)).filter(m=>m.fields?.active?.booleanValue===true).length>=MEMBER_LIMIT)return response({error:"Команда заполнена: максимум "+MEMBER_LIMIT+" участников"},409,origin);
    const invite=crypto.randomUUID();await commit([{update:{name:root+"/invitations/"+invite,fields:{email:{stringValue:email},expires:{stringValue:new Date(Date.now()+86400000).toISOString()},used:{booleanValue:false},creator:{stringValue:uid}}},currentDocument:{exists:false}}]);return response({ok:true,invite},200,origin);
  }
  if(body.type==="board")return response({ok:true,sent:0,ignored:true},200,origin);
  if(!ALLOWED_TYPES.has(body.type))return response({error:"Invalid event type"},400,origin);
  let boardId="",record;
  const id=String(body.type==="chat"?body.messageId:body.eventId||"");if(!/^[a-zA-Z0-9_-]{1,150}$/.test(id))return response({error:"Invalid event ID"},400,origin);
  if(body.type==="chat") {record=await getDoc("messages/"+id,token);if(str(record,"uid")!==uid)return response({error:"Invalid message"},403,origin);const m=JSON.parse(str(record,"text"));boardId=m.boardId;body.message=m.text;body.senderName=str(record,"name");}
  else {record=await getDoc("organizer/"+id,token);if(str(record,"ownerUid")!==uid||record.fields.archived?.booleanValue||str(record,"kind")!==({calendar:"calendar",task:"tasks",survey:"polls"})[body.type])return response({error:"Invalid event"},403,origin);boardId=str(record,"boardId");body.title=str(record,"title");}
  if(boardId&&!/^[a-zA-Z0-9_-]+$/.test(boardId))return response({error:"Invalid board"},400,origin);
  const board=boardId?await getDoc("boards/"+boardId,token):null;
  if(boardId&&(!board||board.fields.archived?.booleanValue))return response({error:"Board unavailable"},404,origin);
  // В согласованной модели все активные участники входят в одну общую команду.
  const [members,devices]=await Promise.all([listDocs("members",token),listDocs("fcmTokens",token)]);
  const activeUids=new Set(members.filter(m=>m.fields?.active?.booleanValue===true).map(m=>m.name.split("/").pop()));
  const targets=devices.filter(d=>{
    const targetUid=str(d,"uid");
    return targetUid!==uid && activeUids.has(targetUid) && !!str(d,"token");
  });
  const type=body.type;
  const projectName=(String(str(board,"name")||"Доска")).slice(0,120);
  const senderName=String(body.senderName||"Участник").slice(0,60);
  const labels={chat:"Новое сообщение",calendar:"Событие календаря",task:"Задача",survey:"Опрос или тест"};
  const title=type==="chat"?`${projectName} · ${senderName}`:`${projectName} · ${labels[type]}`;
  const text=String(body.message||body.description||body.title||labels[type]).slice(0,240);
  const url=new URL(APP_URL); if(boardId)url.searchParams.set("board",boardId);
  if(body.eventId)url.searchParams.set("event",String(body.eventId));
  const data={type,boardId,projectName,url:url.toString(),eventId:String(body.eventId||""),messageId:String(body.messageId||crypto.randomUUID())};
  const results=await Promise.all(targets.map(d=>sendPush(str(d,"token"),title,text,data,token)));
  const failures=results.filter(x=>!x.ok);
  return response({ok:true,recipients:targets.length,sent:results.length-failures.length,failed:failures.length,errors:failures.slice(0,8)},200,origin);
}
export default {
  async fetch(request,env) {
    const origin=request.headers.get("Origin")||"";
    if(request.method==="OPTIONS") {
      if(origin!==APP_ORIGIN)return new Response(null,{status:403});
      return new Response(null,{status:204,headers:{
        "Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS",
        "Access-Control-Allow-Headers":"Authorization, Content-Type","Vary":"Origin"
      }});
    }
    if(request.method!=="POST")return response({service:"3Z notifications",status:"ready"},200,APP_ORIGIN);
    if(origin && origin!==APP_ORIGIN)return response({error:"Origin not allowed"},403,APP_ORIGIN);
    try{return await handle(request,env,APP_ORIGIN);}
    catch(e){console.error("3Z notification error",e);return response({error:e.message||"Internal error"},500,APP_ORIGIN);}
  }
};