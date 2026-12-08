import sharp from 'sharp';
import { decodeImage, encodePipeline, outputFormatFor } from './image';
import type { AddWatermarkOptions, ImageInput } from './types';

const DEFAULT_FONT_FAMILY = 'Helvetica Neue, Arial, sans-serif';

interface TextMetrics {
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function pixelValue(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : fallback;
}

function normalizeLabels(labels: string[] | undefined): string[] {
  const result = (labels && labels.length ? labels : ['WATERMARK'])
    .map((label) => String(label).trim())
    .filter(Boolean);
  if (!result.length) throw new Error('至少需要一个非空的水印标签。');
  return result;
}

async function measureText(
  label: string,
  fontSize: number,
  fontWeight: number | string,
  fontFamily: string
): Promise<TextMetrics | null> {
  const padX = Math.ceil(fontSize * 2);
  const baseline = Math.ceil(fontSize * 2);
  const canvasWidth = Math.max(64, Math.ceil(label.length * fontSize * 1.6 + fontSize * 4));
  const canvasHeight = Math.ceil(fontSize * 4);
  const svg = Buffer.from(
    `<svg width="${canvasWidth}" height="${canvasHeight}" xmlns="http://www.w3.org/2000/svg">` +
      `<text x="${padX}" y="${baseline}" text-anchor="start" ` +
      `font-family="${escapeXml(fontFamily)}" font-size="${fontSize}" font-weight="${fontWeight}" ` +
      `fill="#ffffff">${escapeXml(label)}</text></svg>`
  );

  const { data, info } = await sharp(svg)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let minX = info.width;
  let minY = info.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const alpha = data[(y * info.width + x) * info.channels + info.channels - 1];
      if (alpha <= 8) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX < 0 || maxY < 0) return null;
  return {
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    offsetX: minX - padX,
    offsetY: minY - baseline,
  };
}

async function buildOverlay(
  imageWidth: number,
  imageHeight: number,
  labels: string[],
  options: AddWatermarkOptions
): Promise<Buffer> {
  const base = Math.min(imageWidth, imageHeight);
  const fontSize = Math.max(11, Math.round(options.fontSize ?? base * 0.03));
  const fontWeight = options.fontWeight ?? 700;
  const fontFamily = options.fontFamily || DEFAULT_FONT_FAMILY;
  const margin = pixelValue(options.margin, Math.max(6, Math.round(base * 0.025)));
  const padding = pixelValue(options.padding, Math.max(8, Math.round(fontSize * 0.4)));
  const gap = Math.max(3, Math.round(options.gap ?? fontSize * 0.38));
  const radius = pixelValue(options.radius, Math.max(3, Math.round((fontSize * 1.88) * 0.22)));
  const backgroundColor = options.backgroundColor || '#e23e3e';
  const textColor = options.textColor || '#ffffff';
  const maxWidth = Math.max(1, imageWidth - margin * 2);
  const sameWidth = options.sameWidth === true;

  const metrics = await Promise.all(
    labels.map((label) => measureText(label, fontSize, fontWeight, fontFamily))
  );
  const measured = metrics.filter((metric): metric is TextMetrics => Boolean(metric));
  if (measured.length !== labels.length) {
    throw new Error('无法测量水印标签文字尺寸。');
  }

  const inkHeight = Math.max(...measured.map((metric) => metric.height));
  const height = inkHeight + padding * 2;
  const maxContentWidth = Math.max(...measured.map((metric) => metric.width + padding * 2));

  let top = margin;
  const pieces: string[] = [];
  for (let i = 0; i < labels.length; i++) {
    const metric = measured[i];
    const contentWidth = sameWidth ? maxContentWidth : metric.width + padding * 2;
    const width = Math.min(maxWidth, Math.max(height, contentWidth));
    const boxRadius = Math.min(radius, width / 2, height / 2);
    const boxLeft = margin;
    const boxTop = top;
    // 把测量到的文字墨迹包围盒放到标签中心，确保上下左右留白一致。
    const textX = boxLeft + (width - metric.width) / 2 - metric.offsetX;
    const textY = boxTop + (height - metric.height) / 2 - metric.offsetY;
    pieces.push(
      `<rect x="${boxLeft}" y="${boxTop}" width="${width}" height="${height}" rx="${boxRadius}" fill="${backgroundColor}"/>`,
      `<text x="${textX}" y="${textY}" text-anchor="start" font-family="${escapeXml(fontFamily)}" font-size="${fontSize}" font-weight="${fontWeight}" fill="${textColor}">${escapeXml(labels[i])}</text>`
    );
    top += height + gap;
  }

  return Buffer.from(
    `<svg width="${imageWidth}" height="${imageHeight}" xmlns="http://www.w3.org/2000/svg">${pieces.join('')}</svg>`
  );
}

/**
 * 在图片左上角添加一个或多个红底白字标签。
 */
export async function add(
  input: ImageInput,
  options: AddWatermarkOptions = {}
): Promise<Buffer> {
  const decoded = await decodeImage(input);
  const labels = normalizeLabels(options.labels);
  const overlay = await buildOverlay(decoded.width, decoded.height, labels, options);
  const pipeline = sharp(decoded.data, {
    raw: {
      width: decoded.width,
      height: decoded.height,
      channels: decoded.channels,
    },
  })
    .toColorspace('srgb')
    .composite([{ input: overlay, top: 0, left: 0 }]);

  return encodePipeline(
    pipeline,
    outputFormatFor(decoded.format, options.format),
    options.quality
  );
}
