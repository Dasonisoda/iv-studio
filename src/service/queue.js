// The queue: many runs lined up at once, each on its own model and provider, started as their lanes have room, each
// landing in its own project like a run from Create (plan: docs/iv-studio-multi-queue/plan.md in the IVAI
// workspace). Items are kept on disk (queue/<id>.json), so closing the app loses nothing.
//
// Lanes, and how much each runs at once (phase 0 findings, 2026-11-29):
//   comfyui   the ComfyUI IV Studio is connected to (this PC, or the person's own cloud). It runs one prompt at a time,
//             and Comfy-credit runs (MAGI-2, Seedance on partner nodes) go through it too, so they wait behind H3.
//             The queue keeps one run there at a time and holds the rest, so a paid one is priced again only when it
//             is its turn. A Comfy-credit run may not have more takes than the account's partner-node limit.
//   hf-plan   Higgsfield's CLI on the person's plan: takes at once by plan (Ultra 8 videos); Higgsfield queues more.
//   hf-key    a Higgsfield API key: one take at a time until its limit is known.
//
// Money:
// - A paid item starts only with its own OK (item.spend), the same shape Create's confirm gives one run:
//   { approvedUsd } for Comfy credits or a Higgsfield key, { approvedCredits } for the Higgsfield plan. The queue never
//   makes or widens one; okFor() turns an item's own quoted price into it for the window's confirm. The engines check
//   it again at the price of the moment, as for any run.
// - Nothing is sent twice. An item is written 'sending' before the call. A failure that may have started the work
//   (err.sendState 'maybe', set by comfy.js, higgsfield.js and higgsfieldcli.js), or the app stopping mid-call, makes
//   it 'unsure': check the account, never sent again. Any other failure is 'failed'. Try again is a new item with a
//   new OK.
// - A price that went up since the OK ('spend_not_approved', 'needs_confirm': nothing was sent) puts that item back
//   to 'needs_ok'; the others carry on.
// - After a restart, paid items not yet sent wait for a new OK (keepOk: false, the plan's default for question 2).
//
// Statuses: needs_ok · waiting · sending · sent · done · failed · unsure
import fs from 'node:fs'
import path from 'node:path'

export const MAX_OPEN = 30
export const OPEN = ['needs_ok', 'waiting', 'sending', 'sent']
export const IN_FLIGHT = ['sending', 'sent']
export const LANES = {
  comfyui: { name: 'ComfyUI', unit: 'runs' },
  'hf-plan': { name: 'Higgsfield plan', unit: 'takes' },
  'hf-key': { name: 'Higgsfield API key', unit: 'takes' }
}
// Videos at once per Higgsfield plan (higgsfield.ai/pricing.md, "Last updated: 2026-11-29")
export const PLAN_VIDEOS = { free: 1, starter: 2, plus: 6, ultra: 8, team: 16, scale: 20 }
export const planLimit = (planType) => PLAN_VIDEOS[String(planType || '').toLowerCase()] || 1
// comfyTakes: Comfy partner-node requests at once; Comfy allows 1 to 40 by lifetime spend, 5 up to $100
export const DEFAULT_LIMITS = { comfyui: 1, 'hf-plan': 1, 'hf-key': 1, comfyTakes: 5 }
// codes an engine throws before anything is sent: the price wasn't agreed, or a provider isn't set up
const PRICE_CODES = ['spend_not_approved', 'needs_confirm']
const SETUP_CODES = ['no_cli', 'signed_out', 'no_workspace', 'no_key']

const ONLINE = ['magi2', 'seedance']
export const takesOf = (input) => (input?.mode === 'continue' ? 1 : Math.max(1, Math.round(Number(input?.previews) || 1)))
export const isOnline = (input) => ONLINE.includes(input?.engine)

// The lane a run goes to, from Create's form
export function laneOf(input = {}) {
  if (input.engine === 'magi2') return input.payer === 'plan' ? 'hf-plan' : input.payer === 'comfy' ? 'comfyui' : 'hf-key'
  if (input.engine === 'seedance') return input.payer === 'plan' ? 'hf-plan' : 'comfyui'
  return 'comfyui'
}

