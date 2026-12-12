// The decision, kept apart from the engine so it can be tested with plain Node (node --test).
//
// The layer sits beneath AutoMode in the request chain. AutoMode has already picked the model and the effort
// for the request; when that pick is Opus at a heavy effort, this layer sends the request to Claude Fable 5.2
// instead. Everything else passes through unchanged.

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export const FABLE = 'claude-fable-5-2'
export const LEVELS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export interface Opts {
  enabled: boolean
  /** The lowest Opus effort that is sent to Fable. */
  minEffort: Effort
  /** Also upgrade subagents (AutoMode's architect and reviewer run on Opus). */
  subagents: boolean
  /** The model id to send. */
  model: string
  /** Failed Fable requests in a row before the layer turns itself off for the session. */
  maxFailures: number
}

export const DEFAULTS: Opts = { enabled: true, minEffort: 'high', subagents: true, model: FABLE, maxFailures: 2 }

export function readOptions(raw: Record<string, unknown> | null | undefined): Opts {
  const o = raw ?? {}
  const level = String(o.minEffort ?? '').toLowerCase()
  const model = typeof o.model === 'string' && /^claude-(fable|mythos)-/.test(o.model.trim()) ? o.model.trim() : DEFAULTS.model
  const fails = Number(o.maxFailures)
  return {
    enabled: o.enabled === undefined ? DEFAULTS.enabled : o.enabled === true || o.enabled === 'true',
    minEffort: (LEVELS as readonly string[]).includes(level) ? (level as Effort) : DEFAULTS.minEffort,
    subagents: o.subagents === undefined ? DEFAULTS.subagents : o.subagents === true || o.subagents === 'true',
    model,
    maxFailures: Number.isInteger(fails) && fails >= 1 && fails <= 10 ? fails : DEFAULTS.maxFailures,
  }
}

export function isOpus(model: string | undefined | null): boolean {
  return typeof model === 'string' && /(^|[-/@.])opus([-@.]|$)/i.test(model)
}

export function rank(effort: unknown): number {
  return typeof effort === 'string' ? LEVELS.indexOf(effort as Effort) : -1
}

export interface Situation {
  model: string
  effort?: unknown
  agentId?: string
  opts: Opts
  /** true: AutoMode runs above this layer; false: it runs beneath (the layer must stand aside); null: not known yet. */
  beneathAutoMode: boolean | null
  /** AutoMode's own routing state: true auto, false off or shadow, null unknown. */
  autoModeRouting: boolean | null
  /** Set when the layer turned itself off for this session. */
  offReason: string | null
}

export interface Decision {
  model: string | null
  why: string
}

export function decide(s: Situation): Decision {
  if (!s.opts.enabled) return { model: null, why: 'off in settings' }
  if (s.offReason) return { model: null, why: s.offReason }
  if (s.beneathAutoMode === false) return { model: null, why: 'AutoMode runs beneath this layer, so its pick is not known here' }
  if (s.beneathAutoMode === null) return { model: null, why: 'checking the order of the plugins' }
  if (s.autoModeRouting === false) return { model: null, why: 'AutoMode is not routing (off or shadow): your own model stands' }
  if (s.agentId !== undefined && !s.opts.subagents) return { model: null, why: 'subagents are left as they are' }
  if (!isOpus(s.model)) return { model: null, why: `${s.model} is not Opus` }
  const r = rank(s.effort)
  if (r < 0) return { model: null, why: 'no named effort on the request' }
  if (r < rank(s.opts.minEffort)) return { model: null, why: `Opus at ${String(s.effort)} is below ${s.opts.minEffort}` }
  return { model: s.opts.model, why: `AutoMode picked Opus at ${String(s.effort)}: a heavy task, sent to ${s.opts.model}` }
}

/** A request that came back with no usage and no stop reason did not get an answer. */
export function unanswered(res: { usage?: unknown; stopReason?: unknown } | null | undefined): boolean {
  return !res || (res.usage == null && res.stopReason == null)
}

/** The model id the API reports it answered with, as a short name: claude-fable-5-2 -> "Fable 5.2". */
export function prettyModel(id: unknown): string | null {
  if (typeof id !== 'string' || !id.trim()) return null
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/i.exec(id.trim())
  if (!m) return id.trim()
  const fam = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase()
  return m[3] ? `${fam} ${m[2]}.${m[3]}` : `${fam} ${m[2]}`
}

/** The model that actually answered a request, read from the response itself (never guessed). */
export function answeredModel(res: { usage?: { model?: unknown } | null } | null | undefined): string | null {
  return prettyModel(res?.usage?.model)
}

/**
 * What the engine itself received for a request, read from the trace of the `next()` call: the model and the effort
 * exactly as they left for the API, after every plugin had its say. `confirmed` is false when the trace has no
 * engine entry, and the values are then the ones this layer passed down.
 */
export function engineSent(
  trace: readonly { plugin?: string; tier?: string; received?: any }[] | null | undefined,
  passed: { model: string; effort?: unknown },
): { model: string; effort: string | null; confirmed: boolean } {
  const entry = [...(trace ?? [])].reverse().find(t => t.tier === 'core' || t.plugin === 'engine')
  const r = entry?.received
  const effortOf = (v: unknown) => (typeof v === 'string' && (LEVELS as readonly string[]).includes(v) ? v : null)
  if (r && typeof r.model === 'string') return { model: r.model, effort: effortOf(r.effort), confirmed: true }
  return { model: passed.model, effort: effortOf(passed.effort), confirmed: false }
}

export interface StepSeen {
  turnId: string
  index: number
  /** The model that answered. */
  model: string
  /** The effort in force on that step. */
  effort: string | null
}

/**
 * The effort in force on a request. The API does not echo effort, so this follows the engine's own rule: a level
 * sent with new input (the first step of a turn) takes effect and stays for the turn's later tool-result steps; a
 * different level sent on a tool-result step alone waits for the next new input. A switch of model starts afresh.
 */
export function effortInForce(prev: StepSeen | null, cur: { turnId: string; index: number; model: string; effort: string | null }): string | null {
  if (!prev || prev.turnId !== cur.turnId || cur.index === 0) return cur.effort
  if (prev.model !== cur.model) return cur.effort
  return prev.effort ?? cur.effort
}

/** Reads the trace of a `next()` call: did an AutoMode link run beneath this one? */
export function autoModeBelow(trace: readonly { plugin: string }[] | null | undefined): boolean {
  return (trace ?? []).some(t => /^automode(@|$)/i.test(t.plugin))
}
