import {createClient} from 'npm:@supabase/supabase-js@2';
const cors={'Access-Control-Allow-Origin':'https://houriven.github.io','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type, traceparent, tracestate, baggage','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'};
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:cors});
const uuid=(x:unknown)=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
Deno.serve(async(req)=>{if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});if(req.method!=='POST')return reply({error:'Method not allowed'},405);
try{const token=/^Bearer (.+)$/i.exec(req.headers.get('Authorization')||'')?.[1];if(!token)return reply({error:'请先登录'},401);
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const {data,error}=await db.auth.getUser(token);if(error||!data.user||data.user.is_anonymous)return reply({error:'请先登录'},401);
const sender=data.user.id;const input=await req.json();const admin=Deno.env.get('ADMIN_UID');
if(input.action==='developer'){if(!uuid(admin))return reply({error:'开发者联系尚未配置'},503);return reply({id:admin});}
const recipient=input.recipient;const body=typeof input.body==='string'?input.body.trim():'';
if(!uuid(recipient)||recipient===sender||!body||body.length>2000)return reply({error:'消息或收件人无效'},400);
const attempt=await db.rpc('ns_reserve_message_attempt',{p_sender:sender});if(attempt.error||attempt.data!==true)return reply({error:'发送过于频繁或服务暂不可用'},429);
const key=Deno.env.get('OPENAI_API_KEY');if(!key)return reply({error:'审核服务暂不可用'},503);
const res=await fetch('https://api.openai.com/v1/moderations',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:'omni-moderation-latest',input:body}),signal:AbortSignal.timeout(12000)});
if(!res.ok)return reply({error:'审核服务暂不可用'},503);const mod=await res.json();if(mod.results?.[0]?.flagged!==false)return reply({error:'消息未通过审核，请修改后重试'},422);
const sent=await db.rpc('ns_send_checked',{p_sender:sender,p_recipient:recipient,p_body:body});if(sent.error)return reply({error:'无法发送：可能被屏蔽、超出频率或收件人不可用'},400);return reply({id:sent.data});
}catch{return reply({error:'消息服务暂不可用'},503);}});
