import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Check the actual NSIS control flow without compiling or running an installer.
// Substitute only the result of Delete and the subsequent file existence check.
const script = readFileSync(
  new URL('../electron/resources/windows-diagnostics.nsi', import.meta.url),
  'utf8'
);
const uninstall = script
  .split('Section "Uninstall"')[1]
  .split('SectionEnd')[0]
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith(';'));
const deletion = uninstall.indexOf('Delete "$INSTDIR\\Uninstall.exe"');

test('WiX uses the installed runtime and skips driver removal during an upgrade', () => {
  const wix = readFileSync(
    new URL('../electron/resources/windows-diagnostics.wxs', import.meta.url),
    'utf8'
  );
  assert.match(wix, /Id="RegisterBundledDriver" FileKey="\$\(var.JavawFile\)"\s+ExeCommand="-jar &quot;\[#\$\(var.ServerFile\)\]&quot; --install"\s+Execute="commit" Impersonate="yes" Return="ignore"/);
  assert.match(wix, /Id="RemoveBundledDriver" FileKey="\$\(var.JavawFile\)"\s+ExeCommand="-jar &quot;\[#\$\(var.ServerFile\)\]&quot; --remove-bundled-driver"\s+Execute="deferred" Impersonate="yes" Return="ignore"/);
  assert.match(wix, /Action="RegisterBundledDriver" After="InstallFiles">NOT REMOVE="ALL"</);
  assert.match(wix, /Action="RemoveBundledDriver" Before="RemoveFiles">REMOVE="ALL" AND NOT UPGRADINGPRODUCTCODE</);
});

test('driver integration runs after installation and before file deletion, except on in-place upgrades', () => {
  const section = script.split('Section "Install"')[1].split('SectionEnd')[0];
  assert.match(section, /WriteUninstaller[\s\S]+WriteRegStr HKCU.+InstallPath[\s\S]+!insertmacro SteamVRDriver "--install"/);
  const helper = script.split('!macro SteamVRDriver operation')[1].split('!macroend')[0];
  for (const name of ['_JAVA_OPTIONS', 'JAVA_TOOL_OPTIONS', 'JDK_JAVA_OPTIONS', 'CLASSPATH']) {
    const clear = helper.indexOf('SetEnvironmentVariableW(w "' + name + '", p 0)');
    assert.ok(clear >= 0 && clear < helper.indexOf('nsExec::ExecToLog'));
  }
  assert.match(script, /nsExec::ExecToLog \/TIMEOUT=\d+ '"\$INSTDIR\\resources\\jre\\bin\\java\.exe" -jar "\$INSTDIR\\resources\\slimevr\.jar" \$\{operation\}'/);
  assert.match(script, /GetOptions\} \$0 "\/NSISUpgrade" \$1\s+\$\{If\} \$\{Errors\}\s+!insertmacro LockInstaller\s+\$\{Else\}\s+StrCpy \$IsUpgrade 1/);
  assert.match(uninstall.join('\n'), /!insertmacro CheckProgramFiles\n\$\{If\} \$IsUpgrade != 1\n!insertmacro SteamVRDriver "--remove-bundled-driver"\n\$\{EndIf\}\nClearErrors\n!include "\$\{UNINSTALL_FILES\}"/);
});

function finishRemoval(deleteError, exists) {
  assert.ok(deletion > 0);
  assert.equal(uninstall[deletion - 1], 'ClearErrors');
  const [, onError] = uninstall[deletion + 1].match(/^IfErrors (\w+)$/);
  const [, onPresent, onMissing] = uninstall[deletion + 2].match(
    /^IfFileExists "\$INSTDIR\\Uninstall\.exe" (\w+) (\w+)$/
  );
  const label = deleteError ? onError : exists ? onPresent : onMissing;
  const start = uninstall.indexOf(label + ':');
  assert.ok(start > deletion, 'missing branch ' + label);
  let status = 0;
  const removed = [];
  for (const line of uninstall.slice(start + 1)) {
    if (line.startsWith('SetErrorLevel ')) status = Number(line.split(' ')[1]);
    if (line === 'Abort') return { status, aborted: true, removed };
    if (line.startsWith('DeleteRegKey ') || line.startsWith('Delete '))
      removed.push(line);
  }
  return { status, aborted: false, removed };
}

test('NSIS keeps the shortcut and both uninstall keys on late delete failure or a remaining file', () => {
  assert.ok(uninstall.indexOf('!insertmacro CheckProgramFiles') >= 0);
  assert.ok(uninstall.indexOf('!insertmacro CheckProgramFiles') < deletion);
  assert.ok(
    !uninstall
      .slice(0, deletion)
      .some((line) => /^(DeleteRegKey|Delete )/.test(line))
  );
  for (const [error, exists] of [
    [true, true],
    [true, false],
    [false, true],
  ]) {
    assert.deepEqual(finishRemoval(error, exists), {
      status: 1603,
      aborted: true,
      removed: [],
    });
  }
});

test('NSIS reaches registration cleanup on confirmed removal, including an already absent file', () => {
  const result = finishRemoval(false, false);
  assert.equal(result.status, 0);
  assert.equal(result.aborted, false);
  assert.equal(result.removed.length, 3);
  assert.match(result.removed[0], /SMPROGRAMS/);
  assert.match(result.removed[1], /ARP_KEY/);
  assert.match(result.removed[2], /APP_KEY/);
});

test('NSIS runs the previous uninstaller from a private copy before replacing any program files', () => {
  const section = script.split('Section "Install"')[1].split('SectionEnd')[0];
  assert.doesNotMatch(section, /ExecWait.*\$ExistingDir\\Uninstall\.exe/);
  assert.match(
    section,
    /CopyFiles \/SILENT "\$ExistingDir\\Uninstall\.exe" "\$PLUGINSDIR"\s+IfErrors oldRemovalFailed\s+ExecWait '"\$PLUGINSDIR\\Uninstall\.exe" \/S \/NSISUpgrade _\?=\$ExistingDir' \$0\s+IfErrors oldRemovalFailed/
  );
  assert.match(
    section,
    /StrCmp \$0 0 0 oldRemovalFailed[\s\S]*StrCmp \$1 "" 0 oldRemovalFailed\s+IfFileExists "\$ExistingDir\\Uninstall\.exe" oldRemovalFailed oldRemovalDone\s+oldRemovalFailed:[\s\S]*?SetErrorLevel 1603\s+Abort\s+oldRemovalDone:[\s\S]*SetOutPath "\$INSTDIR"/
  );
});
