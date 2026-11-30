# Camino de aprendizaje real

El camino de una cuenta autenticada consulta `GET /api/v1/learning/path`. La app conserva el orden, la disponibilidad y el conteo de niveles aprobados que entrega la API. Envía `limit` y sigue `nextCursor` hasta la última página. Al regresar al camino vuelve a consultar el catálogo y actualiza el encabezado mediante el almacén compartido de economía.

Seleccionar un nivel abre `/nivel/[levelId]` con su identificador real. La vista previa consulta `GET /api/v1/levels/{levelId}` y muestra actividades, recompensa prevista, disponibilidad y motivos de bloqueo del servidor. Si falla, permite reintentar y respeta `Retry-After`. El contenido de demostración utiliza su propio recorrido y sus identificadores.

Esta entrega incluye la selección y la vista previa. El bloque de partidas reales añadirá el inicio, la reanudación y los resultados desde la ruta de nivel.

## Verificación

- `npm run typecheck`, `npm run lint` y `npm test -- --runInBand`.
- `src/__tests__/camino-real.test.tsx` cubre la paginación, el catálogo vacío, el bloqueo, el reintento, el cambio de cuenta y la navegación con respuestas HTTP simuladas.
- Se ejecutó el cliente HTTP del móvil contra NestJS y un PostgreSQL 18 local desechable con datos ficticios. Se comprobó el camino, un nivel bloqueado, la aceptación legal pendiente y la disponibilidad después de registrarla.
- Queda pendiente la prueba desde un dispositivo contra el entorno compartido. Con una cuenta de prueba y contenido publicado, comparar el camino y la vista previa contra la API. Revisar un nivel disponible, uno bloqueado y el refresco al regresar. Configurar el origen en `.env.local`.
