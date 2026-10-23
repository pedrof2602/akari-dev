import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import type { SkillBundle, SkillCatalog, SkillFinding, SkillInfo, SkillPreview, SlashCommand } from '../shared/types'
import type { Store } from './db'
import { buildChildEnv, type Env } from './childEnv'
import { run } from './exec'
import { git } from './git'
import { TaskError } from './tasks'
import { whichAll } from './tools'

// Habilidades (PROMPT §6). Todo lo que viene de afuera (catálogo, repos, SKILL.md) es contenido no confiable:
// se muestra como texto, se revisa con reglas y se copia sin ejecutar nada.

const CATALOG_URL = 'https://claudeskills.info/api/v1/search'
// Una habilidad es el repo entero (código, ejemplos, docs), no solo el .md: por eso los límites son holgados.
const MAX_FILES = 2000
const MAX_BYTES = 100 * 1024 * 1024
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const MAX_BUNDLE = 50
// Origen de las habilidades creadas desde la app; los dos puntos evitan que se confunda con un `dueño/repo` de GitHub.
const CREATED = ':created'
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
  if (kind === 'blob' && /^skill\.md$/i.test(basename(path))) path = path.split('/').slice(0, -1).join('/')
  return { owner, repo, ref: ref === 'HEAD' ? null : ref, path }
}

