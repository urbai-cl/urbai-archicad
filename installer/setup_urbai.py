"""Urbai desktop installer. Payloads are bundled with the installer."""
import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import webbrowser
import archicad as ac

MAC = sys.platform == 'darwin'
DATA = Path(__file__).resolve().parent
CONFIG = DATA if getattr(sys, 'frozen', False) else DATA.parent
VERSION = json.loads((CONFIG / 'config.json').read_text(encoding='utf8'))['version']
ROOT = (Path.home() / 'Library/Application Support' if MAC else Path(os.environ['LOCALAPPDATA'])) / 'Urbai'
MOTOR = Path.home() / '.urbai-archicad/processor-v1'
NAME = 'Urbai.bundle' if MAC else 'Urbai.apx'
GUIDE = 'https://www.urbai.cl/archicad'
RELEASES = 'https://github.com/urbai-cl/urbai-archicad/releases'


def payload(v):
    return DATA / f'AC{v}.zip'


def installed(v):
    return ROOT / f'AC{v}' / NAME


def run(*args):
    env = os.environ.copy()
    for name in ('TCL_LIBRARY', 'TK_LIBRARY', 'PYTHONHOME', 'PYTHONPATH', 'DYLD_LIBRARY_PATH'):
        env.pop(name, None)
    result = subprocess.run(args, env=env, capture_output=True, timeout=600,
                            creationflags=0 if MAC else subprocess.CREATE_NO_WINDOW)
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors='replace')[-450:] or 'Error al configurar el motor IFC.')


def motor():
    uv = DATA / ('uv' if MAC else 'uv.exe')
    MOTOR.mkdir(mode=0o700, parents=True, exist_ok=True)
    env = MOTOR / ('uv-' + VERSION)
    py = env / ('bin/python' if MAC else 'Scripts/python.exe')
    common = (uv, '--no-config', '--no-progress', '--system-certs')
    if not py.is_file():
        run(*common, 'venv', '--python', '3.12', '--managed-python', env)
    run(*common, 'pip', 'install', '--python', py, '--only-binary', ':all:', '-r', DATA/'motor/requirements.txt')
    run(py, '-I', DATA/'motor/process_ifc.py', '--help')
    for file, data in [('process_ifc.py', (DATA/'motor/process_ifc.py').read_bytes()),
                       ('interpreter', str(py).encode())]:
        with tempfile.NamedTemporaryFile(dir=MOTOR, delete=False) as tmp:
            tmp.write(data)
        Path(tmp.name).replace(MOTOR/file)


def plans(manager, values, target, remove):
    def other(url):
        path = manager.FromUrl(url)
        return path != target if remove else path.name.lower() != NAME.lower()
    include, disable = [[url for url in manager.Entries(values[key]) if other(url)] for key in ac.LISTS]
    if not remove:
        include.append(manager.ToUrl(target))
    return include, disable


def apply(item, manager, remove=False):
    v = item.version
    target = installed(v)
    if v not in (29, 30) or ac.IsArchicadRunning(item):
        raise RuntimeError(f'Guarda el proyecto y cierra Archicad {v}. Luego vuelve a intentarlo.')
    location = manager.Find(v)
    if not location:
        raise RuntimeError(f'Abre Archicad {v} una vez, entra al Gestor de Extensiones y cierra Archicad.')
    if not remove and not payload(v).exists():
        raise RuntimeError(f'Falta el complemento para Archicad {v}.')
    current = manager.Read(location)
    original = [manager.Entries(current[key]) for key in ac.LISTS]
    desired = plans(manager, current, target, remove)
    folder = target.parent
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=folder, prefix='respaldo-', suffix='.json', delete=False, mode='w') as backup:
        json.dump([location, current], backup)
    stamp = folder / 'version.txt'
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        old, new = Path(temp)/'old', Path(temp)/'new'
        if not remove:
            unpacked = Path(temp)/'unpacked'
            shutil.unpack_archive(payload(v), unpacked)
            if MAC:
                (unpacked/NAME/'Contents/MacOS/Urbai').chmod(0o755)
                run('/usr/bin/codesign','--verify','--strict',unpacked/NAME)
            (unpacked/NAME).rename(new)
        if ac.IsArchicadRunning(item) or manager.Read(location) != current:
            raise RuntimeError('La configuración cambió. Cierra Archicad y reintenta.')
        if target.exists():
            target.rename(old)
        try:
            if not remove:
                new.rename(target)
            manager.Write(location, *desired)
            result = manager.Read(location)
            if tuple(manager.Entries(result[k]) for k in ac.LISTS) != desired:
                raise RuntimeError('No se pudo confirmar el registro en Archicad.')
            if remove:
                stamp.unlink(missing_ok=True)
            else:
                stamp.write_text(VERSION)
        except Exception:
            if target.exists():
                target.rename(new)
            if old.exists():
                old.rename(target)
            manager.Write(location, *original)
            raise


