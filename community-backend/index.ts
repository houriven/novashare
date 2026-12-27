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
  const action=input.action||"create";
  const uid=user.id;
  const {data:adminRow,error:adminError}=await admin.from("novashare_admins").select("user_id").eq("user_id",uid).maybeSingle();
  if(adminError) return reply({error:"无法检查管理权限"},503);
  const isAdmin=!!adminRow;
  const validId=(x:unknown)=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
  async function moderate(text:string,image?:string){
   const input=image?[{type:"text",text},{type:"image_url",image_url:{url:image}}]:text;
   const res=await fetch("https://api.openai.com/v1/moderations",{method:"POST",headers:{Authorization:`Bearer ${apiKey}`,"Content-Type":"application/json"},body:JSON.stringify({model:"omni-moderation-latest",input}),signal:AbortSignal.timeout(20000)});
   if(!res.ok)throw Error("Moderation HTTP "+res.status);
   const flag=(await res.json()).results?.[0]?.flagged;if(typeof flag!=="boolean")throw Error("Invalid moderation result");return !flag;
  }
  if(action==="managed-list"){
   let q=admin.from("communities").select("id,slug,name,management_state,is_official").order("created_at",{ascending:false}).limit(200);if(!isAdmin)q=q.eq("owner_id",uid);const r=await q;if(r.error)throw r.error;return reply({communities:r.data,isAdmin});
  }
  if(action==="thread-delete"||action==="thread-edit"){
   if(!validId(input.id))return reply({error:"无效帖子"},400);
   const r=await admin.from("threads").select("id,user_id,community_id").eq("id",input.id).maybeSingle();if(r.error)throw r.error;if(!r.data)return reply({error:"帖子不存在"},404);
   const c=await admin.from("communities").select("owner_id,management_state").eq("id",r.data.community_id).maybeSingle();if(c.error)throw c.error;
   const own=r.data.user_id===uid,owner=c.data?.owner_id===uid;
   if(!isAdmin&&!own&&!(action==="thread-delete"&&owner))return reply({error:"没有权限"},403);
   if(action==="thread-delete") {const x=await admin.from("threads").update({management_hidden:true}).eq("id",input.id).select("id").single();if(x.error)throw x.error;return reply({success:true});}
   const title=typeof input.title==="string"?input.title.trim():"",body=typeof input.body==="string"?input.body.trim():"";
   if(!title||title.length>200||!body||body.length>30000)return reply({error:"标题或正文长度无效"},400);
   if(c.data?.management_state!=="active")return reply({error:"社区不可编辑"},409);
   if(!await moderate(title+"\n"+body))return reply({error:"内容未通过审核"},422);
   const x=await admin.from("threads").update({title,body}).eq("id",input.id).eq("management_hidden",false).select("id").single();if(x.error)throw x.error;return reply({success:true});
  }
  let target:any=null;
  if(action!=="create"){
   if(!["community-edit","community-delete","community-pause","community-resume"].includes(action)||!validId(input.id))return reply({error:"无效操作"},400);
   const r=await admin.from("communities").select("id,owner_id,is_official,management_state,avatar_url,slug").eq("id",input.id).maybeSingle();if(r.error)throw r.error;target=r.data;
   if(!target)return reply({error:"社区不存在"},404);
   if(!isAdmin&&(target.is_official||target.owner_id!==uid))return reply({error:"没有权限"},403);
   if(action!=="community-edit"){
    if(target.is_official)return reply({error:"官方社区受保护"},403);
    if(action!=="community-delete"&&!isAdmin)return reply({error:"仅网站管理员可以暂停或恢复社区"},403);
    if(target.management_state==="deleted")return reply({error:"社区已删除"},409);
    const management_state=action==="community-delete"?"deleted":action==="community-pause"?"paused":"active";
    const x=await admin.from("communities").update({management_state}).eq("id",target.id).neq("management_state","deleted").select("id").single();if(x.error)throw x.error;return reply({success:true});
   }
   if(target.management_state!=="active")return reply({error:"社区不可编辑"},409);
  }
  const name=typeof input.name==="string"?input.name.normalize("NFKC").trim():"";
  const description=typeof input.description==="string"?input.description.trim():"";
  const rules=typeof input.rules==="string"?input.rules.trim():"";
  const sections=Array.isArray(input.custom_sections)?[...new Set(input.custom_sections.filter((s:unknown)=>typeof s==="string").map((s:string)=>s.trim()).filter(Boolean))] as string[]:[];
  const icon=input.icon===undefined?"users":input.icon;
  if(action==="create"&&(typeof icon!=="string"||!icons.has(icon)))return reply({error:"无效社区图标"},400);
  if(name.length<2||name.length>40)return reply({error:"社区名称需要为2至40个字符"},400);
  if(description.length<5||description.length>1000)return reply({error:"社区简介需要为5至1000个字符"},400);
  if(rules.length>3000||sections.length>10||sections.some(s=>s.length>30))return reply({error:"社区规则或板块超过长度限制"},400);
  if(!target?.is_official&&/yorivue|novashare|官方|管理员|official/i.test(name))return reply({error:"社区名称不能冒充官方身份"},400);
  if(action==="create"){
  const {data:existing,error:checkError}=await admin.from("communities").select("id,created_at").eq("owner_id",user.id);
  if(checkError||!existing){console.error("Community lookup error",checkError?.code);return reply({error:"暂时无法检查社区"},503);}
  if(existing.length>=3)return reply({error:"每个账号最多创建三个社区"},429);
  if(existing.some(c=>Date.now()-new Date(c.created_at).getTime()<3600000))return reply({error:"每小时最多创建一个社区"},429);
  }
  let avatar_url=target?.avatar_url||null,uploaded:string|null=null;
  const image=input.avatar;
  let bytes:Uint8Array|undefined;
  if(image!==undefined&&image!==null){
   if(typeof image!=="string"||image.length>1400000||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image))return reply({error:"头像必须为 JPEG，最大 1 MB"},400);
   try{bytes=Uint8Array.from(atob(image.split(",")[1]),c=>c.charCodeAt(0));}catch{return reply({error:"图片编码无效"},400);}
   if(bytes.length>1048576||bytes.length<4||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)return reply({error:"图片格式无效"},400);
  }
  if(!await moderate([name,description,rules,sections.join("、")].join("\n"),bytes?image:undefined))return reply({error:"社区文字或图片未通过安全审核"},422);
  if(bytes){uploaded=uid+"/"+crypto.randomUUID()+".jpg";const up=await admin.storage.from("yorivue-community-avatars").upload(uploaded,bytes,{contentType:"image/jpeg",upsert:false});if(up.error){console.error("avatar upload failed",up.error.name);return reply({error:"头像上传失败"},503);}avatar_url=admin.storage.from("yorivue-community-avatars").getPublicUrl(uploaded).data.publicUrl;}
  if(action==="community-edit"){
   const x=await admin.from("communities").update({name,description,rules,custom_sections:sections,avatar_url}).eq("id",target.id).eq("management_state","active").select("id,slug,name").single();
   if(x.error){if(uploaded)await admin.storage.from("yorivue-community-avatars").remove([uploaded]);return reply({error:"社区更新失败"},409);}return reply({success:true,community:x.data});
  }
  const slug="c-"+crypto.randomUUID();
  const {data:community,error:createError}=await admin.from("communities").insert({slug,name,description,rules,custom_sections:sections,owner_id:user.id,icon,avatar_url,is_official:false,status:"active"}).select("id,slug,name").single();
  if(createError){
   if(uploaded)await admin.storage.from("yorivue-community-avatars").remove([uploaded]);if(createError.code==="23505")return reply({error:"该社区名称已存在"},409);if(createError.code==="P0001")return reply({error:"已达到社区创建数量或频率限制"},429);console.error("Community insert error",createError.code);return reply({error:"社区创建失败"},500);}
  return reply({success:true,community},201);
 }catch(e){console.error("Community request failed",e instanceof Error?e.name:"UnknownError");return reply({error:"请求处理失败，请稍后重试"},500);}
});
