# PROMPT PARA CLAUDE CODE — Akari Dev

Este prompt se usa en DOS sesiones separadas de Claude Code (método de sala limpia, ver REFERENCIAS, referencia 0):

1. Sesión A, Investigación: creá una carpeta vacía `akari-dev-research/`, abrí Claude Code ahí, pegá todo este prompt y agregá al final: `Ejecutá la PARTE A.`
2. Sesión B, Construcción: cuando A termine, creá otra carpeta vacía `akari-dev/`, copiá ahí `akari-dev-research/specs/` como `akari-dev/docs/specs/` y `akari-dev-research/research/` como `akari-dev/docs/research/` (NO copies `research-superset/`). Abrí una sesión NUEVA de Claude Code dentro de `akari-dev/`, pegá todo este prompt y agregá: `Ejecutá la PARTE B.`

La sesión B nunca debe ver el código de Superset.

---

# VISIÓN
Nombre de la app: Akari Dev (Akari = 明かり, "luz que alumbra" en japonés), igual en todos los idiomas de la interfaz. Nombre visible: "Akari Dev" (en espacios chicos, como el ícono o la barra de título compacta, alcanza con "Akari"). Identificador técnico, para que sea único: `akari-dev` (nombre del paquete, ID de la app y nombre del AppImage). Si aparece el texto en japonés, usar 明かり solo como detalle decorativo (por ejemplo en la pantalla "Acerca de"), nunca como único nombre.

Construir una app de escritorio para Linux que sea "el Apple del desarrollo con agentes de IA": súper limpia, calma y entendible desde el primer minuto, sin manual. Referencia de sensación: Things 3 (aireada, sin ruido visual, cada pantalla con un propósito claro).

Por debajo, la lógica de orquestación se diseña a partir de especificaciones de comportamiento propias, escritas estudiando Superset con el método de sala limpia (ver REFERENCIAS, referencia 0), y de código reutilizable de proyectos MIT y Apache-2.0. Todo el código de la app es propio o de licencias permisivas, así que la app se puede distribuir u ofrecer como quiera. Por encima, la experiencia es propia: la app gira alrededor de TAREAS (objetivo → resultado), no de terminales ni sesiones. El usuario escribe qué quiere construir, elige un modo (la app recomienda uno), sigue el progreso en lenguaje humano, revisa un resumen + diff y acepta o descarta. Worktrees, perfiles, variables y claves existen, pero quedan escondidos.

Uso: personal por ahora (yo), con posibilidad de volverse producto. Por eso: código limpio, textos externalizados, nada atado a mi máquina.

Propósito de fondo (para desempatar decisiones, no para agrandar el alcance): democratizar el trabajo con agentes. Que cualquier persona que entienda un poco de programación pueda trabajar muy bien con agentes, sin ser experta en ellos y sin gastar de más. Cuando dos opciones sean parecidas, elegir la que:
1. Haga más barato el resultado por defecto (usar la suscripción que la persona ya paga, modelos baratos para lo rutinario, contexto chico, gasto siempre visible).
2. Requiera menos conocimiento previo de agentes para obtener un buen resultado (buenos valores por defecto, recetas probadas, explicaciones en el momento justo).
3. No ate a la persona a un proveedor: cada uno usa sus propias cuentas y claves, y puede cambiar de modelo o de agente sin rehacer su trabajo.
La v1 sigue siendo una herramienta para mí: este propósito no suma funciones al plan de fases.

# PARA QUIÉN ES
El usuario principal sabe de informática y de programación (estudia Sistemas, entiende git, terminal y código), pero no es experto en trabajar con agentes de IA y no quiere pelearse con su configuración: worktrees, variables de entorno, flags, hooks. La app le quita esa fricción sin tratarlo como principiante. Puede volverse producto, así que tiene que servir a perfiles distintos.

Nivel de guía configurable (Ajustes > Generales, se elige en el primer uso y se cambia cuando quiera):
- Guiado: explicaciones en cada momento importante, ayuda "¿Qué es esto?" visible, avisos de riesgo con texto completo. Para quien recién empieza.
- Estándar (por defecto): vocabulario técnico normal (rama, commit, diff, PR, comando), sin explicar lo obvio. Las explicaciones aparecen solo en lo propio de los agentes (modos, permisos, recetas) y en lo riesgoso. Nunca tono condescendiente.
- Experto: lo mínimo; muestra detalles técnicos directo (comando exacto, rama, ruta del worktree, perfil y variables no secretas), atajos de teclado y opciones avanzadas sin esconder.
El nivel cambia cuánto se explica y cuánto se esconde, nunca las protecciones: las confirmaciones ante acciones destructivas existen en los tres niveles.

Comportamientos (adaptados al nivel elegido):
- Permisos del agente: siempre mostrar el comando o acción exacta. En Guiado y Estándar, agregar una línea de qué significa y su riesgo (por ejemplo: `npm install` · instala dependencias · seguro). v1: explicaciones por reglas para los comandos más comunes; para los demás, el comando con un aviso neutro.
- Marcar el riesgo de cada acción con un nivel simple (seguro, revisá, cuidado) y pedir confirmación clara antes de lo destructivo (borrar archivos, push, descartar trabajo, reescribir historia de git).
- Todo se puede deshacer: el trabajo de cada tarea queda aislado hasta que lo acepto, y descartar o volver atrás nunca toca mi rama principal sin mi confirmación.
- Nunca dejarme en un callejón sin salida: si algo falla, explicar qué pasó y ofrecer el siguiente paso con un botón ("Reintentar", "Pedirle al agente que lo arregle", "Volver al estado anterior").
- Ayuda contextual liviana: un ícono "¿Qué es esto?" en los conceptos propios de la app (modo, receta, habilidad), visible en Guiado, discreto en Estándar y oculto en Experto. Sin tutoriales largos.
- Buenos valores por defecto en todo: la app decide lo técnico y solo me pregunta lo que de verdad es mi decisión, pero en cualquier nivel puedo ver y cambiar lo que decidió ("Más opciones" o Ajustes avanzados). Nada técnico queda inaccesible.
- Tono: directo y respetuoso, como un colega que sabe. Nada de "¡No te preocupes!", exclamaciones de más ni explicar conceptos básicos de programación.

