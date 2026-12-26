"""Build on the target OS with both registered add-ons present."""
from pathlib import Path
import json
import os
import shutil
import subprocess
import sys
from zipfile import ZipFile, ZIP_DEFLATED

here = Path(__file__).resolve().parent
root = here.parent
os.chdir(root)
mac = sys.platform == 'darwin'
system = 'macOS-arm64' if mac else 'Windows-x64'
name = 'Urbai-Installer'
version = json.loads(Path('config.json').read_text())['version']
stage = root / 'build-installer'
stage.mkdir(exist_ok=True)
uv = Path(sys.executable).parent / ('uv' if mac else 'uv.exe')
if not uv.is_file():
    uv = Path(shutil.which(uv.name))
args = [sys.executable, '-m', 'PyInstaller', '-y', '--clean', '--windowed',
        '--name', name, '--workpath', str(stage/'work'), '--distpath', str(stage/'dist'),
        '--add-binary', f'{uv}:.']
if mac:
    args += ['--osx-bundle-identifier', 'cl.urbai.installer', '--target-arch', 'arm64']
else:
    args += ['--onefile']
for path in ['config.json','installer/LICENSE-Tapir','LICENSE','installer/motor/requirements.txt',
             'installer/motor/process_ifc.py','third_party/Graphisoft-template-LICENSE','third_party/nlohmann/LICENSE']:
    dest = 'motor' if '/motor/' in path else 'nlohmann' if 'nlohmann' in path else '.'
    args += ['--add-data', f'{path}:{dest}']
for v in (29,30):
    folder = root / f'artifacts/AC{v}-{system}'
    binary = folder / ('Urbai.bundle' if mac else 'Urbai.apx')
    if mac:
        import plistlib
        subprocess.run(['codesign','--verify','--strict',binary],check=True)
        assert plistlib.loads((binary/'Contents/Info.plist').read_bytes())['CFBundleShortVersionString']==version
    else:
        assert (folder/'version.txt').read_text().strip()==version
    with ZipFile(stage/f'AC{v}.zip','w',ZIP_DEFLATED) as z:
        for file in sorted(binary.rglob('*')) if mac else [binary]:
            if file.is_file() and file.name != '.DS_Store':
                z.write(file,file.relative_to(folder))
    args += ['--add-data',f'{stage}/AC{v}.zip:.']
subprocess.run([*args,'installer/setup_urbai.py'],check=True)
out = root / 'artifacts'
if mac:
    app = stage / 'dist' / (name+'.app')
    subprocess.run(['codesign','--verify','--deep','--strict',app],check=True)
    subprocess.run(['ditto','-c','-k','--keepParent',app,out/f'{name}-macOS-arm64.zip'],check=True)
else:
    shutil.copy2(stage/'dist'/(name+'.exe'),out/f'{name}-Windows-x64.exe')
