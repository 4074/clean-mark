# 测试产物

由 `npm test` 生成，用于人工检查 `add` / `clean` 效果。

重新生成：

```bash
npm test
```

也可以通过环境变量指定输出目录：

```bash
CLEANMARK_TEST_ARTIFACTS=/tmp/cleanmark-artifacts npm test
```

## lib/clean

| 文件 | 说明 |
| --- | --- |
| `ALI35A.before.png` | 原始水印图 |
| `ALI35A.clean.png` | 清除 2 处水印后的结果 |
| `ALI36A+B.before.png` | 原始水印图 |
| `ALI36A+B.clean.png` | 清除 2 处水印后的结果 |
| `canvas.clean.png` | 无水印输入的原样输出 |

## lib/add

| 文件 | 说明 |
| --- | --- |
| `ALI35A.added.png` | 在已清除的真实商品图上重新添加 `ALI35A` / `ALI35B` 两个标签 |
| `ALI35A.added.clean.png` | 再次清除上述标签后的结果 |
| `canvas.added.png` | 在黑色画布上添加双标签 |
| `canvas.added.clean.png` | 清除双标签后的黑色画布 |
| `canvas.single.added.png` | 单标签画布，用于检查文字四周留白 |
| `canvas.single.georgia.png` | 使用 `fontFamily: 'Georgia, serif'` 的留白检查图 |
| `canvas.single.margin-padding.png` | `margin: 60`、`padding: 40` 的边距检查图 |
| `canvas.radius-0.png` | `radius: 0` 的直角标签 |
| `canvas.radius-30.png` | `radius: 30` 的圆角标签 |
| `canvas.width-default.png` | 默认按文字宽度变化的两个标签 |
| `canvas.same-width.png` | `sameWidth: true` 的统一宽度标签 |
| `canvas.added.jpg` | JPEG 格式的添加结果 |

## app/clean

| 文件 | 说明 |
| --- | --- |
| `ALI35A.png` | Electron app processor 经 `@winten/watermark` 处理后的结果 |
| `ALI36A+B.png` | Electron app processor 经 `@winten/watermark` 处理后的结果 |
