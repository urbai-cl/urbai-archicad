# Lectura del proyecto · 0.5.0

Para trabajar con elementos del dibujo, el usuario abre el IFC mediante el traductor de Archicad. La paleta consulta elementos nativos de la base activa. Los recuentos dependen de la clasificación del traductor. Un elemento IFC puede importarse como varios elementos, como objeto genérico o como forma. Los niveles de Archicad no equivalen necesariamente a pisos habitables.

## Qué se puede adjuntar

- **Selección** agrupa hasta 1000 elementos por tipo. Admite una selección por marco. Se eliminan GUID duplicados localmente y se indica cuántos elementos se omitieron. Una selección vacía no activa la lectura de todo el proyecto.
- **Proyecto** cuenta 13 categorías compatibles de la base activa sin aplicar filtros de visibilidad. Incluye niveles y lee dimensiones de puertas, ventanas, escaleras y zonas cuando hay hasta 500 elementos de cada categoría. Un recuento incluye las instancias devueltas por Archicad y no identifica la fase de obra.
- Las medidas se expresan en metros redondeados al milímetro. Los mínimos y máximos se calculan por separado. Una medida incompleta, nula o no válida para algún elemento del grupo se omite en todo el grupo. La selección añade altura y espesor inicial de muro, y espesor de losa. Para barandillas, cubiertas, pilares, vigas, muros cortina, formas y objetos se indica solo la cantidad.
- Un ancho nominal no determina el paso libre. La altura de zona no es una medición de altura libre terminada. Las medidas de escalera son parámetros de diseño. No se infieren destino, aforo, vía de evacuación, zona del PRC ni comuna a partir del archivo.

## Flujo de datos

El puente local sigue el [ejemplo de paleta y selección de Graphisoft](https://archicadapi.graphisoft.com/browser-control-and-javascript-connection). Solo el código nativo de la paleta usa la API de Archicad. El proceso de red recibe texto y no recibe punteros del proyecto. El resumen incluye exclusivamente nombres de categorías predefinidos y datos numéricos. No se adjuntan rutas, nombres de recintos, propiedades de texto, coordenadas, identificadores o geometría. El usuario controla lo que escribe en la pregunta. La lectura del IFC se realiza en la paleta con la API de archivos del navegador integrado. Se mantiene un resumen numérico de la instantánea y se descarta la referencia al archivo tras leerlo.

El filtro permite enviar una sola categoría. Para Proyecto y Selección se vuelve a leer la fuente antes de enviar. En el caso del IFC se usa el resumen de la instantánea revisada. Si el texto cambia, se detiene el envío para que el usuario revise los valores. Si dos selecciones producen el mismo resumen se consideran equivalentes. Se limita el conjunto a 1000 caracteres. Después de una respuesta se quita el adjunto. Al cambiar de proyecto se limpian los hilos locales, los borradores y la selección de comuna.

## Prueba reproducible

1. Importar una copia de un IFC con puertas y ventanas. Contrastar las unidades del proyecto IFC y los rangos convertidos a metros.
2. Probar Selección sin elementos. Seleccionar una puerta o un muro y comparar con la información de Archicad.
3. Adjuntar Proyecto y elegir Puertas. Verificar el texto y que no se consume saldo por leer el modelo.
4. Cambiar la selección tras adjuntarla y revisar el aviso si cambia el resumen. Enviar una sola pregunta con autorización y comprobar la cita y el saldo. No guardar cambios en el IFC.

## Ubicar en Archicad

En un análisis nuevo abre **No cumple** o **Revisar**, despliega el título y la disposición y elige un elemento o todos los vinculados. **Ubicar en Archicad** sustituye la selección y acerca la vista. Desde planta abre el modelo en 3D. No edita la geometría ni consume consultas. Si una referencia falta o es ambigua, intenta ubicar una individual, revisa las capas y los filtros 3D o vuelve a analizar el proyecto actualizado.

Los coeficientes globales no tienen un responsable individual. En altura se muestran los productos que alcanzan la cota superior, como referencia para revisar la medición. El motor conserva hasta 300 instancias por medida. El modelo puede cambiar después del análisis. La selección identifica el objeto, no confirma que su medida siga vigente.

El motor y la paleta deben actualizarse juntos. La API de urbai-app recibe valores numéricos por medida e identifica las instancias observadas por índice. Las referencias IFC, nombres y pisos se resuelven localmente y se descartan al cambiar el proyecto o reiniciar el análisis. Una API anterior admite la revisión agregada con una advertencia antes del cobro.
