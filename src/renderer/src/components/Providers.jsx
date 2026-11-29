import { useEffect, useState } from 'react'
import { SetCard, SetField, Pill } from './SettingsKit'
import { ComfyAccountFields, comfyPill, useAccount } from './ComfyAccount'
import { MODELS, PROVIDERS } from '../providers'

// Settings → Providers: where paid models run and who bills them (providers.js). Each provider has its own block,
// with an id Create's "Add a provider" jumps to (prov-comfy, prov-hf-plan, prov-hf-key). Keys are sealed in the main
// process; the window only learns whether one is saved. A change here tells Create (iv:providers).

const changed = () => window.dispatchEvent(new Event('iv:providers'))

// Opens Settings at Providers, or at one provider's block.
export function openProviders(go, which = null) {
  go('settings')
  setTimeout(() => document.getElementById(which ? `prov-${which}` : 'set-providers')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400)
}

// What a provider runs, from the model list.
const runs = (id) =>
  MODELS.filter((m) => m.routes.some((r) => r.provider === id))
    .map((m) => m.name)
    .join(', ')

function Provider({ id, extra, pill, children }) {
  const p = PROVIDERS[id]
  return (
    <div className="provider" id={`prov-${id}`}>
      <div className="provider-head">
        <div>
          <h3>{p.name}</h3>
          <p className="dim small">
            {p.what} Runs {runs(id)}
            {extra ? `${extra}` : ''}.
          </p>
        </div>
        {pill}
      </div>
      {children}
    </div>
  )
}

// The status of Higgsfield's CLI: { installed, signedIn, credits, plan }, read when Settings opens and after a sign-in.
export function useHiggsfieldPlan(on = true) {
  const [plan, setPlan] = useState(null)
  const read = () => window.ivstudio.settings.higgsfieldPlan().then(setPlan, () => setPlan({ installed: false, signedIn: false }))
  useEffect(() => {
    if (!on) return
    read()
    window.addEventListener('iv:providers', read)
    return () => window.removeEventListener('iv:providers', read)
  }, [on])
  return [plan, setPlan, read]
}

function HiggsfieldPlanFields({ plan, setPlan, read, notify }) {
  const [busy, setBusy] = useState(false)
  async function signIn() {
    setBusy(true)
    try {
      const a = await window.ivstudio.settings.higgsfieldPlanLogin()
      setPlan({ installed: true, ...a })
      notify(a?.signedIn ? 'Signed in to Higgsfield.' : 'The sign-in didn’t finish. Try again.', a?.signedIn ? 'info' : undefined)
      changed()
    } catch (err) {
      notify(err.message)
    } finally {
      setBusy(false)
    }
  }
  if (!plan) return <p className="dim small">Checking…</p>
  if (!plan.installed)
    return (
      <SetField label="Higgsfield’s CLI" hint="It needs Node.js. IV Studio finds it once it’s installed; then sign in here.">
        <div className="set-inline">
          <code>npm install -g @higgsfield/cli</code>
          <button className="link-btn" onClick={() => window.ivstudio.settings.openHiggsfieldCli()}>
            About Higgsfield’s CLI
          </button>
          <button className="btn btn-small" onClick={read}>
            Check again
          </button>
        </div>
      </SetField>
    )
  if (!plan.signedIn)
    return (
      <SetField label="Account" hint="The sign-in opens in your browser. IV Studio never sees your password.">
        <div className="set-inline">
          <button className="btn btn-small btn-primary" disabled={busy} onClick={signIn}>
            {busy ? 'Finish signing in in your browser…' : 'Sign in to Higgsfield'}
          </button>
        </div>
      </SetField>
    )
  return (
    <SetField label="Account" hint="To sign out or switch accounts, use Higgsfield’s CLI, then Check again.">
      <div className="set-inline">
        <Pill tone="ok">Signed in{plan.plan ? ` · ${plan.plan}` : ''}</Pill>
        {Number.isFinite(plan.credits) && <span className="account-balance"><b>{Math.floor(plan.credits).toLocaleString()} credits</b></span>}
        <button className="btn btn-small" onClick={read}>
          Check again
        </button>
      </div>
    </SetField>
  )
}

function HiggsfieldKeyFields({ settings, setSettings, notify }) {
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  async function saveKey(k) {
    setSaving(true)
    try {
      const st = await window.ivstudio.settings.setHiggsfieldKey(k)
      setSettings(st)
      setKey('')
      if (k) notify(st?.higgsfieldChecked === false ? 'Saved. Higgsfield didn’t answer, so the key isn’t checked yet.' : 'Higgsfield key saved and checked.', 'info')
      changed()
    } catch (err) {
      notify(err.message)
    } finally {
      setSaving(false)
    }
  }
  return (
    <SetField label="API key">
      {settings.hasHiggsfieldKey ? (
        <div className="set-inline">
          <Pill tone="ok">Saved · encrypted on this PC</Pill>
          <button className="link-btn" onClick={() => saveKey('')}>
            Remove
          </button>
        </div>
      ) : (
        <>
          <div className="set-inline grow">
            <input type="password" value={key} placeholder="KEY_ID:KEY_SECRET" onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && key.trim() && !saving && saveKey(key)} autoComplete="off" spellCheck={false} aria-label="Higgsfield API key" />
            <button className="btn btn-small" disabled={!key.trim() || saving} onClick={() => saveKey(key)}>
              {saving ? 'Checking…' : 'Save'}
            </button>
          </div>
          <p className="set-hint">
            Make one on{' '}
            <button className="link-btn" onClick={() => window.ivstudio.settings.openHiggsfieldKeys()}>
              open.higgsfield.ai → API keys
            </button>{' '}
            (pay as you go, separate from a Higgsfield plan). Paste the whole key, both parts with the colon. It stays on this PC and goes only to Higgsfield.
          </p>
        </>
      )}
    </SetField>
  )
}

export function ProvidersCard({ n, settings, setSettings, notify }) {
  const account = useAccount()
  const [plan, setPlan, read] = useHiggsfieldPlan()
  const status = { account, hfPlan: plan, hfKey: settings.hasHiggsfieldKey }
  const count = Object.values(PROVIDERS).filter((p) => p.ready(status)).length
  return (
    <SetCard
      id="providers"
      n={n}
      title="Providers"
      sub="Where the paid models in Create run, and who bills them. Add the ones you use: Create offers each model only on the providers set up here, and shows the price and asks before every paid run. MiniMax H3 and LTX 2.5 run on this PC and need none."
      aside={<Pill tone={count ? 'ok' : ''}>{count ? `${count} set up` : 'None yet'}</Pill>}
      foot="Direct Sand.ai and BytePlus keys come later."
    >
      <Provider id="comfy" extra=", Kling, Veo and the Context IR writer" pill={comfyPill(account)}>
        <ComfyAccountFields notify={notify} />
      </Provider>
      <Provider id="hf-plan" pill={!plan ? <Pill>Checking</Pill> : plan.signedIn ? <Pill tone="ok">Signed in</Pill> : <Pill>{plan.installed ? 'Not signed in' : 'Not installed'}</Pill>}>
        <HiggsfieldPlanFields plan={plan} setPlan={setPlan} read={read} notify={notify} />
      </Provider>
      <Provider id="hf-key" extra=" (Higgsfield doesn’t offer MAGI-2 on API keys yet: it answers model_unavailable)" pill={settings.hasHiggsfieldKey ? <Pill tone="ok">Key saved</Pill> : <Pill>No key</Pill>}>
        <HiggsfieldKeyFields settings={settings} setSettings={setSettings} notify={notify} />
      </Provider>
    </SetCard>
  )
}
