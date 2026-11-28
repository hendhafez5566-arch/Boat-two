'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useBrand } from './BrandContext';
import { useLocale } from './locale';
import { NavIcon } from './NavIcon';
import { api, setSession } from '../../lib/api';
export function AuthExperience({
  register = false,
  invitation = false,
}: {
  register?: boolean;
  invitation?: boolean;
}) {
  const brand = useBrand(),
    { t, toggle } = useLocale(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [visible, setVisible] = useState(false);
  const joining = register && (!!brand || invitation);
  const [policy,setPolicy]=useState<{selfRegistration:boolean;trialPlanCode:string;trialDays:number}|null>(null);
  const [policyFailed,setPolicyFailed]=useState(false);
  useEffect(()=>{if(!register||joining)return;const controller=new AbortController();void api<{selfRegistration:boolean;trialPlanCode:string;trialDays:number}>('/auth/registration-policy',{signal:controller.signal}).then(setPolicy).catch(()=>{if(!controller.signal.aborted)setPolicyFailed(true);});return()=>controller.abort();},[register,joining]);
  const closed=register&&!joining&&policy?.selfRegistration===false;
  const [token, setToken] = useState('');
  const [setup,setSetup]=useState(false),lock=useRef(false);
  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get('token') ?? '');
  }, []);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(lock.current||closed)return;
    setError('');
    const f = new FormData(e.currentTarget);
    if(register&&f.get('password')!==f.get('confirmRegistrationPassword')){setError(t('كلمتا المرور غير متطابقتين','Passwords do not match'));return;}
    if(setup&&f.get('newPassword')!==f.get('confirmPassword')){setError(t('كلمتا المرور غير متطابقتين','Passwords do not match'));return;}
    lock.current=true;setBusy(true);
    try {
      const session = await api<{ accessToken: string; refreshToken: string }>(
        joining ? '/auth/accept-invitation' : register ? '/auth/register' : '/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: f.get('email'),
            password: f.get('password'),
            ...(setup&&!register?{newPassword:f.get('newPassword')}:{}),
            ...(register
              ? {
                  fullName: f.get('fullName'),
                  ...(joining
                    ? { token: f.get('invitation') }
                    : { workspaceName: f.get('workspaceName') }),
                }
              : {}),
            ...(brand ? { brandHostname: brand.hostname } : {}),
          }),
        },
      );
      setSession(session);
      window.location.assign(register && !joining ? '/dashboard/onboarding' : '/dashboard');
    } catch (err) {
      const e=err as Error & {details?:{code?:string}};
      if(!register&&e.details?.code==='PASSWORD_CHANGE_REQUIRED'){setSetup(true);setError('');}
      else {
        const known:Record<string,string>={'Invalid email or password':t('البريد الإلكتروني أو كلمة المرور غير صحيحة','Invalid email or password'),'Email already registered':t('البريد الإلكتروني مسجل بالفعل','Email already registered'),'Self-registration is currently closed':t('التسجيل الذاتي مغلق حاليًا','Self-registration is currently closed'),'Registration is temporarily unavailable':t('التسجيل غير متاح مؤقتًا','Registration is temporarily unavailable'),'Too many authentication attempts; try again in five minutes':t('محاولات كثيرة. حاول بعد خمس دقائق','Too many authentication attempts; try again in five minutes')};
        setError(known[e.message]??t('تعذّر إكمال العملية. تحقق من البيانات وحاول مرة أخرى.','Could not complete the request. Check your details and try again.'));
      }
    }finally{lock.current=false;setBusy(false);}
  }
  return (
    <main className="auth-experience auth-v2">
      <section className="auth-story">
        <Link href="/" className="brand">
          {brand?.logoUrl ? (
            <img src={brand.logoUrl} alt="" width={44} height={44} />
          ) : (
            <span className="brand-mark">
              <NavIcon name="flows" />
            </span>
          )}
          <strong>{brand?.name ?? 'Boat Two'}</strong>
        </Link>
        <div className="auth-story-copy">
          <h2>{brand?.widgetTitle ?? t('أدِر محادثاتك من مكان واحد', 'Manage your conversations in one place')}</h2>
          <p>
            {t(
              'تابع محادثات العملاء مع فريقك، ونظّم بياناتهم، وصمّم الردود الآلية.',
              'Handle customer conversations as a team, organize contacts and build automated replies.',
            )}
          </p>
        </div>
      </section>
      <section className="auth-form-panel">
        <button className="btn locale-switch" onClick={toggle}>
          العربية / English
        </button>
        <div className="auth-form-content">
          <h1>
            {joining
              ? t('انضم إلى فريقك', 'Join your team')
              : register
                ? t('لنبدأ بشركتك', 'Let’s start with your business')
                : t('تسجيل الدخول', 'Sign in')}
          </h1>
          <p className="muted">
            {joining
              ? t(
                  'استخدم الدعوة التي أرسلها مسؤول شركتك.',
                  'Use the invitation sent by your workspace administrator.',
                )
              : register
                ? t(
                    'خطوتك الأولى نحو محادثات أفضل.',
                    'Your first step toward better conversations.',
                  )
                : t('مساحة عملك وفريقك في انتظارك.', 'Your workspace and team are ready for you.')}
          </p>
          {register&&!joining&&policy&&<p className="notice" role="status">{closed?t('التسجيل الذاتي مغلق حاليًا. تواصل مع إدارة المنصة.','Self-registration is currently closed. Contact platform administration.'):policy.trialDays>0?t('فترة تجريبية لمدة '+policy.trialDays+' يومًا دون دفع مسبق.','A '+policy.trialDays+'-day trial with no upfront payment.'):t('ابدأ بالباقة المجانية.','Start on the free plan.')}</p>}
          {register&&!joining&&policyFailed&&<p className="muted">{t('تعذر تحميل تفاصيل الفترة التجريبية. يتم التحقق من السياسة عند التسجيل.','Trial details unavailable. Registration policy is checked on submission.')}</p>}
          <form className="stack" onSubmit={submit}>
            {register && (
              <label>
                {t('اسمك الكامل', 'Full name')}
                <input name="fullName" required maxLength={120} autoComplete="name" />
              </label>
            )}
            {register && !joining && (
              <label>
                {t('اسم الشركة', 'Company name')}
                <input name="workspaceName" required maxLength={120} autoComplete="organization" />
              </label>
            )}
            {joining ? (
              <label>
                {t('رمز الدعوة', 'Invitation token')}
                <input
                  name="invitation"
                  required
                  minLength={10}
                  autoComplete="off"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
              </label>
            ) : (
              <label>
                {t('البريد الإلكتروني', 'Email address')}
                <input
                  name="email"
                  type="email"
                  dir="ltr"
                  required
                  autoComplete="username"
                  placeholder="you@company.com"
                />
              </label>
            )}
            <label>
              {setup?t('كلمة المرور المؤقتة','Temporary password'):t('كلمة المرور', 'Password')}
              <div className="password-field">
                <input
                  name="password"
                  type={visible ? 'text' : 'password'}
                  required
                  minLength={register ? 8 : 1}
                  maxLength={128}
                  autoComplete={register ? 'new-password' : 'current-password'}
                />
                <button type="button" aria-pressed={visible} aria-label={visible ? t('إخفاء كلمة المرور', 'Hide password') : t('إظهار كلمة المرور', 'Show password')} onClick={() => setVisible(!visible)}>
                  {visible ? t('إخفاء', 'Hide') : t('إظهار', 'Show')}
                </button>
              </div>
            </label>
            {register&&<label>{t('تأكيد كلمة المرور','Confirm password')}<input name="confirmRegistrationPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128}/></label>}
            {setup&&!register&&<>
              <p role="status" className="notice">{t('أول تسجيل دخول: اختر كلمة مرور خاصة بك قبل فتح مساحة العمل.','First sign-in: choose your own password before accessing the workspace.')}</p>
              <label>{t('كلمة المرور الجديدة','New password')}<input name="newPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128}/></label>
              <label>{t('تأكيد كلمة المرور الجديدة','Confirm new password')}<input name="confirmPassword" type="password" autoComplete="new-password" required minLength={8} maxLength={128}/></label>
            </>}
            {register && (
              <p className="muted">
                {t(
                  'استخدم 8 أحرف على الأقل وكلمة مرور فريدة.',
                  'Use at least 8 characters and a unique password.',
                )}
              </p>
            )}
            {error && (
              <p role="alert" className="notice error">
                {error}
              </p>
            )}
            <button className="btn btn-primary auth-submit" disabled={busy||closed}>
              {busy
                ? t('جارٍ المتابعة…', 'Continuing…')
                : joining
                  ? t('قبول الدعوة', 'Accept invitation')
                  : register
                    ? t('إنشاء مساحة العمل', 'Create workspace')
                    : setup?t('تعيين كلمة المرور والدخول','Set password and sign in'):t('تسجيل الدخول', 'Sign in')}
            </button>
          </form>
          {!register&&<p className="auth-switch"><Link href="/account-email?kind=reset">{t('نسيت كلمة المرور؟','Forgot password?')}</Link> · <Link href="/account-email?kind=verify">{t('تأكيد البريد الإلكتروني','Verify email')}</Link></p>}
          <p className="auth-switch">
            {register ? t('لديك حساب؟', 'Already have an account?') : t('جديد هنا؟', 'New here?')}{' '}
            <Link href={register ? '/login' : '/register'}>
              {register
                ? t('تسجيل الدخول', 'Sign in')
                : brand
                  ? t('الانضمام بدعوة', 'Join with an invitation')
                  : t('أنشئ مساحة عمل', 'Create a workspace')}
            </Link>
          </p>
          <p className="auth-footnote">
            {t(
              'بيانات كل شركة معزولة. لا يمنح النطاق وحده صلاحية الدخول.',
              'Each workspace stays isolated. A domain alone never grants access.',
            )}
          </p>
        </div>
      </section>
    </main>
  );
}