# PRINCIPIOS DE DISEÑO (aplican a cada pantalla)
1. Una acción principal por pantalla, visualmente obvia.
2. Vocabulario claro: estados como "Trabajando", "Necesita tu aprobación", "Listo para revisar", "Falló". Términos de programación normales (rama, commit, diff, PR) están bien; la plomería interna (pty, env, exit code, rutas de worktree) solo aparece en nivel Experto o en "Más opciones".
3. Buenos valores por defecto: nada se configura salvo que haga falta.
4. Revelación progresiva: lo avanzado vive en "Ajustes avanzados" o detrás de "Más opciones".
5. Feedback inmediato: todo click responde en menos de 100 ms (estado optimista o indicador).
6. Estados vacíos que enseñan: cada pantalla vacía explica qué hacer con una frase y un botón.
7. Errores accionables: cada error dice qué pasó y qué hacer, con un botón para hacerlo.
8. Pulido desde el día uno: espaciado consistente, animaciones sutiles (150–250 ms, respetando prefers-reduced-motion), nada de pantallas "temporales".

# STACK (fijo)
Electron + TypeScript (strict) + React, pnpm, Vite. Terminal embebida: node-pty + xterm.js (addon fit). Canvas de recetas avanzado: @xyflow/react. Persistencia: SQLite con better-sqlite3 (tareas, historial, gasto) + archivos JSON para ajustes. Secretos: Electron safeStorage. i18n: i18next con ES y EN desde el inicio (idioma por defecto según el sistema, cambiable en Ajustes). Tests: vitest (+ Playwright para Electron en los flujos críticos). Seguridad Electron: contextIsolation true, nodeIntegration false, preload con IPC mínimo y validado (zod), CSP estricta.

# REGLAS DURAS (no negociables)
1. NUNCA leer, copiar, guardar ni reenviar el token OAuth de la suscripción de Claude, y NUNCA interceptar ni hacer proxy del tráfico de Claude Code. En modo Calidad la app solo lanza el binario oficial `claude` en un pty y yo me logueo con /login. Motivo: Anthropic prohíbe usar credenciales de planes Free/Pro/Max fuera de Claude Code y Claude.ai.
2. Todo lo que use la suscripción de Claude corre en modo interactivo, visible y con mi aprobación. Prohibido `claude -p` o cualquier ejecución desatendida o programada con la suscripción. `claude -p` solo se permite con perfiles facturados por API (OpenRouter o API key de Anthropic).
3. Las variables de entorno de un modo se inyectan SOLO en el proceso hijo. Nunca tocar process.env global, ni ~/.bashrc, ~/.zshrc u otros archivos de shell. El entorno hijo se arma desde una lista blanca (PATH, HOME, LANG, TERM, etc.) más lo del modo, y en modo Calidad se eliminan explícitamente ANTHROPIC_* y OPENAI_* heredadas (si existen, Claude Code las prefiere al login de suscripción).
4. No modificar la configuración global de Claude Code (~/.claude/settings.json). Los hooks que necesite la app se pasan por sesión con el mecanismo oficial que exista (VERIFICAR: flag `--settings` o equivalente) apuntando a un archivo generado por la app.
5. Claves (OpenRouter, Anthropic API) en safeStorage; nunca en JSON plano, logs, mensajes de error ni crash reports. GitHub se autentica con el CLI oficial `gh` (la app no guarda tokens de GitHub).
6. Sin telemetría. La app no hace tráfico de red propio salvo: catálogo de skills, `git`/`gh`, consulta de gasto a OpenRouter y lo que hagan los agentes.
7. Contenido de terceros (skills, issues de GitHub, salida de agentes) se trata como no confiable: nunca se ejecuta ni se interpreta como instrucciones para la app.

# CONCEPTOS (modelo de datos)
- Proyecto: una carpeta. Si no es repo git, la app ofrece inicializarlo (git init + commit inicial) con una confirmación clara.
- Tarea: objetivo en texto, proyecto, modo, estado, receta opcional, issue de GitHub opcional, historial de conversación, resumen final, resultado (integrada, PR abierto, descartada). Cada tarea trabaja en su propio git worktree (rama `tarea/<slug>`) dentro del directorio de datos de la app, nunca dentro del repo. Se crea y se limpia sola.
- Modo: cómo se ejecuta una tarea (ver abajo). Internamente es un "perfil" (comando, args, env, configDir, color).
- Receta: secuencia de pasos, cada uno con su modo.
- Habilidad: una skill (carpeta con SKILL.md).

# MODOS
Nombres visibles (traducibles) y su implementación:

