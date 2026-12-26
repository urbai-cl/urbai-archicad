"""Detection and per-user registration adapted from ENZYME-APD/tapir-archicad-automation.
Copyright (c) 2024 Enzyme APD. Distributed under MIT, see LICENSE-Tapir.
"""
import os, platform, pathlib, plistlib, re, subprocess, unicodedata, urllib.parse
if os.name == 'nt':
    import winreg

LOCALIZED_ADDONS_FOLDER_NAMES = [
    'Add-Ons',                      # AUS, AUT, CHE, CHI, DEN, GER, GRE, INT, ITA, JPN, NED, NOR, NZE, SWE, TAI, USA
    'Extensões',                    # BRA, POR
    'Doplnky ArchiCADu',            # CZE
    'ArchiCAD-laajennukset',        # FIN
    'Extensions',                   # FRA
    'Kiegészítök',                  # HUN
    'Kiegészítők',                  # HUN, alternative spelling
    '애드온',                        # KOR
    'Dodatki',                      # POL
    'Расширения ArchiCAD',          # RUS
    'Extensiones ArchiCAD',         # SPA
    'Add-On\'lar',                  # TUR
]
ADDONS_FOLDER_MARKER_FILE_NAME = 'XReadCfg.txt'
ADDONS_FOLDER_MARKER_MAX_DEPTH = 2
def IsUsingWindows ():
    return platform.system () == 'Windows'


def IsUsingMacOS ():
    return platform.system () == 'Darwin'


class ArchicadInstallation:
    def __init__ (self, version, installPath, addOnsFolderPath):
        self.version = version
        self.installPath = installPath
        self.addOnsFolderPath = addOnsFolderPath

    def __repr__ (self):
        return 'Archicad {0} ({1})'.format (self.version, self.installPath)


def GetArchicadVersionFromName (name):
    match = re.search (r'archicad\s+(\d+)', name, re.IGNORECASE)
    if match is None:
        return None
    return int (match.group (1))


def GetMarkerFileDepth (folderPath, depth = 0):
    # Returns how deep below folderPath the marker file is, or None.
    try:
        entryNames = os.listdir (folderPath)
    except OSError:
        return None
    if any (entryName.lower () == ADDONS_FOLDER_MARKER_FILE_NAME.lower () for entryName in entryNames):
        return depth
    if depth >= ADDONS_FOLDER_MARKER_MAX_DEPTH:
        return None
    foundDepths = []
    for entryName in entryNames:
        entryPath = os.path.join (folderPath, entryName)
        if os.path.isdir (entryPath) and not os.path.islink (entryPath):
            foundDepth = GetMarkerFileDepth (entryPath, depth + 1)
            if foundDepth is not None:
                foundDepths.append (foundDepth)
    return min (foundDepths) if len (foundDepths) > 0 else None


def NormalizeFolderName (folderName):
    # macOS returns file names in decomposed Unicode form, so accented names
    # must be normalized before comparing them.
    return unicodedata.normalize ('NFC', folderName).casefold ()


def FindAddOnsFolder (installPath):
    # The name of the Add-Ons folder is localized in the language versions of
    # Archicad. A folder with one of the known localized names is used first.
    # Otherwise the folder is identified by the XReadCfg.txt file inside it,
    # as the Graphisoft multi-language add-on guide recommends.
    try:
        entryNames = sorted (os.listdir (installPath))
    except OSError:
        return None
    folderPaths = []
    for entryName in entryNames:
        entryPath = os.path.join (installPath, entryName)
        if os.path.isdir (entryPath) and not entryName.endswith ('.app'):
            folderPaths.append (entryPath)
    knownNames = [NormalizeFolderName (folderName) for folderName in LOCALIZED_ADDONS_FOLDER_NAMES]
    for folderPath in folderPaths:
        if NormalizeFolderName (os.path.basename (folderPath)) in knownNames:
            return folderPath
    # Links are not followed by the marker search, so it cannot wander out
    # of the installation folder.
    bestFolderPath = None
    bestDepth = None
    for folderPath in folderPaths:
        if os.path.islink (folderPath):
            continue
        depth = GetMarkerFileDepth (folderPath)
        if depth is not None and (bestDepth is None or depth < bestDepth):
            bestFolderPath = folderPath
            bestDepth = depth
    return bestFolderPath


