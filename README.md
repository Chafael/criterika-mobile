# Welcome to your Expo app 👋

This is an [Expo](https://expo.dev) project created with [`create-expo-app`](https://www.npmjs.com/package/create-expo-app).

## Get started

1. Install dependencies

   ```bash
   npm install
   ```

2. Start the app

   ```bash
   npx expo start
   ```

In the output, you'll find options to open the app in a

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **src/app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

## Probar el nivel y el registro

- Deja `EXPO_PUBLIC_API_URL` vacía para usar las cuentas de prueba de `src/mocks/session.ts`. En **Niveles**, abre **Discriminación algorítmica** e inicia el nivel. El recorrido incluye memorama, sopa de letras, preguntas, crucigrama y relacionar.
- Al fallar una ejecución, la actividad vuelve al final de la cola con sus errores reiniciados. Tres fallos en la misma actividad o una salida confirmada consumen la vida reservada. Al aprobar, se libera esa vida y se actualiza el camino.
- Aprueba los dos niveles pendientes y abre el cierre de **Sesgo Algorítmico e IA** para ver la recompensa de unidad y su carta. Puedes repetir los niveles aprobados como práctica y comprar vidas de demostración cuando se agoten. Los tableros se reutilizan en esta unidad de prueba. Los saldos, cartas y aprobaciones de demostración se conservan en memoria mientras la aplicación está abierta.
- Para conectar el registro, copia `.env.example` a `.env.local`, asigna a `EXPO_PUBLIC_API_URL` el origen de la API y reinicia Expo. El origen debe ser accesible desde el equipo o celular donde corra la app. La API debe exponer `GET /api/v1/legal/documents/current` y las rutas de inicio, reenvío y verificación bajo `/api/v1/auth/registrations`.
- Con la API configurada, el acceso de jugador usa correo y contraseña y no solicita el código de registro. El token de renovación se conserva en el almacenamiento seguro de iOS y Android para restaurar la sesión. En web la sesión se conserva en memoria durante la ejecución de la página.
- La renovación usa una intención persistida antes de enviar el token y recupera la respuesta con la misma clave si se pierde la comunicación. Si se agotó la ventana segura de recuperación, se solicita iniciar sesión de nuevo. Cerrar sesión desde Perfil renueva primero el acceso y solicita la revocación al servidor.
- La recuperación solicita el correo a la API y muestra una respuesta genérica. En Nueva contraseña se captura el correo, el código numérico de 6 dígitos recibido por correo y la nueva contraseña. El restablecimiento conserva la clave de intención ante errores de red y se puede pedir un código nuevo cada 60 segundos. Al dejar vacía la URL se mantienen las cuentas y la recuperación de demostración. El envío real requiere configurar y verificar el entorno de correo.
- La conexión del juego requiere que el backend exponga el camino, la vista previa, el inicio y la consulta de intentos, la ejecución actual, las respuestas, el heartbeat, el abandono y la economía. Estas operaciones están descritas en el contrato OpenAPI. El frontend mantiene el flujo de demostración mientras se publican las rutas. [Contrato de juego](https://github.com/jacalvoag/criterika-backend/blob/develop/docs/openapi/criterika_openapi_v1.yaml)
- El camino, los niveles y la colección están identificados como demostración. Las compras de vidas son de prueba en el modo de demostración y están deshabilitadas para cuentas reales mientras se conecta la compra al servidor.

## Probar economía, progreso y movimientos con el backend local

El perfil, los contadores del encabezado (camino y tienda) y **Movimientos de gemas** leen `GET /api/v1/me/economy`, `/me/progress` y `/me/gem-movements` con el access token de la sesión real del jugador.

1. Levanta el backend en `http://localhost:3000` con su base y la configuración del registro, incluido un `SMTP_URL` real con TLS para recibir el código (consulta `docs/development/economia-jugador.md` y `docs/development/operacion-registro.md` en el backend). Ejecuta `npm run registration:mail -- 20` en el backend para enviar los códigos pendientes.
2. Crea `.env.local` con:

   ```bash
   EXPO_PUBLIC_API_URL=http://localhost:3000
   ```

   La app solo acepta HTTP en desarrollo y en `localhost`; cualquier otro origen exige HTTPS.

3. Abre la app de una de estas dos formas:
   - **Celular por USB (Android):** conecta el equipo con depuración USB, ejecuta `adb reverse tcp:3000 tcp:3000` y luego `npx expo start`. Así `localhost:3000` del celular llega al backend del equipo.
   - **Expo web:** `npx expo start --web`. El navegador manda `Authorization`, así que el backend debe permitir CORS para el origen de Expo (por ejemplo `http://localhost:8081`). El backend todavía no lo habilita; sin eso, el navegador bloquea las consultas y la app muestra el error con reintento.

4. Crea una cuenta en la app, escribe el código que llega al correo y entra.
5. Revisa **Perfil**: XP, gemas, racha, vidas con reserva y próxima regeneración, niveles, unidades y colección. Toca **Movimientos de gemas** para ver la lista y cargar más páginas.

Sin `EXPO_PUBLIC_API_URL` la app sigue en modo demostración. El encabezado muestra **Demo** y el perfil y los movimientos lo avisan. Con sesión real, un error de red o del servidor se muestra con **Reintentar** y nunca se sustituye por datos de demostración.

## Probar la tienda de vidas con el backend local

La tienda usa `GET /api/v1/shop/life-packages`, `POST /api/v1/me/life-purchases` y `GET /api/v1/me/life-purchases/{purchaseId}`. Esas rutas ya están en `develop` del backend (PR #81).

1. En el backend, usa `develop` actualizado. Prepara una base PostgreSQL local y desechable y su `.env.test.local`, como explica `docs/development/economia-jugador.md` en la sección **Tienda de vidas**. La cuenta de prueba necesita correo confirmado, documentos legales aceptados y gemas suficientes. Arranca con `npm run start:dev` cargando ese entorno.
2. En la app, usa `.env.local` con `EXPO_PUBLIC_API_URL=http://localhost:3000`. Con un celular Android por USB, ejecuta `adb reverse tcp:3000 tcp:3000` y luego `npx expo start --android`.
3. Abre una sesión real:
   - con el registro (sección anterior);
   - o, solo en desarrollo, obtén un access token fuera de la app con `POST /api/v1/auth/sessions` y pégalo en el campo **Solo desarrollo** de Inicio de sesión. El token vive solo en memoria; **Cerrar sesión de desarrollo** está en Perfil. Esa utilidad no existe en builds de producción.
4. En **Tienda**, revisa:
   - los paquetes, con su disponibilidad y el motivo de bloqueo que manda el servidor;
   - la confirmación de la compra;
   - el saldo y las vidas que devuelve el recibo.

   Para ver los errores, prepara el estado en la base: saldo bajo (`INSUFFICIENT_GEMS`), vidas cerca del máximo (`LIFE_CAP_EXCEEDED`), una sanción (`ACCOUNT_RESTRICTED`) o una aceptación pendiente (`ACCEPTANCE_REQUIRED`).

5. Para el resultado incierto, detén el backend justo después de confirmar y vuelve a levantarlo. La tienda muestra **Confirmando tu compra** y reintenta con la misma `Idempotency-Key`. El servidor responde el recibo original (`Idempotency-Replayed: true`) sin cobrar otra vez.

Si el servidor responde con `Retry-After` (429, o `REQUEST_IN_PROGRESS` y 503 cuando se acaban los reintentos automáticos), la tienda no reenvía la compra antes de ese plazo. El botón queda deshabilitado y muestra los segundos que faltan.

La intención de compra (clave, paquete, cuenta y hora del próximo intento, sin tokens) vive solo en memoria. `expo-secure-store` guarda únicamente el token de renovación de la sesión en iOS y Android; la intención no se escribe ahí ni en ningún otro almacenamiento. Si cierras la app antes de resolver una compra incierta, la clave se pierde. Al volver a entrar, el saldo y los movimientos de gemas muestran si la compra se registró. Al cerrar sesión o cambiar de cuenta, la intención también se descarta.

## Get a fresh project

When you're ready, run:

```bash
npm run reset-project
```

This command will move the starter code to the **example** directory and create a blank **src/app** directory where you can start developing.

### Other setup steps

- To set up ESLint for linting, run `npx expo lint`, or follow our guide on ["Using ESLint and Prettier"](https://docs.expo.dev/guides/using-eslint/)
- If you'd like to set up unit testing, follow our guide on ["Unit Testing with Jest"](https://docs.expo.dev/develop/unit-testing/)
- Learn more about the TypeScript setup in this template in our guide on ["Using TypeScript"](https://docs.expo.dev/guides/typescript/)

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.
