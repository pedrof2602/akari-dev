import { existsSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createAttachments } from '../src/main/attachments'
import { OR, makeRepo, setup, tmp, waitFor } from './helpers'

const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64')

describe('imágenes adjuntas', () => {
  it('guarda solo imágenes de hasta 10 MB, con nombre seguro y permisos 0600', () => {
    const a = createAttachments(tmp())
    const f = a.save('../../captura del bug.PNG', 'image/png', png)
    expect(f.name).toBe('captura_del_bug.png')
    expect(statSync(f.path).mode & 0o777).toBe(0o600)
    expect(() => a.save('x.svg', 'image/svg+xml', png)).toThrow('attachment_type')
    expect(() => a.save('x.png', 'image/png', Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64'))).toThrow('attachment_size')
  })

  it('solo pasa a la tarea archivos que guardó la app', () => {
    const root = tmp()
    const a = createAttachments(root)
    const f = a.save('bug.png', 'image/png', png)
    const [moved] = a.adopt('t1', [f.path])
    expect(moved!.startsWith(a.taskDir('t1'))).toBe(true)
    expect(existsSync(f.path)).toBe(false)
    // Volver a mandarla (mensaje siguiente) es válido; una ruta cualquiera, no.
    expect(a.adopt('t1', [moved!])).toEqual([moved])
    const secret = join(tmp(), 'id_rsa')
    writeFileSync(secret, 'x')
    expect(() => a.adopt('t1', [secret])).toThrow('attachment_missing')
    expect(() => a.adopt('t1', [join(root, 'staging', '..', '..', 'id_rsa')])).toThrow('attachment_missing')
  })

  it('Claude recibe la ruta en el texto; Codex, con -i', async () => {
    const repo = makeRepo()
    const seen: { provider: string; prompt: string; images?: string[] }[] = []
    const ctx = setup(((t: { provider: string }, cb: { signal: (s: unknown) => void }, prompt: string) => {
      cb.signal({ type: 'working' })
      seen.push({ provider: t.provider, prompt })
    }) as never)
    const launch = ctx.launcher.launch.bind(ctx.launcher)
    ctx.launcher.launch = (task, prompt, resume, cb, opts) => {
      seen.push({ provider: `${task.provider}:launch`, prompt, images: opts.images })
      return launch(task, prompt, resume, cb, opts)
    }
    const p = await ctx.tm.addProject(repo)
    const a = await ctx.tm.create({ projectId: p.id, goal: 'Arreglá esto', model: OR, images: ['/att/t/bug.png'] })
    await waitFor(() => seen.some((x) => x.provider === 'openrouter:launch'))
    expect(seen.find((x) => x.provider === 'openrouter:launch')).toMatchObject({ prompt: expect.stringContaining('- /att/t/bug.png'), images: undefined })
    expect(ctx.store.getTask(a.id)?.goal).toBe('Arreglá esto')

    await ctx.tm.create({ projectId: p.id, goal: 'Mirá esto', model: { provider: 'codex', model: null, effort: null }, images: ['/att/c/ui.png'] })
    await waitFor(() => seen.some((x) => x.provider === 'codex:launch'))
    expect(seen.find((x) => x.provider === 'codex:launch')).toMatchObject({ prompt: 'Mirá esto', images: ['/att/c/ui.png'] })
  })
})
