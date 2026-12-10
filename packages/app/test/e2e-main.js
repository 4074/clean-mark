'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { app, BrowserWindow, clipboard } = require('electron');

const fixtures = path.join(__dirname, '..', '..', 'lib', 'test', 'fixtures', 'images');
const resultArg = process.argv.find((arg) => arg.startsWith('--result-file='));
const resultFile = resultArg ? resultArg.slice('--result-file='.length) : null;

function writeResult(payload) {
  if (!resultFile) return;
  try {
    fs.writeFileSync(resultFile, JSON.stringify(payload, null, 2));
  } catch {
    // ignore
  }
}

async function countRedFromBuffer(buffer) {
  const { data, info } = await sharp(buffer).toColorspace('srgb').raw().toBuffer({ resolveWithObject: true });
  let count = 0;
  for (let y = 0; y < Math.min(info.height, 400); y++) {
    for (let x = 0; x < Math.min(info.width, 500); x++) {
      const i = (y * info.width + x) * info.channels;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r > 120 && r > g * 1.55 + 12 && r > b * 1.55 + 12) count++;
    }
  }
  return { count, width: info.width, height: info.height };
}

async function waitFor(predicate, label, timeoutMs = 15000, intervalMs = 80) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await predicate();
    if (lastValue) return lastValue;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out waiting for: ${label} (last=${JSON.stringify(lastValue)})`);
}

async function waitForMainWindow() {
  return waitFor(() => {
    const wins = BrowserWindow.getAllWindows();
    return wins.length > 0 ? wins[0] : null;
  }, 'BrowserWindow creation');
}

async function readClipboardPngBuffer() {
  const items = await clipboard.read();
  assert.ok(items.length > 0, '剪贴板中应至少有一项内容');
  const pngItem = items.find((item) => item.types.includes('image/png'));
  assert.ok(pngItem, `剪贴板应包含 image/png，实际类型：${JSON.stringify(items.map((i) => i.types))}`);
  const blob = await pngItem.getType('image/png');
  const arrayBuffer = await blob.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'cleanmark-e2e-userdata-'));
app.setPath('userData', tempUserData);

// 启动真实应用主进程代码
require('../src/main');

async function runE2e() {
  const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'cleanmark-e2e-files-'));
  const consoleErrors = [];
  const pageErrors = [];

  try {
    await app.whenReady();
    const win = await waitForMainWindow();

    win.webContents.on('console-message', (_event, level, message) => {
      // level 3 = error in Electron
      if (level >= 3) consoleErrors.push(message);
    });
    win.webContents.on('render-process-gone', (_event, details) => {
      pageErrors.push(`render-process-gone: ${JSON.stringify(details)}`);
    });

    if (win.webContents.isLoading()) {
      await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));
    }

    const exec = (code) => win.webContents.executeJavaScript(code, true);

    // 1. 验证初始空状态 UI
    const initialUi = await exec(`(() => ({
      emptyHidden: document.getElementById('emptyView').hidden,
      workspaceHidden: document.getElementById('workspace').hidden,
      hasChooseFilesBtn: Boolean(document.getElementById('chooseFilesBtn')),
      hasChooseFolderBtn: Boolean(document.getElementById('chooseFolderBtn')),
      hasCopyBtn: Boolean(document.getElementById('copyOutputBtn')),
      hasCopyApi: typeof window.cleanmark.copyOutputImage === 'function',
    }))()`);
    assert.equal(initialUi.emptyHidden, false);
    assert.equal(initialUi.workspaceHidden, true);
    assert.equal(initialUi.hasChooseFilesBtn, true);
    assert.equal(initialUi.hasChooseFolderBtn, true);
    assert.equal(initialUi.hasCopyBtn, true);
    assert.equal(initialUi.hasCopyApi, true);

    // 准备测试图片
    const fixtureEntries = (await fsp.readdir(fixtures)).sort();
    const dirA = path.join(tempRoot, 'dir-a');
    const dirB = path.join(tempRoot, 'dir-b');
    await fsp.mkdir(dirA, { recursive: true });
    await fsp.mkdir(dirB, { recursive: true });

    const fileA = path.join(dirA, fixtureEntries[0]);
    const fileB = path.join(dirB, fixtureEntries[1]);
    const cleanFile = path.join(dirA, 'plain-black.png');
    await fsp.copyFile(path.join(fixtures, fixtureEntries[0]), fileA);
    await fsp.copyFile(path.join(fixtures, fixtureEntries[1]), fileB);
    await sharp({
      create: { width: 160, height: 120, channels: 3, background: { r: 12, g: 12, b: 12 } },
    })
      .png()
      .toFile(cleanFile);

    const originalMetaA = await sharp(fileA).metadata();
    const originalBytesA = await fsp.readFile(fileA);

    // 2. 单文件模式：通过真实 IPC inputs:open 载入单张水印图片
    win.webContents.send('inputs:open', [fileA]);

    await waitFor(
      () => exec(`!document.getElementById('workspace').hidden && document.getElementById('folderName').textContent === ${JSON.stringify(path.basename(fileA))}`),
      'single file workspace load'
    );

    const singleBeforeState = await exec(`(() => ({
      sourceLabel: document.getElementById('sourceLabel').textContent,
      outputLabel: document.getElementById('outputLabel').textContent,
      outputName: document.getElementById('outputName').textContent,
      folderIconHidden: document.getElementById('sourceIconFolder').hasAttribute('hidden'),
      fileIconHidden: document.getElementById('sourceIconFile').hasAttribute('hidden'),
      copyBtnHidden: document.getElementById('copyOutputBtn').hidden,
    }))()`);
    assert.equal(singleBeforeState.sourceLabel, '当前图片');
    assert.equal(singleBeforeState.outputLabel, '输出文件');
    assert.ok(singleBeforeState.outputName.includes('-transformed'));
    assert.equal(singleBeforeState.folderIconHidden, true);
    assert.equal(singleBeforeState.fileIconHidden, false);
    assert.equal(singleBeforeState.copyBtnHidden, true, '处理前复制按钮应隐藏');

    // 3. 点击「开始去除水印」按钮
    await exec(`document.getElementById('processBtn').click()`);

    await waitFor(
      () => exec(`document.getElementById('runState').textContent === '已完成' && !document.getElementById('copyOutputBtn').hidden`),
      'single file processing completion'
    );

    const singleAfterState = await exec(`(() => ({
      outputPath: document.getElementById('inspectOutputPath').textContent,
      compareVisible: !document.getElementById('compareControls').hidden,
      afterLoaded: document.getElementById('afterImg').complete && document.getElementById('afterImg').naturalWidth > 0,
      errorToasts: Array.from(document.querySelectorAll('.toast.error')).map((el) => el.textContent),
    }))()`);
    assert.equal(singleAfterState.errorToasts.length, 0, `不应有错误提示：${JSON.stringify(singleAfterState.errorToasts)}`);
    assert.equal(singleAfterState.compareVisible, true);
    assert.ok(fs.existsSync(singleAfterState.outputPath), '输出文件应已生成');
    assert.deepEqual(await fsp.readFile(fileA), originalBytesA, '原文件不应被修改');

    // 4. 点击真实「复制图片」按钮并验证系统剪贴板
    clipboard.clear();
    await exec(`document.getElementById('copyOutputBtn').click()`);

    const copyUiState = await waitFor(
      () =>
        exec(`(() => {
          const btn = document.getElementById('copyOutputBtn');
          const errors = Array.from(document.querySelectorAll('.toast.error')).map((el) => el.textContent);
          if (errors.length > 0) return { error: errors[0] };
          if (btn.classList.contains('copied')) {
            return {
              text: document.getElementById('copyOutputText').textContent,
              copyIconHidden: btn.querySelector('.copy-icon').hasAttribute('hidden'),
              copiedIconHidden: btn.querySelector('.copied-icon').hasAttribute('hidden'),
            };
          }
          return null;
        })()`),
      'copy button feedback'
    );

    assert.equal(copyUiState.error, undefined, `点击复制按钮报错：${copyUiState.error}`);
    assert.equal(copyUiState.text, '已复制');
    assert.equal(copyUiState.copyIconHidden, true, '复制成功后 copy 图标应隐藏');
    assert.equal(copyUiState.copiedIconHidden, false, '复制成功后勾选图标应显示');

    const copiedPng = await readClipboardPngBuffer();
    const copiedStats = await countRedFromBuffer(copiedPng);
    assert.equal(copiedStats.width, originalMetaA.width, '剪贴板图片宽度应与原图一致');
    assert.equal(copiedStats.height, originalMetaA.height, '剪贴板图片高度应与原图一致');
    assert.equal(copiedStats.count, 0, '剪贴板中的图片应已去除红色水印');

    // 5. 多文件模式（跨目录 + 无水印图）处理与复制
    win.webContents.send('inputs:open', [fileB, cleanFile]);
    await waitFor(
      () => exec(`document.getElementById('sourceLabel').textContent === '当前文件' && document.getElementById('statCount').textContent === '2'`),
      'multi-file load'
    );

    await exec(`document.getElementById('processBtn').click()`);
    await waitFor(
      () => exec(`document.getElementById('runState').textContent === '已完成' && document.getElementById('statDone').textContent === '2'`),
      'multi-file processing'
    );

    // 切换到无水印图片并测试复制
    await exec(`(() => {
      const rows = Array.from(document.querySelectorAll('.file-row'));
      const cleanRow = rows.find((row) => row.dataset.path === ${JSON.stringify(path.resolve(cleanFile))});
      if (!cleanRow) throw new Error('cleanRow not found');
      cleanRow.click();
    })()`);

    await waitFor(
      () => exec(`document.getElementById('inspectName').textContent === 'plain-black.png' && !document.getElementById('copyOutputBtn').hidden`),
      'select clean file in multi-file list'
    );

    clipboard.clear();
    await exec(`document.getElementById('copyOutputBtn').click()`);
    const cleanCopyState = await waitFor(
      () =>
        exec(`(() => {
          const btn = document.getElementById('copyOutputBtn');
          const errors = Array.from(document.querySelectorAll('.toast.error')).map((el) => el.textContent);
          if (errors.length > 0) return { error: errors[0] };
          return btn.classList.contains('copied') ? { ok: true } : null;
        })()`),
      'copy clean file'
    );
    assert.equal(cleanCopyState.error, undefined, `复制无水印图片报错：${cleanCopyState.error}`);
    const cleanCopiedPng = await readClipboardPngBuffer();
    const cleanCopiedMeta = await sharp(cleanCopiedPng).metadata();
    assert.equal(cleanCopiedMeta.width, 160);
    assert.equal(cleanCopiedMeta.height, 120);

    // 6. 切换回文件夹模式验证 UI 还原
    win.webContents.send('inputs:open', [fixtures]);
    await waitFor(
      () => exec(`document.getElementById('sourceLabel').textContent === '当前文件夹' && document.getElementById('statCount').textContent === '2'`),
      'folder mode switch'
    );
    const folderUi = await exec(`(() => ({
      folderIconHidden: document.getElementById('sourceIconFolder').hasAttribute('hidden'),
      fileIconHidden: document.getElementById('sourceIconFile').hasAttribute('hidden'),
      outputLabel: document.getElementById('outputLabel').textContent,
    }))()`);
    assert.equal(folderUi.folderIconHidden, false);
    assert.equal(folderUi.fileIconHidden, true);
    assert.equal(folderUi.outputLabel, '输出文件夹');

    assert.equal(consoleErrors.length, 0, `Renderer console errors: ${JSON.stringify(consoleErrors)}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${JSON.stringify(pageErrors)}`);

    const message = '✓ app E2E：单文件/多文件/文件夹加载、去水印处理、点击复制按钮及剪贴板图片校验全部通过';
    console.log(message);
    writeResult({ ok: true, message });
    app.exit(0);
  } catch (error) {
    const errText = error && error.stack ? error.stack : String(error);
    console.error('✗ app E2E failed:', errText);
    writeResult({ ok: false, error: errText });
    app.exit(1);
  } finally {
    await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    await fsp.rm(tempUserData, { recursive: true, force: true }).catch(() => {});
  }
}

process.on('uncaughtException', (error) => {
  const errText = error && error.stack ? error.stack : String(error);
  console.error('✗ E2E uncaughtException:', errText);
  writeResult({ ok: false, error: `uncaughtException: ${errText}` });
  app.exit(1);
});

process.on('unhandledRejection', (error) => {
  const errText = error && error.stack ? error.stack : String(error);
  console.error('✗ E2E unhandledRejection:', errText);
  writeResult({ ok: false, error: `unhandledRejection: ${errText}` });
  app.exit(1);
});

runE2e();
