// Sonido suave generado con Web Audio (plataforma-linux.md FR-041): sin archivos ni dependencias del sistema.
let ctx: AudioContext | null = null

export function chime(kind: 'attention' | 'done' | 'error'): void {
  try {
    ctx ??= new AudioContext()
    // Chromium puede dejar el contexto suspendido si se creó sin interacción reciente.
    if (ctx.state === 'suspended') void ctx.resume()
    const notes = kind === 'error' ? [523.25, 392] : kind === 'done' ? [659.25, 880] : [784, 659.25]
    const now = ctx.currentTime
    notes.forEach((freq, i) => {
      const osc = ctx!.createOscillator()
      const gain = ctx!.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      const start = now + i * 0.14
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(0.08, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.5)
      osc.connect(gain).connect(ctx!.destination)
      osc.start(start)
      osc.stop(start + 0.55)
    })
  } catch {
    /* sin salida de audio: se ignora en silencio */
  }
}