1. Calidad (Claude con mi suscripción). Color: naranja suave.
   - Lanza `claude` oficial en un pty dentro del worktree, con el prompt inicial de la tarea.
   - La conversación se muestra como terminal embebida "sin marcos": tema xterm coherente con la app, tipografía cuidada, sin barras ni bordes técnicos; parece parte de la app.
   - Estados de la tarea vía hooks oficiales de Claude Code (VERIFICAR en la documentación oficial qué eventos existen: por ejemplo cuando pide permiso, cuando termina de responder, cuando la sesión termina). El script de hook avisa a la app por un socket local con un token por sesión.
   - Si detecta que se agotó el cupo (VERIFICAR qué mensaje o evento lo indica), la tarea pasa a "Sin cupo" y la app ofrece "Continuar en modo Económico" (crea una continuación en el mismo worktree con un resumen del contexto) o "Esperar".

2. Económico (Claude Code con modelos de OpenRouter). Color: violeta suave.
   - Lanza `claude -p` con salida en streaming estructurado (VERIFICAR flags: `--output-format stream-json`, continuación con `--resume`/`--continue`) y entorno: ANTHROPIC_BASE_URL=https://openrouter.ai/api, ANTHROPIC_AUTH_TOKEN desde el secreto de OpenRouter, ANTHROPIC_API_KEY="" (vacío explícito), configDir propio aislado, y slots de modelo configurables (ANTHROPIC_DEFAULT_SONNET_MODEL, ANTHROPIC_DEFAULT_OPUS_MODEL, ANTHROPIC_DEFAULT_HAIKU_MODEL, CLAUDE_CODE_SUBAGENT_MODEL; si un slot está vacío no se setea).
   - La conversación se muestra como CHAT NATIVO: mensajes, pasos del agente como filas colapsables ("Leyó 3 archivos", "Editó auth.ts"), permisos como botones.
   - Doc de referencia: https://openrouter.ai/docs/cookbook/coding-agents/claude-code-integration.md

3. Segunda opinión (Codex con mi suscripción de ChatGPT). Color: verde suave.
   - Lanza `codex` oficial. Puede correr solo: usar `codex exec` con salida estructurada (VERIFICAR flags, por ejemplo `--json`) y mostrarlo como chat nativo igual que Económico. Si no hay salida estructurada usable, caer a terminal embebida.
   - Sin OPENAI_API_KEY en el entorno, para que use el login de ChatGPT.

4. Avanzado (oculto en Ajustes avanzados): "Claude · API Anthropic" con API key propia, misma UI que Económico.

Recomendación de modo (la app recomienda, yo confirmo):
- v1 con reglas simples y explicables, sin llamar a ningún modelo. Ejemplos: diseño, arquitectura, bugs difíciles o tareas largas → Calidad; cambios chicos, tests, docs, renombres, tareas repetitivas → Económico; "revisá", "segunda opinión", "auditá" → Segunda opinión.
- Se muestra como "Recomendado: Económico · porque es un cambio chico" y un selector de un click para cambiarlo.
- Si no hay key de OpenRouter, Económico aparece deshabilitado con "Configurar" al lado.

# PANTALLAS Y FLUJOS

## 1. Primer uso (onboarding, menos de un minuto)
Paso 1 "Tus agentes": detecta `claude`, `codex`, `git`, `gh`. Lo que falte se muestra con el comando exacto para instalarlo y un botón "Volver a verificar". Paso 2 "Conectá tus cuentas": botones para abrir el login de Claude Code y de Codex en una terminal embebida, y verificar que quedó logueado (VERIFICAR cómo detectarlo sin leer tokens: por ejemplo un comando de estado oficial). Paso 3 "Modo económico (opcional)": campo para la key de OpenRouter y elegir modelos con valores sugeridos, con "Saltar". Paso 4 "¿Cuánta guía querés?": Guiado, Estándar (preseleccionado) o Experto, con una línea de descripción cada uno y la aclaración de que se cambia en Ajustes. Final: "Elegí una carpeta" → pantalla principal con la caja de tarea enfocada. En nivel Experto el onboarding debe poder completarse muy rápido (pasos ya resueltos se marcan solos).

## 2. Pantalla principal (layout tipo Things 3)
- Barra lateral izquierda, muy liviana: proyectos, y debajo "Tareas activas", "Para revisar", "Historial", "Recetas", "Habilidades". Ajustes abajo.
- Centro: lista de tareas del proyecto como filas limpias (título, modo como punto de color, estado en palabras, tiempo). Pensado para 2–3 tareas en paralelo: la tarea seleccionada se abre en el panel de detalle.
- Arriba: caja grande "¿Qué querés construir?" con el modo recomendado debajo, selector de receta opcional y botón "Empezar". También "Desde un issue de GitHub".
- Paleta de comandos con Ctrl+K para todo.

## 3. Detalle de tarea
- Izquierda: la conversación (terminal sin marcos en Calidad, chat nativo en Económico/Segunda opinión).
- Derecha (plegable): "Cambios" con la lista de archivos tocados, actualizada en vivo.
- Arriba: título, modo, estado, y "Más opciones" (abrir en mi editor, ver carpeta, detener, cambiar de modo).
- Acción principal abajo según estado: "Aprobar" cuando necesita permiso, "Revisar cambios" cuando terminó.

## 4. Revisión (lo que TIENE que quedar impecable)
- Resumen en lenguaje simple: qué se cambió y por qué, en 3–6 viñetas. Se genera con un modelo barato de OpenRouter a partir del diff y el objetivo de la tarea (facturado por API, permitido). Sin key de OpenRouter: resumen automático con estadísticas (archivos, líneas, archivos nuevos y borrados).
- Debajo: diff por archivo, legible, con resaltado de sintaxis, colapsable, con vista unificada o lado a lado.
- Acciones: "Aceptar" abre una elección simple: "Integrar en mi rama actual" (merge local) o "Abrir un pull request" (push + `gh pr create` con título y cuerpo desde el resumen). Además "Descartar" (con confirmación) y "Seguir trabajando" (vuelve a la conversación con un comentario mío).
- Conflictos de merge: mensaje claro con opciones "Pedirle al agente que lo resuelva" o "Abrir en mi editor".
- Al cerrar la tarea se limpia el worktree y la tarea pasa a Historial con su resultado.

