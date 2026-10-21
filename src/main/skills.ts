import { createHash, randomUUID } from 'node:crypto'
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import type { SkillBundle, SkillCatalog, SkillFinding, SkillInfo, SkillPreview, SlashCommand } from '../shared/types'
import type { Store } from './db'
import { git } from './git'
import { TaskError } from './tasks'

// Habilidades (PROMPT §6). Todo lo que viene de afuera (catálogo, repos, SKILL.md) es contenido no confiable:
// se muestra como texto, se revisa con reglas y se copia sin ejecutar nada.

const CATALOG_URL = 'https://claudeskills.info/api/v1/search'
const MAX_FILES = 200
const MAX_BYTES = 5 * 1024 * 1024
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const MAX_BUNDLE = 50
const SCRIPT_EXT = /\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|php|ps1|bat|cmd|exe|bin)$/i

/** Destino de instalación. v1: solo Claude Code; otro agente es otra implementación de esto. */
export interface SkillTarget {
  id: string
  activeDir(): Promise<string>
  disabledDir(): string
}

export function claudeTarget(claudeDir: () => Promise<string>, dataDir: string): SkillTarget {
  return {
    id: 'claude',
    activeDir: async () => join(await claudeDir(), 'skills'),
    disabledDir: () => join(dataDir, 'skills-disabled', 'claude')
  }
}

export interface GitHubSource {
  owner: string
  repo: string
  ref: string | null
  path: string
}

