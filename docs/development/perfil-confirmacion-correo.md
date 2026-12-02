# Perfil: confirmación del correo rectificado

Cuando una rectificación de correo es aprobada y ejecutada, el backend envía al correo **nuevo** un token de un uso con vigencia de diez minutos. La app lo confirma con `POST /privacy/email-confirmations`. Mientras no se confirme, el correo de la cuenta no cambia.

## Cómo llega el token

El correo que emite hoy el backend (`security-mail-worker`) entrega el token como texto y pide escribirlo en la aplicación; no incluye un enlace. La pantalla acepta las dos formas:

- Enlace: `criterikamobile://confirmar-correo?token=…` (el esquema es el `scheme` de `app.json`). La ruta lee `token`, lo guarda solo en memoria y lo quita de los parámetros de la ruta con `router.setParams`.
- Pegado: el campo «Código del correo» acepta el token solo o un enlace que lo contenga en su consulta o fragmento.

Si el backend llega a incluir un enlace en el correo, debe apuntar a esa ruta sin cambiar la app. Hoy no hay ninguna URL de despliegue fija en el código.

## Contrato consumido

| Operación                           | Uso en el móvil                                                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `POST /privacy/email-confirmations` | Pública (sin `Authorization`). Cuerpo `{ token }` de 32 a 4096 caracteres e `Idempotency-Key` por intención. `204` en éxito. |

| Respuesta            | Pantalla                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `204`                | «Correo confirmado»: las sesiones anteriores se cerraron; se cierra la local si existe y se va a iniciar sesión. |
| `401 CODE_INVALID`   | Código no válido o ya usado. Definitivo: se olvida el token.                                                     |
| `401 CODE_EXPIRED`   | Código vencido. Definitivo; el operador lo reemite al volver a ejecutar la rectificación.                        |
| `409 STATE_CONFLICT` | La dirección ya la usa otra cuenta. Definitivo.                                                                  |
| `429`                | Respeta `Retry-After`; conserva el token en memoria y bloquea el botón hasta la hora indicada.                   |
| Red o `5xx`          | Resultado incierto: se reenvía la misma clave y el mismo token.                                                  |

## Tratamiento del token

- Vive solo en variables del módulo `src/data/email-confirmation.ts`. No se escribe en `SecureStore`, almacenamiento, registros ni mensajes de error.
- Se descarta al confirmar, en una respuesta definitiva, al salir de la pantalla y al llamar a `discardEmailConfirmation`. Una respuesta tardía de una intención descartada se ignora.

## Archivos

| Archivo                                                                                  | Responsabilidad                                                                                       |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `src/data/email-confirmation.ts`                                                         | Lectura del token, intención con clave, envío único y estado.                                         |
| `src/components/profile/email-confirmation-screen.tsx`, `email-confirmation-messages.ts` | Pantalla y textos de éxito, vencimiento y errores.                                                    |
| `src/app/confirmar-correo.tsx`                                                           | Ruta pública: se declara fuera de los grupos protegidos de `_layout.tsx` para abrir con o sin sesión. |

Acceso desde la app: Perfil → Privacidad → «Confirmar un correo nuevo con su código».