// Whether an OK is in the lane's money: credits for the plan, dollars for the rest.
export function spendFits(lane, spend) {
  if (!spend || typeof spend !== 'object') return false
  if (lane === 'hf-plan') return Number(spend.approvedCredits) > 0
  return Number(spend.approvedUsd) > 0
}

// An item's own OK from its own quoted price, as Create's confirm would give it (ComfyAccount.jsx confirmSpend).
export function okFor(item, { unknownOk = false } = {}) {
  const p = item?.price
  if (!item?.paid || !p) return null
  if (item.lane === 'hf-plan') return Number(p.credits) > 0 ? { approvedCredits: Number(p.credits), provider: 'higgsfield-plan' } : null
  if (item.lane === 'hf-key') return Number(p.max) > 0 ? { approvedUsd: Number(p.max), provider: 'higgsfield' } : null
  return Number(p.max) > 0 ? { approvedUsd: Number(p.max), ...(unknownOk ? { unknownOk: true } : {}) } : null
}

// The combined confirm's sums, each money apart: Comfy dollars, Higgsfield key dollars, Higgsfield plan credits. Never
// added together or converted.
export function confirmTotals(items = []) {
  const round = (n) => Math.round(n * 1e4) / 1e4
  const t = { comfyUsd: 0, hfKeyUsd: 0, hfCredits: 0, free: 0, unknown: 0, items: 0 }
  for (const it of items) {
    t.items++
    if (!it.paid) {
      t.free++
      continue
    }
    if (it.price?.unknown?.length) t.unknown++
    if (it.lane === 'hf-plan') t.hfCredits += Number(it.price?.credits) || 0
    else if (it.lane === 'hf-key') t.hfKeyUsd += Number(it.price?.max) || 0
    else t.comfyUsd += Number(it.price?.max) || 0
  }
  return { ...t, comfyUsd: round(t.comfyUsd), hfKeyUsd: round(t.hfKeyUsd), hfCredits: round(t.hfCredits) }
}

export class Queue {
  // start(input) -> the job a run makes (Studio.generatePreviews); refresh(jobId) -> that job now (Studio.refreshJob).
  // limits() -> { comfyui, 'hf-plan', 'hf-key', comfyTakes } over DEFAULT_LIMITS. ready(lane) -> null, or why that
  // lane can't start anything now (ComfyUI not running, signed out...). onChange(list) after every change.
  constructor({ dir, start, refresh, limits = () => ({}), ready = () => null, onChange = null, keepOk = false, clock = () => new Date() }) {
    Object.assign(this, { dir, start, refresh, limits, ready, onChange, keepOk, clock })
    this.held = {} // lane -> why a provider stopped it (signed out...), until resume(lane)
    this.ticking = null
    fs.mkdirSync(dir, { recursive: true })
    this.recover()
  }

  file = (id) => path.join(this.dir, `${id}.json`)
  now = () => this.clock().toISOString()

  save(item, { quiet = false } = {}) {
    fs.writeFileSync(`${this.file(item.id)}.tmp`, JSON.stringify(item, null, 1))
    fs.renameSync(`${this.file(item.id)}.tmp`, this.file(item.id))
    if (!quiet) this.changed()
    return item
  }
  changed() {
    try {
      this.onChange?.(this.list())
    } catch {}
  }

