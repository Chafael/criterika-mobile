# Perfil: foto de perfil y medios protegidos (P7)

Desde Perfil → «Foto de perfil» la persona elige una imagen de su galería, la ve antes de guardarla, la guarda, la cambia o la quita. La foto es opcional y no exige rostro; sin foto se muestran las iniciales. El mismo componente de medios protegidos muestra el arte de cartas y etapas en la colección.

Depende del backend `feat/jose-perfil-avatar-http` (PR #117), que todavía no está en `develop`. Esta rama se apila sobre `feat/jose-perfil-privacidad-mobile` (P4), que tampoco está en `develop`.

## Contrato consumido

Rutas relativas a `/api/v1`. Guía del backend: `docs/architecture/avatar-medios-http.md`.

| Operación | Uso en el móvil |
| --- | --- |
| `PUT /me/avatar` | `multipart/form-data` con un único campo `archivo`. `Idempotency-Key` por intención. La huella de la clave es el SHA-256 del archivo: un reintento manda la misma clave **y el mismo archivo**. Responde `MediaInfo`. |
| `DELETE /me/avatar` | `Idempotency-Key` por intención. Sin avatar también es `204`. |
| `GET /media/{mediaId}` | Bytes de la imagen con el Bearer de la sesión y `Cache-Control: no-store`. `404` para todo lo no autorizado o inexistente, sin distinguirlo. |
| `GET /me` | Se vuelve a leer después de guardar o quitar: el avatar sube la `version` (ETag) del perfil. Una edición de nombre abierta con el ETag anterior recibe `412` y sigue el flujo de conflicto que ya existe. |

## Archivos

| Archivo | Responsabilidad |
| --- | --- |
| `src/data/media-api.ts` | Cliente de `PUT`/`DELETE /me/avatar` y `GET /media/{mediaId}`; validación de `MediaInfo`; límites locales (5 MiB, 4096 × 4096). |
| `src/data/avatar-store.ts` | Estado por sesión: selección, vista previa, carga, retiro, claves idempotentes y `Retry-After`. |
| `src/hooks/use-protected-media.ts` | Lee un medio con el token de la sesión, descarta respuestas tardías y reintenta solo a petición. |
| `src/components/media/protected-image.tsx` | Componente compartido: imagen protegida o la alternativa que se le pase. |
| `src/components/profile/avatar-screen.tsx` | Pantalla `/avatar`. |
| `src/components/profile/profile-card.tsx` | `ProfileAvatar`: foto protegida o iniciales. |
| `src/components/collection/card-art.tsx` | Arte de cartas y etapas con `ProtectedImage`. |

## Decisiones

- **Sin URL ni caché en disco.** `GET /media` responde bytes. Se convierten a un URI `data:` que vive en el estado del componente y se muestra con el `Image` de React Native, que decodifica desde memoria. No se guarda la ruta, el token ni el `mediaId` en ningún almacenamiento, y no se usa `expo-image` (su política por omisión es caché en disco).
- **Cambio de cuenta.** El hook depende del `sessionId`: si cambia, aborta la petición, descarta la respuesta tardía y no muestra la imagen anterior. El store de avatar descarta la selección y la clave al cambiar de sesión (A → B → A incluido).
- **Selector.** `expo-image-picker` (única dependencia nueva, instalada con `npx expo install`): solo galería, `mediaTypes: ['images']`, recorte cuadrado, `exif: false`. La galería no pide permiso en tiempo de ejecución. En `app.json` se bloquean cámara y micrófono (`cameraPermission: false`, `microphonePermission: false`) y se explica el uso de fotos en iOS.
- **Validación.** El móvil solo evita subidas que el servidor rechazaría por tamaño o dimensiones conocidas. El tipo real lo decide el servidor por firma (el selector puede reportar HEIC para un archivo ya convertido a JPEG). El servidor recodifica y quita metadatos.
- **Reintentos.** Un resultado incierto (red, tiempo límite, `409 REQUEST_IN_PROGRESS`, `5xx`, `503` con `Retry-After`) conserva clave y archivo; no hay reintentos automáticos. `429` espera `Retry-After` con el botón deshabilitado. `413`, `415`, `422` piden elegir otra imagen. Cancelar tras un resultado incierto vuelve a leer el perfil para conciliar.
- **Doble toque.** Guardar o quitar se une a la petición en curso; no se mezcla una carga con un retiro.

## Punto de consumo para cartas (Rafael)

```tsx
import { ProtectedImage } from '@/components/media/protected-image';

<ProtectedImage
  mediaId={card.imagenBaseMediaId /* o stage.imagenMediaId */}
  accessibilityLabel={`Imagen de ${name}`}
  style={frameStyle}
  fallback={<Placeholder />}
/>;
```

`CardArt` ya lo usa, así que la lista, el detalle y el resultado de nivel lo reciben sin cambios en `collection-store` ni en la compra de evoluciones. Para otro lugar basta pasar el `mediaId` que entregó el servidor; nunca construir una URL.

## Pruebas

- `src/data/__tests__/media-api.test.ts`: URL, Bearer, `no-store`, multipart, `MediaInfo`, tipos, 404/401/429/413/415/503, red y cancelación, Base64.
- `src/data/__tests__/avatar-store.test.ts`: selector (cancelar, fallo), límites locales, carga, doble toque, misma clave ante incertidumbre, `Retry-After`, rechazos, retiro, A → B → A y cierre de sesión.
- `src/components/media/__tests__/protected-image.test.tsx`: sin medio, sin sesión, carga, 404, reintento, 429, respuesta tardía al cambiar de medio y de cuenta.
- `src/components/collection/__tests__/card-art.test.tsx` y `src/__tests__/avatar.test.tsx`: pantallas.

Todo corre con `fetch`, la sesión y el selector simulados. No se ejecutó en dispositivo ni contra el backend.

## Guion de prueba en dispositivo (José)

Configuración:

- Backend con la rama del PR #117 desplegada o local, con `PRIVACY_S3_BUCKET`, `PRIVACY_S3_PREFIX` y `AWS_REGION` configurados. Verificar antes la versión desplegada.
- Build de desarrollo: `npx expo run:android` o `npx expo run:ios`, con `EXPO_PUBLIC_API_URL` apuntando al backend. Según la documentación de SDK 58, `expo-image-picker` está incluido en Expo Go, así que el flujo de selección y carga se puede probar ahí. Pero las opciones del plugin en `app.json` (`cameraPermission: false`, `microphonePermission: false` y el texto de fotos en iOS) requieren un binario nuevo: en Expo Go no se aplican, por lo que la aceptación de permisos se hace solo en el build de desarrollo. Registrar en el resultado en cuál de los dos se probó.
- Timeout y cancelación cubren también la lectura del cuerpo: si las cabeceras llegan y la imagen o el JSON se detienen, la solicitud se corta a los 15 s; cambiar de medio o de cuenta cancela la descarga en curso.
- Dos cuentas ficticias de jugador, A y B, sin avatar. En la galería del dispositivo: una foto JPEG con ubicación GPS, un PNG con transparencia, una imagen de más de 5 MB y un GIF.

Pasos y resultado esperado:

1. Entrar con A. Perfil muestra las iniciales. Tocar «Foto de perfil» → «Elegir foto». **Esperado:** se abre la galería sin pedir permiso de cámara ni micrófono.
2. Cancelar el selector. **Esperado:** nada cambia.
3. Elegir la foto con GPS, recortar y ver la vista previa. Tocar «Cancelar». **Esperado:** vuelven las iniciales y no hay petición `PUT` en los registros del backend.
4. Elegirla otra vez y tocar «Guardar foto» dos veces rápido. **Esperado:** un solo `PUT /me/avatar` con `Idempotency-Key`; aviso «Guardamos tu foto de perfil.»; Perfil muestra la foto.
5. En el backend, `GET /api/v1/media/{avatarMediaId}` con el token de A: la imagen no tiene EXIF ni GPS (por ejemplo, `exiftool`). Con el token de B: `404`.
6. Elegir la imagen de más de 5 MB. **Esperado:** mensaje de tamaño sin subirla. Elegir el GIF y guardar. **Esperado:** «Usa una imagen PNG, JPEG o WebP.»
7. Activar modo avión, elegir el PNG y guardar. **Esperado:** «No sabemos si se guardó el cambio». Quitar el modo avión y tocar «Reintentar». **Esperado:** mismo `Idempotency-Key` en el backend y la foto nueva con su transparencia.
8. Cerrar sesión y entrar con B. **Esperado:** B ve sus iniciales; en ningún momento aparece la foto de A ni su vista previa.
9. Volver a A y tocar «Quitar foto». **Esperado:** «Quitamos tu foto de perfil.», vuelven las iniciales y `GET /media/{idAnterior}` responde `404`.
10. Colección con A, con una carta obtenida cuyo contenido publicado tenga imagen. **Esperado:** se ve la imagen; una carta bloqueada muestra solo el candado.
11. Con lector de pantalla (TalkBack/VoiceOver): la foto se anuncia como «Foto de perfil de {nombre}», la vista previa como «Vista previa de tu nueva foto» y los botones por su nombre.

Esto queda como aceptación pendiente: no se ha ejecutado.

## Pendiente

- La copia temporal que crea el selector al recortar queda en la caché de la app hasta que el sistema la limpie; la app solo descarta su referencia. Borrarla requiere `expo-file-system`, que no se agregó.
- `422` no distingue en pantalla `IMAGE_INVALID` de `IMAGE_DIMENSIONS_EXCEEDED`: el transporte compartido no expone `errors[]`. Se muestra un mensaje que pide elegir otra imagen.
- Aceptación en dispositivo y contra S3 (guion anterior).

## Revisión

- M25-1 (`f9c197f`): el `Retry-After` de la carga y del retiro del avatar se conserva por operación fuera del resultado visible (`retryAt: {upload, remove}`).
- Regresiones en `avatar-store.test.ts` y `src/__tests__/avatar.test.tsx`; fallan sin la corrección y pasan con ella.
- Verificado con Jest. No verificado: dispositivo, `expo-image-picker` real y backend real. El lint conserva 3 errores `import/no-unresolved` previos por `expo-image-picker`.
