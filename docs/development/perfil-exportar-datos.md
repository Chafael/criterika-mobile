# Perfil: exportar mis datos (P6)

Perfil → «Exportar mis datos» descarga un archivo JSON con los datos de la cuenta. Depende del backend `GET /api/v1/me/privacy/export` (PR #122 de `criterika-backend`).

## Contrato consumido

| Operación                | Uso en el móvil                                                                                                                                                                                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /me/privacy/export` | Autenticada con la sesión del jugador. Respuesta directa `application/json` (`PersonalDataExport` 1.0) con `Content-Disposition: attachment; filename="criterika-datos-AAAA-MM-DD.json"` y `Cache-Control: no-store`. El servidor no conserva copia. |

| Respuesta                       | Pantalla                                                                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `200`                           | Se valida solo `versionFormato: "1.0"` y `generadoEn`; el texto se guarda tal como llegó. «Archivo listo».                                            |
| `403 REAUTHENTICATION_REQUIRED` | Se abre la confirmación de identidad (`withRecentIdentity`) y se repite la misma lectura una vez. Si la persona cierra el diálogo no se prepara nada. |
| `401`                           | La sesión terminó: se pide iniciar sesión de nuevo.                                                                                                   |
| `429`                           | Respeta `Retry-After` (60 s si no llega) y bloquea el botón.                                                                                          |
| Red, timeout (60 s) o `5xx`     | «No disponible»; no queda ningún archivo.                                                                                                             |

## Dónde queda el archivo

- Se escribe en `Paths.cache/criterika-exportacion/` (privado de la app) con `expo-file-system` (API `File`/`Directory` de SDK 58).
- «Guardar o compartir» abre el menú del sistema con `expo-sharing` (`mimeType: application/json`, `UTI: public.json`); la persona decide dónde guardarlo.
- La copia se borra al descartar, al salir de la pantalla, al cerrar sesión o cambiar de cuenta y antes de pedir otra. Una respuesta que llega después de cualquiera de esos eventos se descarta sin escribir.

## Dependencias nuevas

| Paquete                       | Motivo                                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `expo-file-system` `~58.0.14` | Escribir el JSON en el caché privado. Ya estaba instalado como dependencia transitiva de `expo`; se declara porque ahora se importa directamente. |
| `expo-sharing` `~58.0.23`     | Menú de compartir/guardar del sistema, sin permisos adicionales. No se usa su plugin de recepción de archivos.                                    |

Ambas son módulos nativos incluidos en el cliente de desarrollo de SDK 58; no requieren plugin en `app.json`.

## Archivos

| Archivo                                                                            | Responsabilidad                                                           |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `src/data/personal-export.ts`                                                      | Descarga, validación mínima, archivo privado y estado ligado a la sesión. |
| `src/data/economy-api.ts`                                                          | `apiRequest` admite `asText` y `timeoutMs` para respuestas de descarga.   |
| `src/components/profile/personal-export-screen.tsx`, `personal-export-messages.ts` | Pantalla y textos.                                                        |
| `src/app/exportar-datos.tsx`                                                       | Ruta protegida (requiere sesión).                                         |
