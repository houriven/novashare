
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
  return all.map(x=>({...x,kind:'image',desc:x.description,thumb:x.mode==='original'?(signed.get(x.storage_path)||''):(safeImageHttps(x.preview_url)||''),source:x.mode==='original'?'原创图片':'外部图片',at:x.created_at,year:new Date(x.created_at).getFullYear(),tags:x.tags||[]}));
}
function safeImageHttps(value){try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}}
