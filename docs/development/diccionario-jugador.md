# Diccionario del jugador en el móvil

La pestaña **Diccionario** muestra los términos que la cuenta ya desbloqueó. Lee las dos rutas del backend con el access token de la sesión real, permite buscar por nombre y filtrar por categoría exacta, y pagina con **Cargar más**. Sin API configurada muestra un aviso de demostración y ningún término.

> **Prueba real pendiente.** Hasta ahora solo se verificó con pruebas automatizadas que simulan `fetch`. Falta la prueba contra un backend local con PostgreSQL desechable que se describe abajo. Ninguna prueba se hizo contra AWS.

## Contrato consumido

| Ruta | Uso en el móvil |
| --- | --- |
| `GET /api/v1/dictionary/terms` | Lista con `q`, `categoria`, `limit=20` y `cursor`. Respuesta `{ items, nextCursor }`. |
| `GET /api/v1/dictionary/terms/{termId}` | Detalle al tocar un término. Se pide de nuevo al servidor, no se copia de la lista. |

- Fuentes: `docs/openapi/criterika_openapi_v1.yaml` (`listUnlockedTerms`, `getUnlockedTerm`, schemas `Term` y `Terms`) y `docs/architecture/diccionario-jugador-http.md` del backend, en `develop` `8b54eb1`.
- Encabezados: `Authorization: Bearer <access token>`, `Accept` y `Cache-Control: no-store`. No se envía cuerpo, `Idempotency-Key`, cuenta, jugador ni sesión.
- `q` y `categoria`: de 1 a 120 puntos de código y sin NUL. Si un filtro no cumple, el móvil no hace la solicitud y lo avisa en el formulario. Se recortan los espacios de los extremos. Un filtro vacío se omite. La categoría no se pasa a minúsculas ni se le quitan acentos.
- El cursor es opaco: se reenvía tal como llegó, con un máximo de 512 caracteres, y nunca se decodifica.
- Validación de respuestas: `id` UUID, textos no vacíos dentro de sus longitudes, `fuenteUrl` cadena o `null`, como máximo 100 términos y `nextCursor` cadena o `null`. Una respuesta malformada se muestra como error, nunca como lista vacía.

## Arquitectura

| Archivo | Responsabilidad |
| --- | --- |
| `src/data/dictionary-api.ts` | Tipos, HTTP con tiempo límite de 15 s, validación, mensajes y `safeSourceUrl`. |
| `src/data/dictionary-store.ts` | Filtros escritos y aplicados, petición en vuelo, cursor, detalle, `Retry-After`, renovación ante 401 y aislamiento por cuenta. |
| `src/components/dictionary/*` | Fila, filtros, lista con sus estados, detalle con la fuente y colores de Figma. |
| `src/app/(tabs)/diccionario.tsx` | Solo compone la vista: lista o detalle, aviso de demostración y botón Atrás de Android. |

