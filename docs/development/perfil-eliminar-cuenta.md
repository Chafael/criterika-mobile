# Perfil: eliminar mi cuenta (P6)

Perfil → «Eliminar mi cuenta» envía la solicitud de cancelación total de la cuenta. **No borra nada en el momento**: el backend abre la solicitud, restringe la cuenta y cierra las sesiones; la eliminación sigue la revisión, las retenciones y los procesos de supresión ya existentes. Depende de `POST /api/v1/me/deletion-requests` (PR #123 de `criterika-backend`).

## Flujo

1. La pantalla explica las consecuencias: cuenta restringida y sesiones cerradas (también la de este dispositivo), partida en curso cancelada sin consumo, eliminación no inmediata y sujeta a conservación, irreversibilidad al ejecutarse, forma de consultar el estado y que desinstalar no elimina la cuenta.
2. La persona marca «Entiendo lo que implica…». Sin esa marca el botón no se activa.
3. Se envía `POST /me/deletion-requests` con `Idempotency-Key` y cuerpo `{ "confirmarEliminacion": true }`. Si el servidor responde `403 REAUTHENTICATION_REQUIRED` se abre la confirmación de identidad reutilizable (`withRecentIdentity`) y se repite la misma intención con la misma clave.
4. `202`: se muestra el folio y el mensaje del servidor. Al pulsar «Continuar» (o al salir de la pantalla) se descarta la sesión local con el aviso `deletion-requested`, porque el servidor ya la cerró; el inicio de sesión muestra «Solicitud de eliminación recibida».

## Resultados

| Respuesta                                                     | Comportamiento                                                                                                                                                     |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `202` con `cuentaRestringida` y `sesionesRevocadas` en `true` | Folio y mensaje; cierre local al continuar. Una respuesta con otra forma se trata como resultado incierto.                                                         |
| `403 REAUTHENTICATION_REQUIRED`                               | Confirmación de identidad y reintento con la misma clave. Si se cierra el diálogo no se envía nada.                                                                |
| `409 PRIVACY_REQUEST_PENDING`                                 | Ya hay una cancelación total abierta: se explica y no se cierra nada.                                                                                              |
| `422`                                                         | «No se pudo enviar la confirmación».                                                                                                                               |
| `429`                                                         | Respeta `Retry-After` (60 s si no llega).                                                                                                                          |
| Red, timeout o `5xx`                                          | **Resultado incierto**: se conserva la clave en memoria y el reintento la reenvía; el servidor devuelve la misma respuesta o ninguna, nunca una segunda solicitud. |
| `401` tras un resultado incierto                              | La solicitud casi seguro cerró esta sesión: se descarta la sesión local con el aviso `deletion-unconfirmed` («No sabemos si se registró…»).                        |
| `401` sin envío previo                                        | Sesión terminada; no se asume eliminación.                                                                                                                         |

## Límites conocidos

- El servidor cierra la sesión que envía la solicitud en la misma transacción, así que un reintento con la misma clave después de un resultado incierto puede recibir `401` en lugar del recibo guardado. La app lo traduce al aviso anterior; el estado se consulta con el folio, desde Privacidad si aún se puede iniciar sesión o por el canal externo verificado.
- Mientras la cuenta está restringida no se puede iniciar sesión; el seguimiento por el canal externo está en su propia rama (canal externo de privacidad).

## Archivos

| Archivo                                                                              | Responsabilidad                                                             |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `src/data/privacy-api.ts`                                                            | `requestMyDeletion` y validación estricta del recibo.                       |
| `src/data/account-deletion.ts`                                                       | Intención con clave, identidad reciente, resultado incierto y cierre local. |
| `src/data/session.ts`                                                                | Avisos `deletion-requested` y `deletion-unconfirmed` del inicio de sesión.  |
| `src/components/profile/account-deletion-screen.tsx`, `account-deletion-messages.ts` | Pantalla y textos.                                                          |
| `src/app/eliminar-cuenta.tsx`                                                        | Ruta protegida (requiere sesión).                                           |
