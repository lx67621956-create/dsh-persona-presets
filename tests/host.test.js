import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../lib/index.js'
import { PERSONA_SECTION } from '../lib/core.js'

function fakeCtx() {
  const listeners = new Map()
  let route = null
  const ctx = {
    on(name, fn) { listeners.set(name, fn); return () => listeners.delete(name) },
    effect(fn) { return fn() },
    webServer: { register(r) { route = r; return () => { route = null } } },
  }
  return { ctx, listeners, getRoute: () => route }
}

async function call(route, method, path, body) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  const req = { method, url: '/persona-presets/api' + path, async *[Symbol.asyncIterator]() { for (const c of chunks) yield c } }
  const res = { status: 0, body: '', writeHead(s) { this.status = s }, end(t) { this.body = t } }
  await route.handler(req, res)
  return { status: res.status, json: JSON.parse(res.body) }
}

test('host integration: persona select, prompt injection, default fallback, delete', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dshpp-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const { ctx, listeners, getRoute } = fakeCtx()
    apply(ctx)
    const route = getRoute()
    assert.ok(route, 'route registered')
    const assemble = listeners.get('system-prompt/assemble')
    assert.ok(assemble, 'prompt listener registered')

    const base = { sections: [
      { name: 'harness:identity', order: -1000, text: 'You are an AI agent.' },
      { name: PERSONA_SECTION, order: 0, text: '默认人格' },
    ], contexts: [], variables: {} }
    const session = { id: 'session-1' }
    const next = async () => base

    // No selection: assembly untouched.
    const untouched = await assemble(base, { session }, next)
    assert.equal(untouched.sections[1].text, '默认人格')

    // Create two personas through the HTTP route.
    let r = await call(route, 'POST', '/personas', { name: '工程师', prompt: '你是严谨的工程师。' })
    assert.equal(r.status, 200)
    const engineer = r.json.value.created
    r = await call(route, 'POST', '/personas', { name: '诗人', prompt: '你是一位诗人。' })
    const poet = r.json.value.created

    // Select for session-1 only.
    r = await call(route, 'POST', '/select', { sessionId: 'session-1', personaId: engineer.id })
    assert.equal(r.status, 200)

    const switched = await assemble(base, { session }, next)
    assert.equal(switched.sections[1].name, PERSONA_SECTION)
    assert.equal(switched.sections[1].text, '你是严谨的工程师。')
    assert.equal(switched.sections[1].interpolate, false)
    assert.equal(switched.sections[0].text, 'You are an AI agent.')
    assert.equal(base.sections[1].text, '默认人格')

    const ordered = (await assemble(base, { session }, next)).sections.sort((a,b) => a.order - b.order)
    assert.deepEqual(ordered.map(s => s.name), [PERSONA_SECTION, 'harness:identity'])
    assert.equal(ordered[0].text, engineer.prompt)
    assert.equal(base.sections[1].order, 0)
    const stream = listeners.get('llm/stream')
    const check = async () => (await call(route, 'GET', '/check?sessionId=session-1')).json.value
    const options = { sessionId: session.id, messages: [{ role: 'user', content: engineer.prompt }] }
    assert.equal((await check()).found, null)
    assert.equal(stream(options, () => 42), 42)
    assert.equal((await check()).found, false)
    const system = text => ({ role: 'system', content: [{ type: 'text', text }],
      source: { sections: [{ name: PERSONA_SECTION, state: 'active', contentIndex: 0 }] } })
    options.messages.unshift(system(ordered[0].text))
    stream(options, () => {})
    stream({ ...options, purpose: 'title', messages: [] }, () => {})
    assert.equal((await check()).found, true)
    assert.equal('prompt' in await check(), false)
    options.messages.push(system('another persona'))
    stream(options, () => {})
    assert.equal((await check()).found, false)

    // Another session stays on the default persona.
    const other = await assemble(base, { session: { id: 'session-2' } }, next)
    assert.equal(other.sections[1].text, '默认人格')

    // Switch to the second persona, then back to default.
    await call(route, 'POST', '/select', { sessionId: 'session-1', personaId: poet.id })
    assert.equal((await check()).found, null)
    assert.equal((await assemble(base, { session }, next)).sections[1].text, '你是一位诗人。')
    await call(route, 'POST', '/select', { sessionId: 'session-1', personaId: null })
    assert.equal((await assemble(base, { session }, next)).sections[1].text, '默认人格')

    // Selecting a deleted persona falls back to default; deleting removes selections.
    await call(route, 'POST', '/select', { sessionId: 'session-1', personaId: engineer.id })
    r = await call(route, 'POST', '/personas/delete', { id: engineer.id })
    assert.equal(r.status, 200)
    assert.equal((await assemble(base, { session }, next)).sections[1].text, '默认人格')
    assert.equal('session-1' in r.json.value.state.sessions, false)

    // State persisted to disk.
    r = await call(route, 'GET', '/state')
    assert.equal(r.json.value.state.personas.length, 1)
    assert.equal(r.json.value.state.personas[0].name, '诗人')
    // Writes are queued snapshots: earlier commits may hit disk first, so poll
    // until the latest committed state (only 诗人) is the one on disk.
    let onDisk = null
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        const parsed = JSON.parse(await readFile(join(home, 'persona-presets.json'), 'utf8'))
        if (Array.isArray(parsed.personas) && parsed.personas.length === 1 && parsed.personas[0].name === '诗人') { onDisk = parsed; break }
      } catch { /* not written yet */ }
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.ok(onDisk, 'latest state file written')
    assert.equal(onDisk.personas[0].name, '诗人')
    assert.equal(Object.keys(onDisk.sessions).length, 0)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previous
    await new Promise(resolve => setTimeout(resolve, 300))
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
