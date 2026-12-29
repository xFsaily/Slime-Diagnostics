import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../../', import.meta.url));
const { version } = JSON.parse(readFileSync(join(project, 'gui/package.json'), 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a three-part version');
const staging = join(project, 'build', 'diagnostics', 'windows-installer');
const application = join(staging, 'artifacts', 'win-unpacked');
const wix = join(staging, 'wix');
const output = join(staging, 'final');
const temporary = join(staging, 'wix-temp');
const installerSource = join(project, 'gui', 'electron', 'resources');
const registryKey =
  'Software\\dev.slimevr.SlimeVR.Beginner\\DiagnosticsInstaller';

mkdirSync(output, { recursive: true });
mkdirSync(temporary, { recursive: true });

const escapeXml = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;');
const hash = (value) =>
  createHash('sha256').update(value.toLowerCase()).digest('hex');
const fileId = (relative) => 'File_' + hash(relative).slice(0, 24);

function componentGuid(relative) {
  const hex = hash('tracker-diagnostics-msi:' + relative);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '5' + hex.slice(13, 16),
    'a' + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}

const components = [];
function directoryContents(relative) {
  const entries = readdirSync(join(application, relative), {
    withFileTypes: true,
  });
  const key = hash(relative).slice(0, 24);
  const componentId = 'Component_' + key;
  components.push(componentId);
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = join(relative, entry.name);
      return (
        '<File Id="' +
        fileId(file) +
        '" Source="' +
        escapeXml(join(application, file)) +
        '" KeyPath="no" />'
      );
    });
  const subdirectories = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const child = join(relative, entry.name);
      return (
        '<Directory Id="Dir_' +
        hash(child).slice(0, 24) +
        '" Name="' +
        escapeXml(entry.name) +
        '">\n' +
        directoryContents(child) +
        '\n</Directory>'
      );
    });
  return [
    '<Component Id="' +
      componentId +
      '" Guid="' +
      componentGuid(relative) +
      '" Win64="yes">',
    '<RegistryValue Root="HKCU" Key="' +
      registryKey +
      '" Name="' +
      key +
      '" Type="integer" Value="1" KeyPath="yes" />',
    ...files,
    '<RemoveFolder Id="Remove_' + key + '" On="uninstall" />',
    '</Component>',
    ...subdirectories,
  ].join('\n');
}

const directory = directoryContents('');
const payloadSource = join(output, 'payload.wxs');
writeFileSync(
  payloadSource,
  [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Wix xmlns="http://schemas.microsoft.com/wix/2006/wi"><Fragment>',
    '<DirectoryRef Id="INSTALLFOLDER">',
    directory,
    '</DirectoryRef><ComponentGroup Id="BeginnerPayload">',
    ...components.map((id) => '<ComponentRef Id="' + id + '" />'),
    '</ComponentGroup></Fragment></Wix>',
  ].join('\n')
);

const licenseFile = join(output, 'license.rtf');
const license = readFileSync(join(project, 'LICENSE-MIT'), 'utf8')
  .replaceAll('\\', '\\\\')
  .replaceAll('{', '\\{')
  .replaceAll('}', '\\}')
  .replace(/\r?\n/g, '\\par\n');
writeFileSync(
  licenseFile,
  '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\f0\\fs20 ' + license + '}'
);

function run(tool, args) {
  const result = spawnSync(join(wix, tool + '.exe'), args, {
    env: {
      ...process.env,
      WIX_TEMP: temporary,
      TEMP: temporary,
      TMP: temporary,
    },
    windowsHide: true,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run('candle', [
  '-nologo',
  '-arch',
  'x64',
  '-dAppVersion=' + version,
  '-dJavawFile=' + fileId(join('resources', 'jre', 'bin', 'javaw.exe')),
  '-dServerFile=' + fileId(join('resources', 'slimevr.jar')),
  '-dFileCheck=' + join(project, 'build', 'native', 'Release', 'DiagnosticsFileCheck.exe'),
  '-dAppIcon=' + join(installerSource, 'icons', 'icon.ico'),
  '-dLicenseFile=' + licenseFile,
  '-out',
  output + sep,
  join(installerSource, 'windows-diagnostics.wxs'),
  payloadSource,
]);

const installer = join(output, 'Slime-Diagnostics-' + version + '-Setup-x64.msi');
const validation = process.argv.includes('--skip-ice-validation')
  ? ['-sval']
  : [];
run('light', [
  '-nologo',
  '-ext',
  join(wix, 'WixUIExtension.dll'),
  '-cultures:zh-cn',
  ...validation,
  '-out',
  installer,
  join(output, 'windows-diagnostics.wixobj'),
  join(output, 'payload.wixobj'),
]);
console.log(installer);
