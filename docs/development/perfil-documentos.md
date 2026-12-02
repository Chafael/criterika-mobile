# Perfil: documentos y aceptaciones (P3)

Perfil → «Documentos legales» muestra los Términos y el Aviso de privacidad vigentes, el historial propio de aceptaciones y, cuando el historial no cubre las versiones vigentes, la nueva aceptación con las mismas dos casillas del registro.

Está apilado sobre P2 (`feat/jose-perfil-sesiones-mobile`), que todavía no está en `develop`: reutiliza `sessionBoundRequest`, `isUncertainOutcome` y `errorCode` de `account-security-api.ts`, y sigue el patrón de `own-sessions-store.ts`.

## Contrato consumido

| Operación | Uso |
| --- | --- |
| `GET /api/v1/legal/documents/current` | Público. `terminos` y `avisoPrivacidad` con `id`, `version`, `contenidoMarkdown`, `publicadoEn`, `requiereNuevaAceptacion` y `finalidades`. Se lee con el cliente del registro (`getRegistrationDocuments`). |
| `GET /api/v1/me/acceptances?limit=20&cursor=…` | `items[]` con `aceptadaEn`, `ip` (o `null` tras su depuración), `terminosVersionId`, `avisoVersionId` y `consienteFinalidadesIds`; `nextCursor` opaco. El servidor ordena por `aceptada_en DESC`. |
| `POST /api/v1/me/acceptances` | `Idempotency-Key` obligatoria. Cuerpo `AcceptanceInput`: las dos versiones mostradas, `aceptaTerminos` y `reconoceAvisoPresentado` en `true`, y `consienteFinalidadesIds` = exactamente las finalidades necesarias del aviso. `201`, `409 LEGAL_VERSION_OUTDATED`, `409` de clave, `429`. La fecha y la IP las pone el servidor. |

`GET /legal/documents/{documentVersionId}` está en el OpenAPI, pero **no tiene controlador en `develop` del backend** (`56d3ecc`): solo existe `legal/documents/current`. Por eso el historial no abre el texto de versiones anteriores: dice si cada aceptación corresponde a las «Versiones vigentes» (que sí se pueden leer arriba) o a «Versiones anteriores». Cuando el backend exponga esa ruta, se puede agregar la consulta en `legal-api.ts` sin cambiar el store.

## Archivos

| Archivo | Responsabilidad |
| --- | --- |
| `src/data/legal-api.ts` | `listMyAcceptances`, `createMyAcceptance`, `getCurrentLegalDocuments` (envuelve el cliente del registro y traduce su error al `EconomyError` común) y `acceptanceBody`. |
| `src/data/legal-documents-store.ts` | Documentos, historial paginado, casillas, intención de aceptación con su clave, `429` y descarte entre cuentas. `acceptanceStatus` decide `current` / `pending` / `unknown`. |
| `src/components/profile/legal-documents-screen.tsx` y `legal-documents-messages.ts` | Vista, resultado y textos. |
| `src/app/documentos.tsx` | Ruta; solo compone la vista. |

Archivos compartidos tocados de forma puntual: `registration-api.ts` (lee `publicadoEn` y `requiereNuevaAceptacion` si llegan; `necessaryPurposeIds` pasa aquí desde el componente), `registration-consent.tsx` (exporta `DocumentViewer` y `documentTitles`, y reexporta `necessaryPurposeIds`), `_layout.tsx` (ruta) y `profile-overview.tsx` (entrada).

## Comportamiento

- Documentos e historial se leen del servidor cada vez que se abre la pantalla. El texto no está en el bundle.
- `acceptanceStatus` solo decide cuando ambas lecturas terminaron. Si alguna aceptación del historial tiene los dos IDs vigentes, muestra «Aceptaste las versiones vigentes.»; si no, ofrece la aceptación. Si alguna versión publicada tiene `requiereNuevaAceptacion`, el texto explica que bloquea partidas nuevas y compras.
- Las casillas son las dos del registro («Acepto los Términos…» y «Reconozco que se presentó el Aviso…»). No hay una casilla por finalidad ni se envían finalidades opcionales.
- El cuerpo nombra exactamente los IDs de los documentos en pantalla. Si al volver a consultar cambian, se desmarcan las casillas y se descarta la clave pendiente.
- `409 LEGAL_VERSION_OUTDATED`: se desmarcan las casillas, se vuelven a leer los documentos y aparece «Se publicó una versión nueva». No se acepta nada hasta marcar de nuevo, con una clave nueva.
- Resultado incierto (red, `5xx`, `REQUEST_IN_PROGRESS`): «Reintentar» reenvía la misma clave y el mismo cuerpo. Rechazos definitivos descartan la clave.
- Tras aceptar, el historial se vuelve a leer del servidor en lugar de agregar la fila localmente.
- `429`: el botón queda deshabilitado hasta que pasa `Retry-After`; el temporizador se limpia al desmontar.
- Doble toque: una sola solicitud. Cambio de cuenta (A → B → A incluido): se borran documentos, historial, casillas y clave, y se descartan respuestas tardías.
- La IP se muestra tal como la devuelve el servidor; si vino `null`, se indica que se depuró conforme a la retención. El móvil nunca la pide ni la envía.

