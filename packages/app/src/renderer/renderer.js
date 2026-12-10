'use strict';

const api = window.cleanmark;
const $ = (id) => document.getElementById(id);

const state = {
  mode: 'folder',
  folderPath: null,
  folderName: '',
  sourceName: '',
  sourcePath: '',
  outputDir: '',
  outputPath: null,
  outputName: '',
  sameParentDir: true,
  images: [],
  results: new Map(),
  infoCache: new Map(),
  rowMap: new Map(),
  selectedPath: null,
  processing: false,
  cancelling: false,
  completed: false,
  outputReady: false,
  lastSummary: null,
  cacheBust: Date.now(),
  comparePosition: 50,
  scanToken: 0,
  previewToken: 0,
  copyResetTimer: null,
};

const els = {
  emptyView: $('emptyView'),
  workspace: $('workspace'),
  dropzone: $('dropzone'),
  chooseFilesBtn: $('chooseFilesBtn'),
  chooseFolderBtn: $('chooseFolderBtn'),
  chooseFilesTop: $('chooseFilesTop'),
  chooseFolderTop: $('chooseFolderTop'),
  themeLight: $('themeLight'),
  themeDark: $('themeDark'),
  dragOverlay: $('dragOverlay'),
  scanOverlay: $('scanOverlay'),
  scanOverlayText: $('scanOverlayText'),
  sourceLabel: $('sourceLabel'),
  sourceIconFolder: $('sourceIconFolder'),
  sourceIconFile: $('sourceIconFile'),
  folderName: $('folderName'),
  folderPath: $('folderPath'),
  statCount: $('statCount'),
  statDone: $('statDone'),
  statWatermarks: $('statWatermarks'),
  outputLabel: $('outputLabel'),
  outputTag: $('outputTag'),
  outputCard: $('outputCard'),
  outputName: $('outputName'),
  outputPath: $('outputPath'),
  progressBox: $('progressBox'),
  progressLabel: $('progressLabel'),
  progressPercent: $('progressPercent'),
  progressFill: $('progressFill'),
  processBtn: $('processBtn'),
  processBtnText: $('processBtnText'),
  cancelBtn: $('cancelBtn'),
  reselectFilesBtn: $('reselectFilesBtn'),
  reselectBtn: $('reselectBtn'),
  runState: $('runState'),
  countChip: $('countChip'),
  listSummary: $('listSummary'),
  fileList: $('fileList'),
  listEmpty: $('listEmpty'),
  inspectorEmpty: $('inspectorEmpty'),
  inspectorContent: $('inspectorContent'),
  inspectName: $('inspectName'),
  inspectStatus: $('inspectStatus'),
  copyOutputBtn: $('copyOutputBtn'),
  copyOutputText: $('copyOutputText'),
  compareShell: $('compareShell'),
  compareFrame: $('compareFrame'),
  beforeImg: $('beforeImg'),
  afterImg: $('afterImg'),
  compareDivider: $('compareDivider'),
  tagBefore: $('tagBefore'),
  tagAfter: $('tagAfter'),
  compareControls: $('compareControls'),
  compareRange: $('compareRange'),
  previewLoading: $('previewLoading'),
  metaSize: $('metaSize'),
  metaDimensions: $('metaDimensions'),
  metaDetected: $('metaDetected'),
  metaDuration: $('metaDuration'),
  inspectError: $('inspectError'),
  inspectErrorText: $('inspectErrorText'),
  inspectOutput: $('inspectOutput'),
  inspectOutputPath: $('inspectOutputPath'),
  revealOutput: $('revealOutput'),
  toastStack: $('toastStack'),
};

