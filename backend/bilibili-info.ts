import { createClient } from "npm:@supabase/supabase-js@2";
import { parse } from "npm:parse5@7.2.1";
const cors = {"Access-Control-Allow-Origin":"https://houriven.github.io","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, traceparent, tracestate, baggage","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"};
const reply = (body:unknown,status=200)=>Response.json(body,{status,headers:cors});
function cover(value:string){try{const u=new URL(value.replace(/^\/\//,'https://').replace(/^http:/,'https:'));return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&/(^|\.)hdslb\.com$/i.test(u.hostname)?u.href:'';}catch{return '';}}
function metadata(html:string){
 const doc=parse(html);const meta=new Map<string,string>();
 function walk(node:any){if(node.tagName==='meta'){const a=Object.fromEntries((node.attrs||[]).map((x:any)=>[x.name,x.value]));const k=String(a.property||a.name||a.itemprop||'').toLowerCase();if(k&&a.content&&!meta.has(k))meta.set(k,String(a.content).trim());}for(const c of node.childNodes||[])walk(c);}
 walk(doc);const title=meta.get('og:title')||meta.get('twitter:title')||'';
 const thumb=cover(meta.get('og:image')||meta.get('twitter:image')||'');
 const author=(meta.get('author')||'').slice(0,300);
 return {title:title.replace(/[_\s-]*哔哩哔哩_bilibili\s*$/i,'').trim().slice(0,500),thumb,author};
}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return reply({error:'Method not allowed'},405);
 try{
  const url=Deno.env.get('SUPABASE_URL'),key=Deno.env.get('SUPABASE_ANON_KEY');
  if(!url||!key)return reply({error:'Missing server configuration'},500);
  const token=/^Bearer (.+)$/i.exec(req.headers.get('Authorization')||'')?.[1];if(!token)return reply({error:'Unauthorized'},401);
  const db=createClient(url,key,{global:{headers:{Authorization:'Bearer '+token}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await db.auth.getUser(token);if(error||!data.user)return reply({error:'Unauthorized'},401);
  if(data.user.is_anonymous||!data.user.email_confirmed_at)return reply({error:'Verified login required'},403);
  const body=await req.json().catch(()=>null),id=body?.videoId;
  if(typeof id!=='string'||!/^BV[A-Za-z0-9]{10}$/.test(id))return reply({error:'Invalid BV ID'},400);
  const src='https://www.bilibili.com/video/'+id+'/';
  const quota=await db.rpc('ns_video_consume',{p_kind:'lookup'});
  if(quota.error)return reply({error: /Daily video limit reached/i.test(quota.error.message)?'Video lookup limit reached':'Lookup quota unavailable; check migration 19'},/Daily video limit reached/i.test(quota.error.message)?429:500);
  if(quota.data!==true)return reply({error:'Lookup quota unavailable'},500);
  const cached=await db.from('videos').select('id,title,author,thumb,duration,year,views').eq('src',src).maybeSingle();
  if(!cached.error&&cached.data)return reply({id,existingId:cached.data.id,...{title:cached.data.title,author:cached.data.author,thumb:cached.data.thumb,duration:cached.data.duration,year:cached.data.year,views:cached.data.views}});
  // Only the ordinary public webpage. No cookies, impersonation, retries or redirect following.
  const fallback=(reason:string)=>reply({id,available:false,reason});
  try{
   const res=await fetch(src,{redirect:'manual',signal:AbortSignal.timeout(10000),headers:{Accept:'text/html','User-Agent':'NOVASHARE link preview'}});
   if(!res.ok){await res.body?.cancel();return fallback('HTTP '+res.status);}
   if(!res.headers.get('content-type')?.includes('text/html')){await res.body?.cancel();return fallback('Not HTML');}
   const reader=res.body?.getReader();if(!reader)return fallback('Empty response');
   let size=0,html='';const decoder=new TextDecoder();
   try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024*1024)break;html+=decoder.decode(value,{stream:true});if(/<\/head\s*>/i.test(html))break;}}finally{await reader.cancel().catch(()=>{});}
   if(!/<\/head\s*>/i.test(html))return fallback('Preview unavailable');
   const info=metadata(html);if(!info.title||!info.thumb)return fallback('No usable public preview');
   return reply({id,available:true,...info,duration:0,views:0,year:null});
  }catch{return fallback('Public page unavailable');}
 }catch{return reply({error:'Lookup failed'},500);}
});