/** Enlace a la carpeta de una habilidad dentro de su repo: lo que se guarda al instalarla y viaja al exportar un bot. */
export function skillFolderUrl(gh: GitHubSource, folder: string): string {
  return `https://github.com/${gh.owner}/${gh.repo}/tree/${gh.ref ?? 'HEAD'}${folder ? `/${folder}` : ''}`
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
  return (k) => {
    const raw = new RegExp(`^${k}:\\s*(.+?)\\s*$`, 'm').exec(fm)?.[1]
    if (raw?.startsWith('"'))
      try {
        return String(JSON.parse(raw)).trim()
      } catch {
        // No es JSON válido: se lee como texto plano.
      }
    return raw?.replace(/^["']|["']$/g, '').trim()
  }
}

/** `name:` del frontmatter o el nombre de la carpeta; null si no sirve como nombre de carpeta. */
export function skillMeta(skillMd: string, folder: string): { name: string | null; description: string } {
  const field = frontmatter(skillMd)
  const name = field('name') ?? folder
  return { name: NAME.test(name) ? name : null, description: field('description') ?? '' }
}

type SetupKind = 'python' | 'node-bin' | 'node-deps'
interface SetupInfo {
  kind: SetupKind
  /** Nombre del paquete, para desinstalarlo; null si no es un nombre válido. */
  pkg: string | null
}

const PKG = /^[@A-Za-z0-9][\w.\/@-]{0,213}$/

/** Qué paso de dependencias pide el repo, mirando solo sus archivos (no se ejecuta nada para saberlo). */
export function detectSetup(files: { path: string; text: string | null }[]): SetupInfo | null {
  const text = (p: string) => files.find((f) => f.path === p)?.text ?? null
  const valid = (n: string | undefined) => (n && PKG.test(n) ? n : null)
  const py = text('pyproject.toml')
  if (py && /^\[(project|tool\.poetry)\.scripts\]/m.test(py))
    return { kind: 'python', pkg: valid(/^\[(?:project|tool\.poetry)\]\s*\n(?:(?!\[)[^\n]*\n)*?name\s*=\s*["']([^"']+)["']/m.exec(py)?.[1]) }
  try {
    const pkg = JSON.parse(text('package.json') ?? 'null') as { name?: string; bin?: unknown; dependencies?: object } | null
    if (pkg?.bin) return { kind: 'node-bin', pkg: valid(pkg.name) }
    if (pkg?.dependencies && Object.keys(pkg.dependencies).length) return { kind: 'node-deps', pkg: null }
  } catch {
    // package.json roto: sin paso de dependencias.
  }
  return null
}

export type SetupTool = 'pipx' | 'npm'

interface PreviewState {
  dir: string
  origin: string
  source: string
  revision: string | null
  items: { folder: string; name: string; hash: string; setup: SetupInfo | null }[]
}

type SkillItem = Omit<SkillPreview, 'id' | 'origin' | 'source' | 'revision' | 'candidates'>

export interface SkillsDeps {
  store: Store
  target: SkillTarget
  cacheDir: string
  /** Entorno base del usuario; al hijo del paso de dependencias solo le llega la lista blanca. */
  env?: () => Promise<Env>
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
      .map((s) => ({ name: s.name, description: s.description, category: s.category, source: s.source, origin: originOf(s.source), installed: false, enabled: false, managed: false, mine: false }))
  }

  /** Clon superficial y sin contenido: se listan los SKILL.md sin bajar el repo entero. */
  async function cloneRepo(source: string): Promise<{ gh: GitHubSource; id: string; dir: string; folders: string[]; entry: string | null }> {
    const gh = parseGitHubUrl(source)
    if (!gh) throw new TaskError('skill_bad_url')
    const id = randomUUID()
    const dir = join(previewRoot, id)
    mkdirSync(previewRoot, { recursive: true })
    const url = `https://github.com/${gh.owner}/${gh.repo}.git`
    const clone = await git(previewRoot, ['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', ...(gh.ref ? ['--branch', gh.ref] : []), url, id], 90_000)
    if (clone.code !== 0) return fail(dir, 'skill_clone_failed', clone.stderr.trim().split('\n').at(-1))
    const tree = await git(dir, ['ls-tree', '-r', '-z', '--name-only', 'HEAD'])
    const paths = tree.stdout.split('\0')
    const folders = paths
      .filter((p) => p === 'SKILL.md' || p.endsWith('/SKILL.md'))
      .map((p) => p.slice(0, -'SKILL.md'.length).replace(/\/$/, ''))
    if (folders.length) return { gh, id, dir, folders, entry: null }
    // Repos que no usan el formato de carpeta (ej. `pkg/skill.md` + un paquete): la habilidad es el repo entero
    // (o la carpeta pedida) y el skill.md más cercano a la raíz hace de SKILL.md.
    const inScope = (p: string) => !gh.path || p.startsWith(`${gh.path}/`)
    const entry = paths.filter((p) => /(^|\/)skill\.md$/i.test(p) && inScope(p)).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0]
    return { gh, id, dir, folders: entry ? [gh.path] : [], entry: entry ?? null }
  }

  async function checkout(dir: string, folders: string[], entry: string | null): Promise<void> {
    const co = await git(dir, ['checkout', 'HEAD', '--', ...(folders.includes('') ? ['.'] : folders)], 120_000)
    if (co.code !== 0) fail(dir, 'skill_clone_failed', co.stderr.trim().split('\n').at(-1))
    if (entry) copyFileSync(join(dir, entry), join(dir, folders[0]!, 'SKILL.md'))
  }

  async function readSkill(dir: string, folder: string, repo: string): Promise<{ preview: SkillItem; hash: string; setup: SetupInfo | null }> {
    const files = readFolder(join(dir, folder))
    const skillMd = files.find((f) => f.path === 'SKILL.md')?.text ?? ''
    const meta = skillMeta(skillMd, basename(folder) || repo)
    if (!meta.name) throw new TaskError('skill_bad_name')
    const hash = createHash('sha256')
    for (const f of files) hash.update(f.path).update('\0').update(f.text ?? String(f.size))
    const names = await installedNames()
    const own = managed().get(meta.name)
    const setup = detectSetup(files)
    return {
      hash: hash.digest('hex'),
      setup,
      preview: {
        setup: setup && setupLabel(setup.kind, join(await d.target.activeDir(), meta.name)),
        setupMissing: setup && (await missingTool(setup.kind)),
        name: meta.name,
        description: meta.description.slice(0, 400),
        skillMd,
        files: files.map((f) => ({ path: f.path, size: f.size, script: SCRIPT_EXT.test(f.path) || (f.text?.startsWith('#!') ?? false) })),
        findings: scanSkill(files.filter((f) => f.text != null).map((f) => ({ path: f.path, text: f.text! }))),
        // Una creada con la app es del usuario: un repo no la reemplaza.
        exists: own && own.origin !== CREATED ? 'managed' : own || names.active.includes(meta.name) ? 'unmanaged' : null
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

  const childEnv = async () => buildChildEnv({ id: 'claude' }, {}, await (d.env?.() ?? Promise.resolve(process.env as Env)))

  /** Herramienta que hace falta para el paso y no está en el PATH, con el comando que la instalaría (null si no sé cómo). */
  async function missingTool(kind: SetupKind): Promise<SkillPreview['setupMissing']> {
    const path = (await childEnv()).PATH
    const has = (bin: string) => whichAll(bin, path).length > 0
    if (kind === 'python' ? has('pipx') || has('uv') : has('npm')) return null
    const tool: SetupTool = kind === 'python' ? 'pipx' : 'npm'
    const cmd = toolInstallArgs(tool, path)
    return { tool, command: cmd ? ['pkexec', ...cmd].join(' ') : null }
  }

  /** Instala las dependencias que pide el repo. Sin shell; nunca rechaza: el resultado dice qué pasó. */
  async function runSetup(name: string, info: SetupInfo, dest: string): Promise<InstallResult['setup'][number] & { undo: string | null }> {
    const env = await childEnv()
    const has = (bin: string) => whichAll(bin, env.PATH).length > 0
    const { kind, pkg } = info
    const [cmd, args]: [string, string[]] | [null, never[]] =
      kind === 'python' ? (has('pipx') ? ['pipx', ['install', '--force', dest]] : has('uv') ? ['uv', ['tool', 'install', '--force', dest]] : [null, []]) :
      kind === 'node-bin' ? ['npm', ['install', '-g', dest]] :
      ['npm', ['install', '--omit=dev']]
    if (!cmd) return { name, ok: false, log: 'pipx / uv: not found', undo: null }
    const r = await run(cmd, args, { cwd: dest, env, timeoutMs: 10 * 60_000 })
    const ok = r.code === 0
    return { name, ok, log: `${r.stdout}\n${r.stderr}`.trim().slice(-2000), undo: ok && pkg && kind !== 'node-deps' ? `${cmd}:${pkg}` : null }
  }

  async function runUndo(undo: string): Promise<{ ok: boolean; log: string }> {
    const [tool, pkg] = undo.split(':', 2) as [string, string]
    const args = tool === 'pipx' ? ['uninstall', pkg] : tool === 'uv' ? ['tool', 'uninstall', pkg] : tool === 'npm' ? ['uninstall', '-g', pkg] : null
    if (!args || !PKG.test(pkg)) return { ok: false, log: 'bad undo record' }
    const r = await run(tool, args, { env: await childEnv(), timeoutMs: 5 * 60_000 })
    return { ok: r.code === 0, log: `${r.stdout}\n${r.stderr}`.trim().slice(-2000) }
  }

  /** Ruta del SKILL.md de una habilidad creada con la app (si no, `skill_not_own`), donde esté. */
  async function createdFile(name: string): Promise<string> {
    if (d.store.listSkills().find((s) => s.name === name)?.origin !== CREATED) throw new TaskError('skill_not_own')
    const file = [join(await d.target.activeDir(), name, 'SKILL.md'), join(d.target.disabledDir(), name, 'SKILL.md')].find((f) => existsSync(f))
    if (!file) throw new TaskError('skill_not_found')
    return file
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
              managed: false,
              mine: false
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
        return { name, description: meta.description.slice(0, 400), origin: own?.origin ?? 'local', source: null, installed: true, enabled, managed: !!own, mine: own?.origin === CREATED }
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
        return { ...base, name: '', description: '', skillMd: '', files: [], findings: [], exists: null, setup: null, setupMissing: null, candidates: inside.slice(0, MAX_BUNDLE) }
      }
      const folder = inside.includes(want) ? want : inside[0]!
      await checkout(repo.dir, [folder], repo.entry)
      let item: Awaited<ReturnType<typeof readSkill>>
      try {
        item = await readSkill(repo.dir, folder, repo.gh.repo)
      } catch (e) {
        rmSync(repo.dir, { recursive: true, force: true })
        throw e
      }
      const revision = await revisionOf(repo.dir)
      keep(repo.id, { dir: repo.dir, origin: base.origin, source, revision, items: [{ folder, name: item.preview.name, hash: item.hash, setup: item.setup }] })
      return { ...base, ...item.preview, revision, candidates: null }
    },

    /** Todas las habilidades de un repo en una sola vista previa, cada una con su chequeo. */
    async previewBundle(source: string): Promise<SkillBundle> {
      const repo = await cloneRepo(source)
      const folders = repo.folders.filter((f) => !repo.gh.path || f === repo.gh.path || f.startsWith(`${repo.gh.path}/`)).slice(0, MAX_BUNDLE)
      if (!folders.length) return fail(repo.dir, 'skill_not_found')
      await checkout(repo.dir, folders, repo.entry)
      const items: (SkillItem & { folder: string; error: string | null })[] = []
      const ok: PreviewState['items'] = []
      for (const folder of folders) {
        try {
          const r = await readSkill(repo.dir, folder, repo.gh.repo)
          // Dos carpetas con el mismo nombre irían al mismo lugar: se instala la primera.
          if (ok.some((x) => x.name === r.preview.name)) throw new TaskError('skill_duplicate', r.preview.name)
          items.push({ ...r.preview, folder, error: null })
          if (r.preview.exists !== 'unmanaged') ok.push({ folder, name: r.preview.name, hash: r.hash, setup: r.setup })
        } catch (e) {
          items.push({ folder, name: basename(folder) || repo.gh.repo, description: '', skillMd: '', files: [], findings: [], exists: null, setup: null, setupMissing: null, error: e instanceof TaskError ? e.code : 'skill_unreadable' })
        }
      }
      const revision = await revisionOf(repo.dir)
      keep(repo.id, { dir: repo.dir, origin: originOf(source), source, revision, items: ok })
      return { id: repo.id, origin: originOf(source), source, revision, items, truncated: repo.folders.length > folders.length }
    },

    /** Copia cada carpeta tal cual; nunca ejecuta nada. No pisa una habilidad que la app no instaló. */
    async install(previewId: string, setup = false): Promise<InstallResult> {
      const p = previews.get(previewId)
      if (!p) throw new TaskError('skill_preview_expired')
      const active = await d.target.activeDir()
      mkdirSync(active, { recursive: true })
      const own = managed()
      const gh = parseGitHubUrl(p.source)
      const installed: string[] = []
      const skipped: { name: string; code: string }[] = []
      const setups: InstallResult['setup'] = []
      for (const it of p.items) {
        const dest = join(active, it.name)
        if ((existsSync(dest) && !own.has(it.name)) || own.get(it.name)?.origin === CREATED) {
          skipped.push({ name: it.name, code: 'skill_exists' })
          continue
        }
        const tmp = join(active, `.${it.name}.akari-tmp`)
        rmSync(tmp, { recursive: true, force: true })
        cpSync(join(p.dir, it.folder), tmp, { recursive: true, filter: (src) => basename(src) !== '.git' })
        rmSync(dest, { recursive: true, force: true })
        rmSync(join(d.target.disabledDir(), it.name), { recursive: true, force: true })
        renameSync(tmp, dest)
        // Solo con el visto bueno explícito, y después de copiar: si falla, la habilidad queda instalada.
        const ran = setup && it.setup ? await runSetup(it.name, it.setup, dest) : null
        d.store.upsertSkill({ name: it.name, origin: p.origin, revision: p.revision, target: d.target.id, contentHash: it.hash, undo: ran?.undo, source: gh ? skillFolderUrl(gh, it.folder) : null })
        installed.push(it.name)
        if (ran) setups.push({ name: ran.name, ok: ran.ok, log: ran.log })
      }
      rmSync(p.dir, { recursive: true, force: true })
      previews.delete(previewId)
      if (!installed.length && skipped.length === 1) throw new TaskError('skill_exists', skipped[0]!.name)
      return { installed, skipped, setup: setups }
    },

    /** Crea `<activas>/<nombre>/SKILL.md`. No pisa nada: ni una habilidad de la app ni una puesta a mano. */
    async create(a: SkillDraft): Promise<void> {
      if (!NAME.test(a.name)) throw new TaskError('skill_bad_name')
      const dest = join(await d.target.activeDir(), a.name)
      if (existsSync(dest) || existsSync(join(d.target.disabledDir(), a.name)) || managed().has(a.name)) throw new TaskError('skill_exists', a.name)
      const md = skillText(a)
      mkdirSync(dest, { recursive: true })
      writeFileSync(join(dest, 'SKILL.md'), md)
      d.store.upsertSkill({ name: a.name, origin: CREATED, revision: null, target: d.target.id, contentHash: createHash('sha256').update(md).digest('hex') })
    },

    /** Lee el SKILL.md de una habilidad creada acá, activa o desactivada. */
    async own(name: string): Promise<{ description: string; body: string }> {
      const file = await createdFile(name)
      const md = safeRead(file)
      return { description: skillMeta(md, name).description, body: md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim() }
    },

    /** Reescribe el SKILL.md; el nombre no cambia. Solo habilidades creadas acá: el control es este, no el botón. */
    async edit(a: SkillDraft): Promise<void> {
      writeFileSync(await createdFile(a.name), skillText(a))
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

    /** Borra la carpeta y deshace lo que instaló el paso de dependencias. Si eso falla, la habilidad se borra igual. */
    async uninstall(name: string): Promise<{ undo: { ok: boolean; log: string } | null }> {
      const own = d.store.listSkills().find((s) => s.name === name)
      if (!own) throw new TaskError('skill_not_managed')
      const undo = own.undo ? await runUndo(own.undo) : null
      rmSync(join(await d.target.activeDir(), name), { recursive: true, force: true })
      rmSync(join(d.target.disabledDir(), name), { recursive: true, force: true })
      d.store.deleteSkill(name)
      return { undo }
    },

    /** Instala pipx o npm con el gestor de paquetes del sistema; pkexec pide la contraseña en su propio diálogo. */
    async installTool(tool: SetupTool): Promise<{ ok: boolean; log: string }> {
      const env = await childEnv()
      const args = toolInstallArgs(tool, env.PATH)
      if (!args) return { ok: false, log: 'no package manager / pkexec' }
      const r = await run('pkexec', args, { env, timeoutMs: 10 * 60_000 })
      return { ok: r.code === 0, log: `${r.stdout}\n${r.stderr}`.trim().slice(-2000) }
    }
  }
}

const PACKAGE_MANAGERS: [string, string[], Record<SetupTool, string>][] = [
  ['dnf', ['install', '-y'], { pipx: 'pipx', npm: 'npm' }],
  ['apt-get', ['install', '-y'], { pipx: 'pipx', npm: 'npm' }],
  ['pacman', ['-S', '--noconfirm'], { pipx: 'python-pipx', npm: 'npm' }]
]

/** `<gestor> install <paquete>` para pasarle a pkexec; null si no hay pkexec o gestor conocido. */
function toolInstallArgs(tool: SetupTool, path: string | undefined): string[] | null {
  if (!whichAll('pkexec', path).length) return null
  const pm = PACKAGE_MANAGERS.find(([bin]) => whichAll(bin, path).length)
  return pm ? [pm[0], ...pm[1], pm[2][tool]] : null
}

export interface SkillDraft {
  name: string
  description: string
  body: string
}

/** El SKILL.md completo; la descripción va entre comillas JSON (válidas en YAML) y en una sola línea. */
function skillText(a: SkillDraft): string {
  return `---\nname: ${a.name}\ndescription: ${JSON.stringify(a.description.replace(/\s+/g, ' ').trim())}\n---\n\n${a.body.trim()}\n`
}

export interface InstallResult {
  installed: string[]
  skipped: { name: string; code: string }[]
  /** Un resultado por habilidad con paso de dependencias, si se pidió ejecutarlo. */
  setup: { name: string; ok: boolean; log: string }[]
}

/** Texto del comando tal como se va a ejecutar (con pipx; si no está, usa uv tool install). */
function setupLabel(kind: SetupKind, dest: string): string {
  return kind === 'python' ? `pipx install ${dest}` : kind === 'node-bin' ? `npm install -g ${dest}` : `npm install --omit=dev  (en ${dest})`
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

