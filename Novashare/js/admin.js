(() => {
'use strict';
const $=id=>document.getElementById(id), make=(tag,text,cls)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;if(cls)el.className=cls;return el;};
FL.mountNav('');
let offset=0, roffset=0, mode='videos', busy=false;
const msg=t=>{$('status').textContent=t;};
async function rpc(name,args={}){const {data,error}=await db.rpc(name,args);if(error)throw error;return data;}
function button(text,fn,cls){const b=make('button',text,cls);b.type='button';b.onclick=fn;return b;}
function label(text,input){const l=make('label',text);l.append(input);return l;}
function input(value,max,readonly=false){const e=make('input');e.value=value||'';e.maxLength=max;e.readOnly=readonly;return e;}
function err(e){msg('操作失败：'+(e?.message||'请重试'));}
async function run(fn){if(busy)return;busy=true;try{await fn();}catch(e){err(e);}finally{busy=false;}}
async function action(row,action,data={}){if(!await rpc('novashare_admin_video_action',{p_id:row.id,p_action:action,p_data:data}))throw Error('记录不存在或已被删除');}
function videoCard(row){
 const card=make('article',null,'entry');card.append(make('h3',row.title||'未命名视频'));
 const yt=String(row.source||'').toLowerCase()==='youtube';
 const api=yt?(row.api_available===false?' · 平台不可用':row.api_refreshed_at?' · 已检查平台':' · 尚未检查平台'):'';
 card.append(make('p',`${row.source||'未知来源'} · ${row.author||'未知作者'} · ${row.manual_hidden?'人工下架':'未人工下架'}${api}`,'muted'));
 const links=make('div',null,'actions');
 if(!row.manual_hidden){const a=make('a','站内查看');a.href='watch.html?id='+encodeURIComponent(row.id);links.append(a);}
 try{const u=new URL(row.src);if(u.protocol==='https:'||u.protocol==='http:'){const a=make('a','原视频');a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';links.append(a);}}catch{}
 const form=make('form');form.hidden=true;
 const title=input(row.title,500,yt),author=input(row.author,300,yt),category=input(row.category||'其他',100),desc=make('textarea'),tags=input((row.tags||[]).join(', '),2400);desc.value=row.desc||'';desc.maxLength=5000;desc.rows=4;title.required=true;category.required=true;
 form.append(label(yt?'标题（YouTube 自动更新）':'标题',title),label(yt?'作者（YouTube 自动更新）':'作者',author),label('分类',category),label('原创推荐语 / 摘要',desc),label('标签（逗号分隔）',tags));
 const save=make('button','保存','primary');save.type='submit';form.append(save,button('取消',()=>{form.hidden=true;}));
 form.onsubmit=e=>{e.preventDefault();run(async()=>{await action(row,'edit',{title:title.value,author:author.value,category:category.value.trim(),desc:desc.value,tags:[...new Set(tags.value.split(/[,，]/).map(t=>t.trim()).filter(Boolean))]});await loadVideos();msg('修改已保存。');});};
 links.append(button('编辑',()=>{form.hidden=!form.hidden;}),button(row.manual_hidden?'恢复':'下架',()=>run(async()=>{if(!confirm(row.manual_hidden?'解除人工下架？平台不可用的视频仍可能无法显示。':'确定下架此视频？'))return;await action(row,row.manual_hidden?'restore':'hide');await loadVideos();msg('状态已更新。');})),button('永久删除',()=>run(async()=>{if(row.src==='novashare-upload:'+row.id){if(window.parent!==window&&new URLSearchParams(location.search).get('embed')==='1'){window.parent.postMessage({type:'yori-studio-hosted'},location.origin);}else location.href='admin-hosted-videos.html';return;}if(!confirm('永久删除站内记录？可能同时删除相关观看历史，且无法撤销。'))return;if(prompt('请输入 DELETE 确认永久删除')!=='DELETE')return;await action(row,'delete');await loadVideos();msg('视频记录已删除。');}),'danger'));
 card.append(links,form);return card;
}
async function loadVideos(){const rows=await rpc('novashare_admin_videos',{p_query:$('search').value.trim(),p_filter:$('filter').value,p_offset:offset});$('videos').replaceChildren(...rows.map(videoCard));if(!rows.length)$('videos').append(make('p','没有匹配的视频。'));$('page').textContent=`第 ${offset/50+1} 页`; $('prev').disabled=offset===0;$('next').disabled=rows.length<50;}
const kinds={report:'内容举报',copyright:'版权投诉',privacy:'隐私请求',delete_account:'注销账号申请'}, statuses={pending:'待处理',reviewing:'处理中',closed:'已关闭'};
function requestCard(row){const card=make('article',null,'entry');card.append(make('h3',kinds[row.kind]||row.kind),make('p',`${statuses[row.status]||row.status} · ${new Date(row.created_at).toLocaleString()}`,'muted'),make('p','提交人账号 ID：'+row.user_id,'muted'),make('p',row.target||'无目标链接'),make('p',row.detail,'detail'));const actions=make('div',null,'actions');for(const s of Object.keys(statuses)){const b=button(statuses[s],()=>run(async()=>{if(!await rpc('novashare_admin_request_status',{p_id:row.id,p_status:s}))throw Error('请求不存在');await loadRequests();msg('请求状态已更新。');}));b.disabled=s===row.status;actions.append(b);}card.append(actions);return card;}
async function loadRequests(){const rows=await rpc('novashare_admin_requests',{p_offset:roffset});$('requests').replaceChildren(...rows.map(requestCard));if(!rows.length)$('requests').append(make('p','暂无请求。'));$('rpage').textContent=`第 ${roffset/50+1} 页`;$('rprev').disabled=roffset===0;$('rnext').disabled=rows.length<50;}
function tab(next){run(async()=>{mode=next;$('videosPanel').hidden=mode!=='videos';$('requestsPanel').hidden=mode!=='requests';$('videosTab').classList.toggle('primary',mode==='videos');$('requestsTab').classList.toggle('primary',mode==='requests');await (mode==='videos'?loadVideos():loadRequests());msg('');});}
$('videosTab').onclick=()=>tab('videos');$('requestsTab').onclick=()=>tab('requests');$('find').onclick=()=>run(async()=>{offset=0;await loadVideos();});$('search').onkeydown=e=>{if(e.key==='Enter')$('find').click();};$('filter').onchange=()=>{$('find').click();};$('prev').onclick=()=>run(async()=>{offset=Math.max(0,offset-50);await loadVideos();});$('next').onclick=()=>run(async()=>{offset+=50;await loadVideos();});$('rprev').onclick=()=>run(async()=>{roffset=Math.max(0,roffset-50);await loadRequests();});$('rnext').onclick=()=>run(async()=>{roffset+=50;await loadRequests();});
db.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){ $('panel').hidden=true;$('videos').replaceChildren();$('requests').replaceChildren();msg('已退出登录，请重新登录管理员账号。'); }});
(async()=>{try{const {data,error}=await db.auth.getUser();if(error||!data.user||data.user.is_anonymous){msg('请先登录管理员账号。');return;}if(!await rpc('novashare_is_admin')){msg('你没有管理员权限。');return;}$('panel').hidden=false;if(new URLSearchParams(location.search).get('tab')==='requests'){mode='requests';$('videosPanel').hidden=true;$('requestsPanel').hidden=false;$('videosTab').classList.remove('primary');$('requestsTab').classList.add('primary');await loadRequests();}else await loadVideos();msg('');}catch(e){err(e);}})();
})();
