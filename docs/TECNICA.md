# Arquitectura

- `addon/Palette.cpp` registra una paleta de Graphisoft, una vista HTML empaquetada y el puente de inicio, cancelación de autorización y consulta del resultado. La red se ejecuta en un trabajador, sin acceder a la API de dibujo. La lectura de la selección y del proyecto se ejecuta por separado en el hilo de la paleta y se documenta en [Modelo](MODELO.md).
- `ui/` controla la presentación y mantiene un hilo temporal por documento o comuna. Usa nodos de texto para el contenido de la respuesta. El historial visible no se sincroniza con la web. Al cerrar sesión se vacía.
- `core/client.cpp` permite saldo, lista de PRC, consulta nacional, consulta de PRC y la ruta fija /api/mcp/archicad. Utiliza el recurso HTTPS de Urbai y negocia la versión de MCP. Los errores del servicio y las respuestas sin citas se tratan por separado. No hay reenvíos automáticos de preguntas.
- `platform/` implementa OAuth con PKCE S256 y retorno por una dirección de bucle local registrada para cada autorización interactiva. El chat solicita `normativa:read`. Para analizar se pide además `archicad:analyze` mediante una nueva autorización. El acceso se mantiene en memoria y la renovación rotativa en el llavero de macOS o el almacén de Windows. La desconexión es local. Para revocar el acceso remoto usar la configuración de Urbai.
- La vista no guarda credenciales. El navegador externo abre el consentimiento y la facturación. Las peticiones HTTPS usan libcurl del sistema en Mac y WinHTTP en Windows. Evitar sesiones simultáneas de distintas instancias con la misma credencial durante el piloto, ya que la renovación invalida la anterior.
- `tests/` contiene pruebas con credenciales y respuestas sintéticas. `scripts/deps.py` prepara las herramientas oficiales en la revisión fijada y los kits 29.3100 y 30.3000. Se usa nlohmann/json 3.12.0 bajo MIT. Las licencias de la biblioteca y de los archivos de plantilla se conservan en `third_party/`.

## Publicación

El MDID de Urbai en `RFIX/AddOnFix.grc` corresponde al Developer ID 1179084142 y al Local ID 1963153557 registrados en [Graphisoft](https://archicadapi.graphisoft.com/profile/add-ons). No usar los identificadores de otras extensiones. Configurar una carpeta de compilación distinta por plataforma y versión con `-DAC_ADDON_FOR_DISTRIBUTION=ON` y comprobar los metadatos finales con el kit elegido.

En Mac, firmar el paquete final con Developer ID Application, habilitar el entorno reforzado, notarizar y grapar el comprobante. En Windows firmar el APX con una identidad de la organización y sello de tiempo verificable. No incluir las claves privadas en el repositorio. Validar la firma y repetir las pruebas de instalación en equipos limpios. Publicar los cuatro paquetes con versión, notas, licencias, instrucciones y SHA-256 solo tras aprobar las pruebas.

El flujo manual de Windows se encuentra en `.github/workflows/windows.yml`. También puede ejecutarse localmente con los comandos del README. No se ha publicado el repositorio.

## Lectura para análisis

El modo `analysis` del puente mantiene las medidas en Archicad. Calcula rangos completos hasta 1500 elementos por categoría y cantidades de losas con el kit de Graphisoft. Consulta la ubicación y las notas del proyecto. Si el proyecto activo apunta a un IFC local de hasta 64 MiB, se puede leer un subconjunto de registros STEP para recuperar el emplazamiento. El panel normaliza los datos antes de cualquier envío. La ubicación solo se envía al preparar el análisis.

La interfaz usa una compilación local de ComplianceReport, de urbai-app, aislada mediante Shadow DOM. El script de exportación y los pasos de despliegue se encuentran en docs/ARCHICAD.md del repositorio de la aplicación. Se incluyen copias de los módulos de medidas y ubicación en third_party/urbai. La compilación del complemento funciona sin acceder a la aplicación.

La exportación utiliza ACAPI_ProjectOperation_Save con API_EntireProject cuando la sesión la admite. El puente no admite rutas ni selección de archivos. SaveAddress vuelve a leer API_ProjectNoteInfo dentro de un comando, conserva los demás campos y comprueba el resultado después de llamar a ACAPI_ProjectSetting_ChangeProjectNotes. La operación requiere una acción expresa del usuario y no admite Deshacer.

En 0.5.2, al faltar la ruta del IFC en demo, se consultan niveles y contornos con GetStorySettings y GetMemo. Clipper 6.4.2 calcula uniones en milímetros, incluyendo huecos. La superficie sobre terreno incluye los niveles desde la cota −0,05 m. El conteo de pisos sobre terreno considera niveles con al menos el 10 % del área del mayor. Los subterráneos son niveles por debajo de esa tolerancia. Las estimaciones de área se omiten si hay arcos, faltan contornos o se excede el presupuesto de 80.000 vértices o 1.500 losas. La huella también requiere las cotas superiores de todas las losas. Los polígonos nunca se incluyen en las solicitudes a Urbai.
