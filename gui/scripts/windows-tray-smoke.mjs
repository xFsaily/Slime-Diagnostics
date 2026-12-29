// Use the development Electron executable with a fresh, isolated --user-data-dir.
// Reserve the normal port for a loopback-only stub to avoid starting a real server.
import { app, Menu, dialog } from 'electron';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { checkReopenFiles } from './windows-reopen-checks.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { once } from 'node:events';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const profile = app.commandLine.getSwitchValue('user-data-dir');
const base = resolve(import.meta.dirname, '../../build');
const subdir = relative(base, profile);
assert.ok(subdir && !isAbsolute(subdir) && !subdir.startsWith('..'));
assert.ok(process.argv.includes('--skip-server-if-running'));
const scenario =
  process.argv.find((arg) => arg.startsWith('--scenario='))?.split('=')[1] ??
  (process.argv.includes('--choose-exit') ? 'exit' : 'tray');
const secondary = process.argv.includes('--second-launch');
const reopening =
  scenario === 'reopen' &&
  existsSync(join(profile, 'relaunch.pending')) &&
  !secondary;
const settings = join(profile, 'gui-settings.dat');
if (!reopening && !secondary) assert.ok(!existsSync(settings));
if (['offline', 'lost', 'timeout'].includes(scenario)) {
  writeFileSync(
    settings,
    JSON.stringify({ 'config.json': JSON.stringify({ useTray: true }) })
  );
}
delete process.env.ELECTRON_RENDERER_URL;
const log = (line) => appendFileSync(join(profile, 'test.log'), line + '\n');
function fail(error) {
  log(String(error?.stack ?? error));
  app.exit(2);
}
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
dialog.showErrorBox = (title, text) => fail(title + ' ' + text);
setTimeout(() => fail('Electron smoke test timed out'), 24000).unref();

const stub = createServer();
let online = !['offline', 'timeout'].includes(scenario);
let socket;
stub.on('upgrade', (request, client) => {
  client.on('error', () => {});
  if (!online || request.url !== '/') return client.destroy();
  const accept = createHash('sha1')
    .update(
      request.headers['sec-websocket-key'] +
        '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
    )
    .digest('base64');
  client.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
      accept +
      '\r\n\r\n'
  );
  client.resume();
  socket = client;
  log('WebSocket opened');
});
if (!secondary) {
  stub.listen(21112, '127.0.0.1');
  await once(stub, 'listening');
}
log(
  [
    scenario,
    secondary ? 'second' : reopening ? 'restarted' : 'first',
    process.pid,
  ].join(' ')
);

