# Perfil: cambiar contraseña y confirmar identidad (P1)

Desde **Perfil → Cambiar contraseña** el jugador cambia su contraseña con la sesión iniciada. Es un flujo distinto de la recuperación por correo (`nueva-contrasena.tsx`), que no se modificó. Además queda una confirmación de identidad reutilizable para las operaciones sensibles de los bloques siguientes.

> **Probado con Jest (`fetch` y sesión simulados). Prueba en dispositivo pendiente:** ver el guion al final.

## Contrato consumido

Rutas relativas a `/api/v1`, con `Authorization: Bearer`, `Cache-Control: no-store` y un `Idempotency-Key` UUIDv7 de `createIdempotencyKey`.

| Operación | Cuerpo | Respuestas que distingue el móvil |
| --- | --- | --- |
| `PUT /me/password` | `{ contrasenaActual, nuevaContrasena }` | `204` cambio hecho y **todas** las sesiones revocadas, también la actual; `401 INVALID_CREDENTIALS` contraseña actual incorrecta; `401 AUTHENTICATION_REQUIRED` sesión vencida; `422` regla incumplida o la misma contraseña; `409 STATE_CONFLICT` la credencial cambió en otra solicitud; `429` con `Retry-After`. |
| `POST /auth/reauthentications` | `{ contrasena }` | `200 { confirmadaEn, validaHasta }`; `401 INVALID_CREDENTIALS`; `429`. La identidad queda confirmada en **esa sesión** del servidor durante cinco minutos. |

Las operaciones que la exigen responden `403 REAUTHENTICATION_REQUIRED`. El backend no guarda la respuesta de ninguna de las dos para repetirla (`Idempotency-Replayed: false` siempre). El contrato dice qué hacer si se pierde la respuesta del cambio: iniciar sesión de nuevo o recuperar la contraseña por correo.

## Archivos

| Archivo | Responsabilidad |
| --- | --- |
| `src/data/account-security-api.ts` | Clientes de las dos rutas sobre el `apiRequest` existente, clasificación de resultado incierto y `sessionBoundRequest`. |
| `src/data/identity-confirmation.ts` | Store de la confirmación: `withRecentIdentity`, envío, cancelación y limpieza al cambiar de sesión. |
| `src/hooks/use-password-change.ts` | Intención, validación local, errores del servidor y salida tras el cambio. |
| `src/components/profile/password-change-form.tsx` | Vista. Reutiliza `TextField`, `PasswordRequirements`, `AuthButton` y `AuthScreen` de la recuperación. |
| `src/components/profile/password-change-messages.ts` | Textos de la pantalla y avisos del inicio de sesión. |
| `src/components/security/identity-confirmation-host.tsx` | Diálogo de contraseña, montado una vez en `src/app/_layout.tsx` cuando hay sesión del servidor. |
| `src/app/cambiar-contrasena.tsx` | Ruta protegida; solo compone el formulario. |

Archivos compartidos que se tocaron: `economy-api.ts` (`ApiRequest.method` acepta `PUT`), `session.ts` (`leaveAfterPasswordChange` y el aviso de inicio de sesión), `_layout.tsx` (ruta y host), `profile-overview.tsx` (entrada) e `inicio-sesion.tsx` (muestra el aviso una vez).

## Comportamiento del cambio de contraseña

