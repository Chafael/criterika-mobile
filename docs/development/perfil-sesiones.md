# Perfil: sesiones propias (P2)

Lista las sesiones de la cuenta y permite cerrar una a la vez desde Perfil → «Sesiones activas». Depende de P1 (`feat/jose-perfil-seguridad-mobile`, PR #21): reutiliza su confirmación de identidad, `sessionBoundRequest` y el cierre local tras un cambio de contraseña.

## Contrato consumido

| Operación | Uso |
| --- | --- |
| `GET /api/v1/me/sessions?limit=20&cursor=…` | `items[]` con `id`, `rol`, `creadaEn`, `expiraEn`, `esActual`, y `nextCursor` opaco. `no-store`. |
| `DELETE /api/v1/me/sessions/{sessionId}` | `Idempotency-Key` obligatoria, sin cuerpo. `204` (con `Idempotency-Replayed`), `403 REAUTHENTICATION_REQUIRED` si no hubo confirmación de identidad en esta sesión en los últimos 5 min, `404` si no es una sesión activa propia, `409` por clave reutilizada, vencida o en curso, `429` con `Retry-After`. |

El contrato no entrega dispositivo, ubicación ni IP, así que la pantalla no los muestra ni los deduce. «Este dispositivo» sale solo de `esActual`, que decide el servidor.

No hay operación para cerrar todas las sesiones y no se agregó: cada revocación es por ID.

## Archivos

| Archivo | Responsabilidad |
| --- | --- |
| `src/data/account-security-api.ts` | `listMySessions` y `revokeMySession`: validan la respuesta contra el contrato. |
| `src/data/own-sessions-store.ts` | Lista paginada (mismo patrón que `dictionary-store.ts`), `429`, descarte de respuestas tardías entre cuentas y la intención de revocación con su clave. |
| `src/components/profile/own-sessions-screen.tsx` y `own-sessions-messages.ts` | Vista, confirmación y textos. |
| `src/app/sesiones.tsx` | Ruta; solo compone la vista. |

Archivos compartidos que se tocaron: `economy-api.ts` (`ApiRequest.method` acepta `DELETE`), `session.ts` (`leaveAfterPasswordChange` pasa a llamarse `leaveEndedSession` y suma el aviso `session-revoked`), `password-change-messages.ts` (texto de ese aviso), `_layout.tsx` (ruta) y `profile-overview.tsx` (entrada).

## Comportamiento

- La lista se vuelve a leer cada vez que se abre la pantalla, porque las sesiones cambian en otros dispositivos. «Cargar más» usa el `nextCursor` de la misma consulta; un `INVALID_CURSOR` reinicia desde la primera página.
- Un `401` renueva el token una vez y repite con la misma sesión. Si cambia la cuenta o la sesión (A → B → A incluido), se borran la lista, la revocación pendiente y su clave, y cualquier respuesta tardía se descarta.
- Un `429` deshabilita el reintento hasta que pase el `Retry-After`. El temporizador que reactiva el botón se limpia al desmontar.
- Revocar pide confirmación. Si el servidor responde `REAUTHENTICATION_REQUIRED`, aparece la confirmación de identidad de P1 y se repite **la misma** solicitud con la misma clave. Cancelarla no revoca nada.
- Resultado incierto (red, `5xx`, `REQUEST_IN_PROGRESS`): se dice que no se pudo confirmar y «Reintentar» reenvía la misma clave, así que el servidor devuelve el `204` guardado y no hay un segundo efecto. Una sesión nueva como objetivo usa una clave nueva. `404`, `409` de clave y rechazos definitivos descartan la clave.
- Tras revocar otra sesión, se quita de la lista y se vuelve a consultar al servidor para confirmar que ya no aparece.
- Revocar la sesión actual: el servidor no guarda la respuesta (la sesión ya no autentica). Tras el `204`, o si un reintento de esa intención recibe `401`, se usa `leaveEndedSession`: se borran las credenciales locales sin llamar a logout y la pantalla de inicio de sesión muestra «Sesión cerrada» una vez.
- Doble toque: una sola solicitud.

## Pruebas automatizadas

- `src/data/__tests__/own-sessions-api.test.ts`: URL, cabeceras, cursor codificado, validación de la respuesta, `Retry-After`, `Idempotency-Replayed`.
- `src/data/__tests__/own-sessions-store.test.ts`: paginación, reintento con el mismo cursor, `429`, renovación ante `401`, A → B → A, revocación, cancelación, doble toque, resultado incierto con la misma clave, confirmación de identidad, `404`, `409`, sesión actual y respuesta tardía tras cambiar de cuenta.
- `src/__tests__/sesiones.test.tsx`: entrada desde Perfil, campos mostrados, vacío y error, cargar más, confirmación, resultado incierto y cierre de la sesión actual.

Todo usa `fetch` o clientes simulados; no se ejecutó contra el servidor.

## Guion de prueba en dispositivo (para José)

Configuración: build de desarrollo o Expo Go con `EXPO_PUBLIC_API_URL=https://criterika.duckdns.org` y el registro real habilitado, con el backend desplegado que incluya `GET/DELETE /me/sessions`. Dos dispositivos (A y B) y una cuenta ficticia de prueba, por ejemplo `qa.sesiones+1@<dominio de pruebas>`. No uses claves reales en el guion.

1. Inicia sesión con la misma cuenta en A y en B.
2. En A: Perfil → «Sesiones activas». Esperado: al menos dos filas; una dice «Este dispositivo»; cada una muestra solo «Iniciada el …» y «Vence el …». Sin IP, ubicación ni modelo.
3. En A, toca «Cerrar» en la fila que **no** es «Este dispositivo» → «Cerrar sesión». Si no confirmaste tu identidad en esta sesión en los últimos 5 min, aparece «Confirma que eres tú»: escribe la contraseña. Esperado: «Sesión cerrada» y la fila desaparece al recargar.
4. En B, abre Perfil y toca «Actualizar perfil». Esperado: B vuelve a la pantalla de inicio de sesión (la sesión revocada perdió acceso; su refresh también falla).
5. En A, vuelve a abrir «Sesiones activas». Esperado: ya no aparece la sesión de B.
6. Modo avión en A justo después de tocar «Cerrar sesión» sobre otra sesión (inicia una en B de nuevo). Esperado: «No pudimos confirmar el cierre». Quita el modo avión y toca «Reintentar». Esperado: «Sesión cerrada», sin errores de clave.
7. En A, cierra la fila «Este dispositivo». Esperado: aviso de que saldrás de la app, vuelta a inicio de sesión con el banner «Sesión cerrada», y al reabrir la app no se restaura la sesión.
8. Cierra sesión en A, entra con otra cuenta ficticia y abre «Sesiones activas». Esperado: solo las sesiones de esa cuenta.

Resultado: pendiente de ejecutar por José. No se afirma que se haya corrido.

## Límites de lo verificado

- Typecheck, lint y Jest completos en local; sin backend real ni dispositivo.
- La pérdida de acceso real de la sesión revocada la garantiza el backend (`revokeOwned` + guardas) y se comprueba en el paso 4 del guion; en el móvil solo se verifica que la lista vuelva a leerse del servidor.

## Revisión

- M22-1 y M22-2 (`a5aaf78`): la revocación de una sesión propia se aísla por sesión y conserva el `Retry-After` fuera del resultado visible, de modo que la cuenta regresiva sobrevive a una nueva sesión o a otro mensaje.
- `1bdfa03` adapta las regresiones del cierre tardío al nombre `leaveEndedSession`.
- Regresiones en `own-sessions-store.test.ts`; fallan sin la corrección y pasan con ella.
- Verificado con Jest. No verificado: dispositivo y backend real.
