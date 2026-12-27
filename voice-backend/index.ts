import { createClient } from 'npm:@supabase/supabase-js@2';
import { AccessToken, RoomServiceClient, TrackSource } from 'npm:livekit-server-sdk@2.21.0';
const origins = new Set(['https://yorivue.com','https://www.yorivue.com']);
const topics = new Set(['独立游戏开发','影视与动画','思想与理论','音乐与艺术','技术与科学','自由交流']);
const uuid = (v:unknown): v is string => typeof v==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
Deno.serve(async req => {
 const origin=req.headers.get('origin');
 const cors={'Access-Control-Allow-Origin':origin&&origins.has(origin)?origin:'https://yorivue.com','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type, traceparent, tracestate, baggage','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin','Cache-Control':'no-store'};
 const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:cors});
 if(origin&&!origins.has(origin))return reply({error:'Origin not allowed'},403);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 const url=Deno.env.get('SUPABASE_URL'), key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), lk=Deno.env.get('LIVEKIT_URL'), api=Deno.env.get('LIVEKIT_API_KEY'), secret=Deno.env.get('LIVEKIT_API_SECRET');
 if(!url||!key||!lk||!api||!secret)return reply({error:'语音服务尚未配置'},503);
 let stage='configuration';
 try {
  const endpoint=new URL(lk.trim());
  if(!['wss:','https:'].includes(endpoint.protocol)||endpoint.username||endpoint.password||endpoint.search||endpoint.hash||(endpoint.pathname!=='/'&&endpoint.pathname!==''))return reply({error:'LIVEKIT_URL 格式错误：请使用项目的 wss:// 地址'},503);
  const ws='wss://'+endpoint.host;
  stage='authentication';
  const token=/^Bearer (.+)$/i.exec(req.headers.get('authorization')||'')?.[1];
  if(!token)return reply({error:'请先登录'},401);
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await db.auth.getUser(token); const user=data?.user;
  if(error||!user||user.is_anonymous||!user.email_confirmed_at)return reply({error:'请登录并验证邮箱'},403);
  const input=await req.json().catch(()=>null); if(!input||typeof input!=='object')return reply({error:'请求无效'},400);
  stage='livekit-client';
  const service=new RoomServiceClient('https://'+endpoint.host,api.trim(),secret.trim());
  const reserve=async(topic:string|null=null)=>{stage='database-reserve';const r=await db.rpc('yv_voice_reserve',{p_user:user.id,p_topic:topic});if(r.error)throw r.error;return r.data;};
  if(input.action==='list'){
   await reserve();
   stage='database-list';
   const r=await db.from('yv_voice_rooms').select('id,topic,owner_id,expires_at').eq('closed',false).gt('expires_at',new Date().toISOString()).limit(6);if(r.error)throw r.error;
   const expired=await db.from('yv_voice_rooms').select('id').eq('closed',false).lte('expires_at',new Date().toISOString()).limit(20);
   if(expired.error)throw expired.error;
   for(const x of expired.data||[]){const n='yv-'+x.id;try{if((await service.listRooms([n])).length)await service.deleteRoom(n);await db.from('yv_voice_rooms').update({closed:true}).eq('id',x.id);}catch{console.error('Voice expiry cleanup failed');}}
   stage='livekit-list';
   const live=await service.listRooms(r.data?.length?r.data.map(x=>'yv-'+x.id):[]); const counts=new Map(live.map(x=>[x.name,x.numParticipants]));
   return reply({rooms:(r.data||[]).map(x=>({id:x.id,topic:x.topic,owner:x.owner_id===user.id,expires_at:x.expires_at,count:counts.get('yv-'+x.id)||0}))});
  }
  if(input.action==='create'){
   if(!topics.has(input.topic))return reply({error:'请选择房间主题'},400);
   await reserve();
   stage='database-existing-room';
   const existing=await db.from('yv_voice_rooms').select('id').eq('owner_id',user.id).eq('closed',false).gt('expires_at',new Date().toISOString()).limit(1).maybeSingle();
   if(existing.error)throw existing.error;
   if(existing.data)return reply({id:existing.data.id,reused:true});
   stage='livekit-preflight';
   await service.listRooms();
   const id=await reserve(input.topic);return reply({id});
  }
  if(!uuid(input.id))return reply({error:'房间无效'},400);
  await reserve();
  stage='database-room';
  const r=await db.from('yv_voice_rooms').select('*').eq('id',input.id).maybeSingle();if(r.error)throw r.error;
  const row=r.data; if(!row)return reply({error:'房间不存在'},404);
  const name='yv-'+row.id;
  if(input.action==='close'){
   if(row.owner_id!==user.id)return reply({error:'仅房主可关闭'},403);
   const result=await db.from('yv_voice_rooms').update({closed:true}).eq('id',row.id);if(result.error)throw result.error;
   stage='livekit-close';
   const live=await service.listRooms([name]);if(live.length)await service.deleteRoom(name);
   return reply({ok:true});
  }
  if(row.closed||Date.parse(row.expires_at)<=Date.now())return reply({error:'房间已结束'},410);
  if(input.action==='kick'){
   if(row.owner_id!==user.id||!uuid(input.target)||input.target===user.id)return reply({error:'无权执行此操作'},403);
   const result=await db.from('yv_voice_bans').upsert({room_id:row.id,user_id:input.target});if(result.error)throw result.error;
   stage='livekit-kick';
   const members=await service.listParticipants(name);if(members.some(p=>p.identity===input.target))await service.removeParticipant(name,input.target);
   return reply({ok:true});
  }
  if(input.action!=='join')return reply({error:'未知操作'},400);
  stage='database-ban';
  const ban=await db.from('yv_voice_bans').select('user_id').eq('room_id',row.id).eq('user_id',user.id).maybeSingle();if(ban.error)throw ban.error;if(ban.data)return reply({error:'你已被移出该房间'},403);
  stage='livekit-list-room';
  const live=await service.listRooms([name]);
  if(!live.length){stage='livekit-create-room';await service.createRoom({name,maxParticipants:8,emptyTimeout:120,departureTimeout:30});}
  else if(live[0].numParticipants>=8)return reply({error:'房间已满'},409);
  stage='database-profile';
  const profile=await db.from('profiles').select('nickname').eq('id',user.id).maybeSingle();
  const nickname=String(profile.data?.nickname||'用户').slice(0,40);
  const ttl=Math.max(1,Math.min(60,Math.floor((Date.parse(row.expires_at)-Date.now())/1000)));
  stage='livekit-token';
  const access=new AccessToken(api.trim(),secret.trim(),{identity:user.id,name:nickname,ttl});
  access.addGrant({roomJoin:true,room:name,canPublish:true,canSubscribe:true,canPublishData:false,canPublishSources:[TrackSource.MICROPHONE],canUpdateOwnMetadata:false});
  return reply({token:await access.toJwt(),url:ws,owner:row.owner_id===user.id,topic:row.topic,expires_at:row.expires_at});
 }catch(e){const msg=String((e as {message?:string})?.message||'');if(msg.includes('VOICE_LIMIT')||msg.includes('VOICE_ROOM_LIMIT'))return reply({error:'操作过于频繁或已达到房间创建上限'},429);const err=e as {name?:unknown;code?:unknown;status?:unknown;statusCode?:unknown};
  const safe=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?String(v):typeof v==='string'&&/^[a-zA-Z0-9_.-]{1,40}$/.test(v)?v:'unknown';
  const raw=String(err?.status??err?.statusCode??'');
  const status=/^[1-5][0-9]{2}$/.test(raw)?raw:'unknown';
  const code=safe(err?.code),name=safe(err?.name);
  console.error(JSON.stringify({event:'voice-room failure',stage,status,code,name}));
  return reply({error:'语音服务暂不可用（'+stage+'；'+status+'）',stage,status},503);}
});
