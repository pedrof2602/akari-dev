import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KeyedLock, run, type RunResult } from './exec'
import type { FileChange, FileChangeKind } from '../shared/types'

// Operaciones de git con comandos públicos. Spec: tareas-y-worktrees.md y revision-y-git.md.

/** Entorno para git sin variables heredadas que redirigen el repo (FR-006). */
export function gitEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...base }
  delete env.GIT_DIR
  delete env.GIT_WORK_TREE
  delete env.GIT_INDEX_FILE
  env.GIT_TERMINAL_PROMPT = '0'
  env.LC_ALL = 'C'
  return env
}

let gitBaseEnv: NodeJS.ProcessEnv = process.env
export function setGitBaseEnv(env: NodeJS.ProcessEnv): void {
  gitBaseEnv = env
}

export function git(cwd: string, args: readonly string[], timeoutMs = 60_000): Promise<RunResult> {
  return run('git', args, { cwd, env: gitEnv(gitBaseEnv), timeoutMs })
}

async function gitOk(cwd: string, args: readonly string[]): Promise<string> {
  const r = await git(cwd, args)
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `git ${args[0]} falló`)
  return r.stdout
}

export async function isRepo(path: string): Promise<boolean> {
  const r = await git(path, ['rev-parse', '--show-toplevel'])
  return r.code === 0
}

export async function hasCommits(path: string): Promise<boolean> {
  return (await git(path, ['rev-parse', '--verify', 'HEAD'])).code === 0
}

export async function currentBranch(path: string): Promise<string | null> {
  const r = await git(path, ['symbolic-ref', '--short', '-q', 'HEAD'])
  return r.code === 0 ? r.stdout.trim() : null
}

export async function revParse(path: string, ref: string): Promise<string> {
  return (await gitOk(path, ['rev-parse', ref])).trim()
}

/** Slug ASCII para la rama (FR-002): minúsculas, guiones, máx. 40. */
export function slugify(goal: string): string {
  const s = goal
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
  return s || 'tarea'
}

export async function branchExists(repo: string, branch: string): Promise<boolean> {
  const local = await git(repo, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])
  if (local.code === 0) return true
  const remote = await git(repo, ['for-each-ref', '--format=%(refname)', `refs/remotes/*/${branch}`])
  return remote.stdout.trim().length > 0
}

/** Rama y carpeta únicas: agrega -2, -3… (FR-002). */
export async function uniqueSlug(repo: string, base: string, worktreeRoot: string): Promise<string> {
  for (let i = 1; i < 1000; i++) {
    const slug = i === 1 ? base : `${base}-${i}`
    if (!(await branchExists(repo, `tarea/${slug}`)) && !existsSync(join(worktreeRoot, slug))) return slug
  }
  throw new Error('No encontré un nombre libre para la rama')
}

export interface WorktreeEntry {
  path: string
  branch: string | null
  head: string | null
}

export async function listWorktrees(repo: string): Promise<WorktreeEntry[]> {
  const out = await gitOk(repo, ['worktree', 'list', '--porcelain'])
  const entries: WorktreeEntry[] = []
  let cur: WorktreeEntry | null = null
  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) {
      cur = { path: line.slice(9), branch: null, head: null }
      entries.push(cur)
    } else if (cur && line.startsWith('HEAD ')) cur.head = line.slice(5)
    else if (cur && line.startsWith('branch ')) cur.branch = line.slice(7).replace(/^refs\/heads\//, '')
  }
  return entries
}

/**
 * `git worktree add -b`. Éxito tolerante (FR-005): si git falla pero el worktree quedó registrado con la rama
 * esperada y un HEAD válido (hook post-checkout roto), se considera creado y se devuelve la advertencia.
 */
export async function addWorktree(repo: string, branch: string, path: string, base: string): Promise<{ warning: string | null }> {
  const r = await git(repo, ['worktree', 'add', '-b', branch, path, base], 10 * 60_000)
  if (r.code === 0) return { warning: null }
  const wt = (await listWorktrees(repo).catch(() => [])).find((w) => w.path === path)
  if (wt && wt.branch === branch && wt.head) return { warning: (r.stderr || r.stdout).trim() }
  throw new Error((r.stderr || r.stdout).trim() || 'git worktree add falló')
}

