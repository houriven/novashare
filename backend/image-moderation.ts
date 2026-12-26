import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"https://houriven.github.io","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, traceparent, tracestate, baggage","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"};
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:cors});
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 const url=Deno.env.get('SUPABASE_URL'), key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), ai=Deno.env.get('OPENAI_API_KEY');
 if(!url||!key||!ai)return reply({error:'Missing moderation configuration'},503);
 const token=/^Bearer (.+)$/i.exec(req.headers.get('Authorization')||'')?.[1];
 if(!token)return reply({error:'Sign in required'},401);
 const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
 let locked:string|null=null;
 try{
  const {data:auth,error:authError}=await db.auth.getUser(token);
  if(authError||!auth.user||auth.user.is_anonymous)return reply({error:'Sign in required'},401);
  const {id}=await req.json();
  if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return reply({error:'Invalid ID'},400);
  const {data:row,error}=await db.from('image_posts').update({status:'checking'}).eq('id',id).eq('user_id',auth.user.id).not('storage_path','is',null).eq('status','draft').select('id,storage_path,title,description').maybeSingle();
  if(error)throw error;
  if(!row)return reply({error:'No eligible draft'},409);
  locked=id;
  const file=await db.storage.from('novashare-images').download(row.storage_path);
  if(file.error||!file.data||file.data.size>5242880)throw Error('Upload missing or exceeds limit');
  const bytes=new Uint8Array(await file.data.arrayBuffer());
  const mime=bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':bytes.slice(0,8).join(',')==='137,80,78,71,13,10,26,10'?'image/png':String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP'?'image/webp':null;
  if(!mime||file.data.type!==mime)throw Error('Invalid image format');
  let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  const res=await fetch('https://api.openai.com/v1/moderations',{method:'POST',headers:{Authorization:'Bearer '+ai,'Content-Type':'application/json'},body:JSON.stringify({model:'omni-moderation-latest',input:[{type:'text',text:row.title+'\n'+row.description},{type:'image_url',image_url:{url:'data:'+mime+';base64,'+btoa(binary)}}]}),signal:AbortSignal.timeout(30000)});
  if(!res.ok)throw Error('Moderation API HTTP '+res.status);
  const body=await res.json();const flag=body.results?.[0]?.flagged;
  if(typeof flag!=='boolean')throw Error('Invalid moderation response');
  const status=flag?'rejected':'review';
  const result=await db.from('image_posts').update({status}).eq('id',id).eq('status','checking').select('id').maybeSingle();
  if(result.error||!result.data)throw Error('Status update failed');
  locked=null;return reply({status});
 }catch(e){if(locked)await db.from('image_posts').update({status:'draft'}).eq('id',locked).eq('status','checking');console.error('Image moderation failed',e instanceof Error?e.message:'Database or request failure');return reply({error:'Moderation unavailable; draft stays private'},502);}
});
