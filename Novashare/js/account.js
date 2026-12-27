(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const initial = window.novaAuthInitial || {fragment:location.hash,query:location.search};
  delete window.novaAuthInitial;
  const params = new URLSearchParams(initial.query), fragment = new URLSearchParams(initial.fragment.slice(1));
  const recovery = params.get('mode') === 'recovery' || fragment.get('type') === 'recovery';
  const callbackError = fragment.has('error') || params.has('error');
  const base = new URL('account.html', location.href);
  const callback = mode => { const u = new URL(base); u.searchParams.set('mode',mode); return u.href; };
  const next = params.get('next') || '';
  const destination = () => /^(?:create-community|new-thread|thread|community|discuss|profile|browse|index|report|messages|users|share-image|share-video|share-article|contact|watch|image|article)\.html(?:\?[^#]*)?$/.test(next) ? next : 'index.html';
  const key = String(window.NOVA_AUTH_CONFIG?.turnstileSiteKey || '').trim();
  let mode = 'login', busy = false, ready = false, recoverySession = false, recoveryEvent = false, token = '', widget = null;
  const sentAt = new Map();
  const verifyMode = () => mode === 'verifySignup' || mode === 'verifyRecovery';
  const cooldownKey = (email, recovery) => (recovery ? 'recovery:' : 'signup:') + email.trim().toLowerCase();
  const remaining = () => Math.max(0, Math.ceil(((sentAt.get(cooldownKey(el('email').value, mode==='verifyRecovery')) || 0) + 60000 - Date.now())/1000));
  const markSent = (email, recovery) => sentAt.set(cooldownKey(email,recovery),Date.now());
  const message = text => {el('status').textContent = text;};
  const needsCaptcha = () => !!key && mode !== 'recovery';
  const controls = () => {el('submit').disabled = busy || !ready || (mode === 'recovery' && !recoverySession) || (needsCaptcha() && !token); document.querySelectorAll('[data-mode]').forEach(b=>b.disabled=busy); const b=el('resendCode'); const seconds=remaining(); b.hidden=!verifyMode(); b.disabled=busy||!ready||seconds>0||(needsCaptcha()&&!token); b.textContent=seconds>0?`${seconds}秒后可重新发送`:'重新发送验证码';};
  function field(row,id,on,required=on){el(row).hidden=!on;el(id).disabled=!on;el(id).required=required;}
  function resetCaptcha(){token='';if(widget!==null && window.turnstile) window.turnstile.reset(widget);controls();}
  function show(nextMode,clear=true){
    mode=nextMode; const signup=mode==='signup', change=mode==='recovery', login=mode==='login';
    el('tabs').hidden=change;el('actions').hidden=change;el('modeTitle').hidden=signup||login;
    el('modeTitle').textContent=({forgot:'找回密码',resend:'重新发送验证邮件',recovery:'设置新密码',verifySignup:'验证邮箱',verifyRecovery:'验证密码重置码'})[mode]||'';
    field('otpRow','otp',mode==='verifySignup'||mode==='verifyRecovery');el('otp').value='';field('nickRow','nickname',signup);field('emailRow','email',!change);field('passRow','password',signup||login||change);field('confirmRow','confirmPassword',signup||change);field('consentRow','consent',signup);
    el('passwordRules').hidden=!(signup||change);el('password').autocomplete=signup||change?'new-password':'current-password';el('password').minLength=signup||change?8:0;el('confirmPassword').minLength=8;
    el('submit').textContent=({login:'登录',signup:'创建账号',forgot:'发送密码重置邮件',resend:'发送验证邮件',recovery:'保存新密码',verifySignup:'确认验证码',verifyRecovery:'验证并重置密码'})[mode];
    document.querySelectorAll('#tabs [data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
    document.querySelector('[data-mode="forgot"]').hidden=!login;document.querySelector('[data-mode="resend"]').hidden=mode==='resend'||verifyMode(); document.querySelector('[data-mode="verifySignup"]').hidden=verifyMode(); document.querySelector('[data-mode="verifyRecovery"]').hidden=verifyMode(); el('email').readOnly=false;el('backLogin').hidden=login;
    el('captcha').hidden=!needsCaptcha();el('password').value='';el('confirmPassword').value='';if(clear)message('');resetCaptcha();
  }
  if(key){const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.onload=()=>{try{if(typeof window.turnstile?.render!=='function')throw Error('Turnstile unavailable');widget=window.turnstile.render('#captcha',{sitekey:key,callback:t=>{token=t;controls();},'expired-callback':()=>{token='';controls();},'error-callback':()=>{token='';controls();message('安全验证加载失败，请刷新后重试。');}});}catch(e){token='';controls();message('安全验证初始化失败，请刷新后重试。');console.error('Turnstile initialization failed',e);}};script.onerror=()=>message('安全验证加载失败，请刷新后重试。');document.head.append(script);}
  document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{if(!busy)show(b.dataset.mode);});
  function safeError(error){const code=error?.code||'';if(code==='otp_expired'||code==='invalid_otp')return '验证码错误或已过期，请重新获取。';if(code==='email_not_confirmed')return '邮箱尚未验证，请查看邮件或重新发送验证邮件。';if(code==='invalid_credentials')return '邮箱或密码不正确。';if(code==='over_email_send_rate_limit'||code==='over_request_rate_limit'||error?.status===429)return '操作过于频繁，请稍后再试。';if(code==='captcha_failed')return '安全验证失败，请重试。';if(code==='weak_password')return '密码不符合安全要求，请使用更强的密码。';if(code==='signup_disabled')return '暂未开放注册，请联系开发者。';if(code==='same_password')return '新密码不能与原密码相同。';if(code==='user_already_exists')return '如已注册，请登录或找回密码。';return '操作未成功，请检查网络或稍后重试。';}
  show(recovery?'recovery':params.get('mode')==='signup'?'signup':'login');
  if(typeof db==='undefined'){message('登录服务暂不可用，请刷新重试。');return;}
  db.auth.onAuthStateChange((event,session)=>{if(event==='PASSWORD_RECOVERY'&&session){recoveryEvent=true;recoverySession=true;if(recovery){message('请输入新密码。');controls();}}});
  try{FL.mountNav('');}catch(e){console.warn('Navigation unavailable');}
  (async()=>{try{const r=await db.auth.getSession();if(r.error)throw r.error;const session=r.data?.session;ready=true;if(recovery){recoverySession=!callbackError&&!!session&&(recoveryEvent||(fragment.get('type')==='recovery'&&!!fragment.get('access_token')&&session.access_token===fragment.get('access_token')));message(recoverySession?'请输入新密码。':'重置链接无效或已过期，请返回登录页重新申请。');if(!recoverySession){el('actions').hidden=false;el('backLogin').hidden=false;el('backLogin').onclick=()=>location.replace('account.html');}}else if(callbackError){message('邮件链接无效或已过期，请重新发送验证邮件或登录。');}else if(session&&!session.user.is_anonymous){location.replace(destination());return;}else if(params.get('mode')==='confirmed'){message('请登录；如尚未验证，请先查看邮箱。');}}catch{message('无法连接登录服务，请刷新重试。');}controls();})();
  el('email').addEventListener('input',controls);
  setInterval(controls,1000);
  el('resendCode').onclick=async()=>{
    if(!verifyMode()||el('resendCode').disabled)return;
    const email=el('email').value.trim(), isRecovery=mode==='verifyRecovery';
    if(!email||!el('email').checkValidity()){message('请输入有效邮箱。');return;}
    busy=true;controls();message('正在重新发送…');
    const options=key?{captchaToken:token}:{};
    try{
      const r=isRecovery ? await db.auth.resetPasswordForEmail(email,{...options,redirectTo:callback('recovery')}) : await db.auth.resend({type:'signup',email,options:{...options,emailRedirectTo:callback('confirmed')}});
      if(r.error)throw r.error;markSent(email,isRecovery);el('otp').value='';message('如该账号符合条件，新的验证码已请求发送，请检查邮箱。');
    }catch(error){message(safeError(error));}finally{busy=false;resetCaptcha();}
  };
  el('form').onsubmit=async e=>{
    e.preventDefault();if(busy||!ready||el('submit').disabled)return;
    const email=el('email').value.trim(),password=el('password').value,nickname=el('nickname').value.trim();
    if(mode==='signup'&&(!nickname||Array.from(nickname).length>30)){message('请输入1至30字的昵称。');return;}
    if(['signup','recovery'].includes(mode)&&(password.length<8||password!==el('confirmPassword').value)){message('密码至少8位，且两次输入必须一致。');return;}
    if(mode==='signup'&&!el('consent').checked)return;
    if(['signup','recovery'].includes(mode)&&(!/[A-Za-z]/.test(password)||!/[0-9]/.test(password)||/^(?:password|qwerty|abc123|123456|admin|letmein|welcome|iloveyou)[0-9!@#$%^&*]*$/i.test(password))){message('请使用至少8位、包含英文字母和数字的密码，避免常见弱密码。');return;}
    busy=true;controls();message('正在处理…');const options=key?{captchaToken:token}:{};
    try{
      if(mode==='login'){const r=await db.auth.signInWithPassword({email,password,options});if(r.error)throw r.error;location.replace(destination());return;}
      if(mode==='signup'){const check=await db.rpc('nova_check_nickname',{v:nickname});if(check.error)throw check.error;if(check.data!=='ok'){message(check.data==='taken'?'该昵称已被使用，请更换。':'昵称不符合规则，不能使用官方保留名称或不可见字符。');return;}const r=await db.auth.signUp({email,password,options:{...options,emailRedirectTo:callback('confirmed'),data:{nickname}}});if(r.error)throw r.error;if(r.data?.session){location.replace(destination());return;}markSent(email,false);show('verifySignup',false);message('如该邮箱可以注册，验证码将发送至你的邮箱。请输入邮件中的6位数字。');}
      else if(mode==='forgot'){const r=await db.auth.resetPasswordForEmail(email,{...options,redirectTo:callback('recovery')});if(r.error)throw r.error;markSent(email,true);show('verifyRecovery',false);message('如果该邮箱存在对应账号，密码重置验证码将发送到邮箱。');}
      else if(mode==='resend'){const r=await db.auth.resend({type:'signup',email,options:{...options,emailRedirectTo:callback('confirmed')}});if(r.error)throw r.error;markSent(email,false);show('verifySignup',false);message('如果该账号尚待验证，验证码将重新发送。');}
      else if(mode==='verifySignup'||mode==='verifyRecovery'){
        const code=el('otp').value.trim(), isRecovery=mode==='verifyRecovery';
        if(!/^\d{6}$/.test(code)){message('请输入6位数字验证码。');return;}
        const r=await db.auth.verifyOtp({email,token:code,type:isRecovery?'recovery':'email',options});
        if(r.error)throw r.error;
        if(!r.data?.session||r.data.session.user?.is_anonymous)throw Error('No verified session');
        if(isRecovery){recoverySession=true;show('recovery',false);message('验证码正确，请设置新密码。');}
        else {location.replace(destination());return;}
      }
      else if(mode==='recovery'){if(!recoverySession)throw Error('No recovery session');const r=await db.auth.updateUser({password});if(r.error)throw r.error;const out=await db.auth.signOut({scope:'local'});if(out.error)throw out.error;location.replace('account.html?mode=reset-done');return;}
    }catch(error){message(safeError(error));}finally{busy=false;resetCaptcha();}
  };
  if(params.get('mode')==='reset-done')message('密码已更新，请使用新密码登录。');
})();
