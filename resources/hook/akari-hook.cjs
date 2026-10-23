#!/usr/bin/env node
// Hook de Claude Code para Akari Dev. Reenvía el evento a la app por un socket local y SIEMPRE sale con 0
// sin escribir en stdout: nunca decide permisos ni altera a Claude (estado-del-agente.md FR-002).
// Con el argumento "agy" (tercero) es el hook de agy: su stdin no trae el nombre del evento y espera un JSON en stdout.
// Como barra de estado (argumento "StatusLine") escribe una sola línea con el cupo: es lo que se ve abajo en la terminal.
'use strict'
const net = require('node:net')

const socketPath = process.env.AKARI_HOOK_SOCKET
const token = process.env.AKARI_HOOK_TOKEN
// agy exige una respuesta por evento (PreToolUse y Stop piden `decision`); "allow" deja que decida su propia política.
const agyReply = process.argv[3] === 'agy' ? (process.argv[2] === 'PreToolUse' || process.argv[2] === 'Stop' ? '{"decision":"allow"}' : '{}') : ''
let finished = false
const done = () => {
  if (finished) return
  finished = true
  process.stdout.write(agyReply, () => process.exit(0))
}
if (!socketPath || !token) {
  // agy corre este hook en cualquier sesión suya, también fuera de Akari: sin socket solo responde.
  done()
  return
}

setTimeout(done, 2000).unref()
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => {
  if (input.length < 256 * 1024) input += d
})
process.stdin.on('error', done)
process.stdin.on('end', () => {
  let payload = {}
  try {
    payload = JSON.parse(input)
  } catch {
    /* evento sin JSON: se manda vacío */
  }
  const event = payload.hook_event_name || process.argv[2] || 'unknown'
  if (event === 'StatusLine') {
    // Solo viaja el cupo: el resto de lo que manda la barra de estado no le hace falta a la app.
    payload = { rate_limits: payload.rate_limits }
    process.stdout.write(statusText(payload.rate_limits) + '\n')
  }
  const msg = JSON.stringify({ token, event, payload }) + '\n'
  const sock = net.createConnection(socketPath)
  sock.on('error', done)
  sock.on('connect', () => sock.end(msg, done))
})

function statusText(rl) {
  const pct = (w) => (w && typeof w.used_percentage === 'number' ? Math.round(w.used_percentage) + '%' : null)
  const parts = [pct(rl && rl.five_hour) && '5 h ' + pct(rl.five_hour), pct(rl && rl.seven_day) && '7 d ' + pct(rl.seven_day)].filter(Boolean)
  return parts.length ? 'Akari · cupo ' + parts.join(' · ') : 'Akari Dev'
}
