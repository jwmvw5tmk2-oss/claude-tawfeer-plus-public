import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide, readOptions, isOpus, unanswered, autoModeBelow, prettyModel, answeredModel, engineSent, effortInForce, DEFAULTS, FABLE } from './rule.ts'

test('engineSent reads what the engine received, not what a plugin intended', () => {
  const trace = [
    { plugin: 'some-mod', tier: 'append', received: { model: 'claude-opus-5-5', effort: 'low' } },
    { plugin: 'engine', tier: 'core', received: { model: 'claude-fable-5-2', effort: 'high' } },
  ]
  assert.deepEqual(engineSent(trace, { model: 'x', effort: 'low' }), { model: 'claude-fable-5-2', effort: 'high', confirmed: true })
  assert.deepEqual(engineSent([], { model: 'claude-opus-5-5', effort: 'medium' }), { model: 'claude-opus-5-5', effort: 'medium', confirmed: false })
  assert.equal(engineSent(trace.slice(0, 1), { model: 'm', effort: 7 }).effort, null)
  assert.equal(engineSent([{ plugin: 'engine', tier: 'core', received: { model: 'm', effort: 3 } }], { model: 'm' }).effort, null)
})

test('effortInForce follows the engine rule for tool-result steps', () => {
  const first = { turnId: 't1', index: 0, model: 'claude-fable-5-2', effort: 'high' }
  assert.equal(effortInForce(null, first), 'high')
  // a different level on a tool-result step of the same turn waits: the first one stays in force
  assert.equal(effortInForce(first, { turnId: 't1', index: 1, model: 'claude-fable-5-2', effort: 'low' }), 'high')
  // new input (a new turn) takes the new level
  assert.equal(effortInForce(first, { turnId: 't2', index: 0, model: 'claude-fable-5-2', effort: 'low' }), 'low')
  // a model switch mid-turn starts afresh
  assert.equal(effortInForce(first, { turnId: 't1', index: 1, model: 'claude-opus-5-5', effort: 'medium' }), 'medium')
  // nothing known earlier in the turn: the level sent
  assert.equal(effortInForce({ ...first, effort: null }, { turnId: 't1', index: 2, model: 'claude-fable-5-2', effort: 'xhigh' }), 'xhigh')
})

test('the shown model is the one the response names', () => {
  assert.equal(prettyModel('claude-fable-5-2'), 'Fable 5.2')
  assert.equal(prettyModel('claude-opus-5-5'), 'Opus 5.5')
  assert.equal(prettyModel('claude-sonnet-5-5'), 'Sonnet 5.5')
  assert.equal(prettyModel('claude-fable-5'), 'Fable 5')
  assert.equal(prettyModel('some-other-model'), 'some-other-model')
  assert.equal(prettyModel(undefined), null)
  assert.equal(answeredModel({ usage: { model: 'claude-fable-5-2' } }), 'Fable 5.2')
  assert.equal(answeredModel({ usage: null }), null)
  assert.equal(answeredModel(null), null)
})

const base = { model: 'claude-opus-5-5', effort: 'high', opts: DEFAULTS, beneathAutoMode: true, autoModeRouting: true, offReason: null }

test('Opus at high or above goes to Fable', () => {
  for (const effort of ['high', 'xhigh', 'max']) assert.equal(decide({ ...base, effort }).model, FABLE, effort)
})

test('Opus below the threshold stays on Opus', () => {
  for (const effort of ['low', 'medium']) assert.equal(decide({ ...base, effort }).model, null, effort)
})

test('Sonnet and Haiku are never touched', () => {
  for (const model of ['claude-sonnet-5-5', 'claude-haiku-5-5', 'sonnet', 'haiku']) {
    assert.equal(decide({ ...base, model, effort: 'max' }).model, null, model)
  }
})

test('the opus alias and full ids are recognised, look-alikes are not', () => {
  assert.ok(isOpus('opus'))
  assert.ok(isOpus('claude-opus-5-5'))
  assert.ok(isOpus('claude-opus-5-5[1m]'.replace('[1m]', '')))
  assert.ok(!isOpus('claude-sonnet-5-5'))
  assert.ok(!isOpus('octopus-model'))
})

test('stands aside when the order is wrong or unknown', () => {
  assert.equal(decide({ ...base, beneathAutoMode: false }).model, null)
  assert.equal(decide({ ...base, beneathAutoMode: null }).model, null)
})

test('respects AutoMode off or shadow', () => {
  assert.equal(decide({ ...base, autoModeRouting: false }).model, null)
  assert.equal(decide({ ...base, autoModeRouting: null }).model, FABLE)
})

test('off in settings, or turned off for the session', () => {
  assert.equal(decide({ ...base, opts: { ...DEFAULTS, enabled: false } }).model, null)
  assert.equal(decide({ ...base, offReason: 'Fable did not answer' }).model, null)
})

test('subagents follow the subagents option', () => {
  assert.equal(decide({ ...base, agentId: 'a1' }).model, FABLE)
  assert.equal(decide({ ...base, agentId: 'a1', opts: { ...DEFAULTS, subagents: false } }).model, null)
})

test('a numeric or missing effort is not treated as heavy', () => {
  assert.equal(decide({ ...base, effort: 3 }).model, null)
  assert.equal(decide({ ...base, effort: undefined }).model, null)
})

test('readOptions keeps safe defaults for bad values', () => {
  assert.deepEqual(readOptions(undefined), DEFAULTS)
  const o = readOptions({ minEffort: 'XHIGH', enabled: 'false', model: 'gpt-5', maxFailures: 99, subagents: false })
  assert.equal(o.minEffort, 'xhigh')
  assert.equal(o.enabled, false)
  assert.equal(o.model, FABLE)
  assert.equal(o.maxFailures, DEFAULTS.maxFailures)
  assert.equal(o.subagents, false)
  assert.equal(readOptions({ minEffort: 'medium' }).minEffort, 'medium')
})

test('a raised threshold keeps high on Opus', () => {
  const opts = readOptions({ minEffort: 'xhigh' })
  assert.equal(decide({ ...base, opts, effort: 'high' }).model, null)
  assert.equal(decide({ ...base, opts, effort: 'xhigh' }).model, FABLE)
})

test('unanswered and trace helpers', () => {
  assert.ok(unanswered(null))
  assert.ok(unanswered({}))
  assert.ok(!unanswered({ usage: { input_tokens: 1 } }))
  assert.ok(!unanswered({ stopReason: 'end_turn' }))
  assert.ok(autoModeBelow([{ plugin: 'engine' }, { plugin: 'automode' }]))
  assert.ok(autoModeBelow([{ plugin: 'automode@automode' }]))
  assert.ok(!autoModeBelow([{ plugin: 'engine' }, { plugin: 'automode-fable' }]))
  assert.ok(!autoModeBelow(undefined))
})
