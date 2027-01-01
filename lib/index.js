/**
 * dsh-persona-presets — Host half.
 *
 * Persists the persona list and per-session selection in ~/.dsh/persona-presets.json,
 * serves it to the browser half over local HTTP routes, and substitutes the chosen
 * persona into each Agent's assembled system prompt (section `deployment:persona-prefix`).
 *
 * No selection => the assembly is returned untouched, so the session keeps its
 * default persona (preset persona or deployment persona).
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { applyPersonaToAssembly, deletePersona, emptyState, sanitizeState, selectSessionPersona, upsertPersona } from './core.js'

export const name = 'dsh-persona-presets'
export const inject = ['webServer']

const ROUTE_PREFIX = '/persona-presets/api'

function dataFile() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'persona-presets.json')
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function ok(res, value) { send(res, 200, { ok: true, value }) }
function fail(res, status, message) { send(res, status, { ok: false, error: { message } }) }

async function readJsonBody(req, limit = 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  const parsed = JSON.parse(text)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('请求体必须是 JSON 对象')
  return parsed
}

export function apply(ctx) {
  let state = emptyState()
  let loaded = false
  let loading = null
  let writing = Promise.resolve()

  // Single-flight initial load: concurrent callers (startup, first prompt
  // assembly, first HTTP request) must share one read so a late-finishing
  // load cannot overwrite state that a request already committed.
  const load = () => {
    if (loaded) return Promise.resolve()
    if (!loading) {
      loading = (async () => {
        try {
          state = sanitizeState(JSON.parse(await readFile(dataFile(), 'utf8')))
        } catch { /* first run or unreadable: keep empty state */ }
        loaded = true
      })().finally(() => { loading = null })
    }
    return loading
  }
  void load()

  const persist = () => {
    const snapshot = JSON.stringify(state, null, 2) + '\n'
    // Resolve the target path at commit time, not when the queued write runs:
    // an environment change between commit and flush must not redirect the write.
    const file = dataFile()
    writing = writing.then(async () => {
      await mkdir(dirname(file), { recursive: true })
      const tmp = file + '.tmp-' + randomUUID().slice(0, 8)
      await writeFile(tmp, snapshot, 'utf8')
      await rename(tmp, file)
    }).catch(() => {})
    return writing
  }

  const checks = new Map()
  const commit = (next) => {
    for (const [id, check] of checks) {
      const rec = next.sessions[id]
      if (rec !== state.sessions[id] || !next.personas.some(p => p.id === rec?.personaId && p.prompt === check.prompt)) checks.delete(id)
    }
    state = next
    void persist()
    return state
  }

  // Substitute the session's chosen persona into every prompt assembly of that agent.
  // Runs before assembly consumers see sections; returns the assembly unchanged when
  // this session has no persona (or the persona was deleted).
  const onAssemble = async (assembly, context, next) => {
    const result = await next()
    try {
      const session = context && context.session
      const sessionId = session && session.id
      if (!sessionId) return result
      if (!loaded) await load()
      const rec = state.sessions[sessionId]
      if (!rec) return result
      const persona = state.personas.find(item => item.id === rec.personaId)
      if (!persona) return result
      return applyPersonaToAssembly(result, persona)
    } catch {
      return result
    }
  }
  ctx.effect(() => ctx.on('system-prompt/assemble', onAssemble), 'dsh-persona-presets: prompt hook')

  // Observe the conversation envelope only. Never change or replay a request.
  ctx.effect(() => ctx.on('llm/stream', (options, next) => {
    try {
      const id = options.sessionId
      const rec = id && state.sessions[id]
      if (rec && options.purpose == null && Array.isArray(options.messages)) {
        const persona = state.personas.find(p => p.id === rec.personaId)
        if (persona) {
          let found = false
          for (const msg of options.messages) {
            if (msg.role !== 'system') continue
            const parts = Array.isArray(msg.content) ? msg.content : [msg.content]
            const section = msg.source?.sections?.find(s => s.name === 'deployment:persona-prefix')
            const matches = part => (typeof part === 'string' ? part : part?.type === 'text' ? part.text : null) === persona.prompt
            if (section) found = section.state !== 'retired' && matches(parts[section.contentIndex])
            else if (!msg.source?.sections && parts.some(matches)) found = true
          }
          checks.set(id, { found, at: Date.now(), prompt: persona.prompt })
        }
      }
    } catch { /* Diagnostics must never interrupt model calls. */ }
    return next()
  }, { global: true }), 'dsh-persona-presets: request check')

  const handler = async (req, res) => {
    try {
      await load()
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const action = url.pathname.startsWith(ROUTE_PREFIX) ? url.pathname.slice(ROUTE_PREFIX.length) : url.pathname
      if (req.method === 'GET' && action === '/check') {
        const id = url.searchParams.get('sessionId')
        const check = checks.get(id)
        return ok(res, { personaId: state.sessions[id]?.personaId, found: check?.found ?? null, at: check?.at })
      }
      if (req.method === 'GET' && action === '/state') {
        return ok(res, { state, dataFile: dataFile() })
      }
      if (req.method === 'POST' && action === '/personas') {
        const body = await readJsonBody(req)
        const result = upsertPersona(state, { id: body.id, name: body.name, prompt: body.prompt })
        if (!result.ok) return fail(res, 400, result.error)
        commit(result.state)
        return ok(res, { state, created: result.created ?? null })
      }
      if (req.method === 'POST' && action === '/personas/delete') {
        const body = await readJsonBody(req)
        const result = deletePersona(state, String(body.id ?? ''))
        if (!result.ok) return fail(res, 400, result.error)
        commit(result.state)
        return ok(res, { state })
      }
      if (req.method === 'POST' && action === '/select') {
        const body = await readJsonBody(req)
        const result = selectSessionPersona(state, String(body.sessionId ?? ''), body.personaId ?? null)
        if (!result.ok) return fail(res, 400, result.error)
        commit(result.state)
        return ok(res, { state })
      }
      return fail(res, 404, 'not found')
    } catch (error) {
      return fail(res, 500, error && error.message ? String(error.message) : '未知错误')
    }
  }

  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler }),
    'dsh-persona-presets: http routes',
  )
}
