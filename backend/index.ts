import { createClient } from 'npm:@supabase/supabase-js@2';
import { AccessToken, RoomServiceClient, TrackSource } from 'npm:livekit-server-sdk@2.21.0';
const origins = new Set(['https://yorivue.com','https://www.yorivue.com']);
const topics = new Set(['游戏闲聊','动漫影视','创作交流','自由聊天']);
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
 try {
  const token=/^Bearer (.+)$/i.exec(req.headers.get('authorization')||'')?.[1];
  if(!token)return reply({error:'请先登录'},401);
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await db.auth.getUser(token); const user=data?.user;
  if(error||!user||user.is_anonymous||!user.email_confirmed_at)return reply({error:'请登录并验证邮箱'},403);
  const input=await req.json().catch(()=>null); if(!input||typeof input!=='object')return reply({error:'请求无效'},400);
  const service=new RoomServiceClient(lk.replace(/^wss:/,'https:'),api,secret);
  const reserve=async(topic:string|null=null)=>{const r=await db.rpc('yv_voice_reserve',{p_user:user.id,p_topic:topic});if(r.error)throw r.error;return r.data;};
  if(input.action==='list'){
   await reserve();
   const r=await db.from('yv_voice_rooms').select('id,topic,owner_id,expires_at').eq('closed',false).gt('expires_at',new Date().toISOString()).limit(3);if(r.error)throw r.error;
   const expired=await db.from('yv_voice_rooms').select('id').eq('closed',false).lte('expires_at',new Date().toISOString()).limit(20);
   if(expired.error)throw expired.error;
   for(const x of expired.data||[]){const n='yv-'+x.id;try{if((await service.listRooms([n])).length)await service.deleteRoom(n);await db.from('yv_voice_rooms').update({closed:true}).eq('id',x.id);}catch{console.error('Voice expiry cleanup failed');}}
   const live=r.data?.length?await service.listRooms(r.data.map(x=>'yv-'+x.id)):[]; const counts=new Map(live.map(x=>[x.name,x.numParticipants]));
   return reply({rooms:(r.data||[]).map(x=>({id:x.id,topic:x.topic,owner:x.owner_id===user.id,expires_at:x.expires_at,count:counts.get('yv-'+x.id)||0}))});
  }
  if(input.action==='create'){
   if(!topics.has(input.topic))return reply({error:'请选择房间主题'},400);
   const id=await reserve(input.topic);return reply({id});
  }
  if(!uuid(input.id))return reply({error:'房间无效'},400);
  await reserve();
  const r=await db.from('yv_voice_rooms').select('*').eq('id',input.id).maybeSingle();if(r.error)throw r.error;
  const row=r.data; if(!row)return reply({error:'房间不存在'},404);
  const name='yv-'+row.id;
  if(input.action==='close'){
   if(row.owner_id!==user.id)return reply({error:'仅房主可关闭'},403);
   const result=await db.from('yv_voice_rooms').update({closed:true}).eq('id',row.id);if(result.error)throw result.error;
   const live=await service.listRooms([name]);if(live.length)await service.deleteRoom(name);
   return reply({ok:true});
  }
  if(row.closed||Date.parse(row.expires_at)<=Date.now())return reply({error:'房间已结束'},410);
  if(input.action==='kick'){
   if(row.owner_id!==user.id||!uuid(input.target)||input.target===user.id)return reply({error:'无权执行此操作'},403);
   const result=await db.from('yv_voice_bans').upsert({room_id:row.id,user_id:input.target});if(result.error)throw result.error;
   const members=await service.listParticipants(name);if(members.some(p=>p.identity===input.target))await service.removeParticipant(name,input.target);
   return reply({ok:true});
  }
  if(input.action!=='join')return reply({error:'未知操作'},400);
  const ban=await db.from('yv_voice_bans').select('user_id').eq('room_id',row.id).eq('user_id',user.id).maybeSingle();if(ban.error)throw ban.error;if(ban.data)return reply({error:'你已被移出该房间'},403);
  const live=await service.listRooms([name]);
  if(!live.length)await service.createRoom({name,maxParticipants:8,emptyTimeout:120,departureTimeout:30});
  else if(live[0].numParticipants>=8)return reply({error:'房间已满'},409);
  const profile=await db.from('profiles').select('nickname').eq('id',user.id).maybeSingle();
  const nickname=String(profile.data?.nickname||'用户').slice(0,40);
  const ttl=Math.max(1,Math.min(60,Math.floor((Date.parse(row.expires_at)-Date.now())/1000)));
  const access=new AccessToken(api,secret,{identity:user.id,name:nickname,ttl});
  access.addGrant({roomJoin:true,room:name,canPublish:true,canSubscribe:true,canPublishData:false,canPublishSources:[TrackSource.MICROPHONE],canUpdateOwnMetadata:false});
  return reply({token:await access.toJwt(),url:lk.replace(/^https:/,'wss:'),owner:row.owner_id===user.id,topic:row.topic,expires_at:row.expires_at});
 }catch(e){const msg=String((e as {message?:string})?.message||'');if(msg.includes('VOICE_LIMIT')||msg.includes('VOICE_ROOM_LIMIT'))return reply({error:'操作过于频繁或已达到房间创建上限'},429);console.error('voice-room request failed');return reply({error:'语音服务暂不可用，请稍后重试'},503);}
});