export async function removeWorktree(repo: string, path: string): Promise<void> {
  const r = await git(repo, ['worktree', 'remove', '--force', path])
  if (r.code !== 0 && existsSync(path)) throw new Error(r.stderr.trim() || 'git worktree remove falló')
  await git(repo, ['worktree', 'prune'])
}

export async function deleteBranch(repo: string, branch: string, force: boolean): Promise<boolean> {
  return (await git(repo, ['branch', force ? '-D' : '-d', branch])).code === 0
}

/** Archivos con cambios sin commitear (porcelain v1). */
export async function dirtyFiles(path: string): Promise<string[]> {
  const out = await gitOk(path, ['status', '--porcelain', '-uall'])
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => l.slice(3).replace(/^.* -> /, ''))
}

/** Commits de `branch` que no están en `base`. */
export async function aheadCount(repo: string, base: string, branch: string): Promise<number> {
  const r = await git(repo, ['rev-list', '--count', `${base}..${branch}`])
  return r.code === 0 ? Number(r.stdout.trim()) || 0 : 0
}

/**
 * Cambios de la tarea: base → árbol actual del worktree, con commits del agente, lo no commiteado y archivos nuevos
 * (revision-y-git.md FR-002). Usa un índice temporal para no tocar el índice del agente.
 */
const treeLock = new KeyedLock()

export function worktreeTree(worktree: string): Promise<string> {
  // Un solo índice temporal por worktree: dos cálculos a la vez chocarían en index.lock.
  return treeLock.run(worktree, () => writeWorktreeTree(worktree))
}

async function writeWorktreeTree(worktree: string): Promise<string> {
  const gitDir = (await gitOk(worktree, ['rev-parse', '--absolute-git-dir'])).trim()
  const tmpIndex = join(gitDir, 'akari-index')
  const env = { ...gitEnv(gitBaseEnv), GIT_INDEX_FILE: tmpIndex }
  const step = async (args: string[]) => {
    const r = await run('git', args, { cwd: worktree, env })
    if (r.code !== 0) throw new Error(r.stderr.trim() || `git ${args[0]} falló`)
    return r.stdout
  }
  await step(['read-tree', 'HEAD'])
  await step(['add', '-A'])
  return (await step(['write-tree'])).trim()
}

