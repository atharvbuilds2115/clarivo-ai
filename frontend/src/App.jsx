import { useEffect, useRef, useState } from 'react'
import {
  GoogleAuthProvider, browserLocalPersistence, browserSessionPersistence,
  createUserWithEmailAndPassword, onAuthStateChanged, sendEmailVerification, sendPasswordResetEmail,
  setPersistence, signInWithEmailAndPassword, signInWithPopup, signOut, updateProfile,
} from 'firebase/auth'
import {
  LayoutDashboard, FolderKanban, Plus, ClipboardCheck, Users, Settings,
  LogOut, Search, Bell, ChevronRight, ArrowLeft, Check, SkipForward,
  Copy, Trash2, Edit3, MessageSquareText, BriefcaseBusiness, Menu, X,
  UserRound, ShieldCheck, Clock3, Sparkles, Eye, EyeOff, CheckCircle2,
  CircleHelp, ClipboardList, Bot, FileCheck2, Zap, Target, Download,
  RefreshCw, ArrowRight, Save, CircleCheck
} from 'lucide-react'
import './App.css'
import './Auth.css'
import { auth, firebaseConfigured } from './firebase'
import ProjectBriefDocument from './ProjectBriefDocument.jsx'

const API = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '')
const API_CONNECTION_ERROR = 'Can’t reach the Clarivo API. Check the service status and try again.'
const COPYRIGHT_YEAR = new Date().getFullYear()

