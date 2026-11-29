# Recuperación de contraseña del jugador

## Flujo integrado

Con `EXPO_PUBLIC_API_URL` configurada, las pantallas usan la API real:

| Acción | Operación | Resultado esperado |
| --- | --- | --- |
| Enviar instrucciones | `POST /api/v1/auth/password-reset-requests` con `{correo}` | 202, acuse genérico |
| Guardar nueva contraseña | `POST /api/v1/auth/password-resets` con `{token, nuevaContrasena}` | 204, volver al inicio de sesión |

Ambas envían `Idempotency-Key`. Ante pérdida de red, error 5xx o `REQUEST_IN_PROGRESS`, el formulario conserva la clave mientras no cambien los datos de la operación. Al reintentar recupera el resultado original si el servidor ya confirmó el cambio. Las claves se mantienen en memoria durante esa pantalla, no tras cerrar la aplicación.

Un 429 muestra una espera y respeta los segundos de `Retry-After`. Cambiar los campos o enviar desde el teclado no permite saltarse esa espera. Cuando termina, se habilita el botón; no se envía nada automáticamente. El servidor sigue siendo la autoridad de los límites. Sin encabezado válido no se inventa una duración local.

El correo puede contener el código opaco o un enlace con `#token=...`; el formulario permite pegar cualquiera de los dos. El código no se envía en la URL de la API ni como parámetro de navegación. `CODE_INVALID` informa de un código inválido o vencido sin distinguir otros detalles. **Solicitar otro código** limpia los campos sensibles y vuelve al formulario de solicitud.

La solicitud conserva el mismo acuse para cuentas existentes e inexistentes. Un 202 no confirma que exista la cuenta ni que SMTP haya entregado el correo. El backend emite el código únicamente para cuentas habilitadas con correo confirmado.

## Preparación de la prueba desde el celular

1. Usar un entorno propio de pruebas con una cuenta de jugador habilitada y correo confirmado. No usar la cuenta administrativa para probar el acceso del jugador.
2. En el backend, comprobar conexión a PostgreSQL, claves de recuperación y el envío de seguridad con Brevo. El worker de correo debe estar ejecutándose; aceptar la solicitud HTTP no envía el mensaje dentro de la transacción.
3. Configurar el origen HTTPS accesible de la API en `.env.local`, mediante `EXPO_PUBLIC_API_URL`, y reiniciar Expo. El archivo solo necesita el origen público; nunca claves SMTP, claves JWT ni contraseñas de RDS. `.env.example` documenta la variable.
4. Usar Android/iOS con conectividad al origen elegido. `localhost` en el celular identifica al propio celular. HTTP remoto por IP de red local no está permitido por la configuración de la app. En web también se necesita que la API permita el origen mediante CORS.
5. Si se está probando registro además de recuperación, sus documentos legales deben estar publicados y vigentes. La recuperación por sí misma utiliza una cuenta ya existente y confirmada.

## Comprobación manual completa

1. Desde **Inicio de sesión**, abrir **Recuperar contraseña**, introducir el correo propio y pulsar **Enviar enlace**. Verificar que aparece el acuse genérico y que la pantalla no declara que existe la cuenta.
2. Revisar bandeja y spam. No copiar código o enlace a logs, capturas de evidencia o comentarios de GitHub.
3. Pulsar **Ya tengo un código o enlace**. Pegar el contenido del correo, escribir y confirmar una contraseña que cumpla los requisitos, y guardar.
4. Verificar el regreso al inicio de sesión. La contraseña anterior debe dejar de funcionar y la nueva debe permitir el acceso. El backend revoca las sesiones anteriores al completar el restablecimiento.
5. Volver a probar el mismo código con otra intención: debe rechazarse por uso previo. No confundir esto con un replay de la misma intención de recuperación, que devuelve el resultado original.
6. Solicitar otro código después del intervalo de emisión permitido por el servidor. Dejar transcurrir sus diez minutos de vigencia: guardar debe mostrar **El código no es válido o venció**. La opción **Solicitar otro código** debe volver a la solicitud con los campos anteriores vacíos.
7. En un entorno de pruebas, verificar un rechazo por límite: el botón muestra los segundos de espera, el teclado no envía otra solicitud y no se realiza un reenvío automático al llegar a cero.
8. Simular pérdida de respuesta después de una operación en un entorno controlado y reintentar sin cambiar los datos: debe recuperarse la misma intención, sin duplicar el efecto. Las pruebas automatizadas cubren el transporte simulado; esta comprobación real exige controlar el entorno.

El backend limita las solicitudes también por cuenta. Si una solicitud es aceptada con 202 pero no llega otro mensaje inmediatamente, no asumas que se emitió otro enlace; respeta el intervalo de emisión del servidor.

## Verificación automatizada

```bash
npm ci
npm run typecheck
npm run lint
npm test -- --runInBand
```

Las suites `recuperacion-real.test.tsx` y `recuperacion-reintentos.test.tsx` montan las pantallas y usan el cliente HTTP de la app con `fetch` simulado. Cubren rutas y cuerpos, intención conservada, 5xx, 429, solicitud en proceso, cuenta genérica, código inválido, enlace malformado y retorno para solicitar otro código. Las suites de demostración siguen cubriendo el modo sin API.

Estas pruebas no acreditan una entrega de Brevo, una conexión a RDS ni una ejecución en un dispositivo físico. La apertura automática de enlaces no se implementa en este bloque; se usa la entrada explícita del código o enlace del correo.
