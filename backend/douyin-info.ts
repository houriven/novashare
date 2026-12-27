import { createClient } from "npm:@supabase/supabase-js@2";
const cors = {"Access-Control-Allow-Origin":"https://houriven.github.io","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, traceparent, tracestate, baggage","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"};
const reply = (body: unknown, status=200) => Response.json(body,{status,headers:cors});
Deno.serve(async (req: Request) => {
  if(req.method === "OPTIONS") return new Response(null,{status:204,headers:cors});
  if(req.method !== "POST") return reply({error:"Method not allowed"},405);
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
    if(typeof id !== "string" || !/^\d{10,25}$/.test(id)) return reply({error:"Invalid video ID"},400);
    const api = new URL("https://open.douyin.com/api/douyin/v1/video/get_iframe_by_video");
    api.searchParams.set("video_id",id);
    const res = await fetch(api,{signal:AbortSignal.timeout(12000),redirect:"error"});
    if(!res.ok) return reply({error:"Douyin API unavailable"},502);
    const j = await res.json();
    if(j.err_no!==0 || typeof j.data?.video_title!=="string" || !j.data.video_title.trim()) return reply({error:"No embeddable video metadata"},422);
    const match = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(j.data.iframe_code || "");
    if(!match) return reply({error:"No player URL"},422);
    const player = new URL(match[1].replace(/&amp;/g,"&"));
    if(player.origin!=="https://open.douyin.com" || player.pathname!=="/player/video" || player.searchParams.get("vid")!==id) return reply({error:"Player ID mismatch"},422);
    return reply({id,title:j.data.video_title});
  } catch { return reply({error:"Metadata lookup failed"},502); }
});
