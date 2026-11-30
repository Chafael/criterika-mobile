# Acceso, registro y recuperación con código

Guía de verificación del cambio de acceso en la app. El contrato del servidor está en `docs/architecture/recuperacion-contrasena.md` del repositorio `criterika-backend`.

## Alcance

- Se retiraron las herramientas visibles de sesión de desarrollo (`src/dev/*` y la bandera `development`).
- Política única de contraseña: 12 a 128 puntos de código, al menos una mayúscula, un número y un carácter especial; los espacios no cuentan y no se recortan ni normalizan; se rechaza NUL. El inicio de sesión no cambia. Definida en `src/data/access-rules.ts`.
- Registro con dos casillas sin marcar (términos y aviso de privacidad). Las finalidades se derivan de los documentos aceptados.
- Pantalla de nueva contraseña: el error de coincidencia se limpia al corregir el campo y la pantalla permanece montada.
- Recuperación con código de 6 dígitos: correo, código y nueva contraseña. Sin analizador de enlaces ni token.

## Comportamiento del código

| Aspecto | Comportamiento |
| --- | --- |
| Entrada | Teclado numérico, `oneTimeCode`, `one-time-code`, sin `maxLength`. |
| Pegado | Se quitan solo los espacios; los ceros iniciales se conservan. |
| Validación | Exactamente 6 dígitos ASCII. Con 5, 7, letras u otros dígitos Unicode no se envía nada y no se trunca. |
| Correo | Se recuerda desde la solicitud y es editable. |
| Reenvío | Pedir un código nuevo envía solo el correo, limpia el código, muestra aviso genérico y espera 60 s. |
| Red | La clave de idempotencia se conserva en el reintento; la intención incierta se resuelve explícitamente. |

## Límites del servidor (429 y Retry-After)

La solicitud inicial del código, «Pedir un código nuevo» y «Guardar contraseña» comparten el mismo tratamiento (`src/components/auth/retry-wait.ts`, sobre `useRetryCountdown`):

- Un error con `Retry-After` fija un plazo local. Mientras dure, el botón queda deshabilitado con la espera en la etiqueta y el manejador rechaza el toque y el envío con Enter, aunque la pantalla aún no se haya redibujado.
- Un `429 RATE_LIMITED` sin `Retry-After` espera 60 s.
- Se muestra «Demasiados intentos» con la espera, no un error de conexión.
- Editar el correo u otros campos no borra el plazo vigente.
- La clasificación de errores no cambia: un `429` es definitivo; un error incierto (red o 5xx) conserva clave y cuerpo, y el reintento los reenvía iguales tras el plazo.
- El temporizador se detiene al desmontar la pantalla.

## Comandos de verificación

```
npx tsc --noEmit
npx expo lint
npx jest
```

Resultado en esta rama: tsc sin errores, lint sin avisos, jest 48 suites pasadas y 1 omitida (526 pruebas pasadas, 1 omitida).

Pruebas relevantes: `access-rules.test.ts`, `crear-cuenta.test.tsx`, `registro-casillas.test.tsx`, `nueva-contrasena.test.tsx`, `nueva-contrasena-confirmacion.test.tsx`, `nueva-contrasena-codigo.test.tsx`, `recuperar-contrasena.test.tsx`, `recuperacion-real.test.tsx`, `recuperacion-limites.test.tsx`, `session.test.ts`.

## No ejecutado

- Pruebas en dispositivo físico o emulador.
- Envío real de correo (SMTP/Brevo), RDS, S3 y varias instancias.
- Autocompletado de código desde SMS o correo del sistema.
- La falla de pantalla bloqueada tras la discrepancia de contraseñas no se reprodujo en pruebas; se corrigió el aviso que quedaba obsoleto al igualar los campos. Falta confirmarlo en dispositivo.

## Lista de aceptación en dispositivo (José)

1. Perfil e inicio de sesión no muestran herramientas de desarrollo.
2. Crear cuenta: las dos casillas inician sin marcar y el botón no avanza sin ambas.
3. Contraseña de 11 caracteres rechazada; de 12 con mayúscula, número y especial aceptada.
4. Nueva contraseña: escribir confirmación distinta, corregirla, el error desaparece y se puede guardar.
5. Recuperar: llega el correo con el código legible, el correo aparece prellenado, el código con ceros iniciales funciona, el reenvío queda bloqueado 60 s y el código anterior deja de servir.
6. Un código usado, vencido o con 5 fallos se informa sin revelar si la cuenta existe.

## Orden de despliegue

1. Backend (rama de recuperación con código) y su configuración de clave HMAC fuera de la base de datos.
2. Aplicación móvil.

El despliegue es coordinado. Un cliente anterior recibe 422 al restablecer con el cuerpo antiguo y los enlaces emitidos antes del despliegue vencen en 10 minutos. No hay migración.
