(() => {
  'use strict';
  const e = id => document.getElementById(id);
  const msg = text => { e('status').textContent = text; };
  const note = text => { e('mineStatus').textContent = text; };
  const labels = {draft:'未完成提交',checking:'自动安全审核中',review:'等待人工复核',rejected:'审核未通过',published:'已发布',hidden:'已下架',deleting:'删除未完成'};
  const finalStates = new Set(['review','rejected','published','hidden']);
  let user = null, mode = 'external', draft = null, busy = false, previewUrl = null;
  FL.mountNav('create');

  function setMode(m) {
    mode = m === 'original' ? 'original' : 'external';
    for (const k of ['external','original']) e(k).setAttribute('aria-pressed', String(k === mode));
    e('externalFields').hidden = mode !== 'external';
    e('originalFields').hidden = false;
    e('author').required = e('source').required = mode === 'external';
    e('title').required = mode === 'original';
    e('file').required = true;
  }
  function controls() {
    for (const k of ['external','original','submit']) e(k).disabled = busy || !!draft || !user;
    e('form').hidden = !user || !!draft;
    e('resumePanel').hidden = !user || !draft;
    e('resumeFile').disabled = busy;
    e('retry').disabled = e('cancelRetry').disabled = busy || !user;
    for (const b of e('list').querySelectorAll('button')) b.disabled = busy || !user;
  }
  for (const k of ['external','original']) e(k).onclick = () => { if (!busy && !draft) setMode(k); };
  setMode('external'); controls();
  function url(v) {
    if (!v.trim()) return null;
    const x = safeImageHttps(v.trim());
    if (!x) throw Error('请填写有效 HTTPS 地址。');
    return x;
  }
  function fileOk(f) { return f && ['image/jpeg','image/png','image/webp'].includes(f.type) && f.size > 0 && f.size <= 5242880; }
  function clearPreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null; e('preview').hidden = true; e('preview').removeAttribute('src');
  }
  e('file').onchange = () => {
    clearPreview(); const f = e('file').files[0];
    if (fileOk(f)) { previewUrl = URL.createObjectURL(f); e('preview').src = previewUrl; e('preview').hidden = false; }
    else if (f) msg('仅支持不超过 5 MB 的 JPG、PNG、WebP。');
  };
  function describe(status) {
    return ({review:'已通过自动安全审核，等待管理员复核。',rejected:'审核未通过，图片不会公开。',checking:'系统正在自动审核，暂时无需再次提交。',published:'作品已发布。',hidden:'作品已下架。'})[status] || '提交尚未完成。';
  }
  async function mine() {
    if (!user) return;
    const uid = user.id;
    const {data,error} = await db.from('image_posts').select('id,title,status,mode,storage_path').eq('user_id',uid).order('created_at',{ascending:false}).limit(50);
    if (!user || user.id !== uid) return;
    if (error) throw error;
    e('mine').hidden = false; e('list').replaceChildren();
    for (const r of data || []) {
      const line = document.createElement('p');
      line.textContent = (r.title || '未命名图片') + ' · ' + (labels[r.status] || '状态待确认') + ' ';
      if (r.status === 'published') {
        const a = document.createElement('a'); a.href = 'image.html?id='+encodeURIComponent(r.id); a.textContent='查看'; line.append(a);
      }
      if (r.status === 'draft') {
        const b = document.createElement('button'); b.type='button'; b.textContent='重新提交';
        b.onclick = () => run(async () => {
          if (draft && draft.id !== r.id) clearDraft();
          if (!draft) {
            e('form').reset(); clearPreview();
            draft = {id:r.id,path:r.storage_path || (uid+'/'+r.id+'/image'),title:r.title,uploaded:false,file:null};
          }
          e('resumeTitle').textContent = draft.title || '未命名图片';
          controls(); e('resumePanel').scrollIntoView({block:'nearest'});
          await finish(null);
        });
        line.append(b);
      }
      e('list').append(line);
    }
    if (!(data || []).length) e('list').textContent = '暂无图片投稿。';
    controls();
  }
  function clearDraft() {
    draft = null; e('resumeFile').value = ''; e('resumeTitle').textContent = '';
    e('resumeStatus').textContent = ''; controls();
  }
  async function refreshMine() {
    try { await mine(); } catch (err) { note('投稿列表刷新失败：'+(err?.message || '请刷新页面')); }
  }
  async function currentState(id, uid) {
    const r = await db.from('image_posts').select('id,status,storage_path').eq('id',id).eq('user_id',uid).maybeSingle();
    if (r.error || !r.data) throw r.error || Error('未找到当前账号的投稿。');
    return r.data;
  }
  async function functionError(err) {
    let detail = '', code = '';
    const response = err?.context;
    if (response && typeof response.status === 'number') code = ' HTTP '+response.status;
    if (response && typeof response.clone === 'function') {
      try {
        const body = await response.clone().json();
        const value = body?.error || body?.message;
        if (typeof value === 'string') detail = value.slice(0,240);
      } catch { /* Non-JSON response: do not expose raw content. */ }
    }
    return '自动安全审核请求失败'+code+'。'+(detail ? ' '+detail : ' '+(err?.message || '请稍后重试。'));
  }
  function showResult(status) {
    const text = describe(status);
    clearDraft(); e('form').reset(); clearPreview(); setMode(mode);
    msg(text); note(text);
  }
  async function finish(file) {
    if (!draft || !user) throw Error('请先选择要重新提交的作品。');
    const d = draft, uid = user.id;
    const active = () => user?.id === uid && draft === d;
    const report = text => { if (active()) { e('resumeStatus').textContent = text; note(text); msg(text); } };
    report('正在检查投稿状态…');
    const before = await currentState(d.id,uid);
    if (!active()) return;
    if (finalStates.has(before.status) || before.status === 'checking') { showResult(before.status); return; }
    if (before.status !== 'draft') throw Error('该投稿当前无法重新提交，请刷新列表。');
    if (before.storage_path) d.path = before.storage_path;
    // Only retry the existing private image path. Never overwrite an uploaded object.
    if (d.path !== uid+'/'+d.id+'/image') throw Error('草稿图片路径异常，请联系管理员。');
    if (file && !d.uploaded) {
      if (!fileOk(file)) throw Error('请选择不超过 5 MB 的 JPG、PNG 或 WebP 原图片。');
      report('正在上传图片…');
      const result = await db.storage.from('novashare-images').upload(d.path,file,{upsert:false,contentType:file.type,cacheControl:'60'});
      if (!active()) return;
      if (result.error && !/already exists|duplicate/i.test(result.error.message || '')) throw result.error;
      d.uploaded = true; d.file = null;
    }
    report('已发送自动安全审核请求，正在等待结果…');
    let result;
    try { result = await db.functions.invoke('image-moderation',{body:{id:d.id}}); }
    catch (err) { result = {error:err}; }
    if (!active()) return;
    // The database is authoritative, including when the response is lost after a successful transition.
    let after = null;
    try { after = await currentState(d.id,uid); } catch { /* keep the original error visible */ }
    if (!active()) return;
    if (after && (finalStates.has(after.status) || after.status === 'checking')) { showResult(after.status); return; }
    if (result.error) throw Error(await functionError(result.error));
    if (after?.status === 'draft') throw Error('审核服务已响应，但投稿仍未进入审核流程。请重试；若持续失败，请联系管理员检查审核服务。');
    throw Error('暂时无法确认审核结果，请刷新投稿列表后再操作。');
  }
  async function run(fn) {
    if (busy || !user) return;
    busy = true; controls();
    try { await fn(); }
    catch (err) {
      if (user) {
        const text = err?.message || '提交失败，请重试。';
        msg(text); note(text);
        if (draft) e('resumeStatus').textContent = text+' 如图片尚未上传，可选择原图片后重新提交。';
      }
    } finally {
      busy = false; controls();
      if (user) await refreshMine();
    }
  }
  e('form').onsubmit = ev => {
    ev.preventDefault();
    run(async () => {
      if (draft) return;
      const f = e('file').files[0];
      if (!fileOk(f)) throw Error('请选择有效图片。');
      if (!e('rights').checked) throw Error('请先确认拥有分享和上传权利。');
      const uid = user.id, id = crypto.randomUUID();
      const row = {id,user_id:uid,mode,title:e('title').value.trim()||'未命名图片',author:mode==='original'?'新成员':e('author').value.trim(),description:e('description').value.trim(),category:e('category').value.trim()||'其他',tags:[...new Set(e('tags').value.split(/[,，]/).map(x=>x.trim()).filter(Boolean))].slice(0,12),source_url:mode==='external'?url(e('source').value):null,preview_url:null,author_url:mode==='external'?url(e('authorUrl').value):null,rights_confirmed:true};
      msg('正在创建投稿…');
      const r = await db.from('image_posts').insert(row);
      if (r.error) throw r.error;
      if (!user || user.id !== uid) return;
      draft = {id,path:uid+'/'+id+'/image',title:row.title,uploaded:false,file:f};
      e('resumeTitle').textContent = row.title; controls();
      e('resumePanel').scrollIntoView({block:'nearest'});
      await finish(f);
    });
  };
  e('retry').onclick = () => run(() => finish(e('resumeFile').files[0] || draft?.file || null));
  e('cancelRetry').onclick = () => {
    if (busy) return;
    clearDraft(); e('form').reset(); clearPreview(); setMode(mode);
    msg('已返回新投稿。未完成的作品仍保留在我的图片投稿中。'); note('未完成的作品可重新提交。');
  };
  e('refreshMine').onclick = () => run(async () => { note('已请求刷新投稿状态。'); });
  db.auth.onAuthStateChange(event => {
    if (event === 'SIGNED_OUT') {
      user = null; clearDraft(); clearPreview(); e('form').reset(); e('mine').hidden=true; e('list').replaceChildren(); msg('已退出登录，请重新登录。'); controls();
    }
  });
  (async () => {
    try {
      const {data,error} = await db.auth.getUser();
      if (error || !data.user || data.user.is_anonymous) {
        msg('请先登录账号再分享图片。'); const a=document.createElement('a'); a.href='account.html'; a.textContent=' 登录'; e('status').append(a); return;
      }
      user=data.user; controls(); msg('已登录。投稿在审核通过前不会公开。'); await refreshMine();
    } catch { msg('无法检查登录状态，请刷新。'); }
  })();
})();
