'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { clean } = require('@winten/watermark');

const SUPPORTED_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.jfif',
  '.png',
  '.webp',
  '.tif',
  '.tiff',
  '.avif',
]);

const FORMAT_BY_EXTENSION = {
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.jfif': 'jpeg',
  '.png': 'png',
  '.webp': 'webp',
  '.tif': 'tiff',
  '.tiff': 'tiff',
  '.avif': 'avif',
};

const OUTPUT_SUFFIX = '-transformed';

function isImageFile(filePath) {
  return SUPPORTED_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function getOutputDirectory(folderPath) {
  const resolved = path.resolve(folderPath);
  const parsed = path.parse(resolved);
  return path.join(parsed.dir, `${parsed.name}${OUTPUT_SUFFIX}`);
}

function getOutputFilePath(filePath) {
  const resolved = path.resolve(filePath);
  const parsed = path.parse(resolved);
  return path.join(parsed.dir, `${parsed.name}${OUTPUT_SUFFIX}${parsed.ext}`);
}

function naturalCompare(a, b) {
  return a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' });
}

function createImageEntry(fullPath, stat, baseFolder = null) {
  const name = path.basename(fullPath);
  const extension = path.extname(name).toLowerCase();
  const relativePath = baseFolder ? path.relative(baseFolder, fullPath) : name;
  return {
    path: fullPath,
    relativePath,
    name,
    extension,
    format: FORMAT_BY_EXTENSION[extension],
    size: stat.size,
    mtimeMs: stat.mtimeMs,
  };
}

async function collectImageFiles(folderPath, baseFolder = folderPath, results = []) {
  const entries = await fsp.readdir(folderPath, { withFileTypes: true });
  entries.sort((a, b) => naturalCompare(a.name, b.name));

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.name === 'node_modules') continue;

    const fullPath = path.join(folderPath, entry.name);

    if (entry.isDirectory()) {
      await collectImageFiles(fullPath, baseFolder, results);
    } else if (entry.isFile() && isImageFile(fullPath)) {
      const stat = await fsp.stat(fullPath);
      results.push(createImageEntry(fullPath, stat, baseFolder));
    }
  }

  return results;
}

async function scanFolder(folderPath) {
  const resolved = path.resolve(folderPath);
  const stat = await fsp.stat(resolved);
  if (!stat.isDirectory()) {
    throw new Error('请选择一个文件夹，而不是单个文件。');
  }

  const images = await collectImageFiles(resolved);
  const outputDir = getOutputDirectory(resolved);
  return {
    mode: 'folder',
    folderPath: resolved,
    folderName: path.basename(resolved),
    sourceName: path.basename(resolved),
    sourcePath: resolved,
    outputDir,
    outputName: path.basename(outputDir),
    outputPath: null,
    sameParentDir: true,
    ignoredCount: 0,
    images,
  };
}