export async function changedFiles(worktree: string, baseCommit: string): Promise<FileChange[]> {
  const tree = await worktreeTree(worktree)
  const numstat = await gitOk(worktree, ['diff', '--numstat', '-z', '-M', baseCommit, tree])
  const status = await gitOk(worktree, ['diff', '--name-status', '-z', '-M', baseCommit, tree])
  const kinds = new Map<string, { kind: FileChangeKind; oldPath?: string }>()
  const st = status.split('\0')
  for (let i = 0; i < st.length - 1; ) {
    const code = st[i] ?? ''
    if (code.startsWith('R')) {
      kinds.set(st[i + 2] ?? '', { kind: 'renamed', oldPath: st[i + 1] })
      i += 3
    } else {
      kinds.set(st[i + 1] ?? '', { kind: code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified' })
      i += 2
    }
  }
  const files: FileChange[] = []
  const ns = numstat.split('\0')
  for (let i = 0; i < ns.length - 1; ) {
    const [add = '', del = '', path] = (ns[i] ?? '').split('\t')
    let file = path ?? ''
    if (file === '') {
      // Renombre con -z: la ruta vieja y la nueva vienen en los dos campos siguientes.
      file = ns[i + 2] ?? ''
      i += 3
    } else i += 1
    const k = kinds.get(file) ?? { kind: 'modified' as const }
    const binary = add === '-'
    files.push({ path: file, oldPath: k.oldPath, kind: k.kind, additions: binary ? 0 : Number(add), deletions: binary ? 0 : Number(del), binary })
  }
  return files
}

export async function filePatch(worktree: string, baseCommit: string, tree: string, path: string, oldPath?: string, ignoreWs = false): Promise<string> {
  const args = ['diff', '-M', '--no-color', '--unified=3']
  if (ignoreWs) args.push('-w')
  args.push(baseCommit, tree, '--', path)
  if (oldPath) args.push(oldPath)
  return gitOk(worktree, args)
}

export async function blobSize(worktree: string, tree: string, path: string): Promise<number> {
  const r = await git(worktree, ['cat-file', '-s', `${tree}:${path}`])
  return r.code === 0 ? Number(r.stdout.trim()) : 0
}

/** Commitea lo pendiente en el worktree (FR-020). Devuelve null si no había nada. */
export async function commitAll(worktree: string, message: string, noVerify = false): Promise<RunResult | null> {
  await gitOk(worktree, ['add', '-A'])
  const staged = await git(worktree, ['diff', '--cached', '--quiet'])
  if (staged.code === 0) return null
  const args = ['commit', '-m', message]
  if (noVerify) args.push('--no-verify')
  return git(worktree, args)
}

/** Inicializar repo (FR-013). */
export async function initRepo(path: string): Promise<void> {
  const gi = join(path, '.gitignore')
  if (!existsSync(gi)) writeFileSync(gi, 'node_modules/\n.env\n')
  if (!(await isRepo(path))) await gitOk(path, ['init'])
  await gitOk(path, ['add', '-A'])
  const r = await git(path, ['commit', '-m', 'Commit inicial', '--allow-empty'])
  if (r.code !== 0) {
    // Sin identidad de git configurada: usar una local mínima para que el commit inicial no falle.
    if (/identity|user\.email|user\.name/i.test(r.stderr)) {
      await gitOk(path, ['-c', 'user.name=Akari Dev', '-c', 'user.email=akari@localhost', 'commit', '-m', 'Commit inicial', '--allow-empty'])
    } else throw new Error(r.stderr.trim())
  }
}

export interface InitPreview {
  files: number
  big: string[]
  secrets: string[]
  createsGitignore: boolean
}

const SECRETISH = /(^|\/)(\.env(\..*)?|.*\.pem|id_rsa|id_ed25519|.*\.key)$/

/** Lo que entraría al commit inicial, sin modificar nada. */
export async function previewInit(path: string): Promise<InitPreview> {
  const createsGitignore = !existsSync(join(path, '.gitignore'))
  // Fuera de un repo, ls-files necesita un git-dir: se usa uno temporal que no toca la carpeta del usuario.
  const tmp = mkdtempSync(join(tmpdir(), 'akari-init-'))
  let list: string[] = []
  try {
    const inRepo = await isRepo(path)
    if (!inRepo) await run('git', ['init', '-q', tmp], { env: gitEnv(gitBaseEnv) })
    const prefix = inRepo ? [] : [`--git-dir=${join(tmp, '.git')}`, `--work-tree=${path}`]
    const r = await run('git', [...prefix, 'ls-files', '--others', '--exclude-standard', '-z'], { cwd: path, env: gitEnv(gitBaseEnv) })
    if (r.code === 0) list = r.stdout.split('\0').filter(Boolean)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  if (createsGitignore) list = list.filter((f) => !f.startsWith('node_modules/') && f !== '.env')
  const big = list.filter((f) => {
    try {
      return statSync(join(path, f)).size > 50 * 1024 * 1024
    } catch {
      return false
    }
  })
  return { files: list.length, big, secrets: list.filter((f) => SECRETISH.test(f)), createsGitignore }
}

export async function remoteUrl(repo: string): Promise<string | null> {
  // URL configurada, sin reescrituras insteadOf: decide si el remoto es de GitHub.
  const r = await git(repo, ['config', '--get', 'remote.origin.url'])
  return r.code === 0 ? r.stdout.trim() : null
}