  list() {
    let names = []
    try {
      names = fs.readdirSync(this.dir).filter((n) => n.endsWith('.json'))
    } catch {}
    return names
      .map((n) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(this.dir, n), 'utf8'))
        } catch {
          return null
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.order - b.order)
  }
  get(id) {
    if (!/^q[a-z0-9]+$/i.test(String(id || ''))) throw new Error('No such queue item.')
    try {
      return JSON.parse(fs.readFileSync(this.file(id), 'utf8'))
    } catch {
      throw new Error('No such queue item.')
    }
  }
  open = () => this.list().filter((i) => OPEN.includes(i.status))
  busy = () => this.open().some((i) => i.status !== 'needs_ok')

  // After a restart: a call that was going out may have started (unsure); a paid item's OK is asked for again.
  recover() {
    for (const it of this.list()) {
      if (it.status === 'sending') this.save({ ...it, status: 'unsure', error: 'IV Studio stopped while sending this, so it may have started. Check your provider’s account before trying again.' }, { quiet: true })
      else if (it.status === 'waiting' && it.paid && !this.keepOk) this.save({ ...it, status: 'needs_ok', spend: null, note: 'IV Studio was restarted: confirm the price again.' }, { quiet: true })
    }
  }

  // input: Create's form for one run (engine, payer, prompt, previews, projectId or projectName...), without its OK.
  // price: the quote it had when added ({ paid, max, credits, label, unknown }). spend: its OK, if already agreed.
  add(input, { price = null, spend = null, label = null } = {}) {
    if (!input || typeof input !== 'object') throw new Error('Nothing to queue.')
    if (this.open().length >= MAX_OPEN) throw new Error(`The queue holds ${MAX_OPEN} runs at most. Let some finish first.`)
    const { spend: _ignored, ...clean } = input
    const lane = laneOf(clean)
    const paid = isOnline(clean) || !!price?.paid
    const takes = takesOf(clean)
    const lim = { ...DEFAULT_LIMITS, ...this.limits() }
    if (lane === 'comfyui' && isOnline(clean) && takes > lim.comfyTakes)
      throw new Error(`This run has ${takes} takes, more than your Comfy account runs at once (${lim.comfyTakes}). Make fewer takes, or raise the limit in Settings → Providers.`)
    const at = this.clock()
    // after everything already queued, even when added within the same millisecond
    const last = this.list().reduce((m, i) => Math.max(m, i.order), 0)
    const item = {
      id: `q${at.getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      order: Math.max(at.getTime(), last + 1),
      label: String(label || clean.prompt || 'Queued run').replace(/\s+/g, ' ').trim().slice(0, 120),
      input: clean,
      lane,
      paid,
      takes,
      price: price ? { paid: !!price.paid, max: price.max ?? null, credits: price.credits ?? null, label: price.label || null, unknown: price.unknown || [] } : null,
      spend: null,
      status: paid ? 'needs_ok' : 'waiting',
      jobId: null,
      projectId: clean.projectId || null,
      error: null,
      note: null,
      createdAt: at.toISOString()
    }
    if (paid && spend) Object.assign(item, this.okOrThrow(item, spend))
    return this.save(item)
  }

  okOrThrow(item, spend) {
    if (!spendFits(item.lane, spend)) throw new Error(item.lane === 'hf-plan' ? 'A Higgsfield plan run is agreed in credits.' : 'This run is agreed in dollars.')
    return { spend: { ...spend }, status: 'waiting', okAt: this.now(), note: null, error: null }
  }

  // The window's OK for one item (from okFor and the combined confirm). Only before it is sent.
  approve(id, spend) {
    const it = this.get(id)
    if (!it.paid) return it
    if (!['needs_ok', 'waiting'].includes(it.status)) throw new Error('That run has already gone.')
    return this.save({ ...it, ...this.okOrThrow(it, spend) })
  }

  // Off the list. A run already sent stays until it finishes (Stop it from the render tray).
  remove(id) {
    const it = this.get(id)
    if (IN_FLIGHT.includes(it.status)) throw new Error('That run has started: stop it from the render tray instead.')
    fs.rmSync(this.file(id), { force: true })
    this.changed()
  }

  // Up (-1) or down (+1) among the items still waiting in its lane.
  move(id, by) {
    const it = this.get(id)
    const peers = this.list().filter((x) => x.lane === it.lane && ['needs_ok', 'waiting'].includes(x.status))
    const i = peers.findIndex((x) => x.id === id)
    const j = i + Math.sign(by)
    if (i < 0 || j < 0 || j >= peers.length) return it
    const other = peers[j]
    this.save({ ...other, order: it.order }, { quiet: true })
    return this.save({ ...it, order: other.order })
  }

  // A provider is set up again (signed in, key added): its lane may start things again.
  resume(lane) {
    delete this.held[lane]
    this.changed()
  }

  // What each lane is doing: { lane: { inFlight, limit, waiting, held } }
  lanes() {
    const lim = { ...DEFAULT_LIMITS, ...this.limits() }
    const items = this.list()
    const out = {}
    for (const lane of Object.keys(LANES)) {
      const mine = items.filter((i) => i.lane === lane)
      out[lane] = { inFlight: this.used(mine), limit: lim[lane], waiting: mine.filter((i) => i.status === 'waiting').length, held: this.held[lane] || this.ready(lane) || null }
    }
    return out
  }
  used(items) {
    return items.filter((i) => IN_FLIGHT.includes(i.status)).reduce((n, i) => n + (LANES[i.lane].unit === 'takes' ? i.takes : 1), 0)
  }

  // Starts what fits, lane by lane, in order. Returns the ids it started. One tick at a time.
  tick() {
    this.ticking ||= this.run().finally(() => (this.ticking = null))
    return this.ticking
  }
  async run() {
    const started = []
    const lim = { ...DEFAULT_LIMITS, ...this.limits() }
    for (const lane of Object.keys(LANES)) {
      if (this.held[lane] || this.ready(lane)) continue
      let inFlight = this.used(this.list().filter((i) => i.lane === lane))
      for (const it of this.list().filter((i) => i.lane === lane && i.status === 'waiting')) {
        const need = LANES[lane].unit === 'takes' ? it.takes : 1
        // in order: one too big for the room left waits, and so does everything behind it (alone it may go)
        if (inFlight > 0 && inFlight + need > lim[lane]) break
        const r = await this.send(it)
        if (r === 'held') break
        if (r === 'sent') (inFlight += need), started.push(it.id)
      }
    }
    return started
  }

  async send(item) {
    if (item.paid && !spendFits(item.lane, item.spend)) {
      this.save({ ...item, status: 'needs_ok', spend: null })
      return 'needs_ok'
    }
    let it = this.save({ ...item, status: 'sending', sentAt: this.now() })
    try {
      const job = await this.start({ ...it.input, ...(it.paid ? { spend: it.spend } : {}) })
      this.save({ ...it, status: 'sent', jobId: job.id, projectId: job.projectId || it.projectId, error: null })
      return 'sent'
    } catch (err) {
      const message = String(err?.message || err).slice(0, 600)
      if (err?.sendState === 'maybe') {
        this.save({ ...it, status: 'unsure', error: `${message} It may have started anyway: check your provider’s account before trying again.` })
        return 'unsure'
      }
      if (PRICE_CODES.includes(err?.code)) {
        this.save({ ...it, status: 'needs_ok', spend: null, error: message })
        return 'needs_ok'
      }
      if (SETUP_CODES.includes(err?.code)) {
        this.held[it.lane] = message
        this.save({ ...it, status: 'waiting', sentAt: null, error: message })
        return 'held'
      }
      this.save({ ...it, status: 'failed', error: message, doneAt: this.now() })
      return 'failed'
    }
  }

  // Asks after every sent run; a finished one is done or failed (never sent again).
  async refreshAll() {
    for (const it of this.list().filter((i) => i.status === 'sent')) {
      let job
      try {
        job = await this.refresh(it.jobId)
      } catch (err) {
        if (/no such|not found|deleted/i.test(err?.message || '')) this.save({ ...it, status: 'failed', error: 'Its run was deleted.', doneAt: this.now() })
        continue
      }
      if (job?.status === 'success') this.save({ ...it, status: 'done', charged: job.plan?.cost || null, note: job.note || null, doneAt: this.now() })
      else if (['error', 'cancelled'].includes(job?.status)) this.save({ ...it, status: 'failed', error: job.error || (job.status === 'cancelled' ? 'Stopped.' : 'It didn’t render.'), charged: job.plan?.cost || null, doneAt: this.now() })
    }
  }
}
