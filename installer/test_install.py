import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import setup_urbai as app

ac = app.ac

class Prefs:
    def __init__(self):
        self.data = {ac.MANAGER: {'Include': ac.numbered_mac('Include', [ac.to_url_mac('/Extensión/Tapir.bundle')]),
                                  'Disable': ac.numbered_mac('Disable', ['other']), 'keep': 1}}
    def domains(self):
        return ['com.graphisoft.AC-ARM 30.0.0 SPA v1']
    def read(self, key):
        return copy.deepcopy(self.data)
    def write(self, key, field, value):
        self.data[field] = value


class InstallerTests(unittest.TestCase):
    @unittest.skipIf(app.MAC, 'Windows CI installs the packaged IFC runtime')
    def test_windows_motor_keeps_submillimetre_readings(self):
        from motor.process_ifc import flight_dimensions, measure
        import numpy as np
        faces, vertices = [], []
        for i in range(6):
            n = len(vertices)
            vertices.extend([(i*.30+x, y, i*.1815) for x,y in [(0,0),(.327,0),(.327,1),(0,1)]])
            faces.extend([[n,n+1,n+2],[n,n+2,n+3]])
        for scale in (1, .99):
            rise, going = flight_dimensions(np.array(vertices)*[1,1,scale], np.array(faces))
            self.assertAlmostEqual(measure(rise, "m", "geometry")["value"], .1815*scale, places=10)
            self.assertAlmostEqual(going, .3, places=10)

    def test_win_registration(self):
        class Registry:
            db = {}
            def read(self, key): return self.db.get(key, {})
            def write(self, key, values): self.db[key] = values
        manager = ac.AddOnListWin(Registry())
        target = Path('Extensiones/Prueba á/Urbai.apx')
        old = manager.ToUrl(target)
        manager.Write('AC29', ['other', old], [old, 'disabled'])
        with patch.object(app,'NAME','Urbai.apx'):
            self.assertEqual(app.plans(manager, manager.Read('AC29'),target,False), (['other',old],['disabled']))
            self.assertEqual(app.plans(manager, manager.Read('AC29'),target,True), (['other'],['disabled']))

    def test_closed(self):
        with patch.object(ac,'IsArchicadRunning',return_value=True):
            with self.assertRaisesRegex(RuntimeError,'cierra'):
                app.apply(ac.ArchicadInstallation(30,'mock','mock'),None)

    @unittest.skipUnless(app.MAC, 'Mac bundle')
    def test_mac_roundtrip(self):
        item = ac.ArchicadInstallation(30,'mock','mock')
        prefs = Prefs()
        original = copy.deepcopy(prefs.data)
        manager = ac.AddOnListMac(prefs)
        with tempfile.TemporaryDirectory() as td, patch.object(app,'ROOT',Path(td)), patch.object(ac,'IsArchicadRunning',return_value=False):
            app.DATA = Path(__file__).resolve().parent.parent/'build-installer'
            app.apply(item, manager)
            app.apply(item, manager)
            self.assertEqual(len(manager.Entries(manager.Read('AC30')['Include'])),2)
            self.assertTrue(app.installed(30).is_dir())
            def fail_once(*args):
                manager.Write = ac.AddOnListMac(prefs).Write
                raise RuntimeError('simulated')
            manager.Write = fail_once
            with self.assertRaisesRegex(RuntimeError,'simulated'):
                app.apply(item,manager,True)
            self.assertTrue(app.installed(30).is_dir())
            app.apply(item,manager,True)
            self.assertFalse(app.installed(30).exists())
            self.assertEqual(prefs.data,original)


if __name__ == '__main__':
    unittest.main()
