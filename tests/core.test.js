import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PERSONA_SECTION, applyPersonaToAssembly, deletePersona, emptyState,
  sanitizeState, selectSessionPersona, upsertPersona,
} from '../lib/core.js'

test('emptyState is valid and sanitizeState tolerates garbage', () => {
  assert.deepEqual(emptyState(), { version: 1, personas: [], sessions: {} })
  assert.deepEqual(sanitizeState(null), emptyState())
  assert.deepEqual(sanitizeState({ personas: 'x', sessions: [] }), emptyState())
})

test('upsertPersona creates, validates, updates and rejects empties', () => {
  let s = emptyState()
  assert.equal(upsertPersona(s, { name: '', prompt: 'x' }).ok, false)
  assert.equal(upsertPersona(s, { name: 'x', prompt: '  ' }).ok, false)
  const created = upsertPersona(s, { name: '  工程师  ', prompt: '  你是一位严谨的工程师。  ' })
  assert.equal(created.ok, true)
  assert.equal(created.created.name, '工程师')
  assert.equal(created.created.prompt, '你是一位严谨的工程师。')
  s = created.state
  const updated = upsertPersona(s, { id: created.created.id, name: '新名字', prompt: '新提示词' })
  assert.equal(updated.ok, true)
  assert.equal(updated.state.personas.length, 1)
  assert.equal(updated.state.personas[0].name, '新名字')
  assert.equal(upsertPersona(s, { id: 'nope', name: 'a', prompt: 'b' }).ok, false)
})

test('selectSessionPersona sets, clears and validates', () => {
  let s = emptyState()
  s = upsertPersona(s, { name: 'A', prompt: 'aa' }).state
  s = upsertPersona(s, { name: 'B', prompt: 'bb' }).state
  const [a, b] = s.personas
  assert.equal(selectSessionPersona(s, '', a.id).ok, false)
  assert.equal(selectSessionPersona(s, 's1', 'missing').ok, false)
  let r = selectSessionPersona(s, 's1', a.id)
  assert.equal(r.ok, true)
  assert.equal(r.state.sessions.s1.personaId, a.id)
  r = selectSessionPersona(r.state, 's1', b.id)
  assert.equal(r.state.sessions.s1.personaId, b.id)
  r = selectSessionPersona(r.state, 's1', null)
  assert.equal(r.ok, true)
  assert.equal('s1' in r.state.sessions, false)
})

test('deletePersona removes persona and its session selections', () => {
  let s = emptyState()
  s = upsertPersona(s, { name: 'A', prompt: 'aa' }).state
  s = upsertPersona(s, { name: 'B', prompt: 'bb' }).state
  const [a, b] = s.personas
  s = selectSessionPersona(s, 's1', a.id).state
  s = selectSessionPersona(s, 's2', b.id).state
  const r = deletePersona(s, a.id)
  assert.equal(r.ok, true)
  assert.equal(r.state.personas.length, 1)
  assert.equal('s1' in r.state.sessions, false)
  assert.equal(r.state.sessions.s2.personaId, b.id)
  assert.equal(deletePersona(r.state, a.id).ok, false)
})

test('sanitizeState drops sessions pointing at missing personas', () => {
  const s = sanitizeState({
    personas: [{ id: 'p-1', name: 'A', prompt: 'aa' }, { id: 'p-1', name: 'dup', prompt: 'x' }, { id: 'bad id', name: 'x', prompt: 'y' }],
    sessions: { s1: { personaId: 'p-1', at: 5 }, s2: { personaId: 'gone', at: 9 }, s3: 'p-1' },
  })
  assert.equal(s.personas.length, 1)
  assert.equal(s.sessions.s1.personaId, 'p-1')
  assert.equal('s2' in s.sessions, false)
  assert.equal(s.sessions.s3.personaId, 'p-1')
})

test('applyPersonaToAssembly replaces the persona section and preserves everything else', () => {
  const assembly = {
    sections: [
      { name: 'harness:identity', order: -1000, text: 'You are an AI agent.' },
      { name: PERSONA_SECTION, order: 0, text: '默认人格 {{model}}' },
      { name: 'tool:bash', order: 1000, text: 'Use bash.' },
    ],
    contexts: [{ name: 'wd', text: 'cwd' }],
    variables: { model: 'x' },
  }
  const persona = { id: 'p', name: '工程师', prompt: '你是严谨的工程师，用 {{literal}} 示例。' }
  const out = applyPersonaToAssembly(assembly, persona)
  assert.equal(out.sections.length, 3)
  assert.equal(out.sections[0].text, 'You are an AI agent.')
  assert.equal(out.sections[1].text, persona.prompt)
  assert.equal(out.sections[1].interpolate, false)
  assert.match(out.sections[1].replacement, /工程师/)
  assert.equal(out.sections[2].text, 'Use bash.')
  assert.deepEqual(out.contexts, assembly.contexts)
  assert.equal(assembly.sections[1].text, '默认人格 {{model}}', 'input is not mutated')
})

test('applyPersonaToAssembly returns the same assembly without a persona or with no section', () => {
  const assembly = { sections: [{ name: 'harness:identity', order: -1000, text: 'id' }], contexts: [], variables: {} }
  assert.equal(applyPersonaToAssembly(assembly, null), assembly)
  assert.equal(applyPersonaToAssembly(assembly, { name: '', prompt: '' }), assembly)
  const out = applyPersonaToAssembly(assembly, { name: 'X', prompt: 'xx' })
  assert.equal(out.sections.length, 2)
  assert.equal(out.sections[1].name, PERSONA_SECTION)
  assert.equal(out.sections[1].order, -1001)
})

test('legacy placement settings are ignored and repeated assembly is stable', () => {
  const { state, created } = upsertPersona(emptyState(), { name: '翻译', prompt: '只翻译正文。' })
  for (const first of [true, false, undefined]) {
    const saved = selectSessionPersona(state, 'a', created.id).state
    saved.sessions.a.first = first
    const loaded = sanitizeState(JSON.parse(JSON.stringify(saved)))
    assert.equal(loaded.sessions.a.personaId, created.id)
    assert.equal(loaded.sessions.a.first, undefined)
  }
  const base = { sections: [{ name: 'harness:identity', order: -3000, text: 'identity' }] }
  const result = applyPersonaToAssembly(base, created)
  assert.equal(result.sections[1].order, -3001)
  assert.deepEqual(applyPersonaToAssembly(result, created), result)
})