/* ------------------------------------------------------------------ */
/* Utilities                                                           */
/* ------------------------------------------------------------------ */

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(ms) {
  if (!Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.max(1, Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function friendlyError(error) {
  let message = error && error.message ? error.message : String(error || '未知错误');
  message = message.replace(/^Error invoking remote method '[^']+':\s*/, '');
  message = message.replace(/^Error:\s*/, '');
  return message;
}

function imageUrl(filePath, width, cacheKey) {
  const params = new URLSearchParams({
    path: filePath,
    w: String(width),
    v: String(cacheKey || '1'),
  });
  return `cleanimg://image/?${params.toString()}`;
}

function outputBaseName() {
  if (state.outputName) return state.outputName;
  if (!state.outputDir) return '—';
  const parts = state.outputDir.split(/[\\/]/);
  return parts[parts.length - 1] || state.outputDir;
}

function resultFor(imagePath) {
  return state.results.get(imagePath) || null;
}

function statusView(result) {
  if (!result) return { className: 'pending', label: '待处理' };
  switch (result.status) {
    case 'processing':
      return { className: 'processing', label: '处理中' };
    case 'done':
      return {
        className: 'success',
        label: result.watermarks && result.watermarks.length ? `已去除 ${result.watermarks.length} 处` : '已去除',
      };
    case 'skipped':
      return { className: 'skipped', label: '无水印' };
    case 'error':
      return { className: 'error', label: '失败' };
    default:
      return { className: 'pending', label: '待处理' };
  }
}

function applyStatusPill(element, result) {
  const view = statusView(result);
  element.className = `status-pill ${view.className}`;
  element.textContent = view.label;
  element.title = view.label;
}

function toast(message, type = 'info', duration = 4200) {
  const node = document.createElement('div');
  node.className = `toast${type === 'error' ? ' error' : ''}`;
  node.textContent = message;
  els.toastStack.appendChild(node);

  while (els.toastStack.children.length > 4) {
    els.toastStack.firstElementChild.remove();
  }

  window.setTimeout(() => {
    node.classList.add('out');
    window.setTimeout(() => node.remove(), 220);
  }, duration);
}

function revealLabel() {
  return api.platform === 'darwin' ? '在访达中显示' : '在文件夹中显示';
}

/* ------------------------------------------------------------------ */
/* Input loading (files & folders)                                     */
/* ------------------------------------------------------------------ */

async function chooseFiles() {
  if (state.processing) {
    toast('正在处理图片，请完成或取消后再切换。', 'error');
    return;
  }

  try {
    const filePaths = await api.chooseFiles();
    if (filePaths && filePaths.length > 0) {
      await loadInputs(filePaths, '正在读取图片…');
    }
  } catch (error) {
    toast(friendlyError(error), 'error');
  }
}

async function chooseFolder() {
  if (state.processing) {
    toast('正在处理图片，请完成或取消后再切换。', 'error');
    return;
  }

  try {
    const folderPath = await api.chooseFolder();
    if (folderPath) await loadInputs([folderPath], '正在读取文件夹…');
  } catch (error) {
    toast(friendlyError(error), 'error');
  }
}

function setHidden(element, hidden) {
  if (!element) return;
  element.toggleAttribute('hidden', Boolean(hidden));
}

function updateSourceAndOutputLabels() {
  const isFilesMode = state.mode === 'files';
  const isSingleFile = isFilesMode && state.images.length === 1;

  els.sourceLabel.textContent = !isFilesMode ? '当前文件夹' : isSingleFile ? '当前图片' : '当前文件';
  setHidden(els.sourceIconFolder, isFilesMode);
  setHidden(els.sourceIconFile, !isFilesMode);

  if (!isFilesMode) {
    els.outputLabel.textContent = '输出文件夹';
    els.outputTag.textContent = '自动创建';
  } else if (isSingleFile) {
    els.outputLabel.textContent = '输出文件';
    els.outputTag.textContent = '原目录保存';
  } else {
    els.outputLabel.textContent = '输出位置';
    els.outputTag.textContent = '原目录保存';
  }
}

async function loadInputs(inputPaths, loadingText = '正在读取文件…') {
  if (state.processing) {
    toast('正在处理图片，请完成或取消后再切换。', 'error');
    return;
  }
  const list = Array.isArray(inputPaths) ? inputPaths.filter((p) => typeof p === 'string' && p.trim()) : [];
  if (list.length === 0) return;

  const token = ++state.scanToken;
  els.scanOverlayText.textContent = loadingText;
  els.scanOverlay.hidden = false;
  const permissionHint = window.setTimeout(() => {
    if (token !== state.scanToken) return;
    toast(
      '如果 macOS 询问文件或文件夹访问权限，请选择「允许」，否则读取会停在这里。',
      'error',
      8000
    );
  }, 8000);

  try {
    const data = await api.scanInputs(list);
    if (token !== state.scanToken) return;

    state.mode = data.mode === 'files' ? 'files' : 'folder';
    state.folderPath = data.folderPath || null;
    state.folderName = data.folderName || data.sourceName || '';
    state.sourceName = data.sourceName || data.folderName || '';
    state.sourcePath = data.sourcePath || data.folderPath || '';
    state.outputDir = data.outputDir || '';
    state.outputPath = data.outputPath || null;
    state.outputName = data.outputName || '';
    state.sameParentDir = data.sameParentDir !== false;
    state.images = Array.isArray(data.images) ? data.images : [];
    state.results.clear();
    state.infoCache.clear();
    state.selectedPath = state.images[0] ? state.images[0].path : null;
    state.processing = false;
    state.completed = false;
    state.outputReady = false;
    state.lastSummary = null;
    state.cacheBust = Date.now();
    state.comparePosition = 50;

    els.emptyView.hidden = true;
    els.workspace.hidden = false;
    updateSourceAndOutputLabels();
    els.folderName.textContent = state.sourceName;
    els.folderPath.textContent = state.sourcePath;
    els.folderPath.title = state.sourcePath;
    els.outputName.textContent = outputBaseName();
    els.outputPath.textContent = state.mode === 'files' ? '开始处理后生成' : '开始处理后创建';
    els.outputPath.title = state.outputPath || state.outputDir || '';
    els.outputCard.disabled = true;
    els.revealOutput.textContent = revealLabel();

    renderList();
    updateAllStatusUi();
    renderInspector();

    const ignoredCount = Number(data.ignoredCount) || 0;
    const ignoredSuffix = ignoredCount > 0 ? `（已忽略 ${ignoredCount} 个不支持的文件）` : '';

    if (state.images.length === 0) {
      toast(state.mode === 'folder' ? '这个文件夹里没有找到支持的图片。' : '没有找到支持的图片文件。');
    } else if (state.mode === 'folder') {
      const hasSubfolders = state.images.some(
        (image) => image.relativePath.includes('/') || image.relativePath.includes('\\')
      );
      toast(`已读取 ${state.images.length} 张图片${hasSubfolders ? '（包含子文件夹）' : ''}。`);
    } else {
      toast(`已读取 ${state.images.length} 张图片${ignoredSuffix}。`);
    }
  } catch (error) {
    if (token === state.scanToken) toast(friendlyError(error), 'error');
  } finally {
    window.clearTimeout(permissionHint);
    if (token === state.scanToken) els.scanOverlay.hidden = true;
  }
}

/* ------------------------------------------------------------------ */
/* File list                                                           */
/* ------------------------------------------------------------------ */

function renderList() {
  state.rowMap.clear();
  els.fileList.innerHTML = '';

  if (state.images.length === 0) {
    els.listEmpty.hidden = false;
    return;
  }
  els.listEmpty.hidden = true;

  const fragment = document.createDocumentFragment();
  for (const image of state.images) {
    const result = resultFor(image.path);
    const view = statusView(result);
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'file-row';
    row.dataset.path = image.path;
    row.setAttribute('role', 'listitem');
    if (state.selectedPath === image.path) row.classList.add('selected');
    if (result && result.status === 'error') row.classList.add('error-state');

    row.innerHTML = `
      <span class="file-thumb">
        <img src="${escapeHtml(imageUrl(image.path, 150, image.mtimeMs))}" alt="" loading="lazy" decoding="async" draggable="false" />
      </span>
      <span class="file-info">
        <span class="file-name" title="${escapeHtml(image.relativePath || image.name)}">${escapeHtml(image.name)}</span>
        <span class="file-sub">
          <span>${formatBytes(image.size)}</span>
          <i></i>
          <span>${escapeHtml(image.extension.replace('.', '').toUpperCase())}</span>
        </span>
      </span>
      <span class="status-pill ${view.className}" title="${escapeHtml(view.label)}">${escapeHtml(view.label)}</span>
    `;

    row.addEventListener('click', () => selectImage(image.path));
    fragment.appendChild(row);
    state.rowMap.set(image.path, row);
  }

  els.fileList.appendChild(fragment);

  els.fileList.querySelectorAll('.file-thumb img').forEach((img) => {
    if (img.complete && img.naturalWidth > 0) {
      img.classList.add('loaded');
    } else {
      img.addEventListener('load', () => img.classList.add('loaded'), { once: true });
      img.addEventListener('error', () => img.closest('.file-thumb').classList.add('thumb-error'), { once: true });
    }
  });
}

function updateRowStatus(imagePath) {
  const row = state.rowMap.get(imagePath);
  if (!row) return;
  const result = resultFor(imagePath);
  const view = statusView(result);
  const pill = row.querySelector('.status-pill');
  if (pill) applyStatusPill(pill, result);
  row.classList.toggle('error-state', Boolean(result && result.status === 'error'));
}

function selectImage(imagePath) {
  if (state.selectedPath === imagePath) return;
  state.selectedPath = imagePath;

  state.rowMap.forEach((row, path) => {
    row.classList.toggle('selected', path === imagePath);
  });

  renderInspector();
}

/* ------------------------------------------------------------------ */
/* Inspector                                                           */
/* ------------------------------------------------------------------ */

function updateDimensionsCell() {
  const imagePath = state.selectedPath;
  if (!imagePath) {
    els.metaDimensions.textContent = '—';
    return;
  }

  const result = resultFor(imagePath);
  if (result && result.width && result.height) {
    els.metaDimensions.textContent = `${result.width} × ${result.height}`;
    return;
  }

  const info = state.infoCache.get(imagePath);
  if (info && info.width && info.height) {
    els.metaDimensions.textContent = `${info.width} × ${info.height}`;
    return;
  }

  els.metaDimensions.textContent = '读取中…';
  loadImageInfo(imagePath);
}

async function loadImageInfo(imagePath) {
  if (state.infoCache.has(imagePath)) return state.infoCache.get(imagePath);

  const promise = api
    .getImageInfo(imagePath)
    .then((info) => {
      state.infoCache.set(imagePath, info);
      return info;
    })
    .catch(() => {
      state.infoCache.set(imagePath, null);
      return null;
    });

  state.infoCache.set(imagePath, promise);
  const info = await promise;

  // 永久缓存结果，避免重复 IPC；如果当前选中的还是它，刷新尺寸。
  if (info) {
    state.infoCache.set(imagePath, info);
    if (state.selectedPath === imagePath) updateDimensionsCell();
  }
  return info;
}

function setImageSource(img, source, isPrimary) {
  const token = ++state.previewToken;
  img.classList.remove('loaded');
  img.dataset.source = source;

  return new Promise((resolve) => {
    const finish = (loaded) => {
      if (img.dataset.source !== source) return;
      if (loaded) img.classList.add('loaded');
      if (isPrimary && token === state.previewToken) {
        els.previewLoading.hidden = true;
      }
      resolve(loaded);
    };

    if (img.src === source && img.complete && img.naturalWidth > 0) {
      finish(true);
      return;
    }

    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = source;

    if (img.complete && img.naturalWidth > 0) finish(true);
  });
}

function applyComparePosition(position) {
  const clamped = Math.max(0, Math.min(100, Number(position) || 0));
  state.comparePosition = clamped;
  els.compareRange.value = String(clamped);
  els.beforeImg.style.clipPath = `inset(0 ${100 - clamped}% 0 0)`;
  els.compareDivider.style.left = `${clamped}%`;
}

function resetCopyButton() {
  if (state.copyResetTimer) {
    window.clearTimeout(state.copyResetTimer);
    state.copyResetTimer = null;
  }
  els.copyOutputBtn.classList.remove('copied');
  els.copyOutputBtn.disabled = false;
  els.copyOutputText.textContent = '复制图片';
  const copyIcon = els.copyOutputBtn.querySelector('.copy-icon');
  const copiedIcon = els.copyOutputBtn.querySelector('.copied-icon');
  setHidden(copyIcon, false);
  setHidden(copiedIcon, true);
}

function renderInspector() {
  resetCopyButton();
  const image = state.images.find((item) => item.path === state.selectedPath);
  if (!image) {
    els.inspectorEmpty.hidden = false;
    els.inspectorContent.hidden = true;
    els.copyOutputBtn.hidden = true;
    return;
  }

  els.inspectorEmpty.hidden = true;
  els.inspectorContent.hidden = false;
  els.inspectName.textContent = image.name;
  els.inspectName.title = image.relativePath;

  const result = resultFor(image.path);
  applyStatusPill(els.inspectStatus, result);

  const isDone = Boolean(result && result.status === 'done' && result.outputPath);
  const isSkipped = Boolean(result && result.status === 'skipped' && result.outputPath);
  const hasOutput = Boolean(result && result.outputPath && (isDone || isSkipped));
  const showCompare = isDone;

  els.previewLoading.hidden = false;
  const beforeSource = imageUrl(image.path, 1500, image.mtimeMs);
  const afterSource = hasOutput
    ? imageUrl(result.outputPath, 1500, isDone ? `${state.cacheBust}-${result.outputBytes || result.durationMs || 0}` : `${result.outputBytes || 0}`)
    : null;

  if (showCompare && afterSource) {
    els.afterImg.hidden = false;
    els.beforeImg.hidden = false;
    els.afterImg.style.clipPath = 'none';
    els.compareDivider.hidden = false;
    els.compareControls.hidden = false;
    els.tagBefore.hidden = false;
    els.tagAfter.hidden = false;
    els.compareFrame.classList.add('is-comparing');
    applyComparePosition(state.comparePosition);
    setImageSource(els.afterImg, afterSource, false);
    setImageSource(els.beforeImg, beforeSource, true);
  } else if (isSkipped && afterSource) {
    // 未发现水印时输出是原图副本，直接展示处理结果，避免无意义的对比。
    els.afterImg.hidden = false;
    els.beforeImg.hidden = true;
    els.beforeImg.style.clipPath = 'none';
    els.compareDivider.hidden = true;
    els.compareControls.hidden = true;
    els.tagBefore.hidden = true;
    els.tagAfter.hidden = true;
    els.compareFrame.classList.remove('is-comparing');
    setImageSource(els.afterImg, afterSource, true);
  } else {
    els.afterImg.hidden = true;
    els.beforeImg.hidden = false;
    els.beforeImg.style.clipPath = 'none';
    els.compareDivider.hidden = true;
    els.compareControls.hidden = true;
    els.tagBefore.hidden = true;
    els.tagAfter.hidden = true;
    els.compareFrame.classList.remove('is-comparing');
    setImageSource(els.beforeImg, beforeSource, true);
  }

  const sourceSize = result && result.originalBytes ? result.originalBytes : image.size;
  els.metaSize.textContent = formatBytes(sourceSize);
  updateDimensionsCell();

  if (!result) {
    els.metaDetected.textContent = '待处理';
    els.metaDuration.textContent = '—';
  } else if (result.status === 'processing') {
    els.metaDetected.textContent = '正在检测…';
    els.metaDuration.textContent = '—';
  } else if (result.status === 'done') {
    const count = result.watermarks ? result.watermarks.length : 0;
    els.metaDetected.textContent = count ? `去除 ${count} 处` : '已处理';
    els.metaDuration.textContent = formatDuration(result.durationMs);
  } else if (result.status === 'skipped') {
    els.metaDetected.textContent = '未发现水印';
    els.metaDuration.textContent = formatDuration(result.durationMs);
  } else if (result.status === 'error') {
    els.metaDetected.textContent = '处理失败';
    els.metaDuration.textContent = formatDuration(result.durationMs);
  }

  const isError = Boolean(result && result.status === 'error');
  els.inspectError.hidden = !isError;
  els.inspectErrorText.textContent = isError ? result.error || '未知错误' : '';

  els.copyOutputBtn.hidden = !hasOutput;
  els.inspectOutput.hidden = !hasOutput;
  if (hasOutput) {
    els.inspectOutputPath.textContent = result.outputPath;
    els.inspectOutputPath.title = result.outputPath;
    els.revealOutput.textContent = revealLabel();
  }
}

/* ------------------------------------------------------------------ */
/* Aggregate UI                                                        */
/* ------------------------------------------------------------------ */

function summarizeResults() {
  let completed = 0;
  let watermarks = 0;
  let errors = 0;
  for (const result of state.results.values()) {
    if (result.status === 'done' || result.status === 'skipped') completed++;
    if (result.status === 'error') errors++;
    if (result.status === 'done' && Array.isArray(result.watermarks)) {
      watermarks += result.watermarks.length;
    }
  }
  return { completed, watermarks, errors };
}

function updateRunState() {
  const { completed, errors } = summarizeResults();

  if (state.processing) {
    const total = state.images.length;
    els.runState.textContent = `处理中 ${completed}/${total}`;
    els.runState.className = 'run-state running';
    return;
  }

  if (state.completed) {
    if (state.lastSummary && state.lastSummary.cancelled) {
      els.runState.textContent = '已取消';
      els.runState.className = 'run-state warning';
    } else if (errors > 0) {
      els.runState.textContent = '部分完成';
      els.runState.className = 'run-state warning';
    } else {
      els.runState.textContent = '已完成';
      els.runState.className = 'run-state success';
    }
    return;
  }

  els.runState.textContent = '等待处理';
  els.runState.className = 'run-state';
}

function updateProgressUi(payload) {
  if (!payload || !payload.total) {
    els.progressBox.hidden = true;
    return;
  }

  els.progressBox.hidden = false;
  const finished = payload.phase === 'start' ? payload.index : payload.index + 1;
  const percent = Math.max(0, Math.min(100, Math.round((finished / payload.total) * 100)));
  els.progressLabel.textContent = `第 ${Math.min(payload.index + 1, payload.total)} / ${payload.total} 张`;
  els.progressPercent.textContent = `${percent}%`;
  els.progressFill.style.width = `${percent}%`;
}

function updateAllStatusUi() {
  const { completed, watermarks } = summarizeResults();

  els.statCount.textContent = String(state.images.length);
  els.statDone.textContent = String(completed);
  els.statWatermarks.textContent = String(watermarks);
  els.countChip.textContent = String(state.images.length);
  els.listSummary.textContent = state.images.length
    ? `${state.images.length} 个文件${completed ? ` · ${completed} 已完成` : ''}`
    : '0 个文件';

  updateRunState();

  const processDisabled = state.processing || state.images.length === 0;
  els.processBtn.disabled = processDisabled;
  els.processBtn.classList.toggle('busy', state.processing);
  els.cancelBtn.hidden = !state.processing;
  els.cancelBtn.disabled = Boolean(state.cancelling);
  els.cancelBtn.textContent = state.cancelling ? '正在停止…' : '取消处理';

  if (state.processing) {
    els.processBtnText.textContent = '正在处理…';
  } else if (state.completed) {
    els.processBtnText.textContent = state.images.length === 1 ? '重新处理图片' : '重新处理全部图片';
  } else {
    els.processBtnText.textContent = '开始去除水印';
  }

  els.outputCard.disabled = !state.outputReady;
  els.outputName.textContent = outputBaseName();
  if (state.outputReady) {
    if (state.mode === 'files') {
      if (state.outputPath) {
        els.outputPath.textContent = state.outputPath;
      } else if (state.sameParentDir) {
        els.outputPath.textContent = state.outputDir || '已保存到原目录';
      } else {
        els.outputPath.textContent = '已保存到各自原目录';
      }
    } else {
      els.outputPath.textContent = state.outputDir;
    }
  } else if (state.mode === 'files') {
    els.outputPath.textContent = state.images.length > 0 ? '开始处理后生成（*-transformed）' : '—';
  } else {
    els.outputPath.textContent = state.outputDir ? '开始处理后创建' : '—';
  }
  els.outputPath.title = state.outputPath || state.outputDir || '';

  if (!els.progressBox.hidden && !state.processing) {
    els.progressBox.hidden = true;
  }
}

/* ------------------------------------------------------------------ */
/* Processing                                                          */
/* ------------------------------------------------------------------ */

async function startProcessing() {
  if (state.processing || state.images.length === 0) return;
  if (state.mode === 'folder' && !state.folderPath) return;

  state.processing = true;
  state.cancelling = false;
  state.completed = false;
  state.outputReady = false;
  state.lastSummary = null;
  state.results.clear();
  state.cacheBust = Date.now();

  renderList();
  updateAllStatusUi();
  renderInspector();

  els.progressBox.hidden = false;
  els.progressLabel.textContent = '准备中…';
  els.progressPercent.textContent = '0%';
  els.progressFill.style.width = '0%';

  try {
    const requestPayload =
      state.mode === 'files'
        ? { mode: 'files', filePaths: state.images.map((image) => image.path) }
        : { mode: 'folder', folderPath: state.folderPath };

    const summary = await api.startProcessing(requestPayload);
    state.lastSummary = summary;

    if (summary && Array.isArray(summary.items)) {
      for (const item of summary.items) {
        state.results.set(item.path, item);
      }
    }

    if (summary && summary.outputDir) state.outputDir = summary.outputDir;
    if (summary && summary.outputPath) state.outputPath = summary.outputPath;

    state.completed = true;
    state.outputReady = Boolean(
      summary && (state.mode === 'files' ? summary.completed > 0 : summary.total > 0 || summary.completed > 0)
    );
    state.cacheBust = Date.now();

    // 用最终结果校准一次列表，避免进度事件丢失导致状态不一致。
    renderList();
    updateAllStatusUi();
    if (state.selectedPath) renderInspector();

    if (!summary || summary.total === 0) {
      toast(state.mode === 'folder' ? '这个文件夹里没有可处理的图片。' : '没有可处理的图片。');
    } else if (summary.cancelled) {
      toast(`已取消处理，已完成 ${summary.completed} 张。`);
    } else {
      const parts = [];
      parts.push(`${summary.watermarked} 张已去除水印`);
      if (summary.noWatermark > 0) parts.push(`${summary.noWatermark} 张未发现水印`);
      if (summary.failed > 0) parts.push(`${summary.failed} 张失败`);
      const seconds = (summary.durationMs / 1000).toFixed(1);
      toast(`处理完成：${parts.join('，')}。耗时 ${seconds} 秒。`, summary.failed > 0 ? 'error' : 'info', 6000);
    }
  } catch (error) {
    state.completed = false;
    for (const [imagePath, result] of state.results.entries()) {
      if (result.status === 'processing') state.results.delete(imagePath);
    }
    renderList();
    updateAllStatusUi();
    if (state.selectedPath) renderInspector();
    toast(friendlyError(error), 'error', 6000);
  } finally {
    state.processing = false;
    state.cancelling = false;
    els.progressBox.hidden = true;
    updateAllStatusUi();
    if (state.selectedPath) renderInspector();
  }
}

async function cancelProcessing() {
  if (!state.processing || state.cancelling) return;
  state.cancelling = true;
  updateAllStatusUi();
  try {
    await api.cancelProcessing();
  } catch (error) {
    state.cancelling = false;
    updateAllStatusUi();
    toast(friendlyError(error), 'error');
  }
}

function onProcessProgress(payload) {
  if (!payload || !payload.path) return;

  if (payload.phase === 'start') {
    state.results.set(payload.path, {
      status: 'processing',
      path: payload.path,
      relativePath: payload.relativePath,
      outputPath: payload.outputPath,
    });
    updateRowStatus(payload.path);
    updateProgressUi(payload);
    updateAllStatusUi();
    return;
  }

  state.results.set(payload.path, payload);
  updateRowStatus(payload.path);
  updateProgressUi(payload);
  updateAllStatusUi();

  if (state.selectedPath === payload.path) renderInspector();
}

/* ------------------------------------------------------------------ */
/* Output actions                                                      */
/* ------------------------------------------------------------------ */

async function openOutputFolder() {
  if (!state.outputReady) {
    toast(state.mode === 'files' ? '开始处理后会生成输出文件。' : '开始处理后会创建输出文件夹。');
    return;
  }

  try {
    if (state.mode === 'folder') {
      if (!state.folderPath) return;
      await api.openOutputFolder({ mode: 'folder', folderPath: state.folderPath });
      return;
    }

    if (state.outputPath) {
      await api.openOutputFolder({
        mode: 'files',
        outputPath: state.outputPath,
        outputDir: state.outputDir,
      });
      return;
    }

    if (!state.sameParentDir) {
      const selectedResult = resultFor(state.selectedPath);
      const selectedReady =
        selectedResult &&
        selectedResult.outputPath &&
        (selectedResult.status === 'done' || selectedResult.status === 'skipped');
      if (selectedReady) {
        await api.revealOutput(selectedResult.outputPath);
        return;
      }
      const firstReady = Array.from(state.results.values()).find(
        (item) => item.outputPath && (item.status === 'done' || item.status === 'skipped')
      );
      if (firstReady) {
        await api.revealOutput(firstReady.outputPath);
        return;
      }
    }

    if (state.outputDir) {
      await api.openOutputFolder({ mode: 'files', outputDir: state.outputDir });
    }
  } catch (error) {
    toast(friendlyError(error), 'error');
  }
}

async function revealSelectedOutput() {
  const result = resultFor(state.selectedPath);
  if (!result || !result.outputPath) {
    toast('这张图片还没有输出文件。');
    return;
  }
  try {
    await api.revealOutput(result.outputPath);
  } catch (error) {
    toast(friendlyError(error), 'error');
  }
}

async function copySelectedOutput() {
  const result = resultFor(state.selectedPath);
  const ready =
    result &&
    result.outputPath &&
    (result.status === 'done' || result.status === 'skipped');
  if (!ready) {
    toast('这张图片还没有可复制的输出结果。');
    return;
  }

  const targetPath = state.selectedPath;
  resetCopyButton();
  els.copyOutputBtn.disabled = true;
  els.copyOutputText.textContent = '复制中…';

  try {
    await api.copyOutputImage(result.outputPath);
    if (state.selectedPath !== targetPath) return;

    els.copyOutputBtn.disabled = false;
    els.copyOutputBtn.classList.add('copied');
    els.copyOutputText.textContent = '已复制';
    const copyIcon = els.copyOutputBtn.querySelector('.copy-icon');
    const copiedIcon = els.copyOutputBtn.querySelector('.copied-icon');
    setHidden(copyIcon, true);
    setHidden(copiedIcon, false);

    toast('已复制图片到剪贴板。');
    state.copyResetTimer = window.setTimeout(() => {
      resetCopyButton();
    }, 1800);
  } catch (error) {
    resetCopyButton();
    toast(friendlyError(error), 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Drag & drop                                                         */
/* ------------------------------------------------------------------ */

let dragDepth = 0;

function hasFiles(event) {
  return Array.from(event.dataTransfer ? event.dataTransfer.types : []).includes('Files');
}

function showDragOverlay(show) {
  els.dragOverlay.hidden = !show;
}

function bindDragAndDrop() {
  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth++;
    showDragOverlay(true);
  });

  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) showDragOverlay(false);
  });

  window.addEventListener('drop', async (event) => {
    event.preventDefault();
    dragDepth = 0;
    showDragOverlay(false);

    const files = Array.from(event.dataTransfer ? event.dataTransfer.files : []);
    if (files.length === 0) return;

    const droppedPaths = files.map((file) => api.getPathForFile(file)).filter(Boolean);
    if (droppedPaths.length === 0) {
      toast('无法读取拖入的文件或文件夹路径。', 'error');
      return;
    }
    await loadInputs(droppedPaths, '正在读取文件…');
  });
}

/* ------------------------------------------------------------------ */
/* Bindings & init                                                     */
/* ------------------------------------------------------------------ */

function syncThemeUi() {
  const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  els.themeLight.classList.toggle('active', theme === 'light');
  els.themeDark.classList.toggle('active', theme === 'dark');
  els.themeLight.setAttribute('aria-pressed', String(theme === 'light'));
  els.themeDark.setAttribute('aria-pressed', String(theme === 'dark'));
}

function bindThemeEvents() {
  syncThemeUi();
  els.themeLight.addEventListener('click', () => window.cleanmarkTheme.set('light'));
  els.themeDark.addEventListener('click', () => window.cleanmarkTheme.set('dark'));
  window.addEventListener('cleanmark:themechange', syncThemeUi);
}

function bindEvents() {
  els.chooseFilesTop.addEventListener('click', chooseFiles);
  els.chooseFolderTop.addEventListener('click', chooseFolder);
  els.reselectFilesBtn.addEventListener('click', chooseFiles);
  els.reselectBtn.addEventListener('click', chooseFolder);
  els.chooseFilesBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    chooseFiles();
  });
  els.chooseFolderBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    chooseFolder();
  });
  els.dropzone.addEventListener('click', chooseFiles);

  els.processBtn.addEventListener('click', startProcessing);
  els.cancelBtn.addEventListener('click', cancelProcessing);
  els.outputCard.addEventListener('click', openOutputFolder);
  els.revealOutput.addEventListener('click', revealSelectedOutput);
  els.copyOutputBtn.addEventListener('click', copySelectedOutput);

  els.compareRange.addEventListener('input', (event) => {
    applyComparePosition(event.target.value);
  });

  api.onProgress(onProcessProgress);
  if (typeof api.onOpenInputs === 'function') {
    api.onOpenInputs((paths) => {
      if (Array.isArray(paths) && paths.length > 0) {
        loadInputs(paths, '正在读取文件…');
      }
    });
  }

  document.addEventListener('keydown', (event) => {
    const modifier = event.metaKey || event.ctrlKey;
    if (modifier && event.key.toLowerCase() === 'o') {
      event.preventDefault();
      if (event.shiftKey) chooseFolder();
      else chooseFiles();
      return;
    }
    if (modifier && event.shiftKey && event.key.toLowerCase() === 'l') {
      event.preventDefault();
      window.cleanmarkTheme.toggle();
      return;
    }
    if (modifier && event.key === 'Enter') {
      event.preventDefault();
      if (!state.processing) startProcessing();
      return;
    }
    if (event.key === 'Escape' && state.processing) {
      event.preventDefault();
      cancelProcessing();
    }
  });

  bindDragAndDrop();
}

function init() {
  document.body.classList.add(`platform-${api.platform}`);
  els.revealOutput.textContent = revealLabel();
  bindThemeEvents();
  bindEvents();
}

init();
