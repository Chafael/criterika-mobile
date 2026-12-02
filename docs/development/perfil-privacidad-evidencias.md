# Privacidad: documentos adjuntos

Una solicitud de privacidad admite hasta cinco documentos (imagen PNG, JPEG o WebP, o PDF) de 10 MiB cada uno. La sección «Documentos» aparece en el detalle de una solicitud propia y en el estado de una solicitud del canal externo. Es el mismo componente (`evidence-section.tsx`) con dos canales.

## Contrato

`POST /privacy/requests/{id}/attachments`, `multipart/form-data` con un único campo `archivo`, un archivo por petición y `Idempotency-Key`. La huella de la clave incluye el SHA-256 del archivo: un reintento envía la misma clave y el mismo archivo. Responde `201` con `MediaInfo`. El servidor decide el tipo por firma, rechaza PDF con contenido activo e imágenes de más de 4096 px, y valida la propiedad: `404` si la solicitud no es de quien envía.

| Respuesta | Resultado en la app |
| --- | --- |
| 413 | Archivo demasiado grande |
| 415 | Tipo no admitido |
| 422 | Archivo inválido o ya hay cinco documentos |
| 409 | La solicitud ya no admite documentos o hay un envío en curso |
| 404 | Solicitud no encontrada |
| 429 | Espera `Retry-After` con el botón deshabilitado |
| Red, tiempo límite, 5xx | Resultado incierto: se reintenta con la misma clave y archivo |

## Credenciales

- Canal `player`: Bearer de la sesión, mediante `sessionBoundRequest` (renueva una vez ante 401 y descarta el resultado si la sesión cambió).
- Canal `intake`: el token del canal externo, mediante `withIntakeToken`, que lo usa sin entregarlo. Salir del canal o un token rechazado descarta lo pendiente.

Nunca se envían ambas credenciales. El estado de un canal se descarta al cambiar de sesión o al salir del canal externo.

## Archivos

| Archivo | Responsabilidad |
| --- | --- |
| `src/data/media-api.ts` | `attachEvidence` (transporte multipart compartido con el avatar), límites. |
| `src/data/evidence-store.ts` | Selección, validación local, claves, `Retry-After`, aislamiento por sesión y por canal. |
| `src/components/profile/evidence-section.tsx` | Interfaz compartida. |

## Dependencia nueva

`expo-document-picker@~58.0.5` (versión recomendada para SDK 58). Es necesaria para elegir PDF: `expo-image-picker` solo ofrece galería de imágenes. Se usa con `type: 'application/pdf'` y `copyToCacheDirectory: true`; no pide permisos en tiempo de ejecución. Las imágenes usan el `expo-image-picker` que ya estaba; su texto de permiso de fotos en `app.json` ahora cubre este uso.

## Pruebas

`src/data/__tests__/evidence-store.test.ts` y `src/data/__tests__/evidence-api.test.ts`. Pendiente: prueba en dispositivo real con archivos de 10 MiB y PDF desde nube, y contra almacenamiento de objetos real.
