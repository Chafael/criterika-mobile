# Perfil del jugador en el móvil

La pestaña **Perfil** muestra los datos que el servidor confirma para la cuenta y permite cambiar solo **nombre** y **apellidos**. El cambio de contraseña y la confirmación de identidad se documentan en [perfil-seguridad.md](perfil-seguridad.md); los documentos legales y las aceptaciones, en [perfil-documentos.md](perfil-documentos.md); las solicitudes de privacidad, en [perfil-privacidad.md](perfil-privacidad.md). Lee y edita `/api/v1/me` con el access token de la sesión real. Sin API configurada muestra un aviso y ningún dato de perfil.

> **Prueba real hecha a nivel de API. Prueba visual pendiente.** El cliente se probó contra un backend local con PostgreSQL desechable (resultado abajo). Falta recorrer la pantalla en un dispositivo. Ninguna prueba se hizo contra AWS.

## Contrato consumido

| Ruta | Uso en el móvil |
| --- | --- |
| `GET /api/v1/me` | Perfil confirmado (`UserProfile`) y su `ETag` fuerte `"v<version>"`. Sin caché condicional: nunca se espera un 304. |
| `PATCH /api/v1/me` | Cambia `nombre`, `apellidos` o ambos. Envía `Idempotency-Key`, `If-Match` con el ETag leído y `Content-Type: application/json`. |

- Fuente: `docs/openapi/criterika_openapi_v1.yaml` del backend (`UserProfile` y las respuestas de `/me`).
- Encabezados comunes: `Authorization: Bearer <access token>`, `Accept: application/json, application/problem+json` y `Cache-Control: no-store`. Tiempo límite de 15 s.
- Nombre y apellidos: se recortan los espacios de los extremos, de 1 a 120 puntos de código y sin NUL. Cualquier alfabeto es válido. Si un campo no cumple, el móvil no envía la solicitud. Solo se envían los campos que cambiaron; si nada cambió, no hay PATCH.
- Validación de respuestas: `id` y `avatarMediaId` UUID (o `null`), `fechaNacimiento` `YYYY-MM-DD`, `correo` con `@`, `estado` dentro de los cinco del contrato, fechas ISO legibles, `version` entero seguro ≥ 1 y `restricciones` opcional con valores conocidos. El `ETag` debe coincidir con la `version` del cuerpo. En el PATCH, `Idempotency-Replayed` debe ser `true` o `false`; si no llega (el contrato no lo exige), se toma como `false`. Cualquier otra cosa se trata como respuesta inesperada, nunca como perfil válido.
- El perfil recibido debe ser de la cuenta de la sesión; si el `id` no coincide se descarta.

## Arquitectura

| Archivo | Responsabilidad |
| --- | --- |
| `src/data/profile-api.ts` | Tipos, HTTP, validación del perfil y del ETag, reglas de nombre, clasificación de fallas del guardado y mensajes de la consulta. |
| `src/data/profile-store.ts` | Perfil confirmado separado del borrador, consulta compartida, intención de guardado, reintentos, `Retry-After`, renovación ante 401 y aislamiento por cuenta y sesión. |
| `src/hooks/use-profile.ts` | Al enfocar la pestaña consulta de nuevo (salvo respuesta reciente) y reanuda un guardado abierto. |
| `src/components/profile/*` | Tarjeta, detalles, editor, campo de nombre, mensajes, botón de cierre de sesión y colores. |
| `src/app/(tabs)/perfil.tsx` | Solo compone la vista: resumen, panel de economía y cierre de sesión, o el editor. |

`use-retry-countdown.ts` ahora acepta cualquier objeto con `retryAt` en lugar del tipo de la tienda, para usarlo también aquí. Se reutilizan `resolveApiRoot`, la sesión de `session.ts`, `validateFilter` del diccionario y los estados `LoadingState`, `ErrorState` y `EmptyState`.

## Estados y reglas

| Situación | Comportamiento |
| --- | --- |
| Sin API | Aviso: el perfil solo se consulta con una cuenta del servidor. |
| Carga inicial | Indicador anunciable "Cargando tu perfil". |
| Error sin perfil | Mensaje con **Reintentar**. |
| Error con perfil ya confirmado | Se mantienen los últimos datos confirmados y se avisa que no se pudieron actualizar. |
| Volver a la pestaña | Si la última respuesta tiene menos de 15 s, no se repite la consulta. **Actualizar perfil** fuerza la consulta. |
| `429` en la consulta | Espera los segundos de `Retry-After` (5 s si no llegan). El botón muestra la cuenta regresiva y el store no envía nada antes. |
| Editar | El borrador vive aparte del perfil confirmado; las consultas nunca lo pisan. El guardado compara y envía `If-Match` contra la versión desde la que se empezó a editar, no contra un refresco posterior: si otra edición llegó en medio, el servidor responde 412 en lugar de pisarla. Mientras hay un guardado abierto, los campos no cambian el cuerpo ya fijado. |
| Guardar | Crea una intención con clave, cuerpo e `If-Match` fijos. La clave es UUIDv7 y sale de `createIdempotencyKey` (`src/data/idempotency-key.ts`), el mismo generador de registro y tienda; solo se genera al confirmar una intención nueva. Los reintentos y las intenciones ya abiertas conservan su clave original, aunque sea anterior a la transición. Un doble toque se une a la solicitud en vuelo. |
| Resultado incierto (red, tiempo límite, `409 REQUEST_IN_PROGRESS`, 5xx, 2xx ilegible) | Reintenta solo dos veces (1 s y 3 s, o el `Retry-After` si es de 5 s o menos) con la misma intención. Un `Retry-After` mayor no deja el editor bloqueado en "Guardando": pasa a **Reintentar en N s** con la misma intención. Si sigue sin confirmarse, pide **Reintentar**, que reenvía la misma intención: el cambio no se aplica dos veces. |
| Replay | Si el servidor responde con `Idempotency-Replayed: true`, se toma como el mismo guardado ya hecho. |
| `412 VERSION_CONFLICT` | Conserva el borrador, consulta la versión actual y bloquea el guardado hasta que llegue. El jugador decide si vuelve a guardar. |
| `409 IDEMPOTENCY_KEY_REUSED` o `STATE_CONFLICT` | Recarga el perfil. Un nuevo cambio requiere una decisión explícita del jugador. |
| `400`, `422`, `428` | No se guardó nada; el formulario conserva sus campos. |
| `403` | "Tu cuenta no permite este cambio en este momento." |
| `429` en el guardado | Espera el `Retry-After` y reintenta la misma intención. |
| `401` | En la consulta y en el guardado, renueva una vez con `restoreSession()` y repite (la misma intención, en el guardado) solo si la misma sesión recibe un token nuevo. Si la renovación no lo resuelve (por ejemplo, falla por red), la intención queda en espera, Volver y Cancelar siguen bloqueados y el editor muestra **Cerrar sesión**, el mismo `SignOutButton` del resumen. |
| Respuesta tardía | Los contadores de generación y de consulta descartan respuestas que ya no corresponden. Una versión menor nunca reemplaza a una mayor. |
| Cerrar sesión o cambiar de cuenta o sesión | Se usa el flujo existente de `signOut()`. Se limpian perfil, borrador e intención, incluido A → B → A con solicitudes en vuelo. Una intención nunca se envía bajo otra sesión. Renovar el token de la misma sesión conserva todo. |

