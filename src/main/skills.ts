import { createHash, randomUUID } from 'node:crypto'
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import type { SkillCatalog, SkillFinding, SkillInfo, SkillPreview } from '../shared/types'
import type { Store } from './db'
import { git } from './git'
import { TaskError } from './tasks'

// Habilidades (PROMPT §6). Todo lo que viene de afuera (catálogo, repos, SKILL.md) es contenido no confiable:
// se muestra como texto, se revisa con reglas y se copia sin ejecutar nada.

const CATALOG_URL = 'https://claudeskills.info/api/v1/search'
const MAX_FILES = 200
const MAX_BYTES = 5 * 1024 * 1024
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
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

/** `name:` del frontmatter o el nombre de la carpeta; null si no sirve como nombre de carpeta. */
export function skillMeta(skillMd: string, folder: string): { name: string | null; description: string } {
  const fm = /^---\n([\s\S]*?)\n---/.exec(skillMd)?.[1] ?? ''
  const field = (k: string) => new RegExp(`^${k}:\\s*["']?(.+?)["']?\\s*$`, 'm').exec(fm)?.[1]?.trim()
  const name = field('name') ?? folder
  return { name: NAME.test(name) ? name : null, description: field('description') ?? '' }
}

interface PreviewState {
  dir: string
  folder: string
  name: string
  origin: string
  source: string
  revision: string | null
  hash: string
}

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
      const gh = parseGitHubUrl(source)
      if (!gh) throw new TaskError('skill_bad_url')
      const id = randomUUID()
      const dir = join(previewRoot, id)
      mkdirSync(previewRoot, { recursive: true })
      // Clon superficial y sin contenido: se listan los SKILL.md sin bajar el repo entero.
      const url = `https://github.com/${gh.owner}/${gh.repo}.git`
      const clone = await git(previewRoot, ['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', ...(gh.ref ? ['--branch', gh.ref] : []), url, id], 90_000)
      if (clone.code !== 0) {
        rmSync(dir, { recursive: true, force: true })
        throw new TaskError('skill_clone_failed', clone.stderr.trim().split('\n').at(-1))
      }
      const tree = await git(dir, ['ls-tree', '-r', '-z', '--name-only', 'HEAD'])
      const folders = tree.stdout
        .split('\0')
        .filter((p) => p === 'SKILL.md' || p.endsWith('/SKILL.md'))
        .map((p) => p.slice(0, -'SKILL.md'.length).replace(/\/$/, ''))
      const want = (path ?? gh.path).replace(/^\/+|\/+$/g, '')
      const base = { id, origin: originOf(source), source, revision: null, name: '', description: '', skillMd: '', files: [], findings: [], exists: null }
      const inside = folders.filter((f) => !want || f === want || f.startsWith(`${want}/`))
      if (!inside.length) {
        rmSync(dir, { recursive: true, force: true })
        throw new TaskError('skill_not_found')
      }
      if (inside.length > 1 && !inside.includes(want)) {
        rmSync(dir, { recursive: true, force: true })
        return { ...base, candidates: inside.slice(0, 100) }
      }
      const folder = inside.includes(want) ? want : inside[0]!
      const co = await git(dir, ['checkout', 'HEAD', '--', folder || '.'], 90_000)
      if (co.code !== 0) {
        rmSync(dir, { recursive: true, force: true })
        throw new TaskError('skill_clone_failed', co.stderr.trim().split('\n').at(-1))
      }
      const root = join(dir, folder)
      const files = readFolder(root)
      const skillMd = files.find((f) => f.path === 'SKILL.md')?.text ?? ''
      const meta = skillMeta(skillMd, basename(folder) || gh.repo)
      if (!meta.name) {
        rmSync(dir, { recursive: true, force: true })
        throw new TaskError('skill_bad_name')
      }
      const revision = (await git(dir, ['rev-parse', 'HEAD'])).stdout.trim() || null
      const hash = createHash('sha256')
      for (const f of files) hash.update(f.path).update('\0').update(f.text ?? String(f.size))
      // Solo se conserva la última vista previa sin instalar: las demás se borran.
      for (const [k, p] of previews) {
        rmSync(p.dir, { recursive: true, force: true })
        previews.delete(k)
      }
      previews.set(id, { dir, folder, name: meta.name, origin: base.origin, source, revision, hash: hash.digest('hex') })
      const names = await installedNames()
      const exists = managed().has(meta.name) ? 'managed' : names.active.includes(meta.name) ? 'unmanaged' : null
      return {
        ...base,
        revision,
        name: meta.name,
        description: meta.description.slice(0, 400),
        skillMd,
        files: files.map((f) => ({ path: f.path, size: f.size, script: SCRIPT_EXT.test(f.path) || (f.text?.startsWith('#!') ?? false) })),
        findings: scanSkill(files.filter((f) => f.text != null).map((f) => ({ path: f.path, text: f.text! }))),
        exists,
        candidates: null
      }
    },

    /** Copia la carpeta tal cual; nunca ejecuta nada. No pisa una habilidad que la app no instaló. */
    async install(previewId: string): Promise<SkillInfo> {
      const p = previews.get(previewId)
      if (!p) throw new TaskError('skill_preview_expired')
      const active = await d.target.activeDir()
      const dest = join(active, p.name)
      const own = managed().has(p.name)
      if (existsSync(dest) && !own) throw new TaskError('skill_exists', p.name)
      mkdirSync(active, { recursive: true })
      const tmp = join(active, `.${p.name}.akari-tmp`)
      rmSync(tmp, { recursive: true, force: true })
      cpSync(join(p.dir, p.folder), tmp, { recursive: true, filter: (src) => basename(src) !== '.git' })
      rmSync(dest, { recursive: true, force: true })
      rmSync(join(d.target.disabledDir(), p.name), { recursive: true, force: true })
      renameSync(tmp, dest)
      d.store.upsertSkill({ name: p.name, origin: p.origin, revision: p.revision, target: d.target.id, contentHash: p.hash })
      rmSync(p.dir, { recursive: true, force: true })
      previews.delete(previewId)
      const meta = skillMeta(safeRead(join(dest, 'SKILL.md')), p.name)
      return { name: p.name, description: meta.description, origin: p.origin, source: p.source, installed: true, enabled: true, managed: true }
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