def AddInstallationCandidate (installations, name, folderPath):
    version = GetArchicadVersionFromName (name)
    # An application bundle is never an installation folder, even if it
    # happens to contain the Add-Ons folder marker file.
    if version is None or not os.path.isdir (folderPath) or os.path.normpath (folderPath).endswith ('.app'):
        return
    normalizedPath = os.path.normcase (os.path.normpath (folderPath))
    for installation in installations:
        if os.path.normcase (os.path.normpath (installation.installPath)) == normalizedPath:
            return
    addOnsFolderPath = FindAddOnsFolder (folderPath)
    if addOnsFolderPath is None:
        return
    installations.append (ArchicadInstallation (version, folderPath, addOnsFolderPath))


def CollectCandidatesFromUninstallRegistry (installations, winreg):
    uninstallKeyPath = r'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall'
    try:
        with winreg.OpenKey (winreg.HKEY_LOCAL_MACHINE, uninstallKeyPath, 0, winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as uninstallKey:
            subKeyCount = winreg.QueryInfoKey (uninstallKey)[0]
            for subKeyIndex in range (subKeyCount):
                try:
                    subKeyName = winreg.EnumKey (uninstallKey, subKeyIndex)
                    with winreg.OpenKey (uninstallKey, subKeyName) as subKey:
                        displayName = winreg.QueryValueEx (subKey, 'DisplayName')[0]
                        if GetArchicadVersionFromName (displayName) is None:
                            continue
                        installLocation = winreg.QueryValueEx (subKey, 'InstallLocation')[0]
                        AddInstallationCandidate (installations, displayName, installLocation)
                except OSError:
                    continue
    except OSError:
        pass


def CollectCandidatesFromVendorRegistry (installations, winreg, keyPath, depth = 0):
    # The GRAPHISOFT registry keys are not documented and their layout changed
    # between Archicad versions, so instead of assuming a structure this walks
    # the vendor key and picks up every string value that points to an existing
    # Archicad installation folder.
    maxDepth = 4
    try:
        with winreg.OpenKey (winreg.HKEY_LOCAL_MACHINE, keyPath, 0, winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as key:
            subKeyCount, valueCount = winreg.QueryInfoKey (key)[0:2]
            for valueIndex in range (valueCount):
                try:
                    value = winreg.EnumValue (key, valueIndex)[1]
                except OSError:
                    continue
                if not isinstance (value, str) or GetArchicadVersionFromName (value) is None:
                    continue
                folderPath = value.strip ('"')
                AddInstallationCandidate (installations, os.path.basename (os.path.normpath (folderPath)), folderPath)
            if depth < maxDepth:
                for subKeyIndex in range (subKeyCount):
                    try:
                        subKeyName = winreg.EnumKey (key, subKeyIndex)
                    except OSError:
                        continue
                    CollectCandidatesFromVendorRegistry (installations, winreg, keyPath + '\\' + subKeyName, depth + 1)
    except OSError:
        pass


def CollectCandidatesFromProgramFilesFolders (installations, programFilesFolders):
    for programFilesFolder in programFilesFolders:
        if not os.path.isdir (programFilesFolder):
            continue
        try:
            vendorFolderNames = os.listdir (programFilesFolder)
        except OSError:
            continue
        for vendorFolderName in vendorFolderNames:
            if not vendorFolderName.lower ().startswith ('graphisoft'):
                continue
            vendorFolderPath = os.path.join (programFilesFolder, vendorFolderName)
            if not os.path.isdir (vendorFolderPath):
                continue
            try:
                folderNames = os.listdir (vendorFolderPath)
            except OSError:
                continue
            for folderName in folderNames:
                AddInstallationCandidate (installations, folderName, os.path.join (vendorFolderPath, folderName))


def DetectArchicadInstallationsWin (mockRootPath = None):
    installations = []
    if mockRootPath is None:
        import winreg
        CollectCandidatesFromUninstallRegistry (installations, winreg)
        CollectCandidatesFromVendorRegistry (installations, winreg, r'SOFTWARE\GRAPHISOFT')
        CollectCandidatesFromVendorRegistry (installations, winreg, r'SOFTWARE\GRAPHISOFT SE')
        programFilesFolders = []
        for environmentVariable in ['ProgramW6432', 'ProgramFiles']:
            programFilesFolder = os.environ.get (environmentVariable)
            if programFilesFolder is not None and programFilesFolder not in programFilesFolders:
                programFilesFolders.append (programFilesFolder)
    else:
        programFilesFolders = [mockRootPath]
    CollectCandidatesFromProgramFilesFolders (installations, programFilesFolders)
    return installations


def DetectArchicadInstallationsMac (mockRootPath = None):
    installations = []
    applicationsFolderPath = mockRootPath if mockRootPath is not None else '/Applications'
    if not os.path.isdir (applicationsFolderPath):
        return installations
    foldersToScan = [applicationsFolderPath]
    try:
        applicationsFolderNames = os.listdir (applicationsFolderPath)
    except OSError:
        return installations
    for folderName in applicationsFolderNames:
        folderPath = os.path.join (applicationsFolderPath, folderName)
        if os.path.isdir (folderPath) and not folderName.endswith ('.app'):
            foldersToScan.append (folderPath)
    for folderToScan in foldersToScan:
        try:
            folderNames = os.listdir (folderToScan)
        except OSError:
            continue
        for folderName in folderNames:
            AddInstallationCandidate (installations, folderName, os.path.join (folderToScan, folderName))
    return installations


def DetectArchicadInstallations (mockRootPath = None):
    if IsUsingWindows ():
        installations = DetectArchicadInstallationsWin (mockRootPath)
    elif IsUsingMacOS ():
        installations = DetectArchicadInstallationsMac (mockRootPath)
    elif mockRootPath is not None:
        # Non-Windows/macOS platforms are for testing only: run both scanners
        # on the mocked folder structure, deduplicating across the two lists.
        installations = []
        for installation in DetectArchicadInstallationsWin (mockRootPath) + DetectArchicadInstallationsMac (mockRootPath):
            AddInstallationCandidate (installations, 'Archicad {0}'.format (installation.version), installation.installPath)
    else:
        installations = []
    installations.sort (key = lambda installation: installation.version)
    return installations

ARCHICAD_KEY = r"Software\GRAPHISOFT\Archicad"  # twin: runner_windows.ARCHICAD_KEY
LISTS = ("Include", "Disable")  # twin: runner_windows.LISTS
REG_SZ = 1  # twin: runner_windows.REG_SZ (winreg.REG_SZ, also when winreg is missing)
MANAGER = "Add-On Manager"  # twin: runner_macos.MANAGER
SCHEME = "lan.null2://"  # twin: runner_macos.SCHEME (what Archicad writes for a path on the startup disk)


# Only ASCII characters are percent-encoded: Archicad 25 reads each %XX as one character, so it does not
# find an add-on in a folder like "C:/Users/Ünal" when the Ü is written as the UTF-8 bytes %C3%9C.
def to_url(path):  # twin: runner_windows.to_url
    path = str(path).replace("\\", "/")
    return "lan.flat:///" + "".join(c if ord(c) > 127 else urllib.parse.quote(c, safe="/:") for c in path)


def from_url(url):  # twin: runner_windows.from_url
    return pathlib.Path(urllib.parse.unquote(url.removeprefix("lan.flat:///")))


class Registry:  # twin: runner_windows.Registry
    """The few registry operations the add-on list needs; tests replace it with a dict."""

    def subkeys(self, path):
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, path) as key:
                return [winreg.EnumKey(key, i) for i in range(winreg.QueryInfoKey(key)[0])]
        except OSError:
            return []

    def read(self, path):
        """All values of a key as {name: [value, kind]}; {} when the key is missing."""
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, path) as key:
                values = {}
                for i in range(winreg.QueryInfoKey(key)[1]):
                    name, value, kind = winreg.EnumValue(key, i)
                    values[name] = [value, kind]
                return values
        except OSError:
            return {}

    def write(self, path, values):
        """Replaces every value of the key with exactly these."""
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, path, 0, winreg.KEY_ALL_ACCESS) as key:
            for name in list(self.read(path)):
                winreg.DeleteValue(key, name)
            for name, (value, kind) in values.items():
                winreg.SetValueEx(key, name, 0, kind, value)