Se reutilizan `resolveApiRoot` (con la regla HTTPS vigente), la sesión de `session.ts` y los estados `LoadingState`, `ErrorState`, `EmptyState` y `DemoNotice`. No se tocaron `economy-api.ts`, `economy-store.ts` ni las utilidades de la tienda (PR #12).

## Estados y reglas

| Situación | Comportamiento |
| --- | --- |
| Carga inicial | Indicador anunciable "Cargando términos". |
| Catálogo vacío | "Aún no has desbloqueado términos…". No se rellena con términos ficticios. |
| Búsqueda sin coincidencias | Mensaje distinto que menciona el nombre o la categoría exacta. |
| Escribir | No hace solicitudes. La búsqueda se lanza con **Buscar** o con la tecla de búsqueda del teclado. |
| Aplicar o limpiar filtros | Reinicia la página, descarta el cursor y vacía la lista anterior. Si falla, solo se ve el error del filtro nuevo. |
| Error inicial | Mensaje con **Reintentar**. |
| Falla **Cargar más** | Conserva la lista y el cursor. **Reintentar** vuelve a pedir la misma página. |
| `400 INVALID_CURSOR` | No se reintenta solo. Ofrece **Volver a cargar desde el inicio**, que pide la primera página sin cursor. |
| `429` | Muestra los segundos de `Retry-After` (5 s si no llegan), deshabilita el botón y el store rechaza nuevas solicitudes durante esa espera. |
| `401` | Pide una renovación con `restoreSession()`, que ya existe, y repite la consulta una sola vez si la misma cuenta recibe un token nuevo. Si no se recupera, pide iniciar sesión otra vez. La sesión de desarrollo no se renueva. |
| `404` en el detalle | "Este término ya no está disponible para tu cuenta" y botón para volver a la lista. |
| Doble toque | Mientras hay una búsqueda igual en vuelo o una página en carga, no se repite la solicitud. |
| Respuesta tardía | Los contadores de generación (sesión, consulta y detalle) descartan cualquier respuesta que ya no corresponde. |
| Salir de la cuenta o cambiar de jugador | Se limpian filtros, lista, cursor, detalle y errores, incluido el caso A → B → A con solicitudes en vuelo. Renovar el token de la misma cuenta conserva la lista. |
| Volver del detalle | La lista sigue montada, aunque oculta, y conserva la consulta, los resultados, el cursor y la posición de desplazamiento. |
| Fuente | Si es `null` no hay enlace. Solo se abren URLs `http` o `https` válidas y sin credenciales, con `expo-web-browser`. Si no se puede abrir, se muestra un aviso. Se rechazan `javascript:`, `file:`, rutas de la app y cualquier otro esquema. |
| Sin API | Aviso "Modo demostración" sin términos. |

Al combinar páginas se descartan IDs repetidos. El orden y la paginación son siempre los del servidor; nunca se reordenan en el móvil.

## Adaptaciones de Figma

Pantallas `16. Diccionario (Móvil)` (1:2193) y `16b. Término del diccionario (Móvil)` (35:927).

- Figma muestra un ícono temático por término, pero la API no envía ícono. Todas las filas usan el ícono del diccionario y no hay una tabla local de categorías.
- La línea "Ética · Unidad 2" queda solo como categoría, porque el contrato no incluye la unidad.
- Figma no dibuja búsqueda, categoría, **Cargar más**, vacío, error ni fuente. Esas piezas usan los campos, `PrimaryButton` y los estados que ya existían.
- Figma no tiene estas pantallas en tema oscuro. En oscuro se usan los tokens del tema (`palette.ts`).
- Se agregaron desde Figma `chevron-forward.svg`, `arrow-back-line.svg` y `lightbulb.svg`, con el color en `currentColor`.
- Los textos se ajustan en varias líneas en lugar de recortarse, y el contenido tiene un ancho máximo de 640 px en tablet.

## Preparación ficticia para la prueba real

Usa solo una base **local desechable** `criterika_prueba_*`, nunca RDS. La sesión de aplicación y la de operador van separadas, como en las guías de persistencia del backend.

1. Prepara la base con la migración 0001 y los fixtures `database/fixtures/01_flujo_jugable.sql` y `02_registro.sql`. El fixture 01 trae dos términos publicados (`…4001` y `…4002`) y la aprobación ficticia `…8001` del jugador `…0011`.
2. Con el login de operador, bajo contexto de mantenimiento, concede los términos al jugador ficticio con el mismo patrón que `test/player-dictionary-postgres.e2e-spec.ts`:

   ```sql
   BEGIN;
   SELECT criterika.establecer_contexto('MANTENIMIENTO', NULL, gen_random_uuid(),
     'Datos ficticios para probar el diccionario móvil.');
   INSERT INTO criterika.terminos_desbloqueados(jugador_id, termino_id, aprobacion_origen_id)
     SELECT '00000000-0000-4000-8000-000000000011', id, '00000000-0000-4000-8000-000000008001'
     FROM criterika.terminos WHERE estado = 'PUBLICADO';
   COMMIT;
   ```

   Para probar más de una página, inserta antes más términos publicados ficticios (más de 20), como hace esa misma prueba. No agregues una ruta de desbloqueo ni concedas términos en RDS.
3. Antes de tocar el móvil, confirma el backend con `PLAYER_DICTIONARY_HTTP_TEST=1 npx vitest run --config vitest.config.e2e.ts test/player-dictionary-postgres.e2e-spec.ts`.

No verifiqué si la cuenta del fixture 02 tiene una contraseña de prueba conocida. Si no la tiene, usa la segunda opción del paso 2 de la prueba real.

## Pasos de la prueba real (pendiente)

1. Levanta el backend en `http://localhost:3000` contra esa base y crea `.env.local` con `EXPO_PUBLIC_API_URL=http://localhost:3000`. En Android por USB, ejecuta `adb reverse tcp:3000 tcp:3000` (consulta el README).
2. Inicia sesión con una de estas opciones:
   - Con el login real ya integrado, usando una cuenta confirmada.
   - Solo en desarrollo, con la herramienta de sesión de desarrollo existente y un access token obtenido con `POST /api/v1/auth/sessions`. No pegues tokens en archivos, logs ni commits.
3. **Cuenta nueva sin desbloqueos:** debe verse el vacío "Aún no has desbloqueado términos".
4. **Jugador con desbloqueos ficticios:** debe verse la lista. Prueba también:
   - Buscar `4001` y la categoría `Ética`. Probar `ética` en minúsculas debe dar "sin coincidencias", porque la categoría es exacta.
   - Abrir un término, revisar la fuente y regresar.
   - **Cargar más**, si hay más de 20 términos.
5. Cierra sesión y entra con otra cuenta: no debe quedar nada de la anterior.
6. Anota la fecha, el commit del backend y del móvil, los resultados y las capturas con datos ficticios en la PR.

## Límites de lo verificado

- Verificado: `npm run typecheck`, `npm run lint` y `npm test -- --runInBand`, con `fetch`, el detalle, la sesión y el navegador simulados.
- No verificado:
  - La prueba real de arriba.
  - El comportamiento en iOS, Android y web de `openBrowserAsync`.
  - El lector de pantalla y la escala de fuente en dispositivo.
  - CORS en Expo web: el backend aún no lo habilita, como ya indica el README.
- El límite de 60 solicitudes por minuto del backend es por proceso. El móvil solo respeta `Retry-After`; no lleva su propio contador.
- El listado y el detalle comparten una sola espera tras un 429, aunque el servidor cuenta cada operación por separado. Es una decisión conservadora.
