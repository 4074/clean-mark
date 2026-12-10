'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const {
  getOutputFilePath,
  scanInputs,
  processFolder,
  processFiles,
} = require('../src/processor');

const fixtures = path.join(__dirname, '..', '..', 'lib', 'test', 'fixtures', 'images');
const artifactsRoot = path.resolve(
  process.env.CLEANMARK_TEST_ARTIFACTS || path.join(__dirname, '..', '..', '..', 'test-artifacts')
);
const outputDir = path.join(artifactsRoot, 'app', 'clean');

async function countRed(filePath) {
  const { data, info } = await sharp(filePath).toColorspace('srgb').raw().toBuffer({ resolveWithObject: true });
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
  return count;
}

async function testFolderProcessing() {
  await fsp.rm(outputDir, { recursive: true, force: true });
  await fsp.mkdir(outputDir, { recursive: true });

  const folderScan = await scanInputs([fixtures]);
  assert.equal(folderScan.mode, 'folder');
  assert.equal(folderScan.images.length, 2);

  const summary = await processFolder({
    folderPath: fixtures,
    outputDir,
    images: [],
    onProgress: () => {},
  });

  assert.equal(summary.total, 2);
  assert.equal(summary.watermarked, 2);
  assert.equal(summary.failed, 0);

  for (const item of summary.items) {
    assert.equal(item.status, 'done');
    assert.equal(item.watermarks.length, 2);
    assert.equal(await countRed(item.outputPath), 0, `${item.relativePath} 仍有红色残留`);
  }

  console.log(`✓ app integration：processor 通过 @winten/watermark 清除两张图各 2 处水印；产物：${outputDir}`);
}

async function testFileSupport() {
  assert.equal(
    getOutputFilePath('/tmp/demo/photo.png'),
    path.resolve('/tmp/demo/photo-transformed.png')
  );
  assert.equal(
    getOutputFilePath('/tmp/demo/my.item.v2.JPG'),
    path.resolve('/tmp/demo/my.item.v2-transformed.JPG')
  );

  const fixtureEntries = (await fsp.readdir(fixtures)).sort();
  assert.ok(fixtureEntries.length >= 2, '需要至少两张示例图');

  const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'cleanmark-files-test-'));
  try {
    const dirA = path.join(tempRoot, 'dir-a');
    const dirB = path.join(tempRoot, 'dir-b');
    await fsp.mkdir(dirA, { recursive: true });
    await fsp.mkdir(dirB, { recursive: true });

    const fileA = path.join(dirA, fixtureEntries[0]);
    const fileB = path.join(dirB, fixtureEntries[1]);
    const cleanFile = path.join(dirA, 'plain-black.png');
    const unsupportedFile = path.join(dirA, 'notes.txt');

    await fsp.copyFile(path.join(fixtures, fixtureEntries[0]), fileA);
    await fsp.copyFile(path.join(fixtures, fixtureEntries[1]), fileB);
    await sharp({
      create: { width: 120, height: 120, channels: 3, background: { r: 12, g: 12, b: 12 } },
    })
      .png()
      .toFile(cleanFile);
    await fsp.writeFile(unsupportedFile, 'not an image');

    // 1. 不支持的单文件报错
    await assert.rejects(() => scanInputs([unsupportedFile]), /不支持的文件格式/);

    // 2. 单文件扫描与处理
    const singleScan = await scanInputs([fileA]);
    assert.equal(singleScan.mode, 'files');
    assert.equal(singleScan.images.length, 1);
    assert.equal(singleScan.sameParentDir, true);
    assert.equal(singleScan.outputPath, getOutputFilePath(fileA));

    const originalBytesA = await fsp.readFile(fileA);
    const singleSummary = await processFiles({ images: singleScan.images });
    assert.equal(singleSummary.total, 1);
    assert.equal(singleSummary.watermarked, 1);
    assert.equal(singleSummary.failed, 0);
    assert.equal(singleSummary.outputPath, getOutputFilePath(fileA));
    assert.equal(await countRed(singleSummary.outputPath), 0, '单文件清除后不应有红色残留');
    assert.deepEqual(await fsp.readFile(fileA), originalBytesA, '不应覆盖原始文件');

    // 3. 多文件（含不同目录、重复项、忽略的非图片文件）
    const multiScan = await scanInputs([fileB, cleanFile, fileB, unsupportedFile]);
    assert.equal(multiScan.mode, 'files');
    assert.equal(multiScan.images.length, 2);
    assert.equal(multiScan.ignoredCount, 1);
    assert.equal(multiScan.sameParentDir, false);
    assert.equal(multiScan.outputPath, null);

    const multiSummary = await processFiles({ images: multiScan.images });
    assert.equal(multiSummary.total, 2);
    assert.equal(multiSummary.completed, 2);
    assert.equal(multiSummary.watermarked, 1);
    assert.equal(multiSummary.noWatermark, 1);
    assert.equal(multiSummary.failed, 0);

    const itemB = multiSummary.items.find((item) => item.path === path.resolve(fileB));
    const itemClean = multiSummary.items.find((item) => item.path === path.resolve(cleanFile));
    assert.ok(itemB && itemB.status === 'done');
    assert.equal(itemB.outputPath, getOutputFilePath(fileB));
    assert.equal(await countRed(itemB.outputPath), 0, '多文件模式下水印应被彻底清除');

    assert.ok(itemClean && itemClean.status === 'skipped');
    assert.equal(itemClean.outputPath, getOutputFilePath(cleanFile));
    assert.deepEqual(await fsp.readFile(itemClean.outputPath), await fsp.readFile(cleanFile));

    // 4. 混合拖入文件夹与单文件（去重）
    const mixedScan = await scanInputs([dirB, fileA, fileB]);
    assert.equal(mixedScan.mode, 'files');
    assert.ok(mixedScan.images.some((img) => img.path === path.resolve(fileA)));
    assert.ok(mixedScan.images.some((img) => img.path === path.resolve(fileB)));
    const uniquePaths = new Set(mixedScan.images.map((img) => img.path));
    assert.equal(uniquePaths.size, mixedScan.images.length);

    console.log('✓ app integration：单文件、多文件、跨目录与混合输入扫描及处理全部通过');
  } finally {
    await fsp.rm(tempRoot, { recursive: true, force: true });
  }
}

async function main() {
  await testFolderProcessing();
  await testFileSupport();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
