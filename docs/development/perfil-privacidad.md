# Perfil: centro de privacidad (P4)

Desde Perfil → «Privacidad» la persona consulta al responsable y el canal de privacidad reales del despliegue, envía solicitudes de acceso, rectificación, cancelación, oposición o revocación, sigue su estado y plazos, y aporta mensajes al expediente. La rectificación de correo y fecha de nacimiento se tramita aquí: el editor básico sigue cambiando solo nombre y apellidos.

Depende del backend de la rama `feat/jose-privacidad-jugador-http` (PR de backend de P4). Esta rama se apila sobre `feat/jose-perfil-documentos-mobile` (P3), que aún no está en `develop`.

## Contrato consumido

Rutas relativas a `/api/v1`. Guía del backend: `docs/architecture/privacidad-jugador-http.md`.

| Operación | Uso en el móvil |
| --- | --- |
| `GET /privacy/help` | Pública: se pide **sin** token con el cliente público de registro. Un `503` (`LEGAL_CONFIGURATION_MISSING`) se muestra como servicio no disponible; nunca se rellena un contacto o texto. |
| `GET /me/privacy/requests` | Listado propio con `limit` 20 y `cursor` opaco. `INVALID_CURSOR` reinicia desde la primera página. |
| `GET /me/privacy/requests/{requestId}` | Detalle con estado, plazos, rectificaciones, resolución y mensajes. Un `404` (ajeno o inexistente) se muestra como «No encontramos esta solicitud en tu cuenta». |
| `POST /me/privacy/requests` | `Idempotency-Key` por intención. `202` con folio y plazo de respuesta. |
| `POST /me/privacy/requests/{requestId}/messages` | `Idempotency-Key` por intención. `409 STATE_CONFLICT` (expediente cerrado o cambiado) vuelve a leer el detalle. |

## Archivos

| Archivo | Responsabilidad |
| --- | --- |
| `src/data/privacy-api.ts` | Cliente HTTP y validación estricta de las respuestas. |
| `src/data/privacy-request-form.ts` | Borrador del formulario, reglas de `PrivacyRequestInput` por tipo y armado del cuerpo. |
| `src/data/privacy-store.ts` | Estado por sesión: ayuda, listado, detalle, finalidades, alta y mensajes con claves idempotentes. |
| `src/components/profile/privacy-center-screen.tsx` | Ayuda, botón «Nueva solicitud» y listado propio. |
| `src/components/profile/privacy-request-form-screen.tsx` | Alta por tipo y alcance, rectificaciones y finalidades. |
| `src/components/profile/privacy-request-screen.tsx` | Detalle, resolución y mensajes. |
| `src/components/profile/privacy-messages.ts`, `privacy-ui.tsx` | Textos, etiquetas y piezas visuales compartidas por las tres pantallas. |
| `src/app/privacidad.tsx`, `privacidad-nueva.tsx`, `privacidad-solicitud.tsx` | Rutas que solo componen la pantalla. |

Archivos compartidos con cambios puntuales: `src/app/_layout.tsx` (tres pantallas protegidas), `profile-overview.tsx` (entrada «Privacidad») y `profile-card.tsx` (el aviso de correo y fecha remite a la entrada real).

## Comportamiento

- **Formulario.** Tipo y alcance obligatorios; descripción de 10 a 2000 caracteres. `RECTIFICACION` exige al menos un dato (nombre, apellidos, fecha `AAAA-MM-DD` o correo). La fecha de nacimiento debe existir en el calendario y, con el mismo criterio del backend, su medianoche UTC no puede ser posterior al instante actual y solo ese tipo envía `rectificaciones`. `OPOSICION` y `REVOCACION` pueden marcar finalidades del Aviso de privacidad vigente; si no se pueden leer, basta la descripción. Cada error aparece junto a su campo y se borra al corregirlo. Un `422` del servidor conserva lo escrito.
- **Idempotencia.** Mientras el resultado es incierto (red, timeout, `5xx`, `REQUEST_IN_PROGRESS`), el mismo cuerpo reutiliza la misma clave. Un cuerpo distinto o un rechazo definitivo generan una clave nueva. Un doble toque se une a la petición en curso.
- **Límites.** `429` bloquea el reintento hasta `Retry-After` (5 s si falta). Los temporizadores se limpian al desmontar.
- **Sesión.** Todo se liga a la sesión que inició la petición; con un `401` renueva una vez. Al cerrar sesión o cambiar de cuenta (A → B → A) se borran solicitudes, mensajes y claves pendientes, y se descartan las respuestas tardías.
- **Cancelación total pendiente.** `409 PRIVACY_REQUEST_PENDING` explica que ya hay una igual en trámite.
- **Expediente completado.** Muestra la resolución y no ofrece el campo de mensaje.

## Pruebas automatizadas