## 5. Recetas (workflows)
- Galería de recetas con plantillas incluidas, por ejemplo: "Planificar → Construir → Revisar" (Calidad interactivo → Económico solo → Segunda opinión sola) y "Arreglar bug" (Calidad → Segunda opinión).
- Al usar una receta, la app guía paso a paso con un indicador de progreso simple; los pasos de Calidad esperan mi "Aprobar y continuar".
- Cada paso: nombre, modo, plantilla de prompt con variables ({{objetivo}}, {{resultado_anterior}}, {{diff}}), modo de ejecución (interactivo/solo; Calidad siempre interactivo).
- Editor avanzado (botón "Personalizar"): canvas con @xyflow/react, nodos con color de modo y estados con ícono + color. v1: secuencias lineales; el modelo de datos debe permitir ramas en el futuro.

## 6. Habilidades (skills)
- Galería con tarjetas (nombre, descripción, origen) y botón "Agregar". Búsqueda. Pestaña "Instaladas".
- Fuentes: catálogo navegable (evaluar skills-hub.ai, mdskills.ai, claudeskills.info, tomevault.io; elegir el que tenga API o CLI documentada y términos que lo permitan; si ninguno sirve, índice JSON local curado editable) + "Agregar desde GitHub" pegando una URL (clon superficial temporal, detectar carpetas con SKILL.md).
- Antes de instalar, siempre: vista previa del SKILL.md completo y lista de scripts, un chequeo de seguridad explicado en lenguaje simple (advertir si hay instrucciones sospechosas: saltarse reglas, enviar datos, comandos de red), y confirmación explícita. Nunca ejecutar scripts al instalar, salvo el paso de dependencias del repo (pip/pipx/uv/npm, detectado por sus archivos) y solo si lo marco en la vista previa, sin shell y con el entorno filtrado. Si falta pipx o npm, un botón los instala con el gestor del sistema vía pkexec (la contraseña la pide el sistema). Al desinstalar la habilidad se deshace ese paso (pipx/uv/npm uninstall).
- Destino v1: solo Claude Code (~/.claude/skills/<nombre>/). Implementar destinos como adaptadores para sumar otros después con poco código.
- Desinstalar y activar/desactivar.

## 7. Integraciones
- GitHub vía `gh`: estado de autenticación en Ajustes (con botón para iniciar `gh auth login` en terminal embebida), abrir PR al aceptar, y "Desde un issue": lista de issues abiertos del repo; al elegir uno, crea la tarea con título y cuerpo del issue como objetivo y lo enlaza en el PR (cuerpo del issue tratado como no confiable).
- "Abrir en mi editor": comando configurable, por defecto `code` (VS Code); detectar si existe.

## 8. Avisos
Notificación del sistema + sonido suave (configurable y silenciable) cuando una tarea: necesita aprobación, está lista para revisar, falló o se quedó sin cupo. Click en la notificación abre esa tarea. Indicador en la barra lateral y contador en el ícono.

## 9. Gasto y cupos
- OpenRouter: consultar uso y créditos con su API (VERIFICAR endpoint) y guardar el gasto por tarea si es posible. Tope mensual configurable: aviso al 80% y confirmación antes de superarlo.
- Suscripciones: la app no puede leer su cupo; solo muestra el estado "Sin cupo" cuando se detecta y cuánto se usó cada modo (número de tareas, tiempo).
- Pantalla simple "Uso" dentro de Ajustes: gasto del mes, tope y tareas por modo.

## 10. Ajustes
Generales (nivel de guía, idioma, tema claro/oscuro/automático, sonido y notificaciones, editor), Cuentas (Claude, Codex, GitHub, OpenRouter con estado y botones), Modelos del modo Económico, Presupuesto, y "Ajustes avanzados" (perfiles completos, variables, directorios de configuración, modo API Anthropic).

# ESTILO VISUAL
- Claro y oscuro automático según el sistema, con cambio manual. Tokens de diseño (color, espaciado en escala de 4 px, radios, sombras, tipografía) en un solo archivo de variables CSS.
- Tipografía: Inter (o la del sistema) para la UI; JetBrains Mono para código y terminal.
- Mucho espacio en blanco, un solo color de acento, superficies suaves, bordes casi invisibles, íconos lineales consistentes (lucide-react).
- Colores de modo suaves (naranja, violeta, verde) usados en pequeños puntos y acentos, nunca como fondos grandes.
- Contraste WCAG AA, foco visible en todo, navegación completa por teclado.
- Todos los textos en i18next (es, en). Nada de strings sueltos en componentes.

# REFERENCIAS: REPOS Y APLICACIONES
Esta app toma lo mejor de varias herramientas existentes. Para cada una abajo se indica: qué es, por qué importa, licencia (qué se puede hacer con su código), dónde mirar, qué extraer y si conviene instalarla en mi Linux para probarla en uso.

