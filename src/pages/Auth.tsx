import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, logoSrc } from '../lib';

const G = <svg width="16" height="16" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>;

const Brand = ({ sub }: { sub: string }) => <div style={{ marginBottom: 24 }}>
  <div className="eyebrow">Aṣani HQ</div>
  <h1 style={{ marginTop: 8, fontSize: 32 }}>{sub}</h1>
</div>;
const Frame = ({ children }: { children: any }) => <div className="auth">
  <div className="art"><img src={logoSrc('light')} alt="Aṣani" /></div>
  <div className="panel"><div className="box">{children}</div></div>
</div>;

const ERRORS: Record<string, string> = {
  not_invited: 'That Google account has not been invited yet. Ask an admin to add you.',
  google: 'Google sign-in did not finish. Try again.',
};

export function Login() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [status, setStatus] = useState<any>(null);
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(ERRORS[params.get('error') || ''] || null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api('/auth/status').then(s => { if (s.needsSetup) nav('/setup'); setStatus(s); }); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api('/auth/login', { body: { email, password } }); location.href = '/'; } catch (e: any) { setErr(e.message); setBusy(false); }
  };
  return <Frame>
    <Brand sub="Welcome back." />
    {err && <div className="error" style={{ marginBottom: 14 }}>{err}</div>}
    {status?.google && <><a className="btn ghost" style={{ width: '100%', height: 40 }} href="/api/auth/google">{G} Continue with Google</a><div className="divider">or</div></>}
    <form className="stack" onSubmit={submit}>
      <label className="field">Email<input className="input" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required /></label>
      <label className="field">Password<input className="input" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
      <button className="btn" style={{ height: 40, marginTop: 6 }} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
    <p className="small muted" style={{ marginTop: 18 }}>Forgotten your password? Ask an admin for a reset link.</p>
  </Frame>;
}

export function Setup() {
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState<string | null>(null);
  const [status, setStatus] = useState<any>(null);
  useEffect(() => { api('/auth/status').then(setStatus); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { await api('/auth/setup', { body: form }); location.href = '/'; } catch (e: any) { setErr(e.message); }
  };
  if (status && !status.needsSetup) return <Frame><Brand sub="Already set up." /><a className="btn" style={{ width: '100%' }} href="/login">Go to sign in</a></Frame>;
  return <Frame>
    <Brand sub="Create the first account." />
    {status && !status.setupEmailSet && <div className="notice" style={{ marginBottom: 14 }}>Add a SETUP_EMAIL secret in Cloudflare first (see the setup guide).</div>}
    {err && <div className="error" style={{ marginBottom: 14 }}>{err}</div>}
    <form className="stack" onSubmit={submit}>
      <label className="field">Your name<input className="input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} required /></label>
      <label className="field">Email (must match SETUP_EMAIL)<input className="input" type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} required /></label>
      <label className="field">Password<input className="input" type="password" minLength={10} autoComplete="new-password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} required /><span className="help">At least 10 characters.</span></label>
      <button className="btn" style={{ height: 40, marginTop: 6 }}>Create account</button>
    </form>
  </Frame>;
}

export function Invite() {
  const { token } = useParams();
  const [info, setInfo] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState(''); const [password, setPassword] = useState('');
  const [status, setStatus] = useState<any>(null);
  useEffect(() => {
    api(`/auth/invite/${token}`).then(i => { setInfo(i); setName(i.name || ''); }).catch(e => setErr(e.message));
    api('/auth/status').then(setStatus);
  }, [token]);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { await api(`/auth/invite/${token}`, { body: { name, password } }); location.href = '/'; } catch (e: any) { setErr(e.message); }
  };
  return <Frame>
    <Brand sub={info ? `Welcome in, ${info.email}` : 'Your invite'} />
    {err && <div className="error" style={{ marginBottom: 14 }}>{err}</div>}
    {info && <>
      {status?.google && <><a className="btn ghost" style={{ width: '100%', height: 40 }} href="/api/auth/google">{G} Join with Google</a>
        <p className="small muted" style={{ textAlign: 'center' }}>Use the Google account for {info.email}.</p><div className="divider">or set a password</div></>}
      <form className="stack" onSubmit={submit}>
        <label className="field">Your name<input className="input" value={name} onChange={e => setName(e.target.value)} required /></label>
        <label className="field">Password<input className="input" type="password" minLength={10} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} required /><span className="help">At least 10 characters.</span></label>
        <button className="btn" style={{ height: 40 }}>Join Aṣani HQ</button>
      </form>
    </>}
  </Frame>;
}
