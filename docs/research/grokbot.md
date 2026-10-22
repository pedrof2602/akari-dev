# Grok Bot: cómo funciona y qué tomamos para las rutinas

Investigado el 2026-10-21. **No hay documentación oficial de xAI en lo que encontré**: todo sale de artículos de terceros (lista abajo) y se contradicen en detalles (precio, quién da acceso). Es un servicio en la nube: no hay binario ni app local que analizar, así que REA no aplica (ver `docs/TOOLS.md`). Nada de esto se probó; se anota para revisarlo contra las páginas oficiales.

## Piezas
| Pieza | Qué es en Grok Bot | Equivalente en Akari Dev |
|---|---|---|
| Bot | Rol con nombre, conversación propia, memoria, acceso a herramientas y una pantalla en la compu en la nube. | La **receta**: pasos con su modelo y su texto. Sin memoria propia (fuera de esta versión). |
| Skill | Cómo hacer una tarea: entradas, pasos ordenados, reglas de decisión, formato de salida, límites de aprobación. | El texto de cada paso de la receta. |
| Rutina | Asigna un flujo a un bot y lo corre **a una hora, cada tanto o a demanda**. Hasta 50 por bot; guarda las 20 corridas más recientes. | `Routine`: receta + proyecto + objetivo + disparador. |
| Disparador por evento | Mensaje nuevo de Slack, evento de GitHub, mensaje de Teams. Depende de cada integración. | Solo `after` (cuando termina otra receta). Slack, webhook y mail quedan afuera. |
| Entrega entre bots | Se mencionan, se pasan trabajo y archivos, chat grupal; un coordinador es dueño del entregable y una persona aprueba lo importante. | Rutina `after`: la receta siguiente arranca con el resultado de la anterior (`{{resultado_anterior}}`). Sin chat grupal. |
| Compu en la nube | Una por cuenta, compartida por todos los bots; sigue con tu equipo apagado. | **No**. Las rutinas corren con la app abierta (decisión de producto). |
| Permisos | Pide aprobación para comandos locales (por defecto); pasa a una persona los logins, CAPTCHAs y envíos. | REGLA 2: nada usa la suscripción de Claude sin que lo veas, así que una rutina no puede empezar con Claude. |

## Qué copiamos y qué no
- Copiamos la idea de **rutina = flujo + cuándo**, y de que la entrega entre bots es "una termina, la otra recibe su resultado".
- No copiamos la ejecución en la nube, la memoria por bot, los chats grupales ni los disparadores de apps externas.
- Del límite de Grok Bot (50 rutinas por bot, 20 corridas guardadas) tomamos la lección de **poner topes**: acá, un máximo de 5 eslabones por cadena y una sola corrida activa por rutina.

## Fuentes
- João Queiros, "Grok Bot: always-on AI agent teams, routines, skills, security" — https://www.ai.joaoqueiros.com/blog/grok-bot-always-on-ai-agent-teams-routines-skills-security
- i-SCOOP, "What is Grok Bot: how xAI's AI teammates finish real work in your apps" — https://www.i-scoop.eu/what-is-grok-bot-how-xais-ai-teammates-finish-real-work-in-your-apps/
- MindStudio, "Grok automations: scheduled tasks and email triggers" — https://mindstudio.ai/blog/grok-automations-scheduled-tasks-email-triggers
- MindStudio, "Grok Bot AI agent fleet" — https://www.mindstudio.ai/blog/grok-bot-ai-agent-fleet/
