// Punto de enganche de la memoria propia de cada bot (separada de la memoria del proyecto).
// Todavía no hay módulo de memoria en la app: cuando exista, se implementa `BotMemory` y se pasa a `createBots`.
// Lo que devuelva `read` entra en la foto del bot (lo que "recibió") y va al agente delimitado como contexto.
export interface BotMemory {
  /** Memoria del bot en ese proyecto, o null si no tiene. */
  read(botId: string, projectId: string): string | null
}

export const noMemory: BotMemory = { read: () => null }
