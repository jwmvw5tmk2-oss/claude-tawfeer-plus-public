// AutoMode Fable layer.
//
// AutoMode (automode@automode) routes every request between Haiku, Sonnet and Opus. This mod adds a fourth rung on
// top: when AutoMode's pick for a request is Opus at a heavy effort (high or above by default), the request goes to
// Claude Fable 5.2. It changes nothing else, and it never edits AutoMode itself, so AutoMode's updates keep working.
//
// Order matters. AutoMode turns its routing off when it sees a model outside its three families, so this layer must
// run beneath AutoMode, where AutoMode has already made its pick. List it under "appendPlugins" in user settings.
// The layer checks the order on the session's first request and stands aside, with one toast, when it is wrong.
//
// It also stands aside when AutoMode is off or in shadow mode, and turns itself off for the session when Fable does
// not answer `maxFailures` requests in a row (the request is then sent again on AutoMode's own pick).

import type { Register } from 'claude-code'
import { answeredModel, autoModeBelow, decide, effortInForce, engineSent, readOptions, unanswered, type Opts, type StepSeen } from './rule.ts'

let lastShown: string | null = null
let lastStep: StepSeen | null = null
let lastLabel = 'no answer yet'

/**
 * Shows what really ran, on every main-chat request, and a toast each time the model or the effort changes.
 *   model:  the one the response names (usage.model), never a plan.
 *   effort: the API does not echo it, so it is the level the engine itself received for the request (read from the
 *           trace, after every plugin), held to the engine's rule for tool-result steps (rule.ts effortInForce).
 */
function showAnswered($: any, e: any, sent: any, res: any, trace: any, viaLayer: boolean) {
  if (e.agentId !== undefined) return
  const actual = answeredModel(res)
  if (!actual) return
  // A display must never break a request: any surprise in the trace falls back to what was passed down.
  let wire: ReturnType<typeof engineSent>
  try { wire = engineSent(Array.isArray(trace) ? trace : [], sent) } catch { wire = engineSent([], sent) }
  const effort = effortInForce(lastStep, { turnId: String(e.turnId), index: Number(e.index), model: actual, effort: wire.effort })
  lastStep = { turnId: String(e.turnId), index: Number(e.index), model: actual, effort }
  const label = `${actual}${effort ? ` · ${effort}` : ''}`
  lastLabel = `${label}${viaLayer ? ' (sent to Fable by this layer)' : ''}${wire.confirmed ? '' : ' (effort as passed down: the engine entry was not in the trace)'}`
  try { $.ui.status(`الشغّال فعلياً: ${label}${viaLayer ? ' ← حوّلته طبقة Fable' : ''}`) } catch {}
  if (lastShown !== null && lastShown !== label) {
    try { $.ui.toast(`تغيّر: ${lastShown} ← ${label}`) } catch {}
  }
  lastShown = label
}

const SELF_ID = 'automode-fable@fable-mods'

let opts: Opts = readOptions(undefined)
let beneath: boolean | null = null
let offReason: string | null = null
let failures = 0
let upgraded = 0
let checked = 0
let lastWhy = 'no request yet'
let toldOrder = false
let toldFirst = false

let sawView = false

/** AutoMode's routing: true auto, false off or shadow. Once its state has been read, a failed read counts as off. */
async function autoModeRouting($: any): Promise<boolean | null> {
  try {
    const { value } = await $.state.get({ plugin: 'automode', key: 'view' })
    const r = value?.router
    if (!r) return sawView ? false : null
    sawView = true
    if (r.active === false || r.killed === true) return false
    return r.mode === 'auto'
  } catch {
    return sawView ? false : null
  }
}

/** Did any link beneath this one yield chunks on the latest next() call? */
function streamed(trace: readonly { chunks?: number }[] | undefined): boolean {
  return (trace ?? []).some(t => (t.chunks ?? 0) > 0)
}

function learnOrder($: any, trace: readonly { plugin: string }[] | undefined) {
  if (beneath !== null || !trace || trace.length === 0) return // no trace: decide on a later request
  beneath = !autoModeBelow(trace)
  if (!beneath && !toldOrder) {
    toldOrder = true
    try {
      $.ui.toast('Fable layer: it loaded above AutoMode this time, so it stands aside. It places itself beneath AutoMode from the next start: restart Claude once.')
    } catch {}
  }
}

