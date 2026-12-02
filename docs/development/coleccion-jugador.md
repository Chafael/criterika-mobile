# Colección del jugador

La pestaña **Cartas** muestra el catálogo visible para la cuenta y su estado propio de adquisición y evolución, tal como lo devuelve el servidor. No hay una segunda colección local, y la etapa y la adquisición no se deducen de niveles de prueba.

## Rutas

| Ruta | Uso |
| --- | --- |
| `GET /api/v1/collection/cards?limit=20[&cursor=…]` | Listado paginado por cursor opaco |
| `GET /api/v1/collection/cards/{cardId}` | Detalle, leído de nuevo al abrir una carta |

Contrato de referencia: `docs/architecture/coleccion-jugador-http.md` del backend (`CardView`, `EvolutionView`, `Cards`). Las rutas son de solo lectura y no llevan `Idempotency-Key`.

## Archivos

| Archivo | Responsabilidad |
| --- | --- |
| `src/data/collection-api.ts` | Cliente HTTP, validación estricta de la respuesta, errores y mensajes |
| `src/data/collection-store.ts` | Estado, cursor, detalle, sesión, cancelación e invalidación |
| `src/components/collection/*` | Lista, fila, detalle, etapas, arte y vista de demostración |
| `src/app/(tabs)/cartas.tsx` | Solo compone la vista |

El cliente y el estado siguen el mismo patrón que el diccionario: `resolveApiRoot`, `Bearer` de la sesión real, renovación única con `restoreSession()` ante un 401 y generaciones por cuenta.

## Comportamiento

| Caso | Resultado |
| --- | --- |
| Sesión sin API (demostración) | Se mantiene la colección de prueba con su aviso **Demostración**. Nunca se mezcla con datos reales. |
| Cuenta sin cartas | Estado vacío. |
| Carga, error de red, tiempo límite | Indicador anunciado; error con **Reintentar**. |
| Paginación | Páginas de 20 con el `nextCursor` del servidor y el botón **Cargar más**. Nunca se descarga el catálogo completo. Un fallo conserva lo cargado y reintenta el mismo cursor. |
| `400 INVALID_CURSOR` | No se reintenta: **Volver a cargar desde el inicio**. |
| `401` | Renueva una vez con el flujo real de sesión y repite solo si la misma cuenta recibe un token nuevo. Si no hay token nuevo, cambia la cuenta o el token renovado también se rechaza, no repite y pide volver a iniciar sesión. No existe sesión de desarrollo ni pegado de tokens. |
| `429` | Ninguna solicitud empieza antes de `Retry-After`; el botón queda deshabilitado mientras tanto. |
| Carta inexistente o no visible (`404`) | Mensaje y **Volver a la colección**, que conserva la lista. |
| Cambio de cuenta (A → B → A incluido) o cierre de sesión | Se aborta lo que está en vuelo y se descarta el estado. Una respuesta tardía de A nunca puebla B. Renovar el token de la misma cuenta conserva la lista. |
| Desmontar la vista | Se aborta lo que está en vuelo y se cancela la carga diferida; una primera página sin terminar o invalidada se vuelve a pedir en la siguiente visita, nunca antes de `Retry-After`. |

La respuesta se valida contra el contrato. Una carta no adquirida con `imagenBaseMediaId`, una etapa no adquirida con `imagenMediaId`, etapas fuera de orden o distintas de tres, o campos fuera de rango se tratan como `UNEXPECTED_RESPONSE` y no se muestran.

`disponible` es disponibilidad estructural y no revisa saldo ni permiso de compra. Por eso la vista dice "Siguiente etapa" con su costo y no ofrece comprar. La compra de evoluciones es el bloque R2.

## Imágenes

La colección recibe identificadores de medios, no URL. El móvil no construye enlaces a S3 ni a ningún bucket. `CardArt` es el único punto que carga la imagen, con el componente compartido `ProtectedImage` (`GET /api/v1/media/{mediaId}`, backend PR #117; ver `perfil-avatar.md`):

- Carta o etapa sin adquirir: candado, con la etiqueta accesible "Carta bloqueada". Nunca se pide una imagen.
- Carta o etapa adquirida: la imagen protegida, con la etiqueta "Imagen de {nombre}". Mientras carga, si el servidor responde 404 o si falla, queda el marcador neutro "Imagen de {nombre} no disponible"; un fallo reintentable se toca para reintentar.

## Refresco después de una compra o recompensa

`invalidateCollection()` (en `collection-store.ts`) es la interfaz común. Se llama solo después de que el servidor confirme el efecto:

- Si la lista ya se mostró, la vuelve a pedir desde la primera página, igual que la carta abierta.
- Si la colección no se ha abierto, no consulta nada y la primera visita la carga.
- Descarta lo que estaba en vuelo desde antes de la llamada.
- Si hay un `429` vigente, no borra `Retry-After` ni consulta antes del plazo. Conserva lo que se ve, recuerda si había que recargar la lista y qué carta estaba abierta (`refresh`), y programa **una sola** carga diferida para cuando termine la espera. Invalidar otra vez reemplaza esa carga en lugar de sumar otra. Si vuelve a fallar, queda el error con **Reintentar**; no hay reintentos automáticos encadenados.
- La carga diferida se cancela al cerrar sesión, cambiar de cuenta (A → B → A incluido), invalidar de nuevo o desmontar la vista. Cerrar el detalle durante la espera evita que se vuelva a abrir.

Todavía no se llama desde ningún flujo. El punto de recompensa de partidas se coordina con Uzzi sin tocar su lógica, y el de compra llega con R2.

## Pruebas

- `src/data/__tests__/collection-api.test.ts`: URL, encabezados, cursor, límites, validación del contrato, imágenes ocultas, errores, 429, red, tiempo límite y cancelación.
- `src/data/__tests__/collection-store.test.ts`: cuenta vacía y con adquisiciones, cursor, doble toque, `INVALID_CURSOR`, red, 429, 401 con renovación (sin token nuevo, rechazo del token renovado y cambio de cuenta al renovar), detalle, 404, respuestas tardías, A → B → A, cierre de sesión, invalidación, invalidación durante `Retry-After` con reloj controlado y desmontaje.
- `src/__tests__/coleccion.test.tsx`: estados de la pantalla, ausencia de imágenes, cursor, detalle, 404, sesión vencida, cambio de cuenta, recuperación tras invalidar durante un `429` y desmontaje.

Todo esto corre con `fetch` y la sesión simulados.

## Pendiente

1. **Prueba real contra el backend** con una cuenta sin cartas y otra con adquisiciones, sobre contenido publicado de prueba que prepare José. Paso: iniciar sesión en la app con cada cuenta contra el backend local o `https://criterika.duckdns.org` (verificando antes su versión desplegada), y comparar la lista y el detalle con `GET /api/v1/collection/cards` de la misma cuenta.
2. **Imágenes protegidas**: `CardArt` ya usa la ruta autorizada (backend PR #117). Falta verificarla en dispositivo con contenido publicado que tenga imágenes; el guion está en `perfil-avatar.md`.
3. **Dispositivo**: lector de pantalla, foco, fuente grande, contraste y pantallas pequeñas o tablet. También falta comparar con el diseño de Figma.
4. **Puntos de refresco**: conectar `invalidateCollection()` con las recompensas confirmadas (coordinado con Uzzi) y con la compra de evoluciones (R2).