## Pruebas automatizadas

- `src/data/__tests__/legal-api.test.ts`: URL, cabeceras, cursor codificado, validación del contrato, cuerpo sin fecha ni IP, `Idempotency-Replayed`, `LEGAL_VERSION_OUTDATED`, cliente público sin `Authorization`, traducción de errores con `Retry-After` y finalidades necesarias.
- `src/data/__tests__/legal-documents-store.test.ts`: modo sin servidor, estado vigente/pendiente/desconocido, error y reintento por sección, `429`, paginación e `INVALID_CURSOR`, dos casillas obligatorias, cuerpo exacto, doble toque, resultado incierto con la misma clave, versión desactualizada, cambio de versiones al reconsultar y A → B → A con respuestas tardías.
- `src/__tests__/documentos.test.tsx`: entrada desde Perfil, lectura del texto del servidor, historial con IP o depuración, cargar más, error y vacío, aceptación completa y versión publicada durante el flujo.

Todo usa `fetch` o clientes simulados; no se ejecutó contra el servidor.

## Guion de prueba en dispositivo (para José)

Configuración: build de desarrollo o Expo Go con `EXPO_PUBLIC_API_URL=https://criterika.duckdns.org`, backend desplegado con `GET/POST /me/acceptances` y `GET /legal/documents/current`. Cuenta ficticia, por ejemplo `qa.documentos+1@<dominio de pruebas>`, registrada desde la app. Sin claves en el guion.

1. Inicia sesión y abre Perfil → «Documentos legales». Esperado: «Términos y condiciones» y «Aviso de privacidad» con su versión y fecha de publicación; «Aceptaste las versiones vigentes.»; en el historial, una fila «Versiones vigentes» con la fecha del registro y «IP registrada: …».
2. Toca «Términos y condiciones». Esperado: el texto publicado en el servidor, con «Versión …». Cierra con el botón de volver.
3. Con modo avión, abre la pantalla. Esperado: errores con «Reintentar» en documentos e historial. Quita el modo avión y reintenta. Esperado: se cargan.
4. Solo en un backend **no compartido** (local o de pruebas): publica con el flujo administrativo existente una versión nueva de los Términos con `requiereNuevaAceptacion = true`. No lo hagas en la API compartida ni cambies documentos publicados para la prueba. Vuelve a abrir la pantalla. Esperado: «Hay versiones nuevas por aceptar», las dos casillas y el botón deshabilitado hasta marcar ambas.
5. Marca las dos casillas y toca «Aceptar versiones vigentes». Esperado: «Aceptación registrada»; tras «Entendido», «Aceptaste las versiones vigentes.» y una fila nueva arriba del historial. En la base de datos de ese backend, la aceptación tiene la IP de la conexión y la hora del servidor.
6. Repite el paso 4, marca las casillas y, **antes** de tocar «Aceptar», publica otra versión. Toca «Aceptar». Esperado: «Se publicó una versión nueva»; tras «Revisar», aparece la versión más reciente con las casillas desmarcadas y no se registró ninguna aceptación de la versión intermedia.
7. Cierra sesión, entra con otra cuenta ficticia y abre la pantalla. Esperado: solo el historial de esa cuenta.

Resultado: pendiente de ejecutar por José. No se afirma que se haya corrido.

## Límites de lo verificado

- Typecheck, lint y Jest completos en local; sin backend real ni dispositivo.
- No se consulta el texto exacto de versiones anteriores porque el backend no expone `GET /legal/documents/{documentVersionId}`.
- La aceptación concurrente con una nueva publicación la resuelve el backend con `409 LEGAL_VERSION_OUTDATED`; el móvil solo se prueba con esa respuesta simulada y en el paso 6 del guion.

## Revisión

- M23-1 y M23-2 (`c2a748f`): la aceptación legal se aísla por sesión y conserva el `Retry-After` por operación fuera del resultado visible.
- Regresiones en `legal-documents-store.test.ts`; fallan sin la corrección y pasan con ella.
- Verificado con Jest. No verificado: dispositivo y backend real.
