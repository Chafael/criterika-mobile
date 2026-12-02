# Privacidad sin sesión: canal externo

Permite enviar y consultar solicitudes de privacidad con un correo verificado, sin sesión de jugador. Rutas públicas, declaradas fuera de los grupos protegidos de `src/app/_layout.tsx`:

- `/privacidad-externa`: correo, código de seis dígitos y lista de solicitudes del correo.
- `/privacidad-externa-nueva`: formulario (mismas reglas que `validateDraft`, más `nombreSolicitante`).
- `/privacidad-externa-solicitud?id=…`: estado mínimo de una solicitud.

Entrada: enlace al pie de la pantalla de inicio de sesión.

## Credenciales

El token del canal (`intakeToken`) vive solo en memoria en `src/data/privacy-intake-store.ts`, con su vencimiento. Nunca se persiste ni se registra. Todas las llamadas del canal envían únicamente ese token; el Bearer del jugador no se usa ni se mezcla. Al salir de la pantalla del canal (`leavePrivacyIntake`) se borra el token y se descartan las respuestas que aún estén en camino. Si el servidor rechaza el token (401) o este vence, el canal vuelve al paso del correo con un aviso.

## Transporte y reintentos

`authRequest` (cliente público) acepta `{ key, data, token }`. Cada escritura usa `Idempotency-Key`; tras un resultado incierto se reenvía la misma clave y un código equivocado genera una nueva. Se respeta `Retry-After` en 429. Un desafío cerrado (404) pide empezar de nuevo.

## Backend

`POST /privacy/intake-challenges`, `POST /privacy/intake-challenges/{id}/resend`, verificación del código, `POST/GET /privacy/requests` y `GET /privacy/requests/{id}` con el token del canal.

## Pruebas

`src/data/__tests__/privacy-intake-store.test.ts` y `src/__tests__/privacidad-externa.test.tsx`. Pendiente fuera de este bloque: prueba manual en dispositivo con correo real.