Reglas generales:
- Clonar repos en `refs/` (agregar a .gitignore), solo lectura. No leer repos enteros: grep/glob y abrir solo lo necesario. En la PARTE B, `refs/` solo puede contener repos MIT o Apache-2.0.
- Para cada referencia escribir una nota de máximo una página respondiendo SOLO lo pedido, con rutas de archivo concretas: en la PARTE A en `research/<nombre>.md` (Superset en `research-superset/`); en la PARTE B esas notas viven en `docs/research/`.
- Solo se copia o adapta código de repos MIT o Apache-2.0, conservando encabezados de licencia, marcando modificaciones y registrando todo en `THIRD_PARTY_NOTICES.md` (repo, commit, ruta de origen, ruta de destino, licencia; para Apache-2.0 incluir su NOTICE si existe). Superset (Elastic License 2.0): NUNCA se copia, traduce ni parafrasea su código; solo se escriben especificaciones de comportamiento según la referencia 0. Otras licencias (AGPL, cerradas): solo leer y anotar ideas en palabras propias.
- Fijar el commit o versión analizada de cada repo en su nota, porque cambian rápido.
- Orden para entender algo: 1) leer el código fuente; 2) si no alcanza para entender un comportamiento en ejecución (IPC, red, estados de UI), usar REA sobre la app instalada; 3) probarla a mano. REA solo sobre software al que tenga acceso legítimo.

## Tabla resumen
| Referencia | Licencia | Copiar código | Instalar en Linux para probar |
|---|---|---|---|
| Superset (fuente de especificaciones, PRIORIDAD 0) | Elastic 2.0 | No: solo especificaciones de comportamiento (sala limpia) | Sí, desde código, solo en la PARTE A |
| Nimbalyst | MIT (núcleo de escritorio) | Sí | Sí, recomendado |
| Crystal | MIT | Sí | Opcional (desde código) |
| Vibe Kanban | Apache-2.0 | Sí | Sí, recomendado |
| Codex CLI | Apache-2.0 | Sí | Sí, obligatorio (es un modo) |
| Claude Code | Cerrado | No | Sí, obligatorio (es un modo) |
| OmniRoute | MIT | Sí | No por ahora |
| Warp | AGPL v3 (UI en MIT) | No | Opcional |
| App de Codex / Claude Code Desktop | Cerrados | No | No disponibles en Linux |
| Things 3 / Linear | Cerrados | No | Linear en el navegador, opcional |

## 0. Superset — PRIORIDAD 0: fuente de especificaciones (sala limpia)
- Qué es: lo más parecido a lo que quiero. Orquesta agentes de CLI (Claude Code, Codex y cualquiera que corra en una terminal) sobre git worktrees aislados, con terminal integrada, revisión de cambios, abrir en editor, scripts de setup/teardown/run por proyecto, CLI y SDK en TypeScript. Build oficial solo para macOS.
- Licencia: Elastic License 2.0. Su código no entra en nuestra app de ninguna forma (ni copiado, ni traducido, ni adaptado), para que la app quede libre de sus condiciones. Las ideas y el comportamiento sí se pueden estudiar y describir.
- Método de sala limpia (obligatorio):
  1. Solo en la PARTE A se mira Superset: código, docs, app corriendo y, si hace falta, REA.
  2. Las notas técnicas con rutas, nombres internos o detalles de su código van a `research-superset/`, que NUNCA se copia a la PARTE B.
  3. Lo que pasa a la PARTE B son especificaciones de comportamiento en `specs/`, escritas en palabras propias.
  4. La PARTE B implementa desde esas especificaciones, sin acceso a Superset.
- Reglas para escribir cada especificación en `specs/`:
  - Describen QUÉ hace el sistema y CÓMO SE COMPORTA: entradas, salidas, secuencia de pasos, estados y transiciones, casos borde, errores y cómo recuperarse, requisitos de Linux.
  - Prohibido: fragmentos de código de Superset (tampoco pseudocódigo que lo calque línea por línea), nombres de sus funciones, clases, variables o archivos internos, su estructura de carpetas o de módulos, y comentarios copiados.
  - Permitido: comandos y flags públicos de herramientas de terceros (git, gh, claude, codex, node-pty), estándares (XDG, POSIX) y diagramas de estados propios.
  - Cada especificación debe poder implementarse de varias maneras distintas: si solo admite la estructura de Superset, está demasiado pegada al código y hay que reescribirla.
  - Formato: un archivo por área en `specs/` (por ejemplo `tareas-y-worktrees.md`, `procesos-y-terminales.md`, `estado-del-agente.md`, `revision-y-git.md`, `plataforma-linux.md`), cada uno con: objetivo, comportamiento esperado, estados, casos borde, errores, criterios de aceptación verificables.
