"""Prepara herramientas de Graphisoft en .deps sin instalar software global."""
from pathlib import Path
import argparse
import hashlib
import platform
import subprocess
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
DEPS = ROOT / ".deps"
TOOLS = "542e0899f976237a594c7df9caf75041b6063e34"
BUILDS = {"29": "29.3100", "30": "30.3000"}
MAC_SHA = {"29": "dc6c450c5b185d3539be51a93eb85b82c48a992ba84b9703551d4a6d68e3dfe9",
           "30": "d62b0233b9bb442673cc50c79465e749d210487e856e10a3f2e352771d39066c"}

def kit(version):
    folder = DEPS / version
    if (folder / "Support" / "Inc" / "ACAPinc.h").exists():
        return
    target = {"Darwin":"MAC", "Windows":"WIN"}[platform.system()]
    tag = BUILDS[version]
    archive = f"API.Development.Kit.{target}.{tag}.zip"
    url = f"https://github.com/GRAPHISOFT/archicad-api-devkit/releases/download/{tag}/{archive}"
    with tempfile.TemporaryDirectory(dir=DEPS) as d:
        path = Path(d) / archive
        urllib.request.urlretrieve(url, path)
        if target == "MAC":
            if hashlib.sha256(path.read_bytes()).hexdigest() != MAC_SHA[version]:
                raise RuntimeError("El archivo no coincide con el kit comprobado")
            subprocess.run(["unzip","-q",str(path),"Support/*","-d",str(folder)],check=True)
        else:
            folder.mkdir(exist_ok=True)
            subprocess.run(["tar","-xf",str(path),"-C",str(folder)],check=True)
    if not (folder / "Support" / "Inc" / "ACAPinc.h").exists():
        raise RuntimeError(f"Revisa la carpeta Support de {version}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--version",choices=BUILDS)
    args = parser.parse_args()
    DEPS.mkdir(exist_ok=True)
    tools = DEPS / "Tools"
    if not (tools / "CMakeCommon.cmake").exists():
        subprocess.run(["git","clone","https://github.com/GRAPHISOFT/archicad-addon-cmake-tools.git",str(tools)],check=True)
        subprocess.run(["git","-C",str(tools),"checkout","--detach",TOOLS],check=True)
    for version in ([args.version] if args.version else BUILDS):
        kit(version)
