'use client';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {useLocale} from '../../components/product/locale';
import {api,setSession} from '../../lib/api';
type Kind='verify'|'reset';
export default function AccountEmail(){
 const {t,language,toggle}=useLocale();
 const [kind,setKind]=useState<Kind>('reset'),[token,setToken]=useState(''),[ready,setReady]=useState<boolean|null>(null),[statusError,setStatusError]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState(false);
 const lock=useRef(false);
 async function check(){setStatusError(false);setReady(null);try{setReady((await api<{available:boolean}>('/auth/account-email/status')).available)}catch{setStatusError(true)}}
 useEffect(()=>{
  const query=new URLSearchParams(window.location.search),fragment=new URLSearchParams(window.location.hash.slice(1));
  setKind((fragment.get('kind')??query.get('kind'))==='verify'?'verify':'reset');
  const value=fragment.get('token')??'';if(value){setToken(value);window.history.replaceState(null,'',window.location.pathname);}
  void check();
 },[]);
 async function submit(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();if(lock.current||(!token&&ready!==true))return;setError('');
  const form=new FormData(e.currentTarget),password=String(form.get('password')??'');
  if(token&&kind==='reset'&&password!==form.get('confirmPassword')){setError(t('كلمتا المرور غير متطابقتين','Passwords do not match'));return;}
  lock.current=true;setBusy(true);
  try{
   await api('/auth/account-email/'+(token?'complete':'request'),{method:'POST',body:JSON.stringify(token?{kind,token,...(kind==='reset'?{password}:{})}:{kind,email:form.get('email'),language})});
   if(token&&kind==='reset')setSession(null);
   setDone(true);
  }catch{setError(token?t('تعذر استخدام الرابط. ربما انتهت صلاحيته؛ اطلب رابطًا جديدًا.','Could not use the link. It may have expired; request a new one.'):t('تعذر قبول الطلب الآن. حاول مرة أخرى لاحقًا.','Could not accept the request. Try again later.'))}
  finally{lock.current=false;setBusy(false)}
 }
 return <main className="auth-experience auth-v2"><section className="auth-story"><Link className="brand" href="/login">Boat Two</Link><div className="auth-story-copy"><h2>{t('أمان حسابك','Account security')}</h2><p>{t('روابط خاصة تُستخدم مرة واحدة خلال 30 دقيقة.','Private links can be used once within 30 minutes.')}</p></div></section><section className="auth-form-panel"><button className="btn locale-switch" onClick={toggle}>العربية / English</button><div className="auth-form-content">
 <h1>{kind==='reset'?t('استعادة كلمة المرور','Reset password'):t('تأكيد البريد الإلكتروني','Verify email')}</h1>
 {done?<p className="notice" role="status">{token?(kind==='reset'?t('تم تغيير كلمة المرور وإلغاء الجلسات السابقة. سجل الدخول مجددًا.','Password changed and previous sessions revoked. Sign in again.'):t('تم تأكيد البريد الإلكتروني.','Email verified.')):t('إذا كان الحساب مؤهلاً فسيتم إرسال رابط إلى بريده. تحقق من البريد والرسائل غير المرغوب فيها.','If the account is eligible, a link will be sent to its email. Check your inbox and spam folder.')}</p>:<>
 {!token&&ready===false&&<p className="notice" role="status">{t('خدمة البريد غير مفعّلة حاليًا. تواصل مع الدعم.','Email service is not currently enabled. Contact support.')}</p>}
 {!token&&statusError&&<p className="notice error" role="alert">{t('تعذر التحقق من خدمة البريد.','Could not check email availability.')} <button type="button" className="btn" onClick={()=>void check()}>{t('إعادة المحاولة','Retry')}</button></p>}
 <form className="stack" onSubmit={submit}>
 {!token?<label>{t('البريد الإلكتروني','Email address')}<input name="email" type="email" dir="ltr" required maxLength={254} autoComplete="email"/></label>:kind==='reset'?<><label>{t('كلمة المرور الجديدة','New password')}<input name="password" type="password" required minLength={8} maxLength={128} autoComplete="new-password"/></label><label>{t('تأكيد كلمة المرور','Confirm password')}<input name="confirmPassword" type="password" required minLength={8} maxLength={128} autoComplete="new-password"/></label></>:<p>{t('اضغط لتأكيد ملكية البريد.','Click to confirm your email ownership.')}</p>}
 {error&&<p className="notice error" role="alert">{error}</p>}
 <button className="btn btn-primary auth-submit" disabled={busy||(!token&&ready!==true)}>{busy?t('جارٍ المتابعة…','Continuing…'):token?t('تأكيد','Confirm'):t('طلب رابط','Request link')}</button>
 {token&&<button type="button" className="btn" onClick={()=>{setToken('');setError('')}} disabled={busy}>{t('طلب رابط جديد','Request a new link')}</button>}
 </form></>}
 <p className="auth-switch"><Link href="/login">{t('العودة إلى تسجيل الدخول','Back to sign in')}</Link></p>
 </div></section></main>
}
