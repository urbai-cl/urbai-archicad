"""Install a local snapshot using the interpreter with urbai-bim dependencies."""
from pathlib import Path
import sys
import ifcopenshell, numpy, shapely
root = Path.home() / ".urbai-archicad" / "processor-v1"
root.mkdir(parents=True, exist_ok=True, mode=0o700)
source = Path(sys.argv[1]).read_text(encoding="utf8")
# Windows lacks resource. Only RSS telemetry uses it.
if sys.platform == "win32":
    source = source.replace("import resource", "").replace("resource.getrusage(resource.RUSAGE_SELF).ru_maxrss", "0")
compile(source, "process_ifc.py", "exec")
(root / "process_ifc.py").write_text(source, encoding="utf8")
(root / "interpreter").write_text(sys.executable, encoding="utf8")
print(root)
