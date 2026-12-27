import { createClient } from "npm:@supabase/supabase-js@2";
const cors = {"Access-Control-Allow-Origin":"https://houriven.github.io","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, traceparent, tracestate, baggage","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"};
const reply = (body: unknown, status=200) => Response.json(body,{status,headers:cors});
Deno.serve(async (req: Request) => {
  if(req.method === "OPTIONS") return new Response(null,{status:204,headers:cors});
  if(req.method !== "POST") return reply({error:"Method not allowed"},405);
  let stage="authentication";
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_ANON_KEY");
    if(!url || !key) return reply({error:"Missing server configuration"},500);
    const token = /^Bearer (.+)$/i.exec(req.headers.get("Authorization") || "")?.[1];
    if(!token) return reply({error:"Unauthorized"},401);
    const db = createClient(url,key,{global:{headers:{Authorization:"Bearer "+token}},auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error} = await db.auth.getUser(token);
    if(error || !data.user) return reply({error:"Unauthorized"},401);
    if(data.user.is_anonymous || !data.user.email_confirmed_at) return reply({error:"Forbidden"},403);
    const quota=await db.rpc("ns_video_consume",{p_kind:"lookup"});
    if(quota.error) return reply({error:"Video lookup limit reached or permission denied"},429);
    const body = await req.json().catch(()=>null);
    const id = body?.videoId;
    if(typeof id !== "string" || !/^(?:sm|so|nm)\d{1,20}$/.test(id)) return reply({error:"Invalid video ID"},400);
    stage="upstream request";
    const res=await fetch("https://ext.nicovideo.jp/api/getthumbinfo/"+id,{signal:AbortSignal.timeout(12000),redirect:"manual",headers:{"Accept":"application/xml,text/xml","User-Agent":"NOVASHARE metadata lookup"}});
    if(!res.ok) {
      console.error("Niconico upstream HTTP",res.status);
      return reply({error:res.status>=300&&res.status<400?"Niconico returned a redirect; use XML fallback":"Niconico upstream request failed",upstreamStatus:res.status},502);
    }
    stage="upstream response";
    const xml=await res.text();
    if(xml.length>500000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return reply({error:"Invalid XML"},502);
    return reply({id,xml});
  } catch (e) {
    const name=e instanceof Error?e.name:"UnknownError";
    console.error("Niconico lookup failure",stage,name);
    return reply({error:"Niconico lookup failed at "+stage+" ("+name+")"},502);
  }
});
