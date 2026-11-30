# Compra de evoluciones

Bloque R2 (móvil). El detalle de una carta de la colección permite comprar la siguiente evolución con gemas.

## Rutas consumidas

| Método | Ruta | Uso |
| --- | --- | --- |
| POST | `/api/v1/collection/cards/{cardId}/evolutions` | Compra con `{ etapa }` e `Idempotency-Key`. 201 `EvolutionPurchase`, `Idempotency-Replayed`. |
| GET | `/api/v1/me/evolution-purchases/{purchaseId}` | Comprobante propio (`getEvolutionPurchase`). Un comprobante ajeno responde 404. |

## Piezas

- `src/data/evolution-shop-api.ts`: cliente HTTP sobre `apiRequest` de economía. Valida el comprobante, incluida su `CardView` (`parseCollectionCard`), y rechaza como `UNEXPECTED_RESPONSE` uno de otra carta u otra etapa. Reutiliza `classifyPurchaseFailure` de la tienda de vidas.
- `src/data/evolution-shop-messages.ts`: textos de confirmación, resultado pendiente, espera y rechazos por código del contrato.
- `src/data/evolution-shop-store.ts`: intención de compra en memoria (clave UUIDv7, carta, etapa, cuenta, `retryAt`).
- `src/components/collection/evolution-purchase.tsx`: botón, confirmación y estado dentro de `card-detail.tsx`.

## Comportamiento

- Solo se ofrece la etapa que el servidor marca `disponible` y no `obtenida`, en una carta obtenida. El precio viene de `costoGemas`; el móvil no codifica precios ni reglas.
- La confirmación muestra el costo y el saldo de la economía compartida. Nada se envía sin confirmar.
- Un doble toque se une a la solicitud en curso. Mientras hay una intención abierta, cualquier compra nueva la retoma con su propia clave, carta y etapa.
- Resultado incierto (red, timeout, 5xx, `REQUEST_IN_PROGRESS`, 2xx ilegible): dos reintentos automáticos con la misma clave y luego un botón "Reintentar compra pendiente". Nunca se muestra éxito ni se descuentan gemas antes del comprobante.
- `429` y sesión vencida dejan la intención en espera con la misma clave; el botón queda deshabilitado hasta que termina `Retry-After`.
- Rechazo final (`INSUFFICIENT_GEMS`, `EVOLUTION_ALREADY_OWNED`, `EVOLUTION_ORDER_REQUIRED`, `STATE_CONFLICT`, `RESOURCE_NOT_FOUND`, `ACCOUNT_RESTRICTED`, `ACCEPTANCE_REQUIRED`, `IDEMPOTENCY_KEY_REUSED`): cierra la intención, relee economía y colección del servidor. La siguiente compra usa otra clave.
- Confirmación: `applyServerEconomy` con la economía del comprobante (mismo origen y revisión monotónica de economía, sin saldo paralelo) e `invalidateCollection()`, que relee la lista y la carta abierta, respetando un `Retry-After` pendiente de la colección.
- Cambio de cuenta o cierre de sesión: la intención se descarta y una respuesta tardía de la cuenta anterior se ignora (generación). La intención no sobrevive al cierre de la app.

## Pruebas

- `src/data/__tests__/evolution-shop-api.test.ts`: ruta, cuerpo, clave, replay, comprobante ajeno (404), comprobante de otra etapa, carta mal formada, `Retry-After` y mensajes por código.
- `src/data/__tests__/evolution-shop-store.test.ts`: doble toque, timeout y reintento con la misma clave, reintentos automáticos, intención abierta, `429`, sesión vencida, rechazos sin cargo, respuesta tardía tras cambio de cuenta y sin sesión.
- `src/__tests__/evoluciones.test.tsx`: confirmación y cancelación, doble toque con botón deshabilitado, relectura de la carta tras confirmar, resultado pendiente, saldo insuficiente, `429` y cambio de cuenta.

Todas usan `fetch` o el cliente simulados.

## Pendiente

Prueba integrada en dispositivo contra `https://criterika.duckdns.org` con una cuenta y saldo de prueba autorizados: abrir una carta obtenida, comprar la etapa 1, comprobar el saldo y el movimiento en Perfil, y repetir con saldo insuficiente y sin red durante el envío. No regalar gemas ni modificar saldos en producción para probar.
