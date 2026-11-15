import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const rootDir = process.cwd();
const releaseDir = path.join(rootDir, 'release');
const winUnpackedDir = path.join(releaseDir, 'win-unpacked');
const iconIcoPath = path.join(rootDir, 'build', 'icon.ico');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const appVersion = String(pkg.version || '7.6.0');
const outExePath = path.join(releaseDir, `Mender-Setup-${appVersion}-x64.exe`);

function findFirstMatch(baseDir, predicate) {
  if (!fs.existsSync(baseDir)) return null;
  const stack = [baseDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (predicate(full, entry.name)) {
        return full;
      }
    }
  }
  return null;
}

const cacheRoot = path.join(os.homedir(), '.cache', 'electron-builder');
const sevenZaBin = findFirstMatch(cacheRoot, (_full, name) => name === '7za');
const makensisBin = findFirstMatch(cacheRoot, (full, name) => name === 'makensis' && full.includes('/linux/'));
const pluginsDir = findFirstMatch(cacheRoot, (full, name) => name === 'nsis7z.dll' && full.includes('x86-unicode'));

if (!fs.existsSync(winUnpackedDir) || !fs.existsSync(path.join(winUnpackedDir, 'Mender.exe'))) {
  throw new Error('release/win-unpacked/Mender.exe not found. Run electron-builder packaging first.');
}
if (!sevenZaBin || !makensisBin || !pluginsDir) {
  throw new Error('Cached 7za / linux makensis / nsis7z.dll not found in ~/.cache/electron-builder');
}

const nsisBaseDir = path.dirname(path.dirname(makensisBin));
const unicodePluginsDir = path.dirname(pluginsDir);
const archivePath = fs.existsSync('/tmp/mender-app64.7z')
  ? '/tmp/mender-app64.7z'
  : path.join(os.tmpdir(), 'mender-app64.7z');

if (!fs.existsSync(archivePath) || fs.statSync(archivePath).size < 10 * 1024 * 1024) {
  console.log('Compressing release/win-unpacked with low-RAM 7za (-mx=5 -mmt=1 -md=16m)...');
  if (fs.existsSync(archivePath)) fs.rmSync(archivePath, { force: true });
  execFileSync(
    sevenZaBin,
    ['a', '-t7z', '-mx=5', '-mmt=1', '-md=16m', '-mfb=64', '-ms=on', archivePath, './*'],
    { cwd: winUnpackedDir, stdio: 'inherit' }
  );
} else {
  console.log(`Reusing compressed archive: ${archivePath} (${(fs.statSync(archivePath).size / 1048576).toFixed(1)} MB)`);
}

const nsiScriptPath = path.join(os.tmpdir(), 'mender-installer.nsi');
const nsiScript = `Unicode true
!include "MUI2.nsh"
!addplugindir /x86-unicode "${unicodePluginsDir}"

Name "Mender Desktop ${appVersion}"
OutFile "${outExePath}"
InstallDir "$LOCALAPPDATA\\Programs\\Mender"
InstallDirRegKey HKCU "Software\\MenderDesktop" "InstallDir"
RequestExecutionLevel user
SetCompress off
ShowInstDetails show
CRCCheck on

!define MUI_ABORTWARNING
${fs.existsSync(iconIcoPath) ? `!define MUI_ICON "${iconIcoPath}"\n!define MUI_UNICON "${iconIcoPath}"` : ''}
!define MUI_FINISHPAGE_RUN "$INSTDIR\\Mender.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Запустить Mender Desktop"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Russian"
!insertmacro MUI_LANGUAGE "English"

Section "Mender Desktop" SecMain
  SectionIn RO
  InitPluginsDir
  SetOutPath "$INSTDIR"
  nsExec::ExecToStack 'taskkill /F /IM Mender.exe /T'
  Pop $0
  File "/oname=$PLUGINSDIR\\app-64.7z" "${archivePath}"
  nsis7z::Extract "$PLUGINSDIR\\app-64.7z"
  Delete "$PLUGINSDIR\\app-64.7z"
  WriteRegStr HKCU "Software\\MenderDesktop" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MenderDesktop" "DisplayName" "Mender Desktop"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MenderDesktop" "DisplayVersion" "${appVersion}"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MenderDesktop" "Publisher" "Mender"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MenderDesktop" "DisplayIcon" "$INSTDIR\\Mender.exe"
  WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MenderDesktop" "UninstallString" '"$INSTDIR\\Uninstall Mender.exe"'
  WriteUninstaller "$INSTDIR\\Uninstall Mender.exe"

  CreateDirectory "$SMPROGRAMS\\Mender"
  CreateShortCut "$SMPROGRAMS\\Mender\\Mender.lnk" "$INSTDIR\\Mender.exe" "" "$INSTDIR\\Mender.exe" 0
  CreateShortCut "$DESKTOP\\Mender.lnk" "$INSTDIR\\Mender.exe" "" "$INSTDIR\\Mender.exe" 0
SectionEnd

Section "Uninstall"
  nsExec::ExecToStack 'taskkill /F /IM Mender.exe /T'
  Pop $0
  Delete "$DESKTOP\\Mender.lnk"
  Delete "$SMPROGRAMS\\Mender\\Mender.lnk"
  RMDir "$SMPROGRAMS\\Mender"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\\MenderDesktop"
  DeleteRegKey HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\MenderDesktop"
SectionEnd
`;

fs.writeFileSync(nsiScriptPath, nsiScript, 'utf8');
if (fs.existsSync(outExePath)) {
  fs.rmSync(outExePath, { force: true });
}

execFileSync(makensisBin, ['-V3', nsiScriptPath], {
  env: { ...process.env, NSISDIR: nsisBaseDir },
  stdio: 'inherit',
});

const outStat = fs.statSync(outExePath);
console.log(`Built Windows NSIS Installer: ${outExePath} (${(outStat.size / 1048576).toFixed(2)} MB)`);
