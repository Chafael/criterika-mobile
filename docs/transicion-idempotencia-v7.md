# Claves nuevas de idempotencia

Las intenciones nuevas de registro y tienda generan UUIDv7 con marca temporal de milisegundos y aleatoriedad de `expo-crypto`. No se reescriben claves guardadas ni se generan otras para repetir una solicitud incierta: el reintento conserva la intención original.

Debe entregarse esta versión antes de activar la migración 0005 del backend. El backend mantiene treinta días de transición para clientes con claves antiguas; después exige claves UUIDv7 nuevas y rechaza las vencidas aunque ya se hayan retirado sus marcas SQL. Una intención nueva usa una clave nueva; un resultado incierto se recupera con la original, nunca como otra compra.

Verificación local: TypeScript, lint y 39 suites/353 pruebas. No cambia el login ni el trabajo de economía de Rafael; únicamente centraliza la creación de claves de intención.
