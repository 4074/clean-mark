'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { promises: fs } = require('node:fs');
const sharp = require('sharp');
const { add, clean, has } = require('../dist');

const fixtures = path.join(__dirname, 'fixtures', 'images');
const artifactsRoot = path.resolve(
  process.env.CLEANMARK_TEST_ARTIFACTS || path.join(__dirname, '..', '..', '..', 'test-artifacts')
);
const cleanDir = path.join(artifactsRoot, 'lib', 'clean');
const addDir = path.join(artifactsRoot, 'lib', 'add');
const redPixel = (r, g, b) => r > 120 && r > g * 1.55 + 12 && r > b * 1.55 + 12;

async function save(directory, name, data) {
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, name), data);
}

async function measureLabelMargins(buffer) {
  const { data, info } = await sharp(buffer).toColorspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const red = { minX: info.width, minY: info.height, maxX: -1, maxY: -1 };
  const white = { minX: info.width, minY: info.height, maxX: -1, maxY: -1 };

  for (let y = 0; y < Math.min(info.height, 220); y++) {
    for (let x = 0; x < Math.min(info.width, 400); x++) {
      const i = (y * info.width + x) * info.channels;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r > 140 && r > g * 1.4 && r > b * 1.4) {
        red.minX = Math.min(red.minX, x);
        red.maxX = Math.max(red.maxX, x);
        red.minY = Math.min(red.minY, y);
        red.maxY = Math.max(red.maxY, y);
      }
      if (r > 210 && g > 210 && b > 210) {
        white.minX = Math.min(white.minX, x);
        white.maxX = Math.max(white.maxX, x);
        white.minY = Math.min(white.minY, y);
        white.maxY = Math.max(white.maxY, y);
      }
    }
  }

  assert.ok(red.maxX >= 0 && white.maxX >= 0, '应能测量到标签和文字');
  return {
    labelWidth: red.maxX - red.minX + 1,
    labelHeight: red.maxY - red.minY + 1,
    textWidth: white.maxX - white.minX + 1,
    textHeight: white.maxY - white.minY + 1,
    left: white.minX - red.minX,
    right: red.maxX - white.maxX,
    top: white.minY - red.minY,
    bottom: red.maxY - white.maxY,
    imageLeft: red.minX,
    imageTop: red.minY,
    imageRight: info.width - 1 - red.maxX,
    imageBottom: info.height - 1 - red.maxY,
  };
}

async function measureLabelWidths(buffer) {
  const { data, info } = await sharp(buffer).toColorspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const groups = [];
  let current = null;

  for (let y = 0; y < Math.min(info.height, 500); y++) {
    let minX = info.width;
    let maxX = -1;
    for (let x = 0; x < Math.min(info.width, 600); x++) {
      const i = (y * info.width + x) * info.channels;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r > 140 && r > g * 1.4 && r > b * 1.4) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
      }
    }
    if (maxX < 0) {
      current = null;
      continue;
    }
    if (!current) {
      current = { minX, maxX };
      groups.push(current);
    } else {
      current.minX = Math.min(current.minX, minX);
      current.maxX = Math.max(current.maxX, maxX);
    }
  }

  return groups.map((group) => group.maxX - group.minX + 1);
}

async function pixelAt(buffer, x, y) {
  const { data, info } = await sharp(buffer).toColorspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
}

async function countRed(buffer, maxX = 500, maxY = 400) {
  const { data, info } = await sharp(buffer).toColorspace('srgb').raw().toBuffer({ resolveWithObject: true });
  let count = 0;
  for (let y = 0; y < Math.min(info.height, maxY); y++) {
    for (let x = 0; x < Math.min(info.width, maxX); x++) {
      const i = (y * info.width + x) * info.channels;
      if (redPixel(data[i], data[i + 1], data[i + 2])) count++;
    }
  }
  return count;
}