- Qué estudiar en Superset y convertir en especificaciones:
  - Ciclo de vida de un workspace: creación de worktree y rama, ubicación, scripts de setup/teardown/run, limpieza, qué pasa si algo falla a mitad de camino.
  - Lanzamiento de agentes: qué necesita cada agente para arrancar bien, cómo se aísla el entorno por workspace, qué variables importan.
  - Manejo de terminales: tamaño, reconexión, buffer de salida, cierre, procesos huérfanos, qué ve el usuario si el agente se cuelga.
  - Detección del estado del agente (trabajando, esperando, terminado): qué señales usa y qué tan confiables son.
  - Revisión: cómo presenta cambios y diff, qué acciones de git/gh ofrece y en qué orden, cómo maneja conflictos.
  - Datos: qué guarda localmente y qué depende de la nube. Nuestra app es local (SQLite): especificar solo lo local.
  - Diferencias de plataforma: qué asume de macOS y qué necesita en Linux (rutas XDG, llavero con safeStorage/libsecret, shell y PATH del login shell, notificaciones, bandeja, abrir editores, empaquetado AppImage). Mirar también el port no oficial a Windows (https://github.com/the7thfreedom/superwin) para ver qué partes dependen de la plataforma.
- Dónde mirar (solo PARTE A): https://github.com/superset-sh/superset — README, docs (https://docs.superset.sh), `.superset/config.json`, su SDK y su CLI, y el proceso principal de Electron (grep: node-pty, worktree, spawn, env, ipcMain).
- Instalar (solo PARTE A): desde código en mi Linux, siguiendo su README (`./.superset/setup.local.sh`, que levanta Postgres y Electric con Docker). Si no arranca, anotar dónde y por qué falla: eso alimenta `specs/plataforma-linux.md`. No insistir más de 30 minutos: si no levanta, seguir con el código y la documentación.
- Antes de terminar la PARTE A: auditar `specs/` contra estas reglas (buscar bloques de código, nombres internos de Superset, rutas de su repo) y corregir lo que no cumpla. Dejar el resultado de la auditoría en `specs/AUDITORIA.md`.

## 1. Nimbalyst — PRIORIDAD 1 (principal fuente de código reutilizable)
- Qué es: workspace visual para correr agentes en paralelo (Claude Code, Codex, OpenCode) con tablero de tareas, worktrees, diffs y visor de Markdown y mockups. Es el sucesor de Crystal, del mismo equipo (Stravu). Soporta Linux.
- Licencia: núcleo de escritorio MIT; VERIFICAR en el repo qué partes son MIT y cuáles no antes de copiar.
- Dónde mirar: ubicar el repo oficial desde la wiki de Crystal (https://github.com/stravu/crystal/wiki, sección de migración) o el sitio de Nimbalyst; su README, CLAUDE.md o docs/ si existen.
- Qué extraer: cómo modela tareas y su tablero; cómo lanza Claude Code y Codex y qué entorno les pasa; cómo crea y limpia worktrees; cómo arma la vista de diff y revisión; cómo detecta estados del agente (esperando, terminado); estructura del proceso principal de Electron y su IPC.
- Instalar: sí. Probar crear 2 o 3 tareas en un repo de prueba y anotar en `docs/research/nimbalyst.md` qué se siente bien y qué no, pensando en nuestros PRINCIPIOS DE DISEÑO.
- Relación con Superset: en la PARTE B, al implementar cada especificación, revisar si Nimbalyst, Crystal o Vibe Kanban ya lo resuelven bien y reutilizar ese código (MIT o Apache-2.0) adaptándolo; si no, escribirlo desde cero. Anotar en `docs/research/decisiones-origen.md` de dónde sale cada módulo (propio o adaptado de X, con licencia).

## 2. Crystal — cantera de código
- Qué es: app Electron + TypeScript que corre sesiones de Claude Code y Codex en paralelo, cada una en su worktree, con operaciones de git integradas. Deprecada en febrero de 2026 (reemplazada por Nimbalyst): no usar como dependencia.
- Licencia: MIT.
- Dónde mirar: https://github.com/stravu/crystal — README, CLAUDE.md, docs/, main/src/services/ (incluido main/src/services/panels/codex/CODEX_CONFIG.md si existe).
- Qué extraer: creación del pty y armado del entorno del hijo; creación, nombres y limpieza de worktrees y ramas; persistencia y reanudación de sesiones; integración de Codex; diff y operaciones git. Si el código equivalente de Nimbalyst es mejor y su licencia lo permite, preferir Nimbalyst.
- Instalar: opcional, desde código (`pnpm install` y `pnpm run electron-dev`), solo si hace falta verlo en uso. Para desarrollarlo sin pisar datos usa CRYSTAL_DIR.

## 3. Vibe Kanban — orquestación y chat nativo
- Qué es: tablero kanban para delegar tareas a Claude Code, Codex y otros en worktrees aislados, con revisión de resultados. Backend Rust (Axum + SQLite), frontend React/TypeScript.
- Licencia: Apache-2.0.
- Dónde mirar: https://github.com/BloopAI/vibe-kanban — frontend/ para componentes React; el backend solo para entender el modelo de datos y cómo parsea la salida de cada agente.
- Qué extraer: modelo de tareas, intentos y workspaces; orquestación en secuencia y en paralelo; CÓMO PARSEA LA SALIDA DE CADA AGENTE Y LA MUESTRA COMO CONVERSACIÓN (clave para el chat nativo de Económico y Segunda opinión); configuración central de MCP. Reutilizar ideas y componentes de UI, no el backend.
- Instalar: sí, es rápido: `npx vibe-kanban`. Probar una tarea con Claude Code y otra con Codex.

## 4. Codex CLI (OpenAI) — agente del modo Segunda opinión
- Licencia: Apache-2.0.
- Dónde mirar: https://github.com/openai/codex — README, docs/, `codex --help`, `codex exec --help`.
- Qué extraer: dónde guarda la configuración y qué variable la cambia (VERIFICAR CODEX_HOME); cómo saber si está logueado sin leer tokens; flags reales de `codex exec` para salida estructurada (VERIFICAR `--json`) y para continuar una sesión.
- Instalar: obligatorio. `npm install -g @openai/codex` y luego `codex` → "Sign in with ChatGPT".

## 5. Claude Code (Anthropic) — agente de los modos Calidad y Económico
- Licencia: cerrado. No copiar ni reversear; usar solo su documentación oficial y su `--help`.
- Dónde mirar: https://code.claude.com/docs — hooks (eventos y formato), modo no interactivo (`-p`, `--output-format stream-json`, `--resume`, `--continue`), cómo pasar settings por sesión sin tocar la configuración global (VERIFICAR `--settings`), CLAUDE_CONFIG_DIR, variables de modelo, cómo verificar el login. Para el modo Económico: https://openrouter.ai/docs/cookbook/coding-agents/claude-code-integration.md
- Instalar: obligatorio (ya lo uso). Verificar versión con `claude --version`.

## 6. OmniRoute — futuro modo router
- Qué es: gateway de IA que se corre localmente, con un endpoint compatible con OpenAI delante de muchos proveedores, combos con fallback y dashboard de uso.
- Licencia: MIT.
- Dónde mirar: https://github.com/diegosouzapw/OmniRoute — README, wiki, docs/frameworks/.
- Qué extraer: solo notas para una fase futura: cómo modela proveedores, combos y fallback, y cómo muestra el uso y los costos (inspiración para nuestra pantalla "Uso").
- Instalar: no por ahora. NUNCA pasar el tráfico de la suscripción de Claude por OmniRoute (REGLA DURA 1).

## 7. Warp — supervisión de agentes (opcional)
- Licencia: AGPL v3 (su framework de UI es MIT). PROHIBIDO COPIAR CÓDIGO: obligaría a licenciar la app como AGPL.
- Dónde mirar: el repo oficial open source de Warp (ubicarlo desde warp.dev).
- Qué extraer: cómo presenta varias sesiones de agentes y su estado. Si no aporta, saltearlo.
- Instalar: opcional, tiene versión para Linux.

## 8. Sin código y sin versión para Linux: solo referencia visual
- App de Codex (OpenAI) y Claude Code Desktop (Anthropic): cerradas y sin versión para Linux. Mirar solo su documentación oficial y capturas públicas para inspirarse en la pantalla de skills, automatizaciones y gestión de sesiones. No reversear.
- Things 3: referencia de sensación visual (calma, aire, una acción por pantalla). Solo macOS e iOS: mirar capturas públicas.
- Linear: referencia de velocidad, teclado y paleta de comandos. Se puede probar en el navegador en Linux.

Registrar todo lo marcado VERIFICAR en `docs/research/verified.md`, con la fuente. No asumir flags ni rutas: confirmarlos con `--help`, el código o la documentación oficial.

# HERRAMIENTAS INSTALADAS (usarlas para construir esta app)
Tengo instaladas herramientas que tenés que aprovechar para hacer el trabajo mejor. Antes de investigar o programar:

1. Inventario. Revisá qué hay disponible en esta sesión y en mi sistema: skills (~/.claude/skills/ y .claude/skills/ del proyecto), plugins de Claude Code (`/plugin` o la lista de plugins instalados), comandos slash, servidores MCP configurados, y CLIs relevantes en el PATH. Escribí `docs/TOOLS.md` con una tabla: nombre, qué hace (según su propio SKILL.md o documentación), y en qué fase de este proyecto conviene usarla. No inventes funcionalidades: si no está claro qué hace una herramienta, leé su descripción o anotalo como dudoso.

2. Herramientas que sé que tengo y quiero que uses:
   - REA (Reverse Engineer Anything): CLI y servidor MCP para analizar software. Usalo según el orden de la sección REFERENCIAS (código primero, REA si el código no alcanza). Requisitos a verificar antes: Node 22.19+, 24.11+ o 26+ (no 23 ni 25); configuración con `npx rea-agents@latest setup`; la captura de procesos funciona en Linux; para apps Electron necesita Node y npm, y para sitios web un navegador de la familia Chrome. Casos útiles aquí: observar en ejecución Nimbalyst o Vibe Kanban instalados (IPC, red, estados de UI) cuando el código no deje claro un comportamiento.
   - SDD (spec-driven development): ubicá cuál es la herramienta instalada (skill, plugin o CLI) y sus comandos. Usala para formalizar ARCHITECTURE.md, UX.md y las especificaciones de cada fase ANTES de implementar, siguiendo su flujo propio (por ejemplo especificar → planificar → tareas → implementar). Si su flujo pide archivos en carpetas propias, respetalas y enlazalas desde docs/.
   - Ponytail (plugin de DietrichGebert, MIT): hace que el agente reutilice código existente, la librería estándar y funciones nativas antes de escribir código nuevo. OJO: no se activa sola de forma confiable; invocala explícitamente al implementar cada fase (por ejemplo con su comando `/ponytail`) y usá su revisión (`/ponytail-review` o equivalente) al cerrar cada fase. VERIFICAR los comandos reales con su ayuda.

3. Skills de desarrollo de mi sistema: usá las que apliquen según tu criterio (por ejemplo diseño de frontend, revisión de código, testing, debugging, documentación, arquitectura, accesibilidad, diseño de sistemas). Cargá cada una justo cuando la necesites, no todas al principio, para no gastar contexto.

4. Prioridades si dos herramientas o reglas chocan:
   - Las REGLAS DURAS y los CRITERIOS DE ACEPTACIÓN de este prompt mandan sobre cualquier skill o plugin.
   - Ponytail aplica a la lógica, a la infraestructura y a evitar dependencias innecesarias. NO debe recortar los requisitos de UX, accesibilidad, i18n, estados vacíos, manejo de errores ni el pulido visual que pide este prompt: esos son requisitos, no "código de más".
   - El flujo de SDD manda sobre el orden de documentos de la sección PROCESO, siempre que se respeten el orden de fases y las prioridades.

5. Al final de cada fase, anotá en `docs/TOOLS.md` qué herramientas usaste y si aportaron. Si alguna no sirvió o estorbó, decilo.

# PROCESO

## PARTE A — Investigación (sesión A, carpeta `akari-dev-research/`)
No escribir código de la app en esta parte.
1. Verificar entorno (Node, pnpm, git, gh, claude, codex, Docker) y hacer el inventario de HERRAMIENTAS INSTALADAS (`research/TOOLS.md`). Si falta algo, avisarme y seguir con lo demás.
2. Investigar todas las REFERENCIAS. Instalar lo recomendado para probar (Superset desde código, Nimbalyst, Vibe Kanban; Claude Code y Codex ya deberían estar) y avisarme si algo no se puede instalar en mi Linux.
   - Notas de Superset con detalles de su código: `research-superset/` (nunca se copia a la PARTE B).
   - Notas del resto (MIT, Apache, docs oficiales): `research/<nombre>.md` y `research/verified.md`.
3. Escribir las especificaciones en `specs/` según la referencia 0, usando el flujo de SDD para darles forma.
4. Auditoría de sala limpia (`specs/AUDITORIA.md`).
5. Terminar con un resumen de 10 líneas, la lista de archivos de `specs/` y las instrucciones para empezar la PARTE B. Frenar ahí.

## PARTE B — Construcción (sesión B, carpeta `akari-dev/`)
Regla de sala limpia: en esta parte está PROHIBIDO clonar, abrir, buscar o descargar cualquier cosa de Superset (repo, documentación, SDK, paquetes npm o la app). Si una especificación de `docs/specs/` tiene un hueco, diseñar una solución propia o preguntarme; nunca ir a Superset.
1. Verificar entorno y rehacer `docs/TOOLS.md` en esta sesión.
2. Leer `docs/specs/` y `docs/research/`. Clonar en `refs/` solo los repos MIT o Apache-2.0 que haga falta para reutilizar código (Nimbalyst, Crystal, Vibe Kanban, Codex) y completar `docs/research/verified.md` con lo marcado VERIFICAR.
3. `docs/ARCHITECTURE.md` (corto): módulos, procesos, IPC, modelo de datos, flujo de una tarea de punta a punta; cada módulo indica qué especificación de `docs/specs/` implementa.
4. `docs/UX.md` (corto): lista de pantallas, estados de cada una (vacío, cargando, error, normal) y textos principales en ES y EN.
5. Implementar por fases, en este orden de prioridad:
   - Fase 1 (debe quedar impecable): proyectos, tareas, modos Calidad/Económico/Segunda opinión, detalle de tarea, revisión completa (resumen + diff + aceptar con merge o PR + descartar), worktrees automáticos.
   - Fase 2: primer uso (onboarding) y estados vacíos.
   - Fase 3: GitHub (issues como tareas) y abrir en editor.
   - Fase 4: avisos (notificación + sonido) y recomendación de modo.
   - Fase 5: Habilidades.
   - Fase 6: Recetas.
   - Fase 7: gasto, tope mensual y "Sin cupo".
   Al cerrar cada fase: typecheck, lint, tests, verificar los criterios de aceptación de las especificaciones que cubre, arrancar la app y probar el flujo a mano; luego commit con mensaje claro.
6. Pasada de pulido al final de cada fase: revisar cada pantalla contra los PRINCIPIOS DE DISEÑO y corregir lo que no cumpla.
7. No me preguntes salvo bloqueo por una decisión irreversible. Decidí lo razonable y anotá cada suposición en `docs/ASSUMPTIONS.md`.
8. Entregar: README (cómo correrla en Linux y empaquetarla como AppImage), THIRD_PARTY_NOTICES.md, `docs/research/decisiones-origen.md` y un resumen final de 10 líneas.

# TESTS OBLIGATORIOS
- `buildChildEnv(modo, secretos, entornoBase)` es una función pura y tiene tests que verifican: Calidad sin ninguna variable ANTHROPIC_* ni OPENAI_*; Económico con base URL, token y ANTHROPIC_API_KEY vacía; Segunda opinión sin OPENAI_API_KEY; process.env nunca mutado; ningún secreto en logs.
- Flujo de tarea de punta a punta (con un agente simulado): crear → trabajando → listo para revisar → aceptar con merge → worktree eliminado.
- Descartar elimina rama y worktree; inicializar git en carpeta nueva funciona.

# CRITERIOS DE ACEPTACIÓN
- Alguien que nunca vio la app crea su primera tarea en menos de un minuto sin explicación.
- Los tres niveles de guía (Guiado, Estándar, Experto) cambian visiblemente cuánto se explica y se muestra, sin cambiar las confirmaciones de seguridad; en Estándar no hay textos condescendientes ni explicaciones de conceptos básicos de programación.
- Puedo tener 3 tareas a la vez (Calidad, Económico, Segunda opinión), cada una aislada; en Calidad, `/status` muestra mi suscripción, sin interferencia de las variables del modo Económico.
- Revisión: veo un resumen claro y el diff, y puedo integrar en mi rama o abrir un PR con un click y una elección.
- Recibo notificación con sonido cuando una tarea necesita aprobación o está lista.
- Puedo crear una tarea desde un issue de GitHub y abrir cualquier tarea en VS Code.
- Puedo agregar una habilidad desde el catálogo o una URL, con vista previa y confirmación, y verla en Claude Code.
- Puedo correr la receta "Planificar → Construir → Revisar" de punta a punta, con el paso de Calidad esperando mi aprobación.
- Ninguna clave aparece en archivos de texto plano ni en logs. La interfaz funciona completa en español y en inglés, en tema claro y oscuro.