def manager_key(registry, version):  # twin: runner_windows.manager_key
    """The Add-On Manager key of this Archicad version (the one with the longest add-on list, if several)."""
    # Not by case: Archicad 25 names its key "ARCHICAD 25.0.0 GER R1", which Windows reads either way.
    names = [n for n in registry.subkeys(ARCHICAD_KEY) if n.lower().startswith(f"archicad {version}.")]
    keys = [f"{ARCHICAD_KEY}\\{n}\\Add-On Manager" for n in names]
    keys = [k for k in keys if registry.read(k + "\\Include") or registry.read(k)]
    return max(keys, key=lambda k: len(registry.read(k + "\\Include")), default=None)


def entries(values):  # twin: runner_windows.entries
    return [v for n, (v, _) in sorted(values.items(), key=lambda kv: _number(kv[0])) if n.startswith("#")]


def _number(name):  # twin: runner_windows._number
    match = re.match(r"#(\d+)\.", name)
    return int(match.group(1)) if match else 0


def numbered(kind, urls):  # twin: runner_windows.numbered
    values = {f"{kind} Number": [str(len(urls)), REG_SZ]}
    values.update({f"#{i}.": [url, REG_SZ] for i, url in enumerate(urls, 1)})
    return values


def to_url_mac(path):  # twin: runner_macos.to_url
    return SCHEME + urllib.parse.quote(str(path), safe="/")


