
const SUPABASE_URL = "https://vgtcgaotefjbeuobgckn.supabase.co";
const SUPABASE_KEY = "sb_publishable_HDa1BvCoeb3fJQF8lJ0G9w_y3S1is38";

const db = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_KEY
);

async function loadCloudVideos() {
    const { data, error } = await db
        .from("videos")
        .select("*")
        .order("created_at", { ascending: false });

    if (error) {
        throw error;
    }

    const hosted=(data||[]).filter(v=>v.src==='novashare-upload:'+v.id);
    try{for(let i=0;i<hosted.length;i+=50){const {data:urls,error:coverError}=await db.storage.from('novashare-video-covers').createSignedUrls(hosted.slice(i,i+50).map(v=>v.id+'/cover.jpg'),300);if(!coverError){const lookup=new Map((urls||[]).map(x=>[x.path,x.signedUrl]));for(const v of hosted.slice(i,i+50))v.thumb=lookup.get(v.id+'/cover.jpg')||'';}}
    }catch(err){console.warn('Hosted cover unavailable',err.message);}
    return data;
}

// Image posts are separate from videos; private Storage previews use short-lived URLs.
async function loadCloudImages() {
  const all=[];
  for(let offset=0;;offset+=100){
    const {data,error}=await db.from('image_posts').select('*').eq('status','published').order('created_at',{ascending:false}).order('id').range(offset,offset+99);
    if(error)throw error;all.push(...data);if(data.length<100)break;
  }
  const signed=new Map();
  const paths=all.filter(x=>x.storage_path).map(x=>x.storage_path);
  for(let i=0;i<paths.length;i+=50){const {data,error}=await db.storage.from('novashare-images').createSignedUrls(paths.slice(i,i+50),300);if(!error)for(const r of data||[])if(r.signedUrl)signed.set(r.path,r.signedUrl);}
  return all.filter(x=>x.storage_path?signed.has(x.storage_path):!!safeImageHttps(x.preview_url)).map(x=>({...x,kind:'image',desc:x.description,thumb:x.storage_path?(signed.get(x.storage_path)||''):(safeImageHttps(x.preview_url)||''),source:x.mode==='original'?'NOVASHARE':(safeImageHttps(x.source_url)?new URL(x.source_url).hostname.replace(/^www\./,''):'外部图片'),at:x.created_at,year:new Date(x.created_at).getFullYear(),tags:x.tags||[]}));
}
function safeImageHttps(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}}

async function loadCloudArticles(){const all=[];for(let i=0;;i+=100){const {data,error}=await db.from('article_posts').select('id,user_id,mode,title,author,description,category,tags,preview_url,cover_path,created_at').eq('status','published').order('created_at',{ascending:false}).order('id').range(i,i+99);if(error)throw error;all.push(...data);if(data.length<100)break;}const covers=await articleCoverMap(all);return all.map(a=>({...a,kind:'essay',article:true,desc:a.description,thumb:covers.get(a.cover_path)||safeImageHttps(a.preview_url)||'',source:a.mode==='original'?'原创文章':'文章分享',at:a.created_at,year:new Date(a.created_at).getFullYear()}));}

// Article covers are private until their article is published.
async function articleCoverMap(rows){const map=new Map(),paths=[...new Set(rows.map(r=>r.cover_path).filter(Boolean))];for(let i=0;i<paths.length;i+=50){try{const r=await db.storage.from('novashare-article-covers').createSignedUrls(paths.slice(i,i+50),300);if(!r.error)for(const a of r.data||[])if(a.signedUrl)map.set(a.path,a.signedUrl);}catch(err){console.warn('Article cover unavailable',err.message);}}return map;}
async function articleCoverUrl(row){const map=await articleCoverMap([row]);return map.get(row.cover_path)||safeImageHttps(row.preview_url)||'';}
async function cleanArticleCovers(path=null){const r=await db.rpc('ns_article_cover_collect',{p_path:path});if(r.error)throw r.error;for(const p of r.data||[]){const x=await db.storage.from('novashare-article-covers').remove([p]);if(x.error)throw x.error;const f=await db.rpc('ns_article_cover_finish',{p_path:p});if(f.error)throw f.error;}}
