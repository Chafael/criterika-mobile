# Partidas reales

El camino de aprendizaje abre la vista previa de U1. Desde ahí una cuenta con sesión del servidor puede abrir el nivel disponible o buscar el intento activo. La pantalla de partida consulta `GET /api/v1/me/attempts/current` antes de iniciar y vuelve a comprobarlo antes de un nuevo `POST /api/v1/levels/{levelId}/attempts`.

Los cinco minijuegos reciben su tablero de `GET /api/v1/attempts/{attemptId}/execution`. Las respuestas se envían a `POST /api/v1/attempts/{attemptId}/executions/{executionId}/answers`. El servidor conserva los aciertos y la cola de actividades, confirma el resultado y acredita las recompensas. Al abrir otra vez la pantalla se recupera la información confirmada. Los movimientos que quedaron sin enviar se vuelven a seleccionar.

En el memorama, las dos cartas permanecen visibles mientras se confirma el par. La tercera selección queda bloqueada. El resultado depende del servidor; una pareja equivocada permanece visible hasta tocar **Continuar resolución**, mientras que una pareja acertada queda marcada a partir del tablero confirmado.

La pantalla envía un heartbeat cada 15 segundos mientras está visible y en primer plano. Consulta el detalle confirmado al volver del segundo plano o recuperar la conexión. El heartbeat no elimina errores pendientes de carga del tablero. La acción de reintento conserva la disponibilidad hasta cargar la actividad confirmada y no vuelve a enviar respuestas ya aceptadas. El servidor decide cuándo vence el intento. La opción **Volver al camino y retomar después** permite regresar mientras el intento siga vigente. **Salir del intento** pide confirmación y envía el abandono al servidor.

Las escrituras usan la clave UUIDv7 existente. Un resultado incierto conserva la clave y el cuerpo en memoria para reintentar, incluso tras volver a montar la pantalla. Al reiniciar el proceso, la app consulta el intento actual y el historial del servidor. Las respuestas pendientes de una sesión anterior se descartan al cambiar de cuenta.

El historial consulta `GET /api/v1/me/attempts` con cursor y abre `GET /api/v1/attempts/{attemptId}` para mostrar el detalle. Los resultados usan la recompensa confirmada, la carta concedida y las vidas informadas por economía. Al volver se actualizan el camino y los contadores. Las actividades existentes del contrato entregan el contenido que necesitan como texto y tableros.

## Verificación

- En la revisión del PR #19 pasaron 614 pruebas del móvil y una quedó omitida porque requiere una API real. También pasaron typecheck, lint y exportación para Android. Las regresiones cubren las dos cartas visibles, fallo y acierto del memorama, bloqueo de selecciones duplicadas, reintento de tablero después de un heartbeat, recuperación sin reenviar una respuesta confirmada y revocación mediante el flujo real de refresh.
- En una verificación anterior, el cliente HTTP del móvil recorrió niveles publicados de prueba contra NestJS y PostgreSQL 18 desechable. Se comprobaron los cinco juegos, el replay, la carta del cierre de unidad, el consumo único de una vida al abandonar y la paginación. Las diez pruebas HTTP de intentos del backend también pasaron con la bandera `ATTEMPT_HEARTBEAT_HTTP_TEST=1`. Esta verificación de backend no se repitió en la corrección del PR #19.
- En el entorno compartido, queda por probar desde un dispositivo con una cuenta de prueba y contenido publicado. Revisar la vista previa de U1 con fuente ampliada, iniciar y retomar un nivel, completar un cierre de unidad y confirmar la carta, el historial y los contadores. Para un abandono o un vencimiento, comparar el saldo de vidas antes y después con esa cuenta.
