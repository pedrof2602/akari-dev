import { useMemo } from 'react'
import hljs from 'highlight.js/lib/common'

// Diff legible con resaltado. hljs escapa el texto: el contenido del agente nunca se interpreta como HTML.

interface Line {
  type: 'add' | 'del' | 'ctx' | 'hunk'
  text: string
  oldNo?: number
  newNo?: number
}

export function parsePatch(patch: string): Line[] {
  const out: Line[] = []
  let oldNo = 0
  let newNo = 0
  let inHunk = false
  for (const raw of patch.split('\n')) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw)
    if (m) {
      oldNo = Number(m[1])
      newNo = Number(m[2])
      inHunk = true
      out.push({ type: 'hunk', text: m[3]?.trim() ?? '' })
      continue
    }
    if (!inHunk || raw.startsWith('\\')) continue
    if (raw.startsWith('+')) out.push({ type: 'add', text: raw.slice(1), newNo: newNo++ })
    else if (raw.startsWith('-')) out.push({ type: 'del', text: raw.slice(1), oldNo: oldNo++ })
    else if (raw.startsWith(' ') || raw === '') out.push({ type: 'ctx', text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ })
  }
  // El split deja una línea vacía final que no es parte del diff.
  if (out.length && out[out.length - 1]!.type === 'ctx' && out[out.length - 1]!.text === '' && patch.endsWith('\n')) out.pop()
  return out
}

const EXT_LANG: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', json: 'json',
  py: 'python', rs: 'rust', go: 'go', java: 'java', kt: 'kotlin', rb: 'ruby', php: 'php', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp',
  cs: 'csharp', css: 'css', scss: 'scss', html: 'xml', xml: 'xml', vue: 'xml', svelte: 'xml', md: 'markdown', sh: 'bash', bash: 'bash',
  yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', sql: 'sql', swift: 'swift', lua: 'lua', r: 'r'
}

function highlighter(path: string) {
  const lang = EXT_LANG[path.split('.').pop()?.toLowerCase() ?? '']
  return (text: string): string => {
    if (!lang || text.length > 2000) return hljs.highlight(text, { language: 'plaintext' }).value
    try {
      return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value
    } catch {
      return hljs.highlight(text, { language: 'plaintext' }).value
    }
  }
}

function Code({ html }: { html: string }) {
  return <code dangerouslySetInnerHTML={{ __html: html || ' ' }} />
}

export function DiffView({ patch, path, view }: { patch: string; path: string; view: 'unified' | 'split' }) {
  const lines = useMemo(() => parsePatch(patch), [patch])
  const hl = useMemo(() => highlighter(path), [path])

  if (view === 'unified') {
    return (
      <table className="diff diff-unified">
        <colgroup>
          <col className="ln-col" />
          <col className="ln-col" />
          <col />
        </colgroup>
        <tbody>
          {lines.map((l, i) =>
            l.type === 'hunk' ? (
              <tr key={i} className="diff-hunk">
                <td colSpan={3}>{l.text || '···'}</td>
              </tr>
            ) : (
              <tr key={i} className={`diff-${l.type}`}>
                <td className="ln">{l.oldNo ?? ''}</td>
                <td className="ln">{l.newNo ?? ''}</td>
                <td className="code">
                  <span className="sign" aria-hidden>
                    {l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}
                  </span>
                  <Code html={hl(l.text)} />
                </td>
              </tr>
            )
          )}
        </tbody>
      </table>
    )
  }

  // Lado a lado: se emparejan bloques de borrados y agregados consecutivos.
  const rows: { left?: Line; right?: Line; hunk?: string }[] = []
  for (let i = 0; i < lines.length; ) {
    const l = lines[i]!
    if (l.type === 'hunk') {
      rows.push({ hunk: l.text || '···' })
      i++
    } else if (l.type === 'ctx') {
      rows.push({ left: l, right: l })
      i++
    } else {
      const dels: Line[] = []
      const adds: Line[] = []
      while (lines[i]?.type === 'del') dels.push(lines[i++]!)
      while (lines[i]?.type === 'add') adds.push(lines[i++]!)
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ left: dels[k], right: adds[k] })
    }
  }
  return (
    <table className="diff diff-split">
      <colgroup>
        <col className="ln-col" />
        <col />
        <col className="ln-col" />
        <col />
      </colgroup>
      <tbody>
        {rows.map((r, i) =>
          r.hunk !== undefined ? (
            <tr key={i} className="diff-hunk">
              <td colSpan={4}>{r.hunk}</td>
            </tr>
          ) : (
            <tr key={i}>
              <td className="ln">{r.left?.oldNo ?? ''}</td>
              <td className={`code ${r.left ? `diff-${r.left.type}` : 'diff-empty'}`}>{r.left && <Code html={hl(r.left.text)} />}</td>
              <td className="ln">{r.right?.newNo ?? ''}</td>
              <td className={`code ${r.right ? `diff-${r.right.type}` : 'diff-empty'}`}>{r.right && <Code html={hl(r.right.text)} />}</td>
            </tr>
          )
        )}
      </tbody>
    </table>
  )
}
