#!/usr/bin/env node
// Hook de Claude Code para Akari Dev. Reenvía el evento a la app por un socket local y SIEMPRE sale con 0
// sin escribir en stdout: nunca decide permisos ni altera a Claude (estado-del-agente.md FR-002).
'use strict'
const net = require('node:net')

const socketPath = process.env.AKARI_HOOK_SOCKET
const token = process.env.AKARI_HOOK_TOKEN
const done = () => process.exit(0)
if (!socketPath || !token) done()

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
  const msg = JSON.stringify({ token, event: payload.hook_event_name || process.argv[2] || 'unknown', payload }) + '\n'
  const sock = net.createConnection(socketPath)
  sock.on('error', done)
  sock.on('connect', () => sock.end(msg, done))
})