def from_url_mac(url):  # twin: runner_macos.from_url
    return pathlib.Path(urllib.parse.unquote(re.sub(r"^lan\.\w+://", "", url)))


class Preferences:  # twin: runner_macos.Preferences
    """Archicad's preferences domains, through 'defaults'; tests replace it with a dict."""

    def __init__(self, folder=None):
        self.folder = folder or pathlib.Path.home() / "Library" / "Preferences"

    def domains(self):
        return sorted(p.stem for p in self.folder.glob("com.graphisoft.*.plist"))

    def read(self, domain):
        """The whole domain; {} when it does not exist."""
        out = subprocess.run(["defaults", "export", domain, "-"], capture_output=True, timeout=60)
        return plistlib.loads(out.stdout) if out.returncode == 0 and out.stdout else {}

    def write(self, domain, key, value):
        """Replaces one top-level value of the domain."""
        subprocess.run(["defaults", "write", domain, key, plistlib.dumps(value).decode("utf-8")],
                       check=True, capture_output=True, timeout=60)


def manager_domain(prefs, version):  # twin: runner_macos.manager_domain
    """The preferences domain with this Archicad version's Add-On Manager (the one with the longest add-on
    list, if several). Not 'com.graphisoft.startup-ARM.AC-ARM 29.0.0 INT v1', which the start-up writes."""
    names = [d for d in prefs.domains() if re.fullmatch(rf"com\.graphisoft\.AC[^ .]* {version}\..*", d)]
    managers = {d: prefs.read(d).get(MANAGER) for d in names}
    managers = {d: m for d, m in managers.items() if isinstance(m, dict)}
    return max(managers, key=lambda d: len(managers[d].get("Include", {})), default=None)


def entries_mac(values):  # twin: runner_macos.entries
    numbered_names = [n for n in values if re.fullmatch(r"#\d+\.", n)]
    return [values[n] for n in sorted(numbered_names, key=lambda n: int(n[1:-1]))]


def numbered_mac(kind, urls):  # twin: runner_macos.numbered
    return {f"{kind} Number": len(urls), **{f"#{i}.": url for i, url in enumerate(urls, 1)}}


class AddOnListWin:
    # Archicad's add-on lists in the user's registry: the Include and Disable
    # subkeys of the Add-On Manager key of the version.
    def __init__ (self, registry = None):
        self.registry = registry if registry is not None else Registry ()

    def Find (self, version):
        return manager_key (self.registry, str (version))

    def Read (self, location):
        return { kind : self.registry.read (location + '\\' + kind) for kind in LISTS }

    def Write (self, location, include, disable):
        self.registry.write (location + '\\Include', numbered ('Include', include))
        self.registry.write (location + '\\Disable', numbered ('Disable', disable))

    def Entries (self, values):
        return entries (values)

    def ToUrl (self, path):
        return to_url (path)

    def FromUrl (self, url):
        return from_url (url)