- `src/data/__tests__/privacy-api.test.ts`: rutas, cabeceras (sin Bearer en la ayuda), `503`, `429`, `404`, respuestas fuera de contrato.
- `src/data/__tests__/privacy-request-form.test.ts`: reglas por tipo y por campo.
- `src/data/__tests__/privacy-store.test.ts`: carga, reintento, `Retry-After`, cursor inválido, A → B → A, doble toque, clave ante incertidumbre, cambio de cuenta durante el envío, mensajes y expediente cerrado.
- `src/__tests__/privacidad.test.tsx`: navegación desde Perfil, ayuda real y `503`, listado y detalle, corrección de campos tras error, `422`, resolución y `404`.

Todas usan mocks del cliente HTTP; ninguna llama a un servidor real.

## Guion de prueba en dispositivo (para José)

Configuración: build de desarrollo o Expo Go con `EXPO_PUBLIC_API_URL=https://criterika.duckdns.org` y el backend de P4 desplegado. Para el paso 1 el servidor necesita `PRIVACY_RESPONSIBLE_NAME`, `PRIVACY_CONTACT_EMAIL`, `PRIVACY_IDENTITY_INSTRUCTIONS` y `PRIVACY_RETENTION_POLICY_URL` con valores reales. Usa dos cuentas ficticias registradas desde la app, por ejemplo `qa.privacidad+1@<dominio de pruebas>` y `qa.privacidad+2@<dominio de pruebas>`. Sin claves en el guion.

1. Inicia sesión con la cuenta 1 y abre Perfil → «Privacidad». Esperado: responsable, medio de contacto e instrucciones de identidad del servidor; «Política de conservación» abre la URL configurada; «Todavía no tienes solicitudes de privacidad.».
2. Solo en un backend **no compartido**: quita `PRIVACY_IDENTITY_INSTRUCTIONS` y reinicia. Abre la pantalla. Esperado: «El servicio de privacidad no está disponible por ahora. Intenta más tarde.», sin datos de contacto. Restaura la variable y toca «Reintentar». Esperado: aparece la ayuda.
3. Toca «Nueva solicitud» y luego «Enviar solicitud» sin llenar nada. Esperado: errores en tipo, alcance y descripción. Elige «Rectificación», «Datos específicos», marca «Corregir Correo», escribe `sin-arroba`. Esperado: «Escribe un correo válido.». Corrígelo a un correo ficticio, escribe una descripción y envía. Esperado: «Solicitud recibida» con folio y fecha límite unos 20 días después.
4. Toca «Ver solicitud». Esperado: estado «Recibida», «Identidad: Pendiente de verificar por el responsable» y la línea «Correo: …». En Perfil, el correo **no** cambió.
5. Escribe un mensaje y toca «Enviar mensaje». Esperado: el mensaje aparece en «MENSAJES» y el campo queda vacío.
6. Activa modo avión, escribe otro mensaje y envía. Esperado: «No pudimos confirmar el mensaje». Quita el modo avión y vuelve a enviar sin cambiar el texto. Esperado: el mensaje aparece **una sola vez**.
7. Crea una «Cancelación» de «Todos mis datos» y envíala. Repite la misma solicitud. Esperado: «Ya tienes una solicitud igual en trámite». Hazlo solo con una cuenta ficticia desechable.
8. Desde el flujo administrativo de un backend no compartido, completa la solicitud de rectificación. Vuelve al detalle. Esperado: estado «Completada», la resolución con su motivo y sin campo de mensaje.
9. Cierra sesión, entra con la cuenta 2 y abre «Privacidad». Esperado: solo las solicitudes de la cuenta 2. Si abres un enlace con el ID de una solicitud de la cuenta 1, el resultado esperado es «No encontramos esta solicitud en tu cuenta».
10. Envía muchas solicitudes seguidas (más de 20 en un minuto). Esperado: «Demasiados intentos» con la espera en segundos y el botón deshabilitado hasta que termine.

Resultado: pendiente de ejecutar por José. No se afirma que se haya corrido.

## Límites de lo verificado

- Typecheck, lint y Jest completos en local; sin backend real ni dispositivo.
- El `422` del servidor no se asigna a campos: el transporte común no expone `errors[]`. Se valida antes de enviar con las mismas reglas y se conserva lo escrito.
- El canal externo, los adjuntos y la confirmación del correo rectificado (P5), así como la exportación y la eliminación (P6), quedan fuera de este bloque.

## Revisión

- M24-1 y M24-2 (`d21b622`): las altas y los mensajes de privacidad se aíslan por sesión y conservan sus `Retry-After` por separado (`createRetryAt`, `messageRetryAt`).
- M24-3: la respuesta tardía de un mensaje (éxito, `STATE_CONFLICT` o `RESOURCE_NOT_FOUND`) solo vuelve a leer su solicitud si sigue siendo el detalle seleccionado; si se abrió otra, conserva su detalle y su lectura en curso.
- Regresiones en `privacy-store.test.ts`; fallan sin la corrección y pasan con ella.
- Verificado con Jest. No verificado: dispositivo y backend real.