async function main() {
  await fs.rm(cleanDir, { recursive: true, force: true });
  await fs.rm(addDir, { recursive: true, force: true });
  await fs.mkdir(cleanDir, { recursive: true });
  await fs.mkdir(addDir, { recursive: true });

  const original = await fs.readFile(path.join(fixtures, 'ALI35A.png'));
  assert.equal(await has(original), true, '示例图应检测到水印');

  const result = await clean(original);
  assert.equal(result.detected, true);
  assert.equal(result.watermarks.length, 2);
  assert.equal(await countRed(result.data), 0, '清除后左上角不应残留红色');
  assert.equal(await has(result.data), false, '清除后不应再检测到水印');
  await save(cleanDir, 'ALI35A.before.png', original);
  await save(cleanDir, 'ALI35A.clean.png', result.data);
  console.log('✓ has / clean：示例图识别到 2 处水印，清除后无残留');

  const second = await fs.readFile(path.join(fixtures, 'ALI36A+B.png'));
  const secondResult = await clean(second);
  assert.equal(secondResult.detected, true);
  assert.equal(secondResult.watermarks.length, 2);
  assert.equal(await countRed(secondResult.data), 0);
  await save(cleanDir, 'ALI36A+B.before.png', second);
  await save(cleanDir, 'ALI36A+B.clean.png', secondResult.data);
  console.log('✓ clean：第二张示例图同样通过');

  const cleanCanvas = await sharp({
    create: { width: 900, height: 1200, channels: 3, background: '#080808' },
  }).png().toBuffer();
  assert.equal(await has(cleanCanvas), false);
  const untouched = await clean(cleanCanvas);
  assert.equal(untouched.detected, false);
  assert.equal(Buffer.compare(untouched.data, cleanCanvas), 0, '无水印时应原样返回 Buffer');
  await save(cleanDir, 'canvas.clean.png', untouched.data);
  console.log('✓ has / clean：无水印图片原样返回');

  const watermarked = await add(cleanCanvas, {
    labels: ['ALI99A', 'ALI99B'],
    margin: 16,
    fontSize: 34,
  });
  assert.equal(await has(watermarked), true, 'add 后应检测到水印');
  await save(addDir, 'canvas.added.png', watermarked);

  const single = await add(cleanCanvas, { labels: ['ALI99A'], fontSize: 34 });
  await save(addDir, 'canvas.single.added.png', single);
  const margins = await measureLabelMargins(single);
  for (const [a, b] of [
    [margins.left, margins.right],
    [margins.top, margins.bottom],
    [margins.left, margins.top],
    [margins.right, margins.bottom],
  ]) {
    assert.ok(Math.abs(a - b) <= 2, `文字四周留白应一致，实际 ${JSON.stringify(margins)}`);
  }
  console.log(`✓ add：文字四周留白一致（${margins.left}/${margins.right}/${margins.top}/${margins.bottom}px）`);

  const customFont = await add(cleanCanvas, {
    labels: ['ALI99A'],
    fontSize: 34,
    fontFamily: 'Georgia, serif',
  });
  await save(addDir, 'canvas.single.georgia.png', customFont);
  const customMargins = await measureLabelMargins(customFont);
  for (const [a, b] of [
    [customMargins.left, customMargins.right],
    [customMargins.top, customMargins.bottom],
    [customMargins.left, customMargins.top],
    [customMargins.right, customMargins.bottom],
  ]) {
    assert.ok(Math.abs(a - b) <= 2, `自定义字体留白应一致，实际 ${JSON.stringify(customMargins)}`);
  }
  assert.equal(await has(customFont), true);
  console.log(`✓ add：fontFamily 生效且四周留白一致（${customMargins.left}/${customMargins.right}/${customMargins.top}/${customMargins.bottom}px）`);

  const sized = await add(cleanCanvas, {
    labels: ['ALI99A'],
    fontSize: 34,
    margin: 60,
    padding: 40,
  });
  await save(addDir, 'canvas.single.margin-padding.png', sized);
  const sizedMargins = await measureLabelMargins(sized);
  for (const key of ['left', 'right', 'top', 'bottom']) {
    assert.ok(Math.abs(sizedMargins[key] - 40) <= 2, `padding 应为 40px，实际 ${JSON.stringify(sizedMargins)}`);
  }
  for (const key of ['imageLeft', 'imageTop']) {
    assert.ok(Math.abs(sizedMargins[key] - 60) <= 1, `margin 应为 60px，实际 ${JSON.stringify(sizedMargins)}`);
  }
  console.log(`✓ add：margin=60px，padding=40px 生效`);

  const square = await add(cleanCanvas, {
    labels: ['RADIUS'],
    fontSize: 34,
    margin: 40,
    padding: 20,
    radius: 0,
  });
  await save(addDir, 'canvas.radius-0.png', square);
  const squareMargins = await measureLabelMargins(square);
  const squareCorner = await pixelAt(square, squareMargins.imageLeft, squareMargins.imageTop);
  assert.ok(redPixel(...squareCorner), `radius=0 时左上角应为直角，实际 ${squareCorner}`);

  const rounded = await add(cleanCanvas, {
    labels: ['RADIUS'],
    fontSize: 34,
    margin: 40,
    padding: 20,
    radius: 30,
  });
  await save(addDir, 'canvas.radius-30.png', rounded);
  const roundedMargins = await measureLabelMargins(rounded);
  const roundedCorner = await pixelAt(rounded, roundedMargins.imageLeft, roundedMargins.imageTop);
  assert.ok(!redPixel(...roundedCorner), `radius=30 时左上角应为圆角，实际 ${roundedCorner}`);
  const roundedEdge = await pixelAt(
    rounded,
    roundedMargins.imageLeft,
    roundedMargins.imageTop + Math.floor(roundedMargins.labelHeight / 2)
  );
  assert.ok(redPixel(...roundedEdge), `圆角标签左边缘应为红色，实际 ${roundedEdge}`);
  console.log('✓ add：radius=0 直角、radius=30 圆角均生效');

  const uneven = await add(cleanCanvas, {
    labels: ['A', 'LONGER'],
    fontSize: 34,
    margin: 40,
    padding: 20,
    radius: 0,
  });
  await save(addDir, 'canvas.width-default.png', uneven);
  const unevenWidths = await measureLabelWidths(uneven);
  assert.equal(unevenWidths.length, 2);
  assert.notEqual(unevenWidths[0], unevenWidths[1], '默认标签宽度应按文字变化');

  const even = await add(cleanCanvas, {
    labels: ['A', 'LONGER'],
    fontSize: 34,
    margin: 40,
    padding: 20,
    radius: 0,
    sameWidth: true,
  });
  await save(addDir, 'canvas.same-width.png', even);
  const evenWidths = await measureLabelWidths(even);
  assert.equal(evenWidths.length, 2);
  assert.equal(evenWidths[0], evenWidths[1], 'sameWidth 应统一标签宽度');
  console.log(`✓ add：sameWidth 统一标签宽度（${evenWidths.join('/')}px）`);

  const cleaned = await clean(watermarked);
  assert.equal(cleaned.detected, true);
  assert.equal(cleaned.watermarks.length, 2);
  assert.equal(await countRed(cleaned.data), 0);
  assert.equal(await has(cleaned.data), false);
  await save(addDir, 'canvas.added.clean.png', cleaned.data);
  console.log('✓ add / has / clean：添加双标签后可再次识别并清除');

  // 在真实商品图（已清除原水印）上重新添加标签，再清除，方便人工对比。
  const addedOnPhoto = await add(result.data, {
    labels: ['ALI35A', 'ALI35B'],
    margin: 16,
    gap: 8,
    fontSize: 34,
  });
  assert.equal(await has(addedOnPhoto), true);
  const cleanedPhoto = await clean(addedOnPhoto);
  assert.equal(cleanedPhoto.detected, true);
  assert.equal(cleanedPhoto.watermarks.length, 2);
  assert.equal(await countRed(cleanedPhoto.data), 0);
  await save(addDir, 'ALI35A.added.png', addedOnPhoto);
  await save(addDir, 'ALI35A.added.clean.png', cleanedPhoto.data);
  console.log('✓ add / clean：真实商品图重新添加并再次清除');

  const jpeg = await sharp(cleanCanvas).jpeg().toBuffer();
  const jpegWatermarked = await add(jpeg, { labels: ['JPEG'], fontSize: 30 });
  assert.equal((await sharp(jpegWatermarked).metadata()).format, 'jpeg');
  assert.equal(await has(jpegWatermarked), true);
  await save(addDir, 'canvas.added.jpg', jpegWatermarked);
  console.log('✓ add：JPEG 输入保持 JPEG 输出');

  console.log(`\n全部 lib 测试通过。测试产物：${artifactsRoot}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
