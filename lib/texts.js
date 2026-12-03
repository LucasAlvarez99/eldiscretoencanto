'use strict';
// Todos los textos del sitio que se editan desde el panel (pestaña "Textos").
// [clave, etiqueta en el panel, texto original, opciones]  req: no puede quedar vacío · multi: varias líneas
const GROUPS = [
  ['General y barra de arriba', [
    ['pageTitle', 'Título de la pestaña del navegador (después del nombre)', 'Café en Villa Lugano'],
    ['ticker', 'Cinta animada de arriba (una frase por línea; el Instagram se agrega solo)', 'Café molido en el momento\nPedí en el mostrador\nDisfrutá en las mesas\nSecretos fuera de carta los fines de semana', { multi: true, max: 600 }],
    ['navCarta', 'Menú: link a la carta', 'Carta', { req: true }],
    ['navEventos', 'Menú: link a eventos', 'Eventos', { req: true }],
    ['navComentarios', 'Menú: link a comentarios', 'Opiniones', { req: true }],
    ['navVisitanos', 'Menú: link a visitanos', 'Visitanos', { req: true }],
    ['navMaps', 'Menú: botón del mapa', 'Cómo llegar', { req: true }],
  ]],
  ['Portada', [
    ['heroMaps', 'Botón principal', 'Cómo llegar', { req: true }],
    ['heroCarta', 'Botón secundario', 'Ver la carta', { req: true }],
    ['stamp1', 'Sello sobre la foto, línea 1', 'Pedí en el mostrador'],
    ['stamp2', 'Sello sobre la foto, línea 2', 'Disfrutá en las mesas'],
  ]],
  ['Carta', [
    ['cartaEyebrow', 'Frase chica', 'Esto no es una carta'],
    ['cartaTitle', 'Título grande (vacío = sin título)', ''],
    ['soldOut', 'Cartel de producto no disponible', 'Agotado', { req: true }],
  ]],
  ['Eventos', [
    ['eventsEyebrow', 'Frase chica', 'Los fines de semana'],
    ['eventsHeading', 'Título grande', 'Secretos\nfuera de carta', { multi: true }],
    ['eventsUpcoming', 'Título de la lista', 'Próximos eventos', { req: true }],
    ['eventsEmpty', 'Mensaje cuando no hay eventos', 'Todavía no hay eventos cargados. Seguinos en Instagram para enterarte primero.'],
    ['eventsBook', 'Botón de reserva', 'Reservar mi lugar', { req: true }],
    ['eventsSoldOut', 'Cartel sin entradas', 'Entradas agotadas', { req: true }],
    ['storyEyebrow', 'Historia de Instagram: frase de arriba', 'Esto no es una carta'],
    ['storyKicker', 'Historia de Instagram: frase destacada', 'Secretos fuera de carta'],
  ]],
  ['Comentarios y sugerencias', [
    ['fbEyebrow', 'Frase chica', 'El caso queda abierto'],
    ['fbHeading', 'Título grande', 'Dejanos tu pista'],
    ['fbIntro', 'Texto de presentación', 'Contanos cómo la pasaste o qué te gustaría encontrar la próxima vez.', { multi: true }],
    ['fbTabComment', 'Opción "comentario"', 'Comentario', { req: true }],
    ['fbTabSuggestion', 'Opción "sugerencia"', 'Sugerencia', { req: true }],
    ['fbCommentHelp', 'Aclaración del comentario', 'Se publica en esta página para que lo lean todos.'],
    ['fbSuggestionHelp', 'Aclaración de la sugerencia', 'Es privada: solo la lee el equipo del café.'],
    ['fbName', 'Campo nombre', 'Tu nombre', { req: true }],
    ['fbContact', 'Campo contacto (solo sugerencias)', 'Teléfono o Instagram (opcional)', { req: true }],
    ['fbCommentLabel', 'Campo del comentario', 'Tu comentario', { req: true }],
    ['fbSuggestionLabel', 'Campo de la sugerencia', 'Tu sugerencia', { req: true }],
    ['fbSendComment', 'Botón de comentario', 'Publicar comentario', { req: true }],
    ['fbSendSuggestion', 'Botón de sugerencia', 'Enviar sugerencia', { req: true }],
    ['fbOkComment', 'Gracias (comentario publicado)', '¡Gracias! Tu comentario ya está publicado.', { req: true }],
    ['fbOkPending', 'Gracias (comentario a revisar)', '¡Gracias! Tu comentario va a aparecer cuando lo revisemos.', { req: true }],
    ['fbOkSuggestion', 'Gracias (sugerencia)', '¡Gracias! Tu sugerencia llegó al equipo.', { req: true }],
    ['fbFeedTitle', 'Título del muro de comentarios', 'Lo que dicen en las mesas', { req: true }],
    ['fbEmpty', 'Mensaje sin comentarios', 'Todavía no hay comentarios. El primero puede ser el tuyo.'],
    ['fbMore', 'Botón para ver más', 'Ver más comentarios', { req: true }],
  ]],
  ['Visitanos', [
    ['visitEyebrow', 'Frase chica', 'Es una excusa para quedarte un rato más'],
    ['visitHeading', 'Título grande', 'Visitanos'],
    ['visitMaps', 'Botón del mapa', 'Cómo llegar', { req: true }],
    ['visitWa', 'Botón de WhatsApp', 'WhatsApp', { req: true }],
    ['visitIg', 'Botón de Instagram', 'Instagram', { req: true }],
    ['waMessage', 'Mensaje que se precarga en WhatsApp', '¡Hola! Quería hacer una consulta.'],
  ]],
];

const FIELDS = {};
const schema = GROUPS.map(([title, fields]) => ({
  title,
  fields: fields.map(([key, label, def, o = {}]) => (FIELDS[key] = { key, label, def, req: !!o.req, multi: !!o.multi, max: o.max || 240 })),
}));
const merge = (saved = {}) => Object.fromEntries(Object.values(FIELDS).map((f) => [f.key, saved[f.key] ?? f.def]));

module.exports = { schema, FIELDS, merge };