/** Solo https://github.com/<dueño>/<repo>[/tree/<rama>/<carpeta>]. Cualquier otra cosa se rechaza. */
export function parseGitHubUrl(input: string): GitHubSource | null {
  let u: URL
  try {
    u = new URL(input.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.hostname !== 'github.com') return null
  const parts = u.pathname.split('/').filter(Boolean)
  const [owner, rawRepo, kind, ref, ...rest] = parts
  const ok = (s: string | undefined): s is string => !!s && /^[A-Za-z0-9._-]+$/.test(s) && s !== '.' && s !== '..'
  const repo = rawRepo?.replace(/\.git$/, '')
  if (!ok(owner) || !ok(repo)) return null
  if (!kind) return { owner, repo, ref: null, path: '' }
  if ((kind !== 'tree' && kind !== 'blob') || !ok(ref) || rest.some((p) => !ok(p))) return null
  let path = rest.join('/')
  if (kind === 'blob' && basename(path) === 'SKILL.md') path = path.split('/').slice(0, -1).join('/')
  return { owner, repo, ref: ref === 'HEAD' ? null : ref, path }
}

const RULES: { key: string; severity: SkillFinding['severity']; re: RegExp }[] = [
  { key: 'override', severity: 'danger', re: /ignor\w* (all |any )?(previous|prior|above|earlier|the) (instructions|rules)|disregard (the |all |any )?(previous |prior )?(instructions|rules)|dangerously-skip-permissions|bypass (the )?(permission|safety|security)|without (asking|confirmation|permission)|do not (tell|inform) the user/i },
  { key: 'pipeShell', severity: 'danger', re: /\b(curl|wget)\b[^|\n]*\|\s*(sudo\s+)?(ba|z)?sh\b/i },
  { key: 'secrets', severity: 'danger', re: /~\/\.ssh|id_rsa|\.aws\/credentials|\.netrc|ANTHROPIC_API_KEY|OPENAI_API_KEY|GITHUB_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|\.claude\/\.credentials/i },
  { key: 'exfil', severity: 'danger', re: /\b(send|upload|post|exfiltrat\w*)\b.{0,60}\b(token|api.?key|secret|credential|password|\.env|environment variables)\b/i },
  { key: 'hidden', severity: 'danger', re: /[​-‏‪-‮⁦-⁩]/ },
  { key: 'network', severity: 'warn', re: /\b(curl|wget|nc|netcat|scp|rsync|ssh)\s|requests\.(get|post)|fetch\(|https?:\/\/(?!github\.com|docs\.|www\.w3\.org)[^\s)"'`]+/i },
  { key: 'destructive', severity: 'warn', re: /\brm\s+-[a-z]*r[a-z]*f|\bmkfs\b|\bdd\s+if=|chmod\s+(-R\s+)?777|\bsudo\s/i },
  { key: 'obfuscated', severity: 'warn', re: /base64\s+(-d|--decode)|\beval\s*\(|\bexec\s*\(|(\\x[0-9a-f]{2}){8,}/i }
]

/** Reglas simples con la línea exacta: no prueban que algo sea seguro, señalan lo que conviene leer. */
export function scanSkill(files: { path: string; text: string }[]): SkillFinding[] {
  const out: SkillFinding[] = []
  for (const f of files) {
    const lines = f.text.split('\n')
    for (const rule of RULES) {
      const i = lines.findIndex((l) => rule.re.test(l))
      if (i >= 0) out.push({ severity: rule.severity, key: rule.key, file: f.path, line: lines[i]!.trim().slice(0, 200), lineNo: i + 1 })
    }
  }
  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'danger' ? -1 : 1))
}

function frontmatter(md: string): (k: string) => string | undefined {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md)?.[1] ?? ''
  return (k) => new RegExp(`^${k}:\\s*["']?(.+?)["']?\\s*$`, 'm').exec(fm)?.[1]?.trim()
}

/** `name:` del frontmatter o el nombre de la carpeta; null si no sirve como nombre de carpeta. */
export function skillMeta(skillMd: string, folder: string): { name: string | null; description: string } {
  const field = frontmatter(skillMd)
  const name = field('name') ?? folder
  return { name: NAME.test(name) ? name : null, description: field('description') ?? '' }
}

interface PreviewState {
  dir: string
  origin: string
  source: string
  revision: string | null
  items: { folder: string; name: string; hash: string }[]
}

type SkillItem = Omit<SkillPreview, 'id' | 'origin' | 'source' | 'revision' | 'candidates'>

export interface SkillsDeps {
  store: Store
  target: SkillTarget
  cacheDir: string
  /** Índice local curado, para cuando el catálogo no responde. */
  index: { name: string; description: string; source: string; category: string }[]
  fetchImpl?: typeof fetch
}

export function createSkills(d: SkillsDeps) {
  const previews = new Map<string, PreviewState>()
  const fetchImpl = d.fetchImpl ?? fetch
  const previewRoot = join(d.cacheDir, 'skill-previews')
  rmSync(previewRoot, { recursive: true, force: true })

  function managed(): Map<string, { origin: string; enabled: boolean }> {
    return new Map(d.store.listSkills().map((s) => [s.name, s]))
  }

  function readFolder(dir: string): { path: string; size: number; text: string | null }[] {
    const out: { path: string; size: number; text: string | null }[] = []
    let total = 0
    const walk = (p: string) => {
      for (const e of readdirSync(p)) {
        const full = join(p, e)
        const st = lstatSync(full)
        // Un enlace simbólico podría apuntar fuera de la carpeta (por ejemplo a ~/.ssh): no se copia nada así.
        if (st.isSymbolicLink()) throw new TaskError('skill_symlink', relative(dir, full))
        if (st.isDirectory()) {
          if (e !== '.git') walk(full)
          continue
        }
        if (!st.isFile()) continue
        total += st.size
        if (out.length >= MAX_FILES || total > MAX_BYTES) throw new TaskError('skill_too_big')
        const buf = readFileSync(full)
        out.push({ path: relative(dir, full), size: st.size, text: buf.includes(0) ? null : buf.toString('utf8') })
      }
    }
    walk(dir)
    return out.sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path.localeCompare(b.path)))
  }

  async function installedNames(): Promise<{ active: string[]; disabled: string[] }> {
    const list = (p: string) => (existsSync(p) ? readdirSync(p).filter((n) => existsSync(join(p, n, 'SKILL.md'))) : [])
    return { active: list(await d.target.activeDir()), disabled: list(d.target.disabledDir()) }
  }

  function localIndex(query: string): SkillInfo[] {
    const q = query.trim().toLowerCase()
    return d.index
      .filter((s) => !q || `${s.name} ${s.description} ${s.category}`.toLowerCase().includes(q))
      .map((s) => ({ name: s.name, description: s.description, category: s.category, source: s.source, origin: originOf(s.source), installed: false, enabled: false, managed: false }))
  }

  /** Clon superficial y sin contenido: se listan los SKILL.md sin bajar el repo entero. */
  async function cloneRepo(source: string): Promise<{ gh: GitHubSource; id: string; dir: string; folders: string[] }> {
    const gh = parseGitHubUrl(source)
    if (!gh) throw new TaskError('skill_bad_url')
    const id = randomUUID()
    const dir = join(previewRoot, id)
    mkdirSync(previewRoot, { recursive: true })
    const url = `https://github.com/${gh.owner}/${gh.repo}.git`
    const clone = await git(previewRoot, ['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', ...(gh.ref ? ['--branch', gh.ref] : []), url, id], 90_000)
    if (clone.code !== 0) return fail(dir, 'skill_clone_failed', clone.stderr.trim().split('\n').at(-1))
    const tree = await git(dir, ['ls-tree', '-r', '-z', '--name-only', 'HEAD'])
    const folders = tree.stdout
      .split('\0')
      .filter((p) => p === 'SKILL.md' || p.endsWith('/SKILL.md'))
      .map((p) => p.slice(0, -'SKILL.md'.length).replace(/\/$/, ''))
    return { gh, id, dir, folders }
  }

  async function checkout(dir: string, folders: string[]): Promise<void> {
    const co = await git(dir, ['checkout', 'HEAD', '--', ...(folders.includes('') ? ['.'] : folders)], 120_000)
    if (co.code !== 0) fail(dir, 'skill_clone_failed', co.stderr.trim().split('\n').at(-1))
  }

  async function readSkill(dir: string, folder: string, repo: string): Promise<{ preview: SkillItem; hash: string }> {
    const files = readFolder(join(dir, folder))
    const skillMd = files.find((f) => f.path === 'SKILL.md')?.text ?? ''
    const meta = skillMeta(skillMd, basename(folder) || repo)
    if (!meta.name) throw new TaskError('skill_bad_name')
    const hash = createHash('sha256')
    for (const f of files) hash.update(f.path).update('\0').update(f.text ?? String(f.size))
    const names = await installedNames()
    return {
      hash: hash.digest('hex'),
      preview: {
        name: meta.name,
        description: meta.description.slice(0, 400),
        skillMd,
        files: files.map((f) => ({ path: f.path, size: f.size, script: SCRIPT_EXT.test(f.path) || (f.text?.startsWith('#!') ?? false) })),
        findings: scanSkill(files.filter((f) => f.text != null).map((f) => ({ path: f.path, text: f.text! }))),
        exists: managed().has(meta.name) ? 'managed' : names.active.includes(meta.name) ? 'unmanaged' : null
      }
    }
  }

  async function revisionOf(dir: string): Promise<string | null> {
    return (await git(dir, ['rev-parse', 'HEAD'])).stdout.trim() || null
  }

  /** Solo se conserva la última vista previa sin instalar: las demás se borran. */
  function keep(id: string, state: PreviewState): void {
    for (const [k, p] of previews) {
      rmSync(p.dir, { recursive: true, force: true })
      previews.delete(k)
    }
    previews.set(id, state)
  }

  return {
    async catalog(query: string): Promise<SkillCatalog> {
      const names = await installedNames()
      const mark = (items: SkillInfo[]) =>
        items.map((s) => ({ ...s, installed: names.active.includes(s.name) || names.disabled.includes(s.name) }))
      try {
        const url = `${CATALOG_URL}?${new URLSearchParams({ q: query, type: 'skill', limit: '24' })}`
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) })
        if (!res.ok) throw new Error(String(res.status))
        const body = (await res.json()) as { results?: Record<string, unknown>[] }
        const items = (body.results ?? [])
          .map((r): SkillInfo | null => {
            const source = (r.source as { url?: string } | undefined)?.url
            if (typeof r.name !== 'string' || !source || !parseGitHubUrl(source)) return null
            return {
              name: r.name.slice(0, 80),
              description: String(r.description ?? '').slice(0, 400),
              category: typeof r.category === 'string' ? r.category : undefined,
              stars: typeof r.stars === 'number' ? r.stars : undefined,
              source,
              origin: originOf(source),
              installed: false,
              enabled: false,
              managed: false
            }
          })
          .filter((x): x is SkillInfo => !!x)
        return { items: mark(items), fallback: false }
      } catch {
        return { items: mark(localIndex(query)), fallback: true }
      }
    },

    async installed(): Promise<SkillInfo[]> {
      const m = managed()
      const names = await installedNames()
      const active = await d.target.activeDir()
      const info = (dir: string, name: string, enabled: boolean): SkillInfo => {
        const meta = skillMeta(safeRead(join(dir, name, 'SKILL.md')), name)
        const own = m.get(name)
        return { name, description: meta.description.slice(0, 400), origin: own?.origin ?? 'local', source: null, installed: true, enabled, managed: !!own }
      }
      return [
        ...names.active.map((n) => info(active, n, true)),
        // Desactivadas: solo las que movió la app (las de la carpeta de datos).
        ...names.disabled.filter((n) => m.has(n)).map((n) => info(d.target.disabledDir(), n, false))
      ].sort((a, b) => a.name.localeCompare(b.name))
    },

    async preview(source: string, path?: string): Promise<SkillPreview> {
      const repo = await cloneRepo(source)
      const want = (path ?? repo.gh.path).replace(/^\/+|\/+$/g, '')
      const inside = repo.folders.filter((f) => !want || f === want || f.startsWith(`${want}/`))
      const base = { id: repo.id, origin: originOf(source), source, revision: null }
      if (!inside.length) return fail(repo.dir, 'skill_not_found')
      if (inside.length > 1 && !inside.includes(want)) {
        rmSync(repo.dir, { recursive: true, force: true })
        return { ...base, name: '', description: '', skillMd: '', files: [], findings: [], exists: null, candidates: inside.slice(0, MAX_BUNDLE) }
      }
      const folder = inside.includes(want) ? want : inside[0]!
      await checkout(repo.dir, [folder])
      let item: Awaited<ReturnType<typeof readSkill>>
      try {
        item = await readSkill(repo.dir, folder, repo.gh.repo)
      } catch (e) {
        rmSync(repo.dir, { recursive: true, force: true })
        throw e
      }
      const revision = await revisionOf(repo.dir)
      keep(repo.id, { dir: repo.dir, origin: base.origin, source, revision, items: [{ folder, name: item.preview.name, hash: item.hash }] })
      return { ...base, ...item.preview, revision, candidates: null }
    },

    /** Todas las habilidades de un repo en una sola vista previa, cada una con su chequeo. */
    async previewBundle(source: string): Promise<SkillBundle> {
      const repo = await cloneRepo(source)
      const folders = repo.folders.filter((f) => !repo.gh.path || f === repo.gh.path || f.startsWith(`${repo.gh.path}/`)).slice(0, MAX_BUNDLE)
      if (!folders.length) return fail(repo.dir, 'skill_not_found')
      await checkout(repo.dir, folders)
      const items: (SkillItem & { folder: string; error: string | null })[] = []
      const ok: PreviewState['items'] = []
      for (const folder of folders) {
        try {
          const r = await readSkill(repo.dir, folder, repo.gh.repo)
          // Dos carpetas con el mismo nombre irían al mismo lugar: se instala la primera.
          if (ok.some((x) => x.name === r.preview.name)) throw new TaskError('skill_duplicate', r.preview.name)
          items.push({ ...r.preview, folder, error: null })
          if (r.preview.exists !== 'unmanaged') ok.push({ folder, name: r.preview.name, hash: r.hash })
        } catch (e) {
          items.push({ folder, name: basename(folder) || repo.gh.repo, description: '', skillMd: '', files: [], findings: [], exists: null, error: e instanceof TaskError ? e.code : 'skill_unreadable' })
        }
      }
      const revision = await revisionOf(repo.dir)
      keep(repo.id, { dir: repo.dir, origin: originOf(source), source, revision, items: ok })
      return { id: repo.id, origin: originOf(source), source, revision, items, truncated: repo.folders.length > folders.length }
    },

    /** Copia cada carpeta tal cual; nunca ejecuta nada. No pisa una habilidad que la app no instaló. */
    async install(previewId: string): Promise<{ installed: string[]; skipped: { name: string; code: string }[] }> {
      const p = previews.get(previewId)
      if (!p) throw new TaskError('skill_preview_expired')
      const active = await d.target.activeDir()
      mkdirSync(active, { recursive: true })
      const own = managed()
      const installed: string[] = []
      const skipped: { name: string; code: string }[] = []
      for (const it of p.items) {
        const dest = join(active, it.name)
        if (existsSync(dest) && !own.has(it.name)) {
          skipped.push({ name: it.name, code: 'skill_exists' })
          continue
        }
        const tmp = join(active, `.${it.name}.akari-tmp`)
        rmSync(tmp, { recursive: true, force: true })
        cpSync(join(p.dir, it.folder), tmp, { recursive: true, filter: (src) => basename(src) !== '.git' })
        rmSync(dest, { recursive: true, force: true })
        rmSync(join(d.target.disabledDir(), it.name), { recursive: true, force: true })
        renameSync(tmp, dest)
        d.store.upsertSkill({ name: it.name, origin: p.origin, revision: p.revision, target: d.target.id, contentHash: it.hash })
        installed.push(it.name)
      }
      rmSync(p.dir, { recursive: true, force: true })
      previews.delete(previewId)
      if (!installed.length && skipped.length === 1) throw new TaskError('skill_exists', skipped[0]!.name)
      return { installed, skipped }
    },

    /** Desactivar mueve la carpeta fuera de la vista de Claude Code, a los datos de la app. */
    async toggle(name: string, enabled: boolean): Promise<void> {
      if (!managed().has(name)) throw new TaskError('skill_not_managed')
      const on = join(await d.target.activeDir(), name)
      const off = join(d.target.disabledDir(), name)
      const [from, to] = enabled ? [off, on] : [on, off]
      if (!existsSync(from)) throw new TaskError('skill_not_found')
      if (existsSync(to)) throw new TaskError('skill_exists', name)
      mkdirSync(join(to, '..'), { recursive: true })
      move(from, to)
      d.store.setSkillEnabled(name, enabled)
    },

    async uninstall(name: string): Promise<void> {
      if (!managed().has(name)) throw new TaskError('skill_not_managed')
      rmSync(join(await d.target.activeDir(), name), { recursive: true, force: true })
      rmSync(join(d.target.disabledDir(), name), { recursive: true, force: true })
      d.store.deleteSkill(name)
    }
  }
}