| Caso | Qué pasa |
| --- | --- |
| Reglas | Las de registro y recuperación (`isStrongPassword`, de 12 a 128 puntos de código, mayúscula, número y carácter especial, sin NUL), con la misma lista de requisitos. Además, la nueva no puede ser igual a la actual. A la actual no se le aplica la política: solo se exige que no esté vacía. Nada se recorta ni se normaliza. |
| Error local | Aparece debajo de su campo desde el primer intento y cambia con los campos. Si las contraseñas no coinciden, basta con corregir la confirmación: no se sale de la pantalla, no se borra nada y no se envía nada. |
| Doble toque | Una sola solicitud: una referencia en vuelo y el botón deshabilitado. |
| `204` | Se borra la sesión local (SecureStore y memoria) sin llamar a logout, porque el servidor ya la revocó. El guard de rutas abre **Inicio de sesión** con el aviso «Contraseña actualizada». En ningún momento se muestra la sesión como activa. |
| `INVALID_CREDENTIALS` | Error en el campo de la contraseña actual. **No** se renueva la sesión ni se repite el envío: `playerRequest` renueva ante cualquier 401 y habría contado dos fallos en el limitador. Por eso `sessionBoundRequest` exceptúa este código. Corregir la contraseña actual crea una intención nueva. |
| `AUTHENTICATION_REQUIRED` | Renueva una vez con `restoreSession()` y repite la misma intención con el token nuevo de la misma sesión. Si la renovación no lo resuelve, conserva la intención y avisa. |
| `422`, `403`, `400` | Mensaje en la pantalla. Se conservan los campos y la intención se descarta. |
| `429` | El botón muestra **Cambiar contraseña (N s)** y no envía nada antes de tiempo. Se conservan los campos. |
| Resultado incierto (red, tiempo límite, 5xx, `409 REQUEST_IN_PROGRESS`) | No dice que el cambio falló ni crea otra intención. Se bloquean los campos, se explica la situación y se ofrece **Ir a iniciar sesión**. Ese botón intenta el `signOut()` existente; si no hay red, limpia la sesión local igual. El inicio de sesión indica que se pruebe la contraseña nueva, luego la anterior, y si no, la recuperación por correo. |
| `409 STATE_CONFLICT` | La contraseña cambió en otra solicitud. Se sale de la sesión con un aviso para iniciar sesión de nuevo o recuperarla. |
| Respuesta tardía o cambio de cuenta | La intención queda ligada al `sessionId` que abrió la pantalla. Una respuesta que llega bajo otra sesión se descarta y nunca cierra la sesión de otra cuenta. |
| Datos sensibles | Las contraseñas viven solo en el estado de la pantalla y en la intención en memoria, que se vacía al desmontar. No van a persistencia, logs, URL ni analítica. |

## Confirmación de identidad reutilizable

```ts
import { withRecentIdentity, IdentityCancelledError } from '@/data/identity-confirmation';

// The closure keeps the same key and body for every run of this intent.
const result = await withRecentIdentity(sessionId, () => playerRequest(sessionId, path, options));
```

- No hay temporizador local. Se ejecuta la operación y solo si el servidor responde `REAUTHENTICATION_REQUIRED` se abre el diálogo. Al confirmar, se repite **la misma** intención. Como el rechazo ocurrió antes de cualquier efecto, el efecto no se duplica.
- Varias operaciones que esperan comparten una sola confirmación. Como máximo se piden dos confirmaciones por operación; si el servidor sigue rechazando, se devuelve su error en lugar de entrar en un ciclo.
- Cancelar, cerrar sesión o cambiar de cuenta o de sesión rechaza la operación con `IdentityCancelledError` y no la repite.
- En el diálogo: una contraseña incorrecta se corrige sin cerrarlo; un `429` bloquea el botón con la cuenta regresiva; un resultado incierto conserva clave y contraseña para reenviarlas. La contraseña nunca entra al estado del store y el campo se vacía al cerrar.
- En P1 ninguna pantalla la usa todavía. La consumirán exportación y eliminación (P6) y cualquier operación del contrato que exija identidad reciente.

## Guion de prueba en dispositivo (para José)

No se ejecutó. Hay que registrar el resultado en el PR.