// Keep a real save pending briefly so the second Electron process arrives during
// shutdown. Do not alter Electron's single-instance or relaunch methods.
if (scenario === 'reopen' && !secondary && !reopening) {
  const uuid = randomUUID();
  writeFileSync(
    settings,
    JSON.stringify({ 'config.json': JSON.stringify({ uuid, useTray: true }) }),
    { flag: 'wx' }
  );
  const write = fs.writeFile;
  fs.writeFile = async (file, ...args) => {
    if (file === join(profile, '.window-state.json')) await delay(2200);
    return write(file, ...args);
  };
  syncBuiltinESMExports();
  app.once('second-instance', () => log('OK second-instance while exiting'));
  app.once('before-quit', () => {
    writeFileSync(
      join(profile, 'relaunch.pending'),
      JSON.stringify({ pid: process.pid, uuid }),
      { flag: 'wx' }
    );
    const next = spawn(
      process.execPath,
      [...process.argv.slice(1), '--second-launch'],
      {
        windowsHide: true,
        stdio: 'ignore',
      }
    );
    next.once('error', fail);
    next.once('exit', (code) => log('second-exit ' + next.pid + ' ' + code));
  });
}
if (reopening) {
  checkReopenFiles(profile);
  log('OK profile before replacement startup');
}
let tray;
const originalMenu = Menu.buildFromTemplate.bind(Menu);
Menu.buildFromTemplate = (items) => {
  if (['退出', 'Quit'].includes(items.at(-1)?.label)) tray = items;
  return originalMenu(items);
};
async function waitFor(test, label) {
  for (let i = 0; i < 80; i++) {
    if (await test()) return;
    await delay(65);
  }
  throw new Error(label);
}
async function check(win) {
  if (secondary)
    return fail('Second launch unexpectedly created another window');
  const js = (code) => win.webContents.executeJavaScript(code);
  const close = "document.querySelector('[data-window-action=close]')";
  const minimize = "document.querySelector('[data-window-action=minimize]')";
  const exit = scenario === 'exit';
  const radio = exit
    ? 'document.querySelector(\'input[name="exitType"][value="0"]\')'
    : 'document.querySelector(\'input[name="exitType"][value="1"]\')';
  if (online) await waitFor(() => !!socket, 'No connected WebSocket');
  await waitFor(() => js('!!' + close), 'No title bar');
  await delay(350);
  assert.ok(tray);
  log('Loaded desktop and tray');
  if (scenario === 'reopen') {
    log(
      reopening
        ? 'OK replacement window loaded'
        : 'Requesting exit and immediate reopen'
    );
    tray.at(-1).click();
    return;
  }
  if (scenario === 'frozen') {
    await js(
      'setTimeout(() => { const end = performance.now() + 6500; while (performance.now() < end) {} }, 0); true'
    );
    await delay(180);
    const at = Date.now();
    app.once('before-quit', () => {
      const elapsed = Date.now() - at;
      if (elapsed < 2350 || elapsed > 4500)
        return fail('Unexpected fallback timing ' + elapsed);
      log('OK frozen renderer fallback in ' + elapsed + ' ms');
    });
    win.close();
    return;
  }
  if (scenario === 'lost') {
    online = false;
    socket.destroy();
  }
  if (!online) {
    const state = scenario === 'offline' ? 'connecting' : scenario;
    if (scenario === 'timeout') await delay(9500);
    await waitFor(
      () => js("!!document.querySelector('[data-server-state=" + state + "]')"),
      'Missing server state ' + state
    );
    log('Verified server state ' + state);
    const at = Date.now();
    app.once('before-quit', () => {
      if (Date.now() - at >= 2300) return fail('Renderer did not request exit');
      log('OK disconnected close ignored saved tray preference');
    });
    if (scenario === 'offline') await js(close + '.click()');
    else win.close();
    return;
  }
  await js(minimize + '.click()');
  await waitFor(() => win.isMinimized(), 'taskbar minimize');
  tray[0].click();
  await waitFor(
    () => !win.isMinimized() && win.isVisible(),
    'restore minimized'
  );
  log('OK Minimize and restore');
  if (exit) win.close();
  else await js(close + '.click()');
  await waitFor(() => js('!!' + radio), 'tray preference prompt');
  if (exit) {
    await delay(3000);
    assert.ok(win.isVisible() && (await js('!!' + radio)));
    log('OK prompt still visible past close deadline');
  }
  await js(radio + '.click()');
  if (exit) log('Submitting explicit exit from native close prompt');
  await js(radio + '.form.requestSubmit()');
  if (exit) return; // Watchdog catches a hidden window or hanging exit.
  await waitFor(() => !win.isVisible() && !win.isMinimized(), 'first hide');
  log('OK First choice hides to tray');
  tray[0].click();
  await waitFor(() => win.isVisible(), 'restore hidden');
  win.close();
  await waitFor(() => !win.isVisible() && !win.isDestroyed(), 'native close');
  log('OK Native close follows preference');
  tray[0].click();
  await waitFor(() => win.isVisible(), 'restore hidden again');
  await js(close + '.click()');
  await waitFor(() => !win.isVisible() && !win.isDestroyed(), 'repeat hide');
  log('OK Title-bar close follows preference');
  assert.equal(stub.listening, true);
  log('Requesting exit through the tray menu alone');
  tray.at(-1).click();
}
app.on('browser-window-created', (_, win) => {
  win.setSkipTaskbar(true);
  win.setPosition(-10000, -10000);
  win.webContents.once('did-finish-load', () => check(win).catch(fail));
});
app.on('quit', (_, code) =>
  log(
    (secondary ? 'Second' : reopening ? 'Replacement' : 'Electron') +
      ' exit ' +
      code +
      ', external listener still running ' +
      stub.listening
  )
);
await import('../out/main/index.js');