class AddOnListMac:
    # Archicad's add-on lists in the user's preferences: Include and Disable
    # of the Add-On Manager value of the version's domain, through defaults.
    def __init__ (self, prefs = None):
        self.prefs = prefs if prefs is not None else Preferences ()

    def Find (self, version):
        return manager_domain (self.prefs, str (version))

    def Read (self, location):
        manager = self.prefs.read (location).get (MANAGER, {})
        return { kind : manager.get (kind, {}) for kind in LISTS }

    def Write (self, location, include, disable):
        # Every other setting of the Add-On Manager stays as it is.
        manager = self.prefs.read (location).get (MANAGER, {})
        self.prefs.write (location, MANAGER, dict (manager, Include = numbered_mac ('Include', include), Disable = numbered_mac ('Disable', disable)))

    def Entries (self, values):
        return entries_mac (values)

    def ToUrl (self, path):
        return to_url_mac (path)

    def FromUrl (self, url):
        return from_url_mac (url)


def CreateAddOnList ():
    return AddOnListMac () if IsUsingMacOS () else AddOnListWin ()

def GetRunningProcessPathsWin ():
    # The executable paths of the processes this user can see.
    import ctypes
    import ctypes.wintypes
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    kernel32 = ctypes.WinDLL ('kernel32', use_last_error = True)
    kernel32.K32EnumProcesses.argtypes = [ctypes.POINTER (ctypes.wintypes.DWORD), ctypes.wintypes.DWORD, ctypes.POINTER (ctypes.wintypes.DWORD)]
    kernel32.K32EnumProcesses.restype = ctypes.wintypes.BOOL
    kernel32.OpenProcess.argtypes = [ctypes.wintypes.DWORD, ctypes.wintypes.BOOL, ctypes.wintypes.DWORD]
    kernel32.OpenProcess.restype = ctypes.wintypes.HANDLE
    kernel32.QueryFullProcessImageNameW.argtypes = [ctypes.wintypes.HANDLE, ctypes.wintypes.DWORD, ctypes.wintypes.LPWSTR, ctypes.POINTER (ctypes.wintypes.DWORD)]
    kernel32.QueryFullProcessImageNameW.restype = ctypes.wintypes.BOOL
    kernel32.CloseHandle.argtypes = [ctypes.wintypes.HANDLE]
    processCount = 4096
    while True:
        processIds = (ctypes.wintypes.DWORD * processCount) ()
        neededSize = ctypes.wintypes.DWORD ()
        if not kernel32.K32EnumProcesses (processIds, ctypes.sizeof (processIds), ctypes.byref (neededSize)):
            return []
        if neededSize.value < ctypes.sizeof (processIds):
            break
        processCount *= 2
    paths = []
    for processId in processIds[:neededSize.value // ctypes.sizeof (ctypes.wintypes.DWORD)]:
        processHandle = kernel32.OpenProcess (PROCESS_QUERY_LIMITED_INFORMATION, False, processId)
        if not processHandle:
            continue
        try:
            pathLength = ctypes.wintypes.DWORD (32768)
            pathBuffer = ctypes.create_unicode_buffer (pathLength.value)
            if kernel32.QueryFullProcessImageNameW (processHandle, 0, pathBuffer, ctypes.byref (pathLength)):
                paths.append (pathBuffer.value)
        finally:
            kernel32.CloseHandle (processHandle)
    return paths


def GetRunningProcessPathsMac ():
    # The executable paths of the running processes (runner_macos.processes).
    result = subprocess.run (['ps', '-axo', 'comm='], check=True, capture_output = True, text = True, timeout = 60)
    return [line.strip () for line in result.stdout.splitlines () if line.strip ()]


def IsArchicadRunning (installation):
    # Whether the Archicad of this installation runs: on Windows its
    # Archicad.exe, on macOS the program in its .app bundle.
    try:
        if IsUsingWindows ():
            processPaths = GetRunningProcessPathsWin ()
        elif IsUsingMacOS ():
            processPaths = GetRunningProcessPathsMac ()
        else:
            return False
    except Exception as exc:
        raise RuntimeError('No se pudo verificar si Archicad está cerrado.') from exc
    installPath = os.path.normcase (os.path.normpath (installation.installPath)) + os.sep
    for processPath in processPaths:
        normalizedPath = os.path.normcase (os.path.normpath (processPath))
        if not normalizedPath.startswith (installPath):
            continue
        if IsUsingMacOS ():
            if '.app/contents/macos/' in processPath.lower () and os.path.basename (processPath).lower () == 'archicad':
                return True
        elif os.path.basename (normalizedPath) == 'archicad.exe':
            return True
    return False