**Configuración:** backend `develop` en `http://localhost:3000` con PostgreSQL desechable, o la API compartida si ya tiene desplegado `PUT /me/password` (revisar la versión antes). En `.env.local` del móvil, `EXPO_PUBLIC_API_URL` apuntando a esa API. En Android por USB, `adb reverse tcp:3000 tcp:3000`. Una cuenta ficticia confirmada, por ejemplo `p1-ana@example.test` con la contraseña `Inicial Segura 2026!`, y un segundo dispositivo o emulador con la misma cuenta iniciada.

1. Entra con la cuenta en los dos dispositivos. En el primero abre **Perfil → Cambiar contraseña**.
2. Escribe la actual, `Nueva Clave 2026!` como nueva y `Nueva Clave 2027!` como confirmación, y pulsa **Cambiar contraseña**. Esperado: «Las contraseñas no coinciden.» bajo la confirmación, sin solicitud en el log del backend. Corrige solo la confirmación: el error desaparece y los otros campos siguen igual.
3. Cambia la actual por `Equivocada 2026!` y envía. Esperado: «La contraseña actual no es correcta.» y la sesión sigue activa. Perfil todavía carga al volver.
4. Escribe la actual como nueva. Esperado: «La nueva contraseña debe ser distinta de la actual.» sin enviar nada.
5. Con los datos correctos, toca el botón dos veces rápido. Esperado: una sola petición `PUT /api/v1/me/password` con `204`, se abre **Inicio de sesión** con «Contraseña actualizada» y no se puede volver a las pestañas.
6. En el segundo dispositivo, toca cualquier acción con datos del servidor (por ejemplo, **Actualizar perfil**). Esperado: pierde la sesión y vuelve al inicio de sesión.
7. Entra con la contraseña anterior: debe rechazarse. Entra con `Nueva Clave 2026!`: debe funcionar.
8. Resultado incierto: con la app en **Cambiar contraseña** y los datos listos, corta la red del dispositivo (modo avión) justo después de pulsar. Esperado: «No pudimos confirmar el cambio», campos bloqueados y solo **Ir a iniciar sesión**. Restablece la red y pulsa: se abre el inicio de sesión con la indicación de probar la nueva, luego la anterior o recuperar por correo.
9. `429`: repite el paso 3 hasta que el backend limite. Esperado: el botón muestra la cuenta regresiva y no se envía nada hasta que termina.
10. Lector de pantalla (TalkBack o VoiceOver): los tres campos se anuncian con su nombre, los errores se leen al aparecer y los botones de mostrar u ocultar tienen nombre.
11. Anota la fecha, los commits del móvil y del backend y capturas con datos ficticios.

La confirmación de identidad no tiene todavía una pantalla que la dispare en el dispositivo. Su prueba real llega con P6.

## Límites de lo verificado

- Verificado con Jest: clientes, store, pantalla, host y avisos de inicio de sesión, con `fetch` y sesión simulados. No se corrió contra un backend real.
- No verificado: el guion de dispositivo, el lector de pantalla, la escala de fuente y Expo web.
- Backend: no se encontró ningún defecto. El cambio de contraseña no guarda la respuesta para repetirla, pero el contrato lo cubre con la indicación de iniciar sesión o recuperar por correo.

## Revisión

- M21-1 (`69434fe`): el cierre local de sesión queda atado a la sesión que lo inició; un cierre tardío no cierra la sesión que se abrió después.
- M21-2 (`1d480ac`): la respuesta de una confirmación de identidad de una sesión anterior se descarta y no confirma la sesión vigente.
- M21-3: el plazo de `Retry-After` de la confirmación de identidad se guarda aparte del diálogo y ligado a la sesión. Cerrar y reabrir no lo salta: el botón, la cuenta regresiva y el envío lo respetan. Cancelar sigue borrando la contraseña y rechazando a quienes esperaban; cambiar de sesión o confirmar con éxito lo descarta.
- Regresiones en `session-cierre-tardio.test.ts` e `identity-confirmation.test.ts`; fallan sin la corrección y pasan con ella.
- Verificado con Jest. No verificado: dispositivo, lector de pantalla y backend real.