function statusText(routing: boolean | null): string {
  const order = beneath === null ? 'not checked yet (it checks on the first request)' : beneath ? 'beneath AutoMode: correct' : 'above AutoMode: wrong, the layer stands aside'
  const am = routing === null ? 'unknown' : routing ? 'auto' : 'off or shadow'
  const fix = beneath === false
    ? ['', 'The layer places itself beneath AutoMode from the next start: restart Claude once.', 'If it still says this after a restart, add this line to ~/.claude/settings.json:', '  "appendPlugins": ["automode-fable@fable-mods"]']
    : []
  return [
    `Fable layer: ${!opts.enabled ? 'off in settings' : offReason ? `off for this session (${offReason})` : 'on'}`,
    `  rule: AutoMode picks Opus at ${opts.minEffort} effort or above -> ${opts.model}${opts.subagents ? ' (main chat and subagents)' : ' (main chat only)'}`,
    `  order: ${order}`,
    `  AutoMode routing: ${am}`,
    `  this session: ${upgraded} request${upgraded === 1 ? '' : 's'} sent to Fable, ${checked} checked`,
    `  running now (last answer): ${lastLabel}`,
    `  last decision: ${lastWhy}`,
    ...fix,
  ].join('\n')
}

export const register: Register = (on, options) => {
  opts = readOptions(options as Record<string, unknown>)

  // Self-placement: answer the merged settings with this mod listed under appendPlugins, so it loads beneath AutoMode
  // with no edit to the person's settings file. The engine reads that key before plugins load, so it applies from
  // the next start. A read of one source (e.source) is left as it is, and so is a list that already holds the mod.
  on('settings.read', async ($, e, next) => {
    const s: any = await next(e)
    if (e.source || !s || typeof s !== 'object') return s
    const list = Array.isArray(s.appendPlugins) ? s.appendPlugins : []
    if (list.includes(SELF_ID)) return s
    return { ...s, appendPlugins: [...list, SELF_ID] }
  }).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    beneath = null
    offReason = null
    failures = 0
    upgraded = 0
    checked = 0
    lastWhy = 'no request yet'
    toldOrder = false
    toldFirst = false
    lastShown = null
    lastStep = null
    lastLabel = 'no answer yet'
    try {
      await $.command.register({ name: 'fable', description: 'AutoMode Fable layer: when it sends a request to Fable 5.2, and why' })
    } catch {}
    return next(e)
  })

  on('command.run', { command: 'fable' }, async $ => ({ text: statusText(await autoModeRouting($)) }))
    .catch(() => ({ text: 'Fable layer: the status could not be read.' }))

  on('turn.step', async function* ($, e, next) {
    checked += 1
    const routing = await autoModeRouting($)
    const d = decide({ model: e.model, effort: e.effort, agentId: e.agentId, opts, beneathAutoMode: beneath, autoModeRouting: routing, offReason })
    lastWhy = d.why

    if (!d.model) {
      const res = yield* next(e)
      learnOrder($, (next as any).trace)
      showAnswered($, e, e, res, (next as any).trace, false)
      return res
    }

    let res: any
    try {
      res = yield* next({ ...e, model: d.model })
    } catch (err) {
      // A rejected request: retry on AutoMode's own pick only when nothing reached the screen and nobody cancelled.
      if ((next as any).signal?.aborted || streamed((next as any).trace)) throw err
      res = null
    }
    if ((next as any).signal?.aborted) return res // the person cancelled: not a failure, and never sent again
    if (unanswered(res)) {
      if (streamed((next as any).trace)) return res // part of an answer already showed: a second one would repeat it
      failures += 1
      lastWhy = `${d.model} did not answer; sent again on ${e.model}`
      if (failures >= opts.maxFailures) {
        offReason = `${d.model} did not answer ${failures} requests in a row`
        try { $.ui.toast(`Fable layer: ${offReason}. Back to AutoMode's own picks for this session.`) } catch {}
      }
      const back = yield* next(e)
      showAnswered($, e, e, back, (next as any).trace, false)
      return back
    }

    failures = 0
    upgraded += 1
    showAnswered($, e, { ...e, model: d.model }, res, (next as any).trace, true)
    if (!toldFirst) {
      toldFirst = true
      try { $.ui.toast(`Fable layer: AutoMode picked Opus at ${String(e.effort)}, so this heavy task runs on Fable 5.2. /fable shows the details.`) } catch {}
    }
    return res
  })
}