async function scanInputs(inputPaths) {
  const rawList = Array.isArray(inputPaths) ? inputPaths : [inputPaths];
  const uniquePaths = [];
  const seenInputs = new Set();

  for (const rawPath of rawList) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
    const resolved = path.resolve(rawPath);
    if (seenInputs.has(resolved)) continue;
    seenInputs.add(resolved);
    uniquePaths.push(resolved);
  }

  if (uniquePaths.length === 0) {
    throw new Error('请选择图片或文件夹。');
  }

  if (uniquePaths.length === 1) {
    const stat = await fsp.stat(uniquePaths[0]);
    if (stat.isDirectory()) {
      return scanFolder(uniquePaths[0]);
    }
  }

  const imageMap = new Map();
  let ignoredCount = 0;
  let hasDirectory = false;

  for (const targetPath of uniquePaths) {
    const stat = await fsp.stat(targetPath);
    if (stat.isDirectory()) {
      hasDirectory = true;
      const folderImages = await collectImageFiles(targetPath);
      for (const image of folderImages) {
        if (!imageMap.has(image.path)) {
          imageMap.set(image.path, image);
        }
      }
    } else if (stat.isFile()) {
      if (isImageFile(targetPath)) {
        if (!imageMap.has(targetPath)) {
          imageMap.set(targetPath, createImageEntry(targetPath, stat, null));
        }
      } else {
        ignoredCount++;
      }
    }
  }

  const images = Array.from(imageMap.values()).sort(
    (a, b) => naturalCompare(a.name, b.name) || naturalCompare(a.path, b.path)
  );

  if (images.length === 0 && !hasDirectory) {
    throw new Error('不支持的文件格式，支持 JPG、PNG、WEBP、TIFF 和 AVIF。');
  }

  const parentDirs = Array.from(new Set(images.map((image) => path.dirname(image.path))));
  const sameParentDir = parentDirs.length <= 1;

  if (!sameParentDir) {
    for (const image of images) {
      image.relativePath = path.join(path.basename(path.dirname(image.path)), image.name);
    }
  }

  const singleImage = images.length === 1 ? images[0] : null;
  const outputPath = singleImage ? getOutputFilePath(singleImage.path) : null;
  const outputDir = parentDirs[0] || path.dirname(uniquePaths[0]);

  let sourceName;
  let sourcePath;
  let outputName;

  if (singleImage) {
    sourceName = singleImage.name;
    sourcePath = singleImage.path;
    outputName = path.basename(outputPath);
  } else if (images.length === 0) {
    sourceName = `已选 ${uniquePaths.length} 个项目`;
    sourcePath = path.dirname(uniquePaths[0]);
    outputName = '原文件同目录';
  } else if (sameParentDir) {
    sourceName = `已选 ${images.length} 张图片`;
    sourcePath = parentDirs[0];
    outputName = path.basename(parentDirs[0]) || parentDirs[0];
  } else {
    sourceName = `已选 ${images.length} 张图片`;
    sourcePath = `来自 ${parentDirs.length} 个文件夹`;
    outputName = '原文件同目录';
  }

  return {
    mode: 'files',
    folderPath: null,
    folderName: sourceName,
    sourceName,
    sourcePath,
    outputDir,
    outputName,
    outputPath,
    sameParentDir,
    ignoredCount,
    images,
  };
}

/**
 * 读取图片 -> 交给 lib 检测并清除水印 -> 写入原格式结果。
 * 没有检测到水印时由 lib 原样返回 Buffer，这里直接复制原文件。
 */
async function transformImage(inputPath, outputPath, options = {}) {
  const startedAt = Date.now();
  const inputStat = await fsp.stat(inputPath);
  const inputBuffer = await fsp.readFile(inputPath);
  const format = options.format || FORMAT_BY_EXTENSION[path.extname(inputPath).toLowerCase()];

  const result = await clean(inputBuffer, {
    detection: options.detection,
    removal: options.removal,
    format,
    quality: options.quality,
  });

  await fsp.mkdir(path.dirname(outputPath), { recursive: true });

  if (result.detected) {
    const tempPath = `${outputPath}.tmp-${process.pid}-${Date.now()}`;
    try {
      await fsp.writeFile(tempPath, result.data);
      await fsp.rename(tempPath, outputPath);
    } catch (error) {
      await fsp.rm(tempPath, { force: true }).catch(() => {});
      throw error;
    }
  } else {
    // 没有水印时不重新编码，保留原始字节和元数据。
    await fsp.copyFile(inputPath, outputPath);
  }

  try {
    await fsp.utimes(outputPath, inputStat.atime, inputStat.mtime);
  } catch {
    // 修改时间只是锦上添花，失败不影响结果。
  }

  return {
    detected: result.detected,
    watermarks: result.watermarks,
    outputPath,
    width: result.width,
    height: result.height,
    outputBytes: result.detected ? result.data.length : inputStat.size,
    originalBytes: inputStat.size,
    durationMs: Date.now() - startedAt,
    format: result.format,
  };
}

/**
 * 批量处理核心循环。onProgress 会收到每一张图片的 start / done / skipped / error。
 */