def detect():
    return [i for i in ac.DetectArchicadInstallations() if i.version in (29, 30) and payload(i.version).exists()]


def main():
    import tkinter as tk
    from tkinter import ttk, messagebox
    window = tk.Tk()
    window.title('Instalador de Urbai')
    window.resizable(False, False)
    frame = ttk.Frame(window, padding=26)
    frame.grid()
    ttk.Label(frame, text='Urbai para Archicad', font=('Helvetica', 23, 'bold')).pack(anchor='w')
    ttk.Label(frame, text=f'Versión {VERSION}   ·   Instalación para tu usuario').pack(anchor='w', pady=(3,18))
    manager = ac.CreateAddOnList()
    items = {i.version:i for i in detect()}
    selected = {}
    rows = {}
    def refresh():
        for v in rows:
            stamp = installed(v).parent / 'version.txt'
            version = stamp.read_text().strip() if stamp.exists() and installed(v).exists() else 'Sin instalar'
            rows[v].configure(text=f'Archicad {v}     ·     {version}')
    for v in sorted(items, reverse=True):
        selected[v] = tk.BooleanVar(value=True)
        rows[v] = ttk.Checkbutton(frame, variable=selected[v])
        rows[v].pack(anchor='w', pady=5)
    refresh()
    if not items:
        ttk.Label(frame, text='No se detectó Archicad 29 o 30. Consulta la instalación manual.').pack()
    use_motor = tk.BooleanVar(value=True)
    ttk.Separator(frame).pack(fill='x', pady=12)
    ttk.Checkbutton(frame, text='Configurar el motor IFC para análisis', variable=use_motor).pack(anchor='w')
    ttk.Label(frame, text='Descarga Python y sus dependencias. Es opcional para el chat.').pack(anchor='w')
    status = tk.StringVar(value='Guarda tu trabajo y cierra Archicad antes de continuar.')
    ttk.Label(frame, textvariable=status, wraplength=440, width=58).pack(anchor='w', pady=16)
    actions = ttk.Frame(frame)
    actions.pack(fill='x')
    messages = queue.Queue()
    def work(chosen, remove, setup):
        try:
            for item in chosen:
                if ac.IsArchicadRunning(item):
                    raise RuntimeError(f'Cierra Archicad {item.version} antes de continuar.')
            if setup:
                messages.put(('progress','Preparando el motor IFC. Puede tardar varios minutos…'))
                motor()
            for item in chosen:
                messages.put(('progress',f'Configurando Archicad {item.version}…'))
                apply(item, manager, remove)
            messages.put(('done','Complemento desinstalado. Se conserva el motor compartido.' if remove else
                          'Listo. Abre Archicad → Urbai → Consultar normativa → Conectar con Urbai.'))
        except Exception as exc:
            messages.put(('error',str(exc)))
    def poll():
        try:
            kind, msg = messages.get_nowait()
        except queue.Empty:
            return window.after(150, poll)
        status.set(msg)
        if kind == 'progress':
            return window.after(100, poll)
        for b in buttons:
            b.configure(state='normal')
        window.protocol('WM_DELETE_WINDOW', window.destroy)
        refresh()
        if kind == 'error':
            messagebox.showerror('Revisa la instalación', msg)
    def start(remove):
        chosen = [items[v] for v in selected if selected[v].get()]
        if not chosen:
            return status.set('Selecciona una versión de Archicad.')
        if remove and not messagebox.askyesno('Urbai','¿Quitar Urbai de las versiones seleccionadas?'):
            return
        for b in buttons:
            b.configure(state='disabled')
        status.set('Comprobando Archicad…')
        window.protocol('WM_DELETE_WINDOW', lambda: None)
        threading.Thread(target=work, args=(chosen,remove,use_motor.get() and not remove)).start()
        poll()
    buttons = [ttk.Button(actions, text='Desinstalar', command=lambda:start(True)),
               ttk.Button(actions, text='Instalar o actualizar', command=lambda:start(False))]
    if items:
        buttons[0].pack(side='left')
        buttons[1].pack(side='right')
    ttk.Button(frame,text='Guía de instalación',command=lambda:webbrowser.open(GUIDE)).pack(side='left',pady=(16,0))
    ttk.Button(frame,text='Buscar actualizaciones',command=lambda:webbrowser.open(RELEASES)).pack(side='right',pady=(16,0))
    window.mainloop()


if __name__ == '__main__':
    if '--check' in sys.argv:
        print(VERSION, [i.version for i in detect()])
    else:
        main()
