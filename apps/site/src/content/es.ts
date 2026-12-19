import type { Content } from "./types";

// Spanish for all of Latin America: tú, and words every country uses.
export const content: Content = {
  meta: {
    title: "Recordem: notas de reunión sin bot",
    description: "Recordem graba tus llamadas en tu Mac y escribe el resumen, los acuerdos y la transcripción con nombres. Ningún bot entra. Código abierto, gratis para una persona.",
    ogAlt: "Tú hablas. Recordem toma nota. Al lado, las notas de una reunión.",
    ogLine: "Sin bot en la llamada. Código abierto. Gratis para una persona.",
    jsonLd: "Grabadora de reuniones para macOS: graba llamadas sin bot, las transcribe en el propio Mac y escribe el resumen y los acuerdos. Código abierto, con API, línea de comandos, servidor MCP y SDK.",
    offer: "Gratis para una persona y para quien usa su propio servidor",
  },
  skip: "Ir al contenido",
  home: "Recordem, inicio",
  nav: { label: "Principal", developers: "Desarrolladores", pricing: "Precios" },
  openApp: "Abrir la app",

  headline: ["Tú hablas.", "Recordem toma nota."],
  lede: "Recordem graba tus reuniones en tu Mac, sin bot en la llamada. Al terminar recibes el resumen, los acuerdos y la transcripción con el nombre de quien habló. Puedes buscar todo después, y tus agentes también.",
  seeMeeting: "Ver una reunión",
  fine: "Gratis para una persona. Código abierto. Apple Silicon, macOS 14.4 o posterior.",

  record: {
    title: "En la lista de participantes, solo personas.",
    text: "Cuando empieza una llamada en Google Meet, Zoom o Webex, una tarjeta te pregunta si quieres grabarla. Recordem escucha desde tu Mac, así que ningún bot entra a la sala, y se detiene solo cuando la llamada termina.",
    screen: "Una llamada con cuatro personas y la tarjeta de Recordem que pregunta si quieres grabar",
    clock: "13:15",
  },
  notes: {
    title: "Cuelgas y lees las notas.",
    text: "Dicen qué se decidió, quién hace qué y de qué temas hablaron, en el idioma de la llamada. Una tarjeta te avisa cuando están listas.",
    share: "Puedes enviarlas con un enlace, y quien lo abre las lee sin crear una cuenta.",
    screen: "Las notas de una reunión: resumen, acuerdos y temas",
    example: {
      title: "Semanal de producto",
      when: "Miércoles, 16 de diciembre, 30 min",
      summary: "La configuración inicial pasa de cinco pasos a tres. Carla la prueba con dos clientes antes de abrirla para todos.",
      actions: [
        { who: "Ana", what: "rediseñar el segundo paso para el viernes" },
        { who: "Carla", what: "agendar a los dos clientes para la próxima semana" },
      ],
      topics: [
        { title: "Configuración en tres pasos", points: ["El idioma se elige en Ajustes", "El video se quita"] },
        { title: "Soporte en las fiestas", points: ["Bruno cubre el 24 y Ana el 31"] },
      ],
    },
  },
  voices: {
    title: "Quién dijo qué, y en qué minuto.",
    text: "La transcripción se hace en tu Mac, con nombre y minuto. Haz clic en una pista para volver a escuchar ese momento. Si Recordem no sabe de quién es una voz, tú le pones el nombre.",
    screen: "Una pista para cada persona de la llamada, y lo que dijo",
  },
  agents: {
    title: "Pregúntale a tu agente qué acordaron.",
    text: "Conecta Claude, ChatGPT o Codex una sola vez. Desde ahí buscan en tus reuniones y te responden con lo que se dijo. También puedes buscar tú, en el navegador.",
    connect: "Conectar un agente",
    screen: "Un agente que responde una pregunta con lo que se dijo en una reunión",
    question: "¿Qué les prometimos a los clientes del piloto?",
    searched: "Recordem buscó en tus reuniones",
    answer: "Que la exportación sale el martes en la web y el miércoles en la app. Carla les avisa el martes por la tarde.",
  },
  dictation: "La app de Mac también escribe lo que le dictas: mantén presionado un atajo, habla y el texto aparece donde está el cursor.",

  sample: {
    title: "Lee una reunión completa.",
    text: "Haz clic en un nombre para ver solo lo que dijo esa persona. Haz clic en una hora o en una pista para ir a ese momento.",
    madeUp: "Las personas y la reunión son inventadas, y esta página no tiene sonido. En Recordem, el mismo clic reproduce la grabación.",
    goTo: "Ir a {time}",
    transcript: "Transcripción",
    meeting: {
      title: "Revisión del lanzamiento",
      when: "Jueves, 17 de diciembre, 3 min",
      summary: "La exportación sale el martes en la web y el miércoles en la app, porque todavía falta una prueba.",
      actions: [
        { who: "Bruno", what: "escribir las notas de la versión esta noche" },
        { who: "Carla", what: "avisar a los clientes del piloto el martes por la tarde" },
        { who: "Ana", what: "avisar antes del mediodía si algo se retrasa" },
      ],
      topics: [
        { title: "Fechas de lanzamiento", points: ["Web el martes, app el miércoles", "Falta probar archivos muy grandes en la app"] },
        { title: "Clientes del piloto", points: ["No tienen que hacer nada", "Sin prometer una hora"] },
        { title: "Notas de la versión", points: ["Decir qué formatos hay: PDF y CSV por ahora"] },
      ],
    },
    lines: [
      "Bueno, ya estamos todos. Hoy hay un solo tema: cuándo sale la exportación.",
      "¿Entonces la exportación sale el martes?",
      "El martes en la web. El miércoles en la app, porque falta una prueba.",
      "Es la de los archivos muy grandes. En la web pasó esta mañana, con el reporte más pesado que tenemos.",
      "¿Y en la app?",
      "Ahí todavía no la corrimos. Necesito un día más.",
      "¿Los clientes del piloto tienen que hacer algo de su lado?",
      "No. Aparece un botón al lado del reporte y listo.",
      "Qué bueno, porque dos de ellos me preguntaron la semana pasada.",
      "¿Y qué les decimos, martes o miércoles?",
      "Las dos cosas. Web el martes, app el miércoles. Pero no prometamos una hora.",
      "Yo aviso a los clientes del piloto el martes por la tarde.",
      "Por la tarde es mejor, sí. La activamos en la mañana y la miramos un par de horas primero.",
      "¿Y quién escribe las notas de la versión?",
      "Yo escribo las notas de la versión esta noche.",
      "Pon también los formatos de archivo. Siempre preguntan.",
      "Claro. Por ahora, PDF y CSV.",
      "Si algo se retrasa, aviso antes del mediodía.",
      "¿El mediodía del martes?",
      "Del martes, sí. Si no digo nada, es que salió.",
      "Entonces espero al mediodía para escribirles.",
      "Listo, eso era todo. Gracias a todos.",
      "Gracias. Hablamos mañana.",
    ],
  },

  build: {
    title: "Usa tus reuniones en lo que construyes.",
    text: "La app web, la línea de comandos y el servidor MCP usan una misma API, toda documentada. Tu código usa esa también.",
    samples: "Ejemplos de código",
    parts: {
      api: "REST, con todas las rutas en un archivo OpenAPI",
      sdk: "TypeScript, un método tipado por ruta",
      desktop: "Graba llamadas desde tu propia app de Mac",
      cli: "Busca y lee reuniones en la terminal",
      mcp: "Para cualquier agente que hable MCP",
      webhooks: "Tu backend se entera cuando llega una grabación",
    },
    tabs: {
      backend: { label: "Tu backend", note: "Crea grabaciones con una clave de API y recibe la respuesta por webhook." },
      desktop: { label: "Tu app de escritorio", note: "Graba las llamadas de tus usuarios con Electron o Node. Tu clave de API no sale de tu backend." },
      agent: { label: "Tu agente", note: "Busca lo que se dijo y se decidió, desde cualquier agente." },
    },
  },
  host: {
    title: "Úsalo en tu propio servidor",
    text: "Necesita Postgres y Redis. Tú eliges el modelo que escribe las notas, local o en la nube.",
    server: "Servidor",
    serverLicense: "AGPL-3.0",
    packages: "Grabadora y SDK",
    packagesLicense: "MIT, puedes incluirlos en tu producto",
  },

  pricing: {
    title: "Gratis para una persona.",
    text: "Úsalo por tu cuenta sin pagar, o instala todo en tu servidor.",
    solo: { name: "Individual", price: "$0", text: "Para una persona, todo el tiempo que quieras.", points: ["La grabadora para Mac", "La app web, con búsqueda y notas", "La línea de comandos y el servidor MCP"] },
    own: { name: "En tu servidor", price: "$0", text: "Todo, en tu propio servidor.", points: ["El servidor completo, de código abierto", "Las grabaciones y transcripciones se quedan contigo", "Notas escritas por el modelo que elijas"], button: "Ver en GitHub" },
  },

  foot: { label: "Pie de página", line: "Notas de reunión sin bot.", docs: "Documentación", license: "Licencia" },
  suggest: { text: "Recordem también está en español.", go: "Ver en español" },
};
