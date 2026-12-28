# Urbai para Archicad

Complemento para consultar la OGUC, la LGUC y los planes reguladores comunales de Chile con citas. Analiza el proyecto activo mediante IFC y una cuenta personal de Urbai.

[Guía de instalación](https://www.urbai.cl/archicad) · [Descargas](https://github.com/urbai-cl/urbai-archicad/releases) · [Reportar un problema](https://github.com/urbai-cl/urbai-archicad/issues)

Archicad 29 y 30 en macOS Apple Silicon y Windows x64. El chat requiere conexión y saldo. La revisión preliminar del modelo utiliza ocho consultas y requiere una licencia que permita exportar los cambios a IFC. Los servicios en línea de Urbai se gestionan por separado.

El instalador incorpora código de [Tapir](https://github.com/ENZYME-APD/tapir-archicad-automation) de Enzyme APD bajo [licencia MIT](installer/LICENSE-Tapir). Consulta también las licencias en third_party. El SDK de Graphisoft se obtiene por separado.

## Instalar 0.8.0

1. Descarga el [instalador de macOS](https://github.com/urbai-cl/urbai-archicad/releases/download/v0.8.0/Urbai-Installer-macOS-arm64.zip) o el [instalador de Windows](https://github.com/urbai-cl/urbai-archicad/releases/download/v0.8.0/Urbai-Installer-Windows-x64.exe). Esta beta tiene firma local en Mac y carece de notarización de Apple y de firma Authenticode en Windows. Si el sistema bloquea la instalación, conserva las protecciones activas.
2. Abre una vez cada versión de Archicad, guarda los proyectos y cierra el programa. En Mac descomprime el ZIP. Ejecuta el instalador, selecciona las versiones detectadas y pulsa **Instalar o actualizar**. El registro es por usuario. El instalador conserva un respaldo de las listas antes de cambiarlas. La instalación del motor IFC usa uv para descargar Python 3.12 y dependencias en tu perfil. Puedes desmarcarla si solo necesitas el chat.
3. Abre una planta o 3D y selecciona **Urbai → Consultar normativa → Conectar con Urbai**. Autoriza la cuenta en el navegador. Verifica el saldo en el panel. Para probar el modelo usa **Análisis normativo → Determinar zona y normativa** sin cargo. Revisa uso, zona, rol, medidas y superficie antes de iniciar el análisis de pago.

Para actualizar usa **Buscar actualizaciones** en el instalador y descarga el instalador nuevo. Para quitar el complemento cierra Archicad y abre de nuevo el instalador. Selecciona las versiones y **Desinstalar**. El motor local y los respaldos se conservan. Las instalaciones manuales se quitan en Opciones → Gestor de Extensiones. Evita combinar instalaciones globales con el registro por usuario.

## Compilar desde el código fuente

Usa Node 22, Python 3.12, CMake 3.24–3.31, Xcode para Mac o Visual Studio 2022 con C++ x64 en Windows. Trabaja en un entorno virtual de Python y ejecuta desde la raíz del repositorio.

```sh
npm ci
npm run build
python -m pip install -r installer/requirements-build.txt
python scripts/deps.py
```

El último comando descarga las herramientas y los SDK de Graphisoft. En Mac ejecuta `bash scripts/verify-mac.sh`. En Windows ejecuta `./scripts/verify-windows.ps1` desde PowerShell. Luego usa `python installer/build.py` y `python installer/test_install.py`. Encontrarás los paquetes en artifacts. Para probar el panel instala Chromium mediante `npx playwright-core install chromium` y ejecuta `npm test`.

Los flujos de GitHub Actions crean artefactos para revisión. Las firmas de distribución y las pruebas con Archicad instalado son pasos separados. Utiliza tus identificadores registrados en Graphisoft si distribuyes una variante propia. Los nombres y marcas de Urbai y Graphisoft pertenecen a sus titulares.

## Ubicar en Archicad

En un análisis nuevo, abre una observación de **No cumple** o **Revisar** con elementos vinculados. Elige uno o todos y pulsa **Ubicar en Archicad** para seleccionarlos y acercar la vista 3D sin gastar consultas adicionales. Actualiza también el motor IFC.
