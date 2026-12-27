import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const origins=new Set(["https://yorivue.com","https://www.yorivue.com","https://houriven.github.io"]);
const icons=new Set(["gamepad","film","brain","music","code","coffee","users"]);
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get("Origin");
 const cors={"Access-Control-Allow-Origin":origin&&origins.has(origin)?origin:"https://yorivue.com","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, traceparent, tracestate, baggage","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"};
 const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:cors});
 if(origin&&!origins.has(origin))return reply({error:"Origin not allowed"},403);
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="POST")return reply({error:"不支持此请求"},405);
 try{
  const apiKey=Deno.env.get("OPENAI_API_KEY"),url=Deno.env.get("SUPABASE_URL"),serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!apiKey||!url||!serviceKey)return reply({error:"服务器配置不完整"},500);
  const admin=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const token=req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if(!token)return reply({error:"请先登录"},401);
  const {data,error:authError}=await admin.auth.getUser(token);const user=data?.user;
  if(authError||!user||user.is_anonymous)return reply({error:"登录状态无效"},401);
  if(!user.email_confirmed_at)return reply({error:"请先验证邮箱"},403);
  const input=await req.json().catch(()=>null);if(!input||typeof input!=="object")return reply({error:"无效请求"},400);
  const name=typeof input.name==="string"?input.name.normalize("NFKC").trim():"";
  const description=typeof input.description==="string"?input.description.trim():"";
  const rules=typeof input.rules==="string"?input.rules.trim():"";
  const sections=Array.isArray(input.custom_sections)?[...new Set(input.custom_sections.filter((s:unknown)=>typeof s==="string").map((s:string)=>s.trim()).filter(Boolean))] as string[]:[];
  const icon=input.icon===undefined?"users":input.icon;
  if(typeof icon!=="string"||!icons.has(icon))return reply({error:"无效社区图标"},400);
  if(name.length<2||name.length>40)return reply({error:"社区名称需要为2至40个字符"},400);
  if(description.length<5||description.length>1000)return reply({error:"社区简介需要为5至1000个字符"},400);
  if(rules.length>3000||sections.length>10||sections.some(s=>s.length>30))return reply({error:"社区规则或板块超过长度限制"},400);
  if(/yorivue|novashare|官方|管理员|official/i.test(name))return reply({error:"社区名称不能冒充官方身份"},400);
  const {data:existing,error:checkError}=await admin.from("communities").select("id,created_at").eq("owner_id",user.id);
  if(checkError||!existing)return reply({error:"暂时无法检查社区"},503);
  if(existing.length>=3)return reply({error:"每个账号最多创建三个社区"},429);
  if(existing.some(c=>Date.now()-new Date(c.created_at).getTime()<3600000))return reply({error:"每小时最多创建一个社区"},429);
  const moderation=await fetch("https://api.openai.com/v1/moderations",{method:"POST",headers:{Authorization:`Bearer ${apiKey}`,"Content-Type":"application/json"},body:JSON.stringify({model:"omni-moderation-latest",input:[`社区名称：${name}`,`社区简介：${description}`,`社区规则：${rules}`,`讨论板块：${sections.join("、")}`].join("\n")}),signal:AbortSignal.timeout(15000)});
  if(!moderation.ok){console.error("Moderation status",moderation.status);return reply({error:"审核服务暂时不可用，请稍后重试"},503);}
  const result=await moderation.json(),review=result.results?.[0];
  if(typeof review?.flagged!=="boolean")return reply({error:"未获得有效审核结果"},503);
  if(review.flagged)return reply({error:"社区内容未通过安全审核，请修改后重试"},422);
  const slug="c-"+crypto.randomUUID();
  const {data:community,error:createError}=await admin.from("communities").insert({slug,name,description,rules,custom_sections:sections,owner_id:user.id,icon,is_official:false,status:"active"}).select("id,slug,name").single();
  if(createError){if(createError.code==="23505")return reply({error:"该社区名称已存在"},409);if(createError.code==="P0001")return reply({error:"已达到社区创建数量或频率限制"},429);console.error("Community insert error",createError.code);return reply({error:"社区创建失败"},500);}
  return reply({success:true,community},201);
 }catch(e){console.error("Community request failed",e instanceof Error?e.name:"UnknownError");return reply({error:"请求处理失败，请稍后重试"},500);}
});