async function processImageList({
  list,
  resolveOutputPath,
  outputDir,
  outputPath = null,
  onProgress,
  signal,
  options = {},
}) {
  const startedAt = Date.now();

  const summary = {
    total: list.length,
    completed: 0,
    watermarked: 0,
    noWatermark: 0,
    failed: 0,
    cancelled: false,
    outputDir,
    outputPath,
    durationMs: 0,
    items: [],
    error: null,
  };

  for (let index = 0; index < list.length; index++) {
    if (signal && signal.aborted) {
      summary.cancelled = true;
      break;
    }

    const image = list[index];
    const relativePath = image.relativePath || path.basename(image.path);
    const targetOutputPath = resolveOutputPath(image, relativePath);

    if (onProgress) {
      onProgress({
        phase: 'start',
        index,
        total: list.length,
        path: image.path,
        relativePath,
        outputPath: targetOutputPath,
      });
    }

    try {
      const result = await transformImage(image.path, targetOutputPath, {
        ...options,
        format: FORMAT_BY_EXTENSION[path.extname(image.path).toLowerCase()],
      });

      summary.completed++;
      if (result.detected) summary.watermarked++;
      else summary.noWatermark++;

      const item = {
        path: image.path,
        relativePath,
        outputPath: targetOutputPath,
        detected: result.detected,
        watermarks: result.watermarks,
        width: result.width,
        height: result.height,
        outputBytes: result.outputBytes,
        originalBytes: result.originalBytes,
        durationMs: result.durationMs,
        status: result.detected ? 'done' : 'skipped',
      };
      summary.items.push(item);

      if (onProgress) {
        onProgress({
          phase: result.detected ? 'done' : 'skipped',
          index,
          total: list.length,
          ...item,
        });
      }
    } catch (error) {
      summary.failed++;
      const item = {
        path: image.path,
        relativePath,
        outputPath: targetOutputPath,
        detected: false,
        watermarks: [],
        status: 'error',
        error: error && error.message ? error.message : String(error),
      };
      summary.items.push(item);

      if (onProgress) {
        onProgress({ phase: 'error', index, total: list.length, ...item });
      }
    }
  }

  summary.durationMs = Date.now() - startedAt;
  if (signal && signal.aborted) summary.cancelled = true;
  return summary;
}

/**
 * 批量处理文件夹。onProgress 会收到每一张图片的 start / done / skipped / error。
 */
async function processFolder({ folderPath, outputDir, images, onProgress, signal, options = {} }) {
  const resolvedFolder = path.resolve(folderPath);
  const resolvedOutput = outputDir ? path.resolve(outputDir) : getOutputDirectory(resolvedFolder);
  const list = Array.isArray(images) && images.length > 0 ? images : (await scanFolder(resolvedFolder)).images;

  await fsp.mkdir(resolvedOutput, { recursive: true });

  return processImageList({
    list,
    resolveOutputPath: (_image, relativePath) => path.join(resolvedOutput, relativePath),
    outputDir: resolvedOutput,
    outputPath: null,
    onProgress,
    signal,
    options,
  });
}

/**
 * 批量处理单个或多个图片文件，结果保存在原文件同目录并追加 -transformed 后缀。
 */
async function processFiles({ images, onProgress, signal, options = {} }) {
  const rawList = Array.isArray(images) ? images : [];
  const list = [];
  const seen = new Set();

  for (const entry of rawList) {
    const filePath = typeof entry === 'string' ? entry : entry && entry.path;
    if (typeof filePath !== 'string' || !filePath.trim()) continue;
    const resolved = path.resolve(filePath);
    if (seen.has(resolved) || !isImageFile(resolved)) continue;
    seen.add(resolved);
    if (typeof entry === 'object' && entry !== null) {
      list.push({ ...entry, path: resolved });
    } else {
      const stat = await fsp.stat(resolved);
      list.push(createImageEntry(resolved, stat, null));
    }
  }

  const singleOutputPath = list.length === 1 ? getOutputFilePath(list[0].path) : null;
  const outputDir = list.length > 0 ? path.dirname(list[0].path) : '';

  return processImageList({
    list,
    resolveOutputPath: (image) => getOutputFilePath(image.path),
    outputDir,
    outputPath: singleOutputPath,
    onProgress,
    signal,
    options,
  });
}

module.exports = {
  SUPPORTED_EXTENSIONS,
  FORMAT_BY_EXTENSION,
  OUTPUT_SUFFIX,
  isImageFile,
  getOutputDirectory,
  getOutputFilePath,
  scanFolder,
  scanInputs,
  transformImage,
  processFolder,
  processFiles,
};