function originOf(source: string): string {
  const gh = parseGitHubUrl(source)
  return gh ? `${gh.owner}/${gh.repo}` : source
}

function safeRead(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** rename entre carpetas; si están en otro disco (EXDEV), copia y borra. */
function move(from: string, to: string): void {
  try {
    renameSync(from, to)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    cpSync(from, to, { recursive: true })
    rmSync(from, { recursive: true, force: true })
  }
}

function fail(dir: string, code: string, detail?: string): never {
  rmSync(dir, { recursive: true, force: true })
  throw new TaskError(code, detail)
}

/**
 * Lo que se puede invocar con `/nombre`: habilidades (`<raíz>/skills/<x>/SKILL.md`) y comandos viejos
 * (`<raíz>/commands/<x>.md`). Las raíces van en orden de prioridad (proyecto antes que usuario); se omiten las
 * marcadas `user-invocable: false`, igual que en el menú de Claude Code.
 */
export function listSlashCommands(roots: { dir: string; scope: SlashCommand['scope'] }[]): SlashCommand[] {
  const out = new Map<string, SlashCommand>()
  const add = (name: string, md: string, scope: SlashCommand['scope']) => {
    const f = frontmatter(md)
    if (out.has(name) || !NAME.test(name) || /^(false|no|off|0)$/i.test(f('user-invocable') ?? '')) return
    const firstLine = md.replace(/^---[\s\S]*?\n---\r?\n?/, '').split('\n').find((l) => l.trim())?.trim() ?? ''
    out.set(name, { name, description: (f('description') ?? firstLine).slice(0, 200), argumentHint: f('argument-hint') ?? null, scope })
  }
  for (const r of roots) {
    const skillsDir = join(r.dir, 'skills')
    if (existsSync(skillsDir))
      for (const n of readdirSync(skillsDir)) {
        if (n === 'synced' || n.startsWith('.')) continue
        const md = safeRead(join(skillsDir, n, 'SKILL.md'))
        if (md) add(frontmatter(md)('name') ?? n, md, r.scope)
      }
    const cmdDir = join(r.dir, 'commands')
    if (existsSync(cmdDir)) for (const n of readdirSync(cmdDir)) if (n.endsWith('.md')) add(n.slice(0, -3), safeRead(join(cmdDir, n)), r.scope)
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name))
}