async function api(path, options = {}) {
  let token
  if (localStorage.getItem('clarivo_auth_mode') === 'firebase') {
    if (!auth || !auth.currentUser) throw new Error('Your Firebase session is unavailable. Sign in again.')
    token = await auth.currentUser.getIdToken()
  } else {
    token = localStorage.getItem('clarivo_token') || sessionStorage.getItem('clarivo_token')
  }
  return fetch(`${API}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers },
  }).then(async (res) => {
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      if (res.status >= 500 && !data.detail) throw new Error(API_CONNECTION_ERROR)
      throw new Error(data.detail || `API request failed (${res.status})`)
    }
    return data
  }).catch(error => {
    if (error instanceof TypeError) {
      throw new Error(API_CONNECTION_ERROR)
    }
    throw error
  })
}

function firebaseErrorMessage(error) {
  const messages = {
    'auth/email-already-in-use': 'An account with this email already exists.',
    'auth/invalid-credential': 'Email or password is incorrect.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/operation-not-allowed': 'This sign-in method is not enabled in Firebase.',
    'auth/popup-closed-by-user': 'Google sign-in was cancelled.',
    'auth/too-many-requests': 'Too many attempts. Wait a moment and try again.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/weak-password': 'Choose a stronger password.',
    'auth/network-request-failed': 'Could not reach Firebase. Check your connection and try again.',
  }
  return messages[error?.code] || 'Firebase authentication failed. Check your account and try again.'
}

function setFirebaseSession() {
  localStorage.setItem('clarivo_auth_mode', 'firebase')
  localStorage.removeItem('clarivo_token')
  sessionStorage.removeItem('clarivo_token')
}

function BrandLogo({ className = '' }) {
  return <img className={`clarivo-logo ${className}`} src="/clarivo-logo.png" alt="Clarivo AI — From Confusion to Clarity" />
}

function Login({ onLogin, onRegister, initialError }) {
  const [role, setRole] = useState('user')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [remember, setRemember] = useState(true)
  const [error, setError] = useState(initialError || '')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState('')

  async function submit(e, demo) {
    e?.preventDefault?.()
    if (!demo && (!email.trim() || !password)) {
      setError('Enter your email address and password to sign in.')
      return
    }
    setLoading(demo || 'login')
    setError('')
    setNotice('')
    try {
      if (demo) {
        localStorage.setItem('clarivo_auth_mode', 'local')
        if (auth?.currentUser) await signOut(auth)
        const data = await api(`/auth/demo/${demo}`, { method: 'POST', body: JSON.stringify({}) })
        localStorage.setItem('clarivo_token', data.access_token)
        sessionStorage.removeItem('clarivo_token')
        await onLogin(data.user)
      } else if (firebaseConfigured && auth) {
        await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence)
        const credential = await signInWithEmailAndPassword(auth, email.trim(), password)
        await credential.user.getIdToken(true)
        setFirebaseSession()
        const authorizedUser = await api('/auth/me')
        await onLogin(authorizedUser)
      } else {
        localStorage.setItem('clarivo_auth_mode', 'local')
        const data = await api('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: email.trim(), password, role }),
        })
        if (remember) {
          localStorage.setItem('clarivo_token', data.access_token)
          sessionStorage.removeItem('clarivo_token')
        } else {
          sessionStorage.setItem('clarivo_token', data.access_token)
          localStorage.removeItem('clarivo_token')
        }
        await onLogin(data.user)
      }
    } catch (err) {
      setError(err.code ? firebaseErrorMessage(err) : err.message)
    } finally {
      setLoading('')
    }
  }

  async function googleSignIn() {
    setLoading('google')
    setError('')
    setNotice('')
    try {
      await setPersistence(auth, browserLocalPersistence)
      await signInWithPopup(auth, new GoogleAuthProvider())
      setFirebaseSession()
      const authorizedUser = await api('/auth/me')
      await onLogin(authorizedUser)
    } catch (err) {
      setError(err.code ? firebaseErrorMessage(err) : err.message)
    } finally {
      setLoading('')
    }
  }

  async function resetPassword() {
    setError('')
    setNotice('')
    if (!email.trim()) {
      setError('Enter your email address first.')
      return
    }
    if (!firebaseConfigured || !auth) {
      setNotice('Password reset requires Firebase Authentication to be configured for this workspace.')
      return
    }
    setLoading('reset')
    try {
      await sendPasswordResetEmail(auth, email.trim())
      setNotice('If an account exists for this address, Firebase has sent a password reset email.')
    } catch (err) {
      setError(firebaseErrorMessage(err))
    } finally {
      setLoading('')
    }
  }

  return (
    <div className="login-shell">
      <section className="login-brand">
        <div className="clarivo-wordmark"><BrandLogo /></div>
        <div className="brand-copy"><span className="brand-kicker">CLARITY FOR EVERY PROJECT</span><h1>Turn conversations<br/>into clear direction.</h1><p>Bring every client idea into focus with structured requirements, thoughtful questions, and a brief your whole team can act on.</p></div>
        <div className="brand-visual">
          <div className="visual-orbit orbit-one"></div><div className="visual-orbit orbit-two"></div>
          <div className="visual-card card-a"><div className="visual-card-icon"><MessageSquareText /></div><div><small>CLIENT MESSAGE</small><b>“We need a simple way to manage bookings…”</b></div><span className="message-dot"></span></div>
          <div className="visual-connector"><i/><i/><i/></div>
          <div className="visual-card card-b"><div className="visual-card-icon teal"><ClipboardCheck /></div><div><small>PROJECT BRIEF</small><b>Clear scope, aligned team.</b><span className="visual-check"><CheckCircle2/> Goals & deliverables defined</span><span className="visual-check"><CheckCircle2/> Open questions identified</span></div></div>
        </div>
        <div className="brand-foot"><span><CheckCircle2/> Clear requirements</span><span><CheckCircle2/> Confident delivery</span></div>
      </section>
      <main className="login-panel">
        <form className="login-card" onSubmit={e => submit(e)}>
          <div className="mobile-wordmark"><BrandLogo /></div>
          <p className="eyebrow">WELCOME BACK</p>
          <h2>Sign in to your workspace</h2>
          <p className="login-subtitle">Pick up where you left off and move your projects forward.</p>
          {!firebaseConfigured && <div className="role-picker">
            {[
              ['user', 'User', UserRound],
              ['employee', 'Employee', BriefcaseBusiness],
              ['admin', 'Admin', ShieldCheck],
            ].map(([value, label, Icon]) => (
              <button type="button" key={value} className={role === value ? 'active' : ''} onClick={() => setRole(value)}>
                <Icon size={16} /> {label}
              </button>
            ))}
          </div>}
          <label>Email address<input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com" /></label>
          <label>Password<div className="password-field"><input type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your password" /><button className="visibility-toggle" type="button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div></label>
          <div className="login-options"><label className="remember-option"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)}/><span>Remember me</span></label><button type="button" className="forgot-link" disabled={!!loading} onClick={resetPassword}>Forgot password?</button></div>
          {error && <div className="form-error">{error}</div>}
          {notice && <div className="form-notice"><CircleHelp size={15}/>{notice}</div>}
          <button className="primary login-button" disabled={!!loading}>{loading === 'login' ? <><span className="button-spinner"/>Signing in…</> : <>Sign in <ChevronRight size={17}/></>}</button>
          {firebaseConfigured && <><div className="auth-divider"><span>OR</span></div><button type="button" className="google-signin-button" disabled={!!loading} onClick={googleSignIn}><span className="google-mark">G</span>{loading === 'google' ? 'Connecting to Google…' : 'Continue with Google'}</button></>}
          <div className="register-prompt"><span>New to Clarivo?</span><button type="button" onClick={onRegister}>Create your account</button></div>
          <div className="demo-divider"><span>QUICK DEMO ACCESS</span></div>
          <div className="demo-grid">
            <button type="button" disabled={!!loading} onClick={(e) => submit(e, 'user')}><UserRound/>{loading==='user'?'Signing in…':'Demo User'}</button>
            <button type="button" disabled={!!loading} onClick={(e) => submit(e, 'employee')}><BriefcaseBusiness/>{loading==='employee'?'Signing in…':'Demo Employee'}</button>
            <button type="button" disabled={!!loading} onClick={(e) => submit(e, 'admin')}><ShieldCheck/>{loading==='admin'?'Signing in…':'Demo Admin'}</button>
          </div>
          <p className="demo-caption">Demo sessions are securely issued by the local Clarivo API.</p>
        </form>
      </main>
    </div>
  )
}

function Registration({ onLogin, onSignIn }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '', terms: false })
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (form.name.trim().length < 2) return setError('Enter your full name.')
    if (!form.email.trim()) return setError('Enter a valid email address.')
    if (form.password.length < 8) return setError('Your password must be at least 8 characters.')
    if (form.password.length > 72) return setError('Your password must be 72 characters or fewer.')
    if (form.password !== form.confirm) return setError('Your passwords do not match.')
    if (!form.terms) return setError('Accept the terms and conditions to continue.')
    setLoading(true)
    try {
      if (firebaseConfigured && auth) {
        await setPersistence(auth, browserLocalPersistence)
        const credential = await createUserWithEmailAndPassword(auth, form.email.trim(), form.password)
        await updateProfile(credential.user, { displayName: form.name.trim() })
        await sendEmailVerification(credential.user)
        setFirebaseSession()
        await onLogin(await api('/auth/me'))
      } else {
        localStorage.setItem('clarivo_auth_mode', 'local')
        const data = await api('/auth/register', {
          method: 'POST',
          body: JSON.stringify({ name: form.name.trim(), email: form.email.trim(), password: form.password, terms_accepted: form.terms }),
        })
        localStorage.setItem('clarivo_token', data.access_token)
        await onLogin(data.user)
      }
    } catch (err) {
      setError(err.code ? firebaseErrorMessage(err) : err.message)
    } finally {
      setLoading(false)
    }
  }

  return <div className="login-shell registration-shell">
    <section className="login-brand">
      <div className="clarivo-wordmark"><BrandLogo /></div>
      <div className="brand-copy"><span className="brand-kicker">A CLEARER WAY TO WORK</span><h1>Make every project<br/>start with clarity.</h1><p>Create a free workspace to shape client requests into actionable plans and aligned deliverables.</p></div>
      <div className="brand-foot"><span><CheckCircle2/> Your own project workspace</span><span><CheckCircle2/> AI-guided clarification</span></div>
    </section>
    <main className="login-panel"><form className="login-card register-card" onSubmit={submit}>
      <div className="mobile-wordmark"><BrandLogo /></div>
      <p className="eyebrow">GET STARTED</p><h2>Create your account</h2><p className="login-subtitle">Set up your workspace and bring your next project into focus.</p>
      <label>Full name<input autoComplete="name" value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder="Your full name"/></label>
      <label>Email address<input type="email" autoComplete="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})} placeholder="you@company.com"/></label>
      <label>Password<div className="password-field"><input type={show?'text':'password'} autoComplete="new-password" value={form.password} onChange={e=>setForm({...form,password:e.target.value})} placeholder="At least 8 characters"/><button className="visibility-toggle" type="button" aria-label={show?'Hide password':'Show password'} onClick={()=>setShow(!show)}>{show?<EyeOff size={17}/>:<Eye size={17}/>}</button></div></label>
      <label>Confirm password<input type={show?'text':'password'} autoComplete="new-password" value={form.confirm} onChange={e=>setForm({...form,confirm:e.target.value})} placeholder="Re-enter your password"/></label>
      <label className="terms-option"><input type="checkbox" checked={form.terms} onChange={e=>setForm({...form,terms:e.target.checked})}/><span>I agree to the terms and conditions.</span></label>
      {error&&<div className="form-error">{error}</div>}
      <button className="primary login-button" disabled={loading}>{loading?<><span className="button-spinner"/>Creating account…</>:'Create your account'}{!loading&&<ChevronRight size={17}/>}</button>
      <div className="register-prompt"><span>Already have an account?</span><button type="button" onClick={onSignIn}>Sign in</button></div>
    </form></main>
  </div>
}

function Sidebar({ user, page, setPage, open, setOpen, onLogout }) {
  const nav = user.role === 'admin'
    ? [['dashboard','Overview',LayoutDashboard],['projects','All Projects',FolderKanban],['users','User Management',Users],['brief','New Brief',Plus]]
    : user.role === 'employee'
      ? [['dashboard','Overview',LayoutDashboard],['projects','Assigned Projects',FolderKanban],['reviews','Reviews',ClipboardCheck]]
      : [['dashboard','Overview',LayoutDashboard],['projects','My Projects',FolderKanban],['brief','Create Brief',Plus],['history','Project History',Clock3]]
  return (
    <>
      {open && <button className="mobile-overlay" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="sidebar-brand"><BrandLogo className="sidebar-logo" /><button aria-label="Close navigation" onClick={() => setOpen(false)}><X /></button></div>
        <nav>{nav.map(([id, label, Icon]) => <button key={id} className={page === id ? 'active' : ''} onClick={() => { setPage(id); setOpen(false) }}><Icon size={18} /><span>{label}</span></button>)}</nav>
        <div className="sidebar-bottom">
          <button onClick={() => setPage('settings')}><Settings size={18} /><span>Settings</span></button>
          <button className="sidebar-logout" onClick={onLogout}><LogOut size={18} /><span>Log out</span></button>
          <div className="profile"><div className="avatar">{user.name?.charAt(0)}</div><div><b>{user.name}</b><span>{user.role}</span></div></div>
        </div>
      </aside>
    </>
  )
}

function StatCard({ icon: Icon, label, value, tone }) {
  return <article className="stat-card"><div className={`stat-icon ${tone}`}><Icon /></div><div><span>{label}</span><strong>{value}</strong></div></article>
}

function ProjectTable({ projects, setPage, setSelected }) {
  const [query, setQuery] = useState('')
  const filtered = projects.filter(p => p.title.toLowerCase().includes(query.toLowerCase()))
  return (
    <section className="card recent-card">
      <div className="card-head"><div><p className="eyebrow">WORKSPACE</p><h3>Recent projects</h3></div><div className="table-search"><Search size={16} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search projects" /></div></div>
      {filtered.length ? <div className="project-table">
        <div className="table-row table-header"><span>Project</span><span>Category</span><span>Status</span><span>Updated</span><span /></div>
        {filtered.map(project => <button className="table-row" key={project.id} onClick={() => { setSelected(project); setPage('project') }}>
          <span className="project-name"><div className="project-icon">{project.title.charAt(0)}</div><b>{project.title}</b></span>
          <span>{project.category}</span><span><em className={`status ${project.status === 'Complete' ? 'complete' : ''}`}>{project.status}</em></span>
          <span>{project.updated_at ? new Date(project.updated_at).toLocaleDateString() : 'Today'}</span><ChevronRight size={16} />
        </button>)}
      </div> : <div className="empty-state"><FolderKanban /><h3>No projects found</h3><p>Create a project brief to get started.</p></div>}
    </section>
  )
}

function Dashboard({ user, stats, projects, setPage, setSelected }) {
  return (
    <div className="page">
      <header className="topbar"><div><p className="eyebrow">{user.role === 'admin' ? 'ADMIN WORKSPACE' : user.role === 'employee' ? 'EMPLOYEE WORKSPACE' : 'YOUR WORKSPACE'}</p><h1>Welcome back, {user.name?.split(' ')[0]}</h1></div><div className="top-actions"><button className="icon-button"><Bell size={19} /><i /></button></div></header>
      <div className="stats-grid">
        <StatCard icon={FolderKanban} label="Total projects" value={stats.total_projects || 0} tone="blue" />
        <StatCard icon={ClipboardCheck} label="Completed briefs" value={stats.completed_briefs || 0} tone="teal" />
        <StatCard icon={Clock3} label="Pending reviews" value={stats.pending_reviews || 0} tone="amber" />
        {user.role === 'admin' && <StatCard icon={Users} label="Registered users" value={stats.total_users || 0} tone="purple" />}
      </div>
      <button className="create-banner" onClick={() => setPage(user.role === 'user' ? 'brief' : 'projects')}>
        <div className="create-icon"><Plus /></div><div><b>{user.role === 'user' ? 'Create a new project brief' : 'Open project workspace'}</b><span>{user.role === 'user' ? 'Turn a client message into a clear, actionable brief' : 'Review and manage your current work'}</span></div><ChevronRight />
      </button>
      <ProjectTable projects={projects} setPage={setPage} setSelected={setSelected} />
    </div>
  )
}

function BriefBuilder({ setPage, refresh }) {
  const [step, setStep] = useState(1)
  const [form, setForm] = useState({ title: '', category: 'Website Development', description: '', idea: '' })
  const [project, setProject] = useState(null)
  const [questions, setQuestions] = useState([])
  const [answers, setAnswers] = useState([])
  const [current, setCurrent] = useState(0)
  const [answer, setAnswer] = useState('')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  async function createProject() {
    if (!form.title.trim() || !form.description.trim()) { setError('Project title and client message are required.'); return }
    setLoading(true); setError('')
    try {
      const created = await api('/projects', { method: 'POST', body: JSON.stringify(form) })
      setProject(created)
      const generated = await api(`/projects/${created.id}/questions`, { method: 'POST' })
      setQuestions(generated.questions)
      setAnswers(generated.questions.map(q => ({ id: q.id, question: q.question, answer: '' })))
      setStep(2)
    } catch (err) { setError(err.message) } finally { setLoading(false) }
  }

  function saveAnswer(skipped = false) {
    if (!answer.trim() && !skipped) return
    const next = [...answers]
    next[current] = { ...next[current], answer: skipped ? 'Skipped' : answer.trim() }
    setAnswers(next)
    setAnswer('')
    if (current < questions.length - 1) setCurrent(current + 1)
    else generate(next)
  }

  async function generate(nextAnswers) {
    setLoading(true); setError('')
    try {
      const generated = await api(`/projects/${project.id}/generate`, { method: 'POST', body: JSON.stringify({ answers: nextAnswers }) })
      setResult(generated)
      setStep(3)
      refresh?.()
    } catch (err) { setError(err.message) } finally { setLoading(false) }
  }

  function editAnswer(index) { setCurrent(index); setAnswer(answers[index]?.answer === 'Skipped' ? '' : answers[index]?.answer || '') }

  return (
    <div className="page builder-page">
      <header className="topbar"><div><button className="back-button" onClick={() => setPage('dashboard')}><ArrowLeft size={16} /> Back</button><h1>Create project brief</h1></div></header>
      {step !== 3 && <div className="stepper"><div className={step >= 1 ? 'active' : ''}><b>1</b><span>Project information</span></div><i /><div className={step >= 2 ? 'active' : ''}><b>2</b><span>Clarifying questions</span></div><i /><div><b>3</b><span>Project brief</span></div></div>}
      {step === 1 && <section className="builder-card">
        <div className="builder-section-head"><div className="step-icon"><BriefcaseBusiness /></div><div><p className="eyebrow">STEP 1 OF 2</p><h2>Tell us about the project</h2><p>Paste the client’s message exactly as received. We’ll identify what needs clarification.</p></div></div>
        <div className="form-grid">
          <label>Project title<input value={form.title} onChange={e => setForm({...form,title:e.target.value})} placeholder="e.g. Acme E-commerce Website" /></label>
          <label>Category<select value={form.category} onChange={e => setForm({...form,category:e.target.value})}>{['Website Development','Mobile Application','E-commerce','Software Development','UI/UX Design','Digital Marketing','Other'].map(x => <option key={x}>{x}</option>)}</select></label>
          <label className="full">Original client message<textarea value={form.description} onChange={e => setForm({...form,description:e.target.value})} placeholder="Paste the client’s message or project description..." /><small>{form.description.length} characters</small></label>
          <label className="full">Your own project idea <span>(optional)</span><textarea value={form.idea} onChange={e => setForm({...form,idea:e.target.value})} placeholder="Add context about your interpretation or proposed approach..." /></label>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="builder-actions"><button className="secondary" onClick={() => setPage('dashboard')}>Cancel</button><button className="primary" onClick={createProject} disabled={loading}>{loading ? 'Analyzing...' : 'Generate questions'} <Sparkles size={16} /></button></div>
      </section>}
      {step === 2 && <section className="chat-card">
        <div className="chat-head"><div><p className="eyebrow">CLARIVO AI IS ASKING</p><h2>{project?.title}</h2></div><span>{current + 1} / {questions.length}</span></div>
        <div className="progress"><i style={{width:`${((current+1)/questions.length)*100}%`}} /></div>
        <div className="chat-content"><div className="ai-avatar"><Sparkles /></div><div className="ai-message"><b>{questions[current]?.question}</b><p>{questions[current]?.why}</p></div></div>
        <textarea className="answer-input" value={answer} onChange={e => setAnswer(e.target.value)} placeholder="Type your answer..." />
        {error && <div className="form-error">{error}</div>}
        <div className="chat-actions"><button className="secondary" onClick={() => current > 0 ? setCurrent(current - 1) : null} disabled={current === 0}><ArrowLeft size={16} /> Back</button><button className="skip" onClick={() => saveAnswer(true)}><SkipForward size={16} /> Skip</button><button className="primary" onClick={() => saveAnswer()} disabled={loading}>{loading ? 'Generating...' : current === questions.length - 1 ? 'Generate brief' : 'Submit answer'} <ChevronRight size={16} /></button></div>
        <div className="answer-list">{answers.map((a,i) => <button key={i} className={i === current ? 'active' : ''} onClick={() => editAnswer(i)}><span>{i+1}</span><b>{a.answer ? a.answer : 'Unanswered'}</b></button>)}</div>
      </section>}
      {step === 3 && result && <BriefView project={project} result={result} />}
    </div>
  )
}

function BriefView({ project, result }) {
  const [brief, setBrief] = useState(result.brief)
  const [edit, setEdit] = useState(false)
  const [tab, setTab] = useState('brief')
  const [deliverables, setDeliverables] = useState(result.deliverables)
  const [clarifications, setClarifications] = useState(result.clarifications)
  async function save() { await api(`/projects/${project.id}/brief`, { method: 'PUT', body: JSON.stringify({ brief }) }); setEdit(false) }
  async function updateDeliverables(next) { setDeliverables(next); await api(`/projects/${project.id}/deliverables`, { method: 'PUT', body: JSON.stringify({ deliverables: next }) }) }
  async function updateClarifications(next) { setClarifications(next); await api(`/projects/${project.id}/clarifications`, { method: 'PUT', body: JSON.stringify({ clarifications: next }) }) }
  const progress = deliverables.length ? Math.round(deliverables.filter(d => d.completed).length / deliverables.length * 100) : 0

  return <section className="brief-result">
    <div className="brief-head"><div><p className="eyebrow">PROJECT BRIEF</p><h2>{project.title}</h2></div><div><button className="secondary" onClick={() => setEdit(!edit)}><Edit3 size={16} /> {edit ? 'Cancel' : 'Edit brief'}</button>{edit && <button className="primary" onClick={save}>Save changes</button>}<button className="icon-button" onClick={() => navigator.clipboard.writeText(JSON.stringify(brief,null,2))}><Copy /></button></div></div>
    <div className="content-tabs"><button className={tab==='brief'?'active':''} onClick={() => setTab('brief')}>Brief</button><button className={tab==='analysis'?'active':''} onClick={() => setTab('analysis')}>Requirement analysis</button><button className={tab==='deliverables'?'active':''} onClick={() => setTab('deliverables')}>Deliverables</button><button className={tab==='questions'?'active':''} onClick={() => setTab('questions')}>Client questions</button></div>
    {tab === 'brief' && <div className="brief-grid">{[
      ['project_overview','Project overview'],['project_objectives','Project objectives'],['target_audience','Target audience'],['project_scope','Project scope'],['functional_requirements','Functional requirements'],['non_functional_requirements','Non-functional requirements'],['required_features','Required features'],['technical_requirements','Technical requirements'],['timeline','Timeline and deadlines'],['deliverables','Deliverables'],['constraints','Constraints'],['pending_decisions','Pending decisions']
    ].map(([key,label]) => <article className="brief-section" key={key}><h3>{label}</h3>{edit ? <textarea value={Array.isArray(brief[key]) ? brief[key].join('\n') : brief[key]} onChange={e => setBrief({...brief,[key]:Array.isArray(brief[key])?e.target.value.split('\n'):e.target.value})} /> : Array.isArray(brief[key]) && brief[key].length ? <ul>{brief[key].map((x,i)=><li key={i}>{x}</li>)}</ul> : <p>{brief[key] || 'To be confirmed'}</p>}</article>)}</div>}
    {tab === 'analysis' && <div className="analysis-grid">{['confirmed','unclear','missing'].map(type => <article className="analysis-card" key={type}><h3 className={type}>{type.toUpperCase()}</h3>{(result.requirements?.[type] || []).length ? result.requirements[type].map((x,i)=><div className="evidence" key={i}><b>{x.item}</b>{x.evidence && <p>Evidence: {x.evidence}</p>}</div>) : <p className="muted">None identified</p>}</article>)}</div>}
    {tab === 'deliverables' && <div className="task-card"><div className="progress-row"><b>Completion</b><span>{progress}%</span></div><div className="progress"><i style={{width:`${progress}%`}} /></div>{deliverables.map((d,i)=><div className="task-row" key={d.id}><button onClick={() => updateDeliverables(deliverables.map((x,j)=>j===i?{...x,completed:!x.completed}:x))} className={d.completed?'checked':''}>{d.completed && <Check />}</button><input value={d.title} onChange={e => updateDeliverables(deliverables.map((x,j)=>j===i?{...x,title:e.target.value}:x))} /><button className="plain-danger" onClick={() => updateDeliverables(deliverables.filter((_,j)=>j!==i))}><Trash2 /></button></div>)}<button className="secondary add-task" onClick={() => updateDeliverables([...deliverables,{id:Date.now(),title:'New deliverable',completed:false}])}><Plus size={16}/> Add deliverable</button></div>}
    {tab === 'questions' && <div className="questions-card">{clarifications.map((q,i)=><div className="question-row" key={q.id}><button className={q.answered?'answered':''} onClick={() => updateClarifications(clarifications.map((x,j)=>j===i?{...x,answered:!x.answered}:x))}>{q.answered && <Check />}</button><div><em>{q.priority} priority</em><input value={q.question} onChange={e => updateClarifications(clarifications.map((x,j)=>j===i?{...x,question:e.target.value}:x))} /></div><button className="icon-button" onClick={() => navigator.clipboard.writeText(q.question)}><Copy /></button></div>)}</div>}
  </section>
}

function ProjectsPage({ user, projects, setPage, setSelected, refresh }) {
  const [query,setQuery]=useState('')
  const [filter,setFilter]=useState('All')
  const filtered=projects.filter(p=>(filter==='All'||p.status===filter)&&p.title.toLowerCase().includes(query.toLowerCase()))
  async function remove(p) { if(confirm(`Delete "${p.title}"?`)){await api(`/projects/${p.id}`,{method:'DELETE'});refresh()} }
  return <div className="page"><header className="topbar"><div><p className="eyebrow">PROJECT WORKSPACE</p><h1>{user.role==='employee'?'Assigned projects':user.role==='admin'?'All projects':'Project history'}</h1></div>{user.role==='user'&&<button className="primary" onClick={()=>setPage('brief')}><Plus size={17}/> Create brief</button>}</header>
    <section className="card history-card"><div className="card-head"><div className="table-search"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search projects"/></div><select value={filter} onChange={e=>setFilter(e.target.value)}><option>All</option><option>Draft</option><option>Complete</option></select></div>
    {filtered.length?<div className="history-grid">{filtered.map(p=><article className="project-card" key={p.id}><div className="project-card-head"><div className="project-icon">{p.title.charAt(0)}</div><button onClick={()=>remove(p)}><Trash2/></button></div><h3>{p.title}</h3><p>{p.category}</p><div><em className={`status ${p.status==='Complete'?'complete':''}`}>{p.status}</em><span>{p.review_status}</span></div><button onClick={()=>{setSelected(p);setPage('project')}}>Open project <ChevronRight/></button></article>)}</div>:<div className="empty-state"><FolderKanban/><h3>No projects yet</h3><p>{user.role==='user'?'Create your first project brief.':'Projects assigned to you will appear here.'}</p></div>}
  </section></div>
}

function ProjectPage({ project, user, refresh, setPage }) {
  const result = project?.brief ? {
    brief: project.brief,
    requirements: project.requirements,
    deliverables: project.deliverables,
    clarifications: project.clarifications,
  } : null
  const [review,setReview]=useState(project?.review_status||'Pending')
  const [comment,setComment]=useState('')
  async function updateReview(){ await api(`/projects/${project.id}/review`,{method:'PUT',body:JSON.stringify({review_status:review,comment})});refresh();setComment('') }
  if(!result) return <div className="page"><button className="back-button" onClick={()=>setPage('projects')}><ArrowLeft/> Back</button><div className="empty-state"><ClipboardCheck/><h3>Brief not generated yet</h3></div></div>
  return <div className="page"><header className="topbar"><div><button className="back-button" onClick={()=>setPage('projects')}><ArrowLeft size={16}/> Back</button><h1>{project.title}</h1></div></header><BriefView project={project} result={result}/>
  {user.role==='employee'&&<section className="review-panel"><h3>Employee review</h3><select value={review} onChange={e=>setReview(e.target.value)}>{['Pending','In Review','Changes Requested','Approved'].map(x=><option key={x}>{x}</option>)}</select><textarea value={comment} onChange={e=>setComment(e.target.value)} placeholder="Add feedback for the project owner..." /><button className="primary" onClick={updateReview}>Submit review</button></section>}
  </div>
}

function AdminUsers() {
  const [users,setUsers]=useState([])
  useEffect(()=>{
    let active=true
    async function loadUsers(){const result=await api('/admin/users');if(active)setUsers(result)}
    loadUsers()
    return ()=>{active=false}
  },[])
  async function update(id,body){await api(`/admin/users/${id}`,{method:'PUT',body:JSON.stringify(body)});setUsers(await api('/admin/users'))}
  return <div className="page"><header className="topbar"><div><p className="eyebrow">ADMINISTRATION</p><h1>User management</h1></div></header><section className="card history-card"><div className="admin-table"><div className="table-row table-header"><span>User</span><span>Role</span><span>Status</span><span>Action</span></div>{users.map(u=><div className="table-row" key={u.id}><span className="project-name"><div className="avatar">{u.name.charAt(0)}</div><b>{u.name}<small>{u.email}</small></b></span><select value={u.role} onChange={e=>update(u.id,{role:e.target.value})}><option value="user">User</option><option value="employee">Employee</option><option value="admin">Admin</option></select><span><em className={`status ${u.active?'complete':''}`}>{u.active?'Active':'Disabled'}</em></span><button className="secondary" onClick={()=>update(u.id,{active:!u.active})}>{u.active?'Disable':'Activate'}</button></div>)}</div></section></div>
}

const projectTypes = [
  'Website Development',
  'Mobile App Development',
  'UI/UX Design',
  'E-commerce',
  'Branding',
  'Software Development',
  'Marketing',
  'Other',
]

const sampleBrief = {
  project_overview: 'A responsive website for a neighborhood bakery to showcase its menu, share its story, and receive custom cake inquiries.',
  confirmed_requirements: ['A responsive public-facing website', 'Menu, story, and contact information', 'A form for custom cake inquiries'],
  unclear_requirements: ['Who will provide approved page copy and photography', 'Which opening hours should appear on the contact page'],
  missing_information: ['Target launch date', 'Approved page copy and photography'],
  project_scope: [
    'In scope: Public website with home, menu, story, and contact information.',
    'In scope: Custom cake inquiry form.',
    'Out of scope: Staff scheduling and inventory management.',
  ],
  key_deliverables: [
    'Approved page designs — Acceptance criteria: The client approves layouts for the agreed website pages.',
    'Responsive bakery website — Acceptance criteria: The agreed pages display and navigate correctly on desktop and mobile screens.',
    'Custom cake inquiry form — Acceptance criteria: A visitor can submit an inquiry and the bakery receives the submitted details.',
    'Website handover notes — Acceptance criteria: The client receives the agreed site access and content-update instructions.',
  ],
  timeline_and_milestones: [
    'Phase: Discovery & content; Milestone: Page list and approved content are confirmed; Duration: 1 week',
    'Phase: Design; Milestone: The client approves page layouts; Duration: 1 week',
    'Phase: Build & handover; Milestone: The agreed website and inquiry form are reviewed and handed over; Duration: 2 weeks',
  ],
  goals_and_success_metrics: ['Make the menu easy to browse on mobile', 'Enable visitors to send custom cake inquiries'],
  assumptions: ['Approved brand assets and menu information will be supplied by the bakery.'],
  constraints: ['The target launch date has not been supplied.'],
  potential_risks: ['Late page content or photography may delay design approval.'],
  client_clarification_questions: ['Who will provide final page copy and photography?', 'What launch date should the team plan toward?'],
  final_deliverables_checklist: ['Agreed pages reviewed on desktop and mobile', 'Inquiry form submission tested', 'Handover notes provided'],
  revision_policy: 'Two review rounds are included for the page designs; further rounds require written scope approval.',
}

const sampleDeliverables = [
  { id: 1, title: 'Approved page designs', description: 'Visual layouts for the agreed home, menu, story, and contact pages.', format: 'Design files', acceptance_criteria: ['The client approves layouts for the agreed website pages.'], completed: false },
  { id: 2, title: 'Responsive bakery website', description: 'A public-facing website presenting the bakery and its menu.', format: 'Responsive website', acceptance_criteria: ['The agreed pages display and navigate correctly on desktop and mobile screens.'], completed: false },
  { id: 3, title: 'Custom cake inquiry form', description: 'A form for visitors to submit custom cake inquiries.', format: 'Web form', acceptance_criteria: ['A visitor can submit an inquiry and the bakery receives the submitted details.'], completed: false },
  { id: 4, title: 'Website handover notes', description: 'Access and content-update instructions for the client.', format: 'Handover document', acceptance_criteria: ['The client receives the agreed site access and content-update instructions.'], completed: false },
]

const sampleRequirements = {
  confirmed: [
    { item: 'A responsive public-facing website', evidence: 'The sample client requests a website that works on desktop and mobile.' },
    { item: 'Menu, story, and contact information', evidence: 'The sample client asks to showcase the menu and share the bakery story.' },
    { item: 'A form for custom cake inquiries', evidence: 'The sample client asks visitors to send custom cake inquiries.' },
  ],
  unclear: [
    { item: 'Source of page copy and photography', evidence: 'The sample request does not say who will provide the final content.' },
    { item: 'Opening hours for the contact page', evidence: 'The sample request does not include bakery hours.' },
  ],
  missing: [
    { item: 'Target launch date', evidence: 'No target launch date is included in the sample request.' },
  ],
}

function UserBriefResult({ project, result, demo, onBack, onRegenerate, regenerating, generationError }) {
  const [brief, setBrief] = useState(result.brief || {})
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const documentRef = useRef(null)

  function updateSection(key, value) {
    const original = brief[key]
    setBrief(current => ({
      ...current,
      [key]: Array.isArray(original) ? value.split('\n').map(line => line.trim()).filter(Boolean) : value,
    }))
  }

  async function saveBrief() {
    if (demo) {
      setEditing(false)
      setNotice('Your demonstration edits are ready to copy or print.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await api(`/projects/${project.id}/brief`, { method: 'PUT', body: JSON.stringify({ brief }) })
      setEditing(false)
      setNotice('Your changes are saved to this brief.')
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  async function copyBrief() {
    try {
      await navigator.clipboard.writeText(documentRef.current?.getText() || '')
      setNotice('Brief copied to clipboard.')
      setError('')
    } catch {
      setError('Clipboard access is unavailable in this browser.')
    }
  }

  return <section className="user-result-wrap">
    <div className="user-result-heading">
      <button className="user-text-button" onClick={onBack}><ArrowLeft size={17} /> Back to generator</button>
      <p className="user-eyebrow">PROJECT BRIEF</p>
      <h2>{project.title}</h2>
      <p>Review the structure, clarify open points, and make this brief your own.</p>
      {demo && <div className="demo-banner"><CircleHelp size={17} /><span><b>DEMONSTRATION</b> — example content only, not generated from your project.</span></div>}
      {generationError && <div className="user-error" role="alert">{generationError}</div>}
      {error && <div className="user-error" role="alert">{error}</div>}
      {notice && <div className="user-success" role="status">{notice}</div>}
    </div>
    <div className="user-result-card brief-print-area">
      <div className="user-result-toolbar">
        <div className="user-result-actions">
          <button className="user-action-button" onClick={() => setEditing(!editing)}><Edit3 size={16} />{editing ? 'Cancel Edit' : 'Edit Brief'}</button>
          {!demo && <button className="user-action-button" onClick={saveBrief} disabled={saving}><Save size={16} />{saving ? 'Saving…' : 'Save Brief'}</button>}
          <button className="user-action-button" onClick={copyBrief}><Copy size={16} />Copy Brief</button>
          <button className="user-action-button" onClick={() => window.print()}><Download size={16} />Download PDF</button>
          {!demo && <button className="user-action-button" onClick={onRegenerate} disabled={regenerating}><RefreshCw size={16} />{regenerating ? 'Regenerating…' : 'Regenerate Brief'}</button>}
        </div>
      </div>
      <ProjectBriefDocument
        ref={documentRef}
        project={project}
        brief={brief}
        result={result}
        sample={demo}
        editing={editing}
        onUpdateSection={updateSection}
      />
    </div>
  </section>
}

function UserExperience({ user, projects, refresh, onLogout }) {
  const [form, setForm] = useState({
    clientName: '',
    projectName: '',
    category: '',
    description: '',
    goals: '',
    keyDeliverables: '',
    timeline: '',
    budgetRange: '',
    constraints: '',
  })
  const [view, setView] = useState('home')
  const [project, setProject] = useState(null)
  const [result, setResult] = useState(null)
  const [isDemo, setIsDemo] = useState(false)
  const [loading, setLoading] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [briefRevision, setBriefRevision] = useState(0)
  const [error, setError] = useState('')

  async function generateBrief(existingProject = null, updateExisting = true) {
    if ((!existingProject || updateExisting) && (!form.clientName.trim() || !form.category || !form.description.trim())) {
      setError('Add the client name, project type, and project description to continue.')
      return
    }
    setLoading(true)
    setError('')
    try {
      const projectPayload = {
        title: form.projectName.trim() || `${form.clientName.trim()} ${form.category}`,
        category: form.category,
        description: form.description.trim(),
        idea: '',
        client_name: form.clientName.trim(),
        project_name: form.projectName.trim(),
        goals: form.goals.trim(),
        key_deliverables: form.keyDeliverables.trim(),
        timeline: form.timeline.trim(),
        budget_range: form.budgetRange.trim(),
        constraints: form.constraints.trim(),
      }
      const savedProject = existingProject
        ? updateExisting
          ? await api(`/projects/${existingProject.id}`, { method: 'PUT', body: JSON.stringify(projectPayload) })
          : existingProject
        : await api('/projects', { method: 'POST', body: JSON.stringify(projectPayload) })
      setProject(savedProject)
      if (!existingProject) await refresh()
      const generated = await api(`/projects/${savedProject.id}/generate-brief`, { method: 'POST', body: JSON.stringify({}) })
      setProject(generated.project)
      setResult(generated)
      setBriefRevision(revision => revision + 1)
      setIsDemo(false)
      setView('result')
      await refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
      setRegenerating(false)
    }
  }

  function openProject(savedProject) {
    setProject(savedProject)
    setResult({
      brief: savedProject.brief || {},
      requirements: savedProject.requirements || {},
      deliverables: savedProject.deliverables || [],
      clarifications: savedProject.clarifications || [],
    })
    setIsDemo(false)
    setView('result')
  }

  function showSample() {
    setProject({ id: 'sample', title: 'Neighborhood Bakery Website', client_name: 'Willow & Rye Bakery', category: 'Website Development' })
    setResult({ brief: sampleBrief, requirements: sampleRequirements, deliverables: sampleDeliverables, clarifications: [] })
    setIsDemo(true)
    setView('result')
  }

  function backToHome() {
    setView('home')
    setError('')
  }

  if (view === 'result' && project && result) {
    return <main className="user-app" id="top">
      <UserHeader user={user} projects={projects} onLogout={onLogout} onShowSaved={() => setView('saved')} />
      <UserBriefResult
        key={`${project.id}-${isDemo ? 'demo' : 'saved'}-${briefRevision}`}
        project={project}
        result={result}
        demo={isDemo}
        onBack={backToHome}
        onRegenerate={() => { setRegenerating(true); generateBrief(project, false) }}
        regenerating={regenerating}
        generationError={error}
      />
      <UserFooter />
    </main>
  }

  if (view === 'saved') {
    return <main className="user-app" id="top">
      <UserHeader user={user} projects={projects} onLogout={onLogout} onShowSaved={() => setView('saved')} />
      <section className="saved-briefs">
        <button className="user-text-button" onClick={backToHome}><ArrowLeft size={17} /> Back to generator</button>
        <p className="user-eyebrow">YOUR WORKSPACE</p>
        <h1>My briefs</h1>
        {projects.length ? <div className="saved-brief-grid">{projects.map(item => <article className="saved-brief-card" key={item.id}>
          <div className="saved-brief-icon"><FileCheck2 size={21} /></div><div><h2>{item.title}</h2><p>{item.category} · {item.status}</p></div>
          <button className="user-text-button" onClick={() => openProject(item)}>Open brief <ArrowRight size={16} /></button>
        </article>)}</div> : <div className="saved-empty"><FileCheck2 size={35} /><h2>No saved briefs yet</h2><p>Generated project briefs will be available here.</p><button className="user-primary-button" onClick={backToHome}>Create a brief</button></div>}
      </section>
      <UserFooter />
    </main>
  }

  return <main className="user-app" id="top">
    <UserHeader user={user} projects={projects} onLogout={onLogout} onShowSaved={() => setView('saved')} />
    <section className="user-hero">
      <div className="user-hero-copy">
        <span className="user-eyebrow">FROM CONVERSATION TO CLARITY</span>
        <h1>AI Project Brief &amp; Scope Generator</h1>
        <p>Describe your project conversationally. Get a professional brief with scope, deliverables, timeline, and requirements — ready to share with your client.</p>
        <span className="generation-highlight"><CircleCheck size={16} /> One-time AI generation <i /> Structured results</span>
      </div>
      <div className="user-hero-art" aria-hidden="true"><div className="hero-art-orbit"></div><div className="hero-art-card"><span><ClipboardList size={21} /></span><div><b>Project brief</b><small>Scope, goals &amp; milestones</small></div><CircleCheck size={19} /></div><div className="hero-art-spark"><Sparkles size={22} /></div></div>
    </section>
    <section className="user-steps" aria-label="How it works">
      <article><span className="user-step-icon"><ClipboardList /></span><div><b>1. Describe the Project</b><p>Fill in the client, goals, and requirements.</p></div></article>
      <article><span className="user-step-icon"><Bot /></span><div><b>2. AI Generates Brief</b><p>Get a structured project brief in seconds.</p></div></article>
      <article><span className="user-step-icon"><FileCheck2 /></span><div><b>3. Review &amp; Share</b><p>Review, edit, copy, and download your brief.</p></div></article>
    </section>
    <div className="sample-brief-cta"><div><b>Want to see the format first?</b><span>Explore an editable, clearly labeled demonstration.</span></div><button className="user-secondary-button" onClick={showSample}><FileCheck2 size={18} /> See a Sample Brief</button></div>
    <section className="user-form-card" id="project-form">
      <div className="user-form-heading"><span className="user-form-icon"><BriefcaseBusiness size={21} /></span><div><p className="user-eyebrow">LET’S GET STARTED</p><h2>Tell us about the project</h2><p>A few details help Clarivo create a clear, useful first draft.</p></div></div>
      <form onSubmit={event => { event.preventDefault(); generateBrief(project?.status === 'Draft' ? project : null) }}>
        <div className="user-form-grid">
          <label>Client Name <span className="required-mark">*</span><input required value={form.clientName} onChange={event => setForm({ ...form, clientName: event.target.value })} placeholder="e.g., Acme Corporation" /></label>
          <label>Project Name <span className="optional-mark">Optional</span><input value={form.projectName} onChange={event => setForm({ ...form, projectName: event.target.value })} placeholder="e.g., Acme website refresh" /></label>
          <label>Project Type <span className="required-mark">*</span><select required value={form.category} onChange={event => setForm({ ...form, category: event.target.value })}><option value="">Select a project type</option>{projectTypes.map(type => <option key={type}>{type}</option>)}</select></label>
          <label className="user-field-full">Project Description <span className="required-mark">*</span><textarea required value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} placeholder="Describe what the client needs, the problem to solve, and any useful background." /></label>
          <label>Goals &amp; Success Metrics <span className="optional-mark">Optional</span><textarea value={form.goals} onChange={event => setForm({ ...form, goals: event.target.value })} placeholder="e.g., Increase qualified enquiries by 20% within three months." /></label>
          <label>Key Deliverables <span className="optional-mark">Optional</span><textarea value={form.keyDeliverables} onChange={event => setForm({ ...form, keyDeliverables: event.target.value })} placeholder="e.g., Responsive homepage, five pages, CMS setup, and handover." /></label>
          <label>Timeline <span className="optional-mark">Optional</span><input value={form.timeline} onChange={event => setForm({ ...form, timeline: event.target.value })} placeholder="e.g., Six weeks; launch by September" /></label>
          <label>Budget Range <span className="optional-mark">Optional</span><input value={form.budgetRange} onChange={event => setForm({ ...form, budgetRange: event.target.value })} placeholder="e.g., $5,000–$8,000" /></label>
          <label className="user-field-full">Requirements &amp; Constraints <span className="optional-mark">Optional</span><textarea value={form.constraints} onChange={event => setForm({ ...form, constraints: event.target.value })} placeholder="e.g., Must work with the existing CRM; client supplies copy; target WCAG 2.2 AA." /></label>
        </div>
        {error && <div className="user-error" role="alert">{error}</div>}
        <button className="user-primary-button user-generate-button" disabled={loading}>{loading ? <><span className="button-spinner" /> Generating your brief…</> : <>Generate Project Brief <Sparkles size={18} /></>}</button>
        <p className="user-form-note">Your project details are saved to your Clarivo account with the generated brief.</p>
      </form>
    </section>
    <section className="user-benefits">
      <div className="user-section-intro"><p className="user-eyebrow">A CLEARER START</p><h2>More clarity. Less busywork.</h2></div>
      <div className="user-benefit-grid">
        <article><span className="benefit-icon"><Zap /></span><h3>Ready in Seconds</h3><p>Stop spending hours formatting scope documents. AI does the initial structuring.</p></article>
        <article><span className="benefit-icon"><Target /></span><h3>Scope Creep Protection</h3><p>Clarify deliverables, exclusions, and revision limits before work begins.</p></article>
        <article><span className="benefit-icon"><BriefcaseBusiness /></span><h3>Client-Ready Format</h3><p>Professional structure with executive summary, milestones, and requirements.</p></article>
      </div>
    </section>
    <section className="user-faq">
      <div className="user-section-intro"><p className="user-eyebrow">HELP CENTER</p><h2>Frequently Asked Questions</h2></div>
      <div className="user-faq-list">
        <details><summary>What exactly do I get?</summary><p>A structured project brief covering the overview, requirements, scope, deliverables, timeline, goals, assumptions, constraints, risks, and client questions.</p></details>
        <details><summary>What project types does it support?</summary><p>Website and mobile app development, UI/UX design, e-commerce, branding, software development, marketing, and other project types.</p></details>
        <details><summary>Can I edit the brief after it’s generated?</summary><p>Yes. Edit any section, save your changes to your account, and return to the brief later.</p></details>
        <details><summary>Can I download and share my brief?</summary><p>Copy the complete brief or use Download PDF to print or save a PDF from your browser.</p></details>
        <details><summary>How does Clarivo AI identify missing requirements?</summary><p>It compares the information you provide with the details needed to define scope and marks unclear or missing points for follow-up.</p></details>
        <details><summary>How is this different from using ChatGPT?</summary><p>Clarivo organizes project details into a consistent, editable brief format with requirement status, deliverables, risks, and client clarification questions.</p></details>
      </div>
    </section>
    <UserFooter />
  </main>
}

function UserHeader({ user, projects, onLogout, onShowSaved }) {
  return <header className="user-header"><a className="user-brand" href="#top" aria-label="Clarivo AI home"><BrandLogo className="user-logo" /></a><nav><button className="user-header-link" onClick={onShowSaved}>My briefs{projects.length > 0 && <span>{projects.length}</span>}</button><span className="user-header-name">Hi, {user.name?.split(' ')[0]}</span><button className="user-logout" onClick={onLogout}><LogOut size={16} /><span>Log out</span></button></nav></header>
}

function UserFooter() {
  return <footer className="user-footer"><div className="user-footer-brand"><BrandLogo className="footer-logo" /><p>Clear project briefs start with clear conversations.</p></div><div className="user-footer-links"><a href="#privacy-policy">Privacy Policy</a><a href="#terms-of-service">Terms of Service</a></div><small>© {COPYRIGHT_YEAR} Clarivo AI. All rights reserved.</small></footer>
}

function App() {
  const [user,setUser]=useState(null)
  const [loading,setLoading]=useState(()=>Boolean(
    localStorage.getItem('clarivo_auth_mode') === 'firebase'
      ? firebaseConfigured && auth
      : localStorage.getItem('clarivo_token') || sessionStorage.getItem('clarivo_token'),
  ))
  const [authScreen,setAuthScreen]=useState('login')
  const [authError,setAuthError]=useState(()=>localStorage.getItem('clarivo_auth_mode')==='firebase'&&(!firebaseConfigured||!auth)?'Firebase sign-in is no longer configured. Sign in again.':'')
  const [page,setPage]=useState('dashboard')
  const [stats,setStats]=useState({})
  const [projects,setProjects]=useState([])
  const [selected,setSelected]=useState(null)
  const [sidebarOpen,setSidebarOpen]=useState(false)
  async function refresh(){ const [dashboard,projectList]=await Promise.all([api('/dashboard'),api('/projects')]);setStats(dashboard);setProjects(projectList)}
  async function completeLogin(authorizedUser){await refresh();setUser(authorizedUser);setAuthError('')}
  async function logout(){
    const firebaseSession=localStorage.getItem('clarivo_auth_mode')==='firebase'
    localStorage.removeItem('clarivo_auth_mode')
    localStorage.removeItem('clarivo_token')
    sessionStorage.removeItem('clarivo_token')
    setUser(null)
    setPage('dashboard')
    if(firebaseSession&&auth){try{await signOut(auth)}catch(error){setAuthError(firebaseErrorMessage(error))}}
  }
  useEffect(()=>{
    if(localStorage.getItem('clarivo_auth_mode')==='firebase'){
      if(!firebaseConfigured||!auth){localStorage.removeItem('clarivo_auth_mode');return}
      const unsubscribe=onAuthStateChanged(auth,async firebaseUser=>{
        if(localStorage.getItem('clarivo_auth_mode')!=='firebase')return
        if(!firebaseUser){localStorage.removeItem('clarivo_auth_mode');setAuthError('Your Firebase session has ended. Sign in again.');setLoading(false);return}
        try{const authorizedUser=await api('/auth/me');await refresh();setUser(authorizedUser)}
        catch(error){if(error.message.startsWith('Can’t reach the Clarivo API'))setAuthError(error.message);else{localStorage.removeItem('clarivo_auth_mode');setAuthError(error.message);try{await signOut(auth)}catch(signOutError){setAuthError(firebaseErrorMessage(signOutError))}}}
        finally{setLoading(false)}
      })
      return unsubscribe
    }
    const token=localStorage.getItem('clarivo_token')||sessionStorage.getItem('clarivo_token')
    if(token) api('/auth/me').then(async u=>{await refresh();setUser(u)}).catch(error=>{if(error.message.startsWith('Can’t reach the Clarivo API'))setAuthError(error.message);else{localStorage.removeItem('clarivo_token');sessionStorage.removeItem('clarivo_token')}}).finally(()=>setLoading(false))
  },[])
  if(loading) return <div className="loading-screen"><BrandLogo className="loading-logo" /><div className="spinner"/></div>
  if(!user) return authScreen==='register'
    ? <Registration onLogin={async u=>{await completeLogin(u);setAuthScreen('login')}} onSignIn={()=>setAuthScreen('login')}/>
    : <Login onLogin={completeLogin} onRegister={()=>setAuthScreen('register')} initialError={authError}/>
  if(user.role === 'user') return <UserExperience user={user} projects={projects} refresh={refresh} onLogout={logout} />
  return <div className="app-shell"><Sidebar user={user} page={page} setPage={setPage} open={sidebarOpen} setOpen={setSidebarOpen} onLogout={logout}/><main className="main-content"><div className="mobile-header"><button aria-label="Open navigation" onClick={()=>setSidebarOpen(true)}><Menu/></button><div className="sidebar-brand mobile-brand"><BrandLogo className="mobile-logo" /></div><button aria-label="Log out" onClick={logout}><LogOut/></button></div>
    {page==='dashboard'&&<Dashboard user={user} stats={stats} projects={projects} setPage={setPage} setSelected={setSelected}/>}
    {page==='brief'&&<BriefBuilder setPage={setPage} refresh={refresh}/>}
    {page==='projects'&&<ProjectsPage user={user} projects={projects} setPage={setPage} setSelected={setSelected} refresh={refresh}/>}
    {page==='history'&&<ProjectsPage user={user} projects={projects} setPage={setPage} setSelected={setSelected} refresh={refresh}/>}
    {page==='project'&&selected&&<ProjectPage project={selected} user={user} refresh={refresh} setPage={setPage}/>}
    {page==='users'&&<AdminUsers/>}
  </main></div>
}

export default App