La intención vive solo en memoria y no guarda tokens.

## Adaptaciones de Figma

Pantallas de perfil `1:2328` y `119:2314`.

- El avatar muestra la foto protegida de `avatarMediaId` (ver `perfil-avatar.md`) y, si no hay foto, mientras carga o si no se puede mostrar, las iniciales del nombre confirmado. `avatarMediaId` es un identificador, no una URL: el móvil no arma direcciones públicas con él.
- La fecha de nacimiento se muestra como fecha de calendario, sin pasar por zona horaria. "Miembro desde" y el fin de una suspensión son instantes y se muestran en el día local del dispositivo.
- El estado de la cuenta usa etiquetas en español; si está suspendida y hay fecha, se agrega "hasta el …".

## Prueba real contra el backend local

`src/__tests__/perfil-api-real.test.ts` se salta por defecto. Usa el cliente real y solo reemplaza el transporte por uno mínimo sobre `node:http`, porque jest-expo sustituye `fetch`. Se niega a correr si la URL no es local. Edita el `nombre` de la cuenta ficticia (alterna entre dos valores), así que nunca la apuntes a una API compartida.

```bash
PROFILE_REAL_API=1 PROFILE_REAL_TOKEN=<access token> npx jest src/__tests__/perfil-api-real.test.ts
```

`PROFILE_REAL_API_URL` es opcional (por defecto `http://localhost:3000`). El token solo se lee del entorno; no lo pegues en archivos, logs ni commits, y revócalo al terminar.

Cubre: `GET` con ETag de la misma versión, `PATCH` con Unicode que sube la versión en uno, replay de la misma intención con `replayed: true` sin una segunda edición, y `412 VERSION_CONFLICT` con un ETag viejo sin cambiar nada.

### Resultado registrado

- Fecha: 2026-11-29. Móvil en `a15458e` y backend (`criterika-backend`) en `b777d08`.
- Entorno: backend local con PostgreSQL desechable y la cuenta ficticia `movil-ana`.
- `PASS src/__tests__/perfil-api-real.test.ts`: "GET, PATCH, replay de la misma intención y 412 con una versión vieja" (185 ms). 1 prueba pasada de 1.
- El token se revocó al final con logout: `204`.
- Esa corrida usó claves UUIDv4. Desde el cambio a `createIdempotencyKey`, la prueba envía UUIDv7 y no se ha vuelto a correr contra el backend local.

## Prueba visual pendiente

1. Levanta el backend en `http://localhost:3000` contra una base local desechable y crea `.env.local` con `EXPO_PUBLIC_API_URL=http://localhost:3000`. En Android por USB, ejecuta `adb reverse tcp:3000 tcp:3000`.
2. Inicia sesión con una cuenta ficticia confirmada.
3. Revisa en **Perfil** la tarjeta, el correo, la fecha de nacimiento, el estado y "Miembro desde".
4. **Editar perfil**: cambia nombre y apellidos (prueba acentos), guarda y confirma el aviso "Tus datos se guardaron".
5. Deja un campo vacío o con más de 120 caracteres: debe aparecer el error del campo sin enviar nada.
6. Con el editor abierto, cambia el nombre desde otro cliente con el mismo token y guarda: debe verse el aviso de conflicto con el borrador conservado.
7. Cierra sesión y entra con otra cuenta: no debe quedar nada de la anterior.
8. Anota la fecha, los commits del backend y del móvil y capturas con datos ficticios en la PR.

## Límites de lo verificado

- Verificado: `npm run typecheck`, `npm run lint` y `npm test -- --runInBand` sobre la rama combinada con `develop` (46 suites y 488 pruebas aprobadas; la prueba real se salta), con `fetch` y la sesión simulados. Además, la prueba real a nivel de API descrita arriba.
- No verificado:
  - La prueba visual en dispositivo.
  - El lector de pantalla y la escala de fuente en dispositivo.
  - CORS en Expo web.
- El móvil solo respeta `Retry-After`; no lleva su propio contador del límite de solicitudes.
