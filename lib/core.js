/**
 * Pure state and prompt logic for dsh-persona-presets.
 * No Cordis or filesystem imports, so it is directly unit-testable.
 */
import { randomUUID } from 'node:crypto'

/** The system-prompt section the default preset's persona is registered under. */
export const PERSONA_SECTION = 'deployment:persona-prefix'

export const MAX_PERSONAS = 50
export const MAX_NAME_LENGTH = 40
export const MAX_PROMPT_LENGTH = 20000
export const MAX_SESSIONS = 500

/** Empty persisted state. */
export function emptyState() {
  return { version: 1, personas: [], sessions: {} }
}

function clampText(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** Validate a persisted or incoming state; never throws. */
export function sanitizeState(raw) {
  const out = emptyState()
  if (!raw || typeof raw !== 'object') return out
  const seen = new Set()
  if (Array.isArray(raw.personas)) {
    for (const item of raw.personas) {
      if (!item || typeof item !== 'object' || out.personas.length >= MAX_PERSONAS) continue
      const id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(item.id) ? item.id : null
      const name = clampText(item.name, MAX_NAME_LENGTH)
      const prompt = clampText(item.prompt, MAX_PROMPT_LENGTH)
      if (!id || seen.has(id) || !name || !prompt) continue
      seen.add(id)
      out.personas.push({ id, name, prompt })
    }
  }
  if (raw.sessions && typeof raw.sessions === 'object' && !Array.isArray(raw.sessions)) {
    const entries = []
    for (const [sessionId, rec] of Object.entries(raw.sessions)) {
      if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 200) continue
      const personaId = typeof rec === 'string'
        ? rec
        : (rec && typeof rec.personaId === 'string' ? rec.personaId : null)
      if (!personaId || !seen.has(personaId)) continue
      const at = rec && typeof rec === 'object' && typeof rec.at === 'number' && Number.isFinite(rec.at) ? rec.at : 0
      entries.push([sessionId, { personaId, at, ...(rec.first === true ? { first: true } : {}) }])
    }
    entries.sort((a, b) => b[1].at - a[1].at)
    for (const [sessionId, rec] of entries.slice(0, MAX_SESSIONS)) out.sessions[sessionId] = rec
  }
  return out
}

function createPersonaId(existing) {
  for (;;) {
    const id = 'p-' + randomUUID().slice(0, 8)
    if (!existing.some(persona => persona.id === id)) return id
  }
}

/** Create a persona (no id) or update one in place (id). Returns { ok, state, created? }. */
export function upsertPersona(state, input) {
  const name = clampText(input && input.name, MAX_NAME_LENGTH)
  const prompt = clampText(input && input.prompt, MAX_PROMPT_LENGTH)
  if (!name) return { ok: false, error: '人格名称不能为空' }
  if (!prompt) return { ok: false, error: '人格提示词不能为空' }
  const id = typeof input?.id === 'string' && input.id ? input.id : null
  const personas = state.personas.slice()
  if (id) {
    const index = personas.findIndex(persona => persona.id === id)
    if (index < 0) return { ok: false, error: '人格不存在' }
    personas[index] = { id, name, prompt }
    return { ok: true, state: { ...state, personas } }
  }
  if (personas.length >= MAX_PERSONAS) return { ok: false, error: `最多保存 ${MAX_PERSONAS} 个人格` }
  const created = { id: createPersonaId(personas), name, prompt }
  personas.push(created)
  return { ok: true, state: { ...state, personas }, created }
}

/** Delete a persona and every session selection pointing at it. */
export function deletePersona(state, id) {
  if (!state.personas.some(persona => persona.id === id)) return { ok: false, error: '人格不存在' }
  const personas = state.personas.filter(persona => persona.id !== id)
  const sessions = {}
  for (const [sessionId, rec] of Object.entries(state.sessions)) {
    if (rec.personaId !== id) sessions[sessionId] = rec
  }
  return { ok: true, state: { ...state, personas, sessions } }
}

/** Select a persona for one session, or clear the selection with null/undefined/''. */
export function selectSessionPersona(state, sessionId, personaId, first = false) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) return { ok: false, error: '缺少会话 ID' }
  const sid = sessionId.trim().slice(0, 200)
  const sessions = { ...state.sessions }
  if (personaId === null || personaId === undefined || personaId === '') {
    delete sessions[sid]
  } else {
    if (typeof personaId !== 'string' || !state.personas.some(persona => persona.id === personaId)) {
      return { ok: false, error: '人格不存在' }
    }
    sessions[sid] = { personaId, at: Date.now(), ...(first === true ? { first: true } : {}) }
  }
  const entries = Object.entries(sessions)
    .sort((a, b) => (b[1].at || 0) - (a[1].at || 0))
    .slice(0, MAX_SESSIONS)
  return { ok: true, state: { ...state, sessions: Object.fromEntries(entries) } }
}

/**
 * Replace the persona prompt section of one assembled system prompt.
 * The persona prompt is literal (no {{variable}} interpolation).
 * Returns the input assembly untouched when no persona is supplied.
 */
export function applyPersonaToAssembly(assembly, persona, first = false) {
  if (!assembly || !Array.isArray(assembly.sections)) return assembly
  if (!persona || typeof persona.prompt !== 'string' || !persona.prompt) return assembly
  const replacement = `人格已切换为「${persona.name}」。以下人格设定取代此前的人格提示词：`
  let found = false
  const sections = assembly.sections.map(section => {
    if (section.name !== PERSONA_SECTION) return section
    found = true
    return { ...section, text: persona.prompt, interpolate: false, replacement }
  })
  if (!found) {
    sections.push({ name: PERSONA_SECTION, order: 0, text: persona.prompt, interpolate: false, replacement })
  }
  if (first) {
    // Harness sorts the final presentation by order after assembly.
    const minimum = assembly.sections.reduce((min, item) =>
      Number.isFinite(item.order) ? Math.min(min, item.order) : min, 0)
    for (const item of sections) {
      if (item.name === PERSONA_SECTION) item.order = minimum - 1
    }
  }
  return { ...assembly, sections }
}
