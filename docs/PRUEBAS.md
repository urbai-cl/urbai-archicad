# Prueba en Archicad

1. Abrir otra instancia en modo demo. En macOS se puede usar `open -n "/Applications/Graphisoft/Archicad 30/Archicad 30.app" --args -demo`. Adaptar la ruta para 29. En Windows ejecutar Archicad con `-DEMO`. Usar un proyecto vacío y desechable. La extensión se inicializa al abrir el proyecto.
2. En Opciones, abrir el administrador de extensiones o complementos y añadir el archivo de la versión correspondiente en `artifacts/`. Usar el directorio completo `Urbai.bundle` en Mac o el archivo `Urbai.apx` en Windows. No instalar simultáneamente dos copias. Comprobar que Urbai figura como herramienta marcada con la descripción «Consulta de normativa chilena». Al confirmar con **OK**, Archicad puede solicitar **Descartar cambios y reabrir el proyecto**. Aceptar únicamente en un proyecto de prueba sin cambios que se necesiten conservar. En otro caso, cancelar.
3. Si la instancia queda sin proyecto, crear uno vacío con la plantilla predeterminada. Abrir **Urbai → Consultar normativa**. En 0.1.0 hay un nivel Urbai adicional. Comprobar acoplamiento, tamaño, teclado, cierre y reapertura. El dibujo debe seguir disponible.
4. Pulsar **Conectar con Urbai**. Autorizar exclusivamente normativa y saldo en el navegador. Si se cancela o transcurren tres minutos, volver a iniciar el acceso desde la paleta. Usar una cuenta de prueba autorizada para consumir consultas.
5. Comparar el contador con la web. Preguntar por un artículo conocido, abrir y cerrar su extracto y hacer una repregunta. Cada respuesta con una o más citas debe descontar una unidad. Abrir una cita o listar comunas no debe descontar saldo.
6. Alternar OGUC, LGUC y dos comunas del PRC. Comprobar que las preguntas permanecen en su hilo. Si falta una comuna, comprobar la cobertura en Urbai. La selección de comuna por sí sola no determina la zona de un terreno.
7. En una cuenta de prueba sin saldo, comprobar que el envío queda bloqueado y las citas siguen visibles. **Gestionar mi plan** debe abrir la página de facturación. Volver y comprobar el saldo sin efectuar compras. Pulsar el contador para actualizarlo manualmente.
8. Simular una desconexión y una sesión expirada. No repetir automáticamente una pregunta de resultado incierto. Cerrar sesión y verificar que se vacían los mensajes.
9. Para retirar el complemento, cerrar sesión y eliminar solo su entrada del administrador. Reiniciar Archicad y comprobar la retirada. Para actualizar, sustituirlo por el paquete correcto de la misma plataforma y versión. Conservar la versión anterior para poder volver a ella.

## Evidencia necesaria

Registrar versión y compilación del anfitrión, sistema, arquitectura, versión del plugin, resultado de cada paso y cualquier incidencia. Usar capturas sin cuentas ni consultas privadas. La compilación y las pruebas simuladas no demuestran por sí solas compatibilidad con el anfitrión.
