/**
 * UP · Textos del explorador de funcionalidades (FASE P2).
 * Los ids y las rutas viven en src/flags.js; aquí sólo se añade contenido
 * descriptivo para el panel. Nunca duplica la fuente de verdad de las flags.
 */
export const FEATURE_DETAILS = Object.freeze({
  catalogo: {
    description: 'Productos, categorías, marcas, filtros y orden.',
    dependencies: 'data/catalog.json',
  },
  detalle: {
    description: 'Ficha, historial, frescura y reporte de precio.',
    dependencies: 'ofertas y reportes',
  },
  comparador: {
    description: 'Hasta 3 productos lado a lado por cadena y precio por unidad.',
    dependencies: 'catálogo',
  },
  carrito: {
    description: 'Carritos separados por cadena con fee del 1% y split simulado.',
    dependencies: 'catálogo y tiendas',
  },
  checkout: {
    description: 'Pago de prueba sin campos de tarjeta y resumen imprimible.',
    dependencies: 'carrito y direcciones',
  },
  sesion: {
    description: 'Ingreso de prueba con contraseña hasheada en el navegador.',
    dependencies: 'usuarios locales',
  },
  cuenta: {
    description: 'Perfil, favoritos, listas y notificaciones.',
    dependencies: 'sesión',
  },
  pedidos: {
    description: 'Pedidos de prueba, estados simulados y compra repetida.',
    dependencies: 'pedidos de ejemplo',
  },
  tiendas: {
    description: 'Sucursales y retiro en tienda con mapa local.',
    dependencies: 'sucursales de ejemplo',
    beta: true,
  },
  ofertas: {
    description: 'Calendario editorial de ofertas y eventos ficticios.',
    dependencies: 'demo-content.js',
    beta: true,
  },
  tarjetas: {
    description: 'Beneficios ilustrativos, sin datos de tarjeta.',
    dependencies: 'demo-content.js',
    beta: true,
  },
  favoritos: {
    description: 'Productos guardados localmente.',
    dependencies: 'catálogo',
  },
  lista: {
    description: 'Lista persistente y optimizador de compra con ofertas verificadas.',
    dependencies: 'ofertas verificadas y frescas',
  },
  alertas: {
    description: 'Avisos locales cuando el precio baja del objetivo.',
    dependencies: 'ofertas verificadas y frescas',
  },
  reportes: {
    description: 'Reportes con límite local por hora y moderación.',
    dependencies: 'moderación del panel',
  },
  onboarding: {
    description: 'Preferencias locales de primera visita.',
    dependencies: 'localStorage',
  },
  pwa: {
    description: 'Manifest, service worker y funcionamiento sin conexión.',
    dependencies: 'sw.js y manifest',
  },
  transiciones: {
    description: 'Microanimación de 180 ms que respeta reduced motion.',
    dependencies: 'router',
  },
});
