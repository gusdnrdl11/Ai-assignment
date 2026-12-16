export function inputLayout(sourceWidth, sourceHeight, size, fit = 'contain') {
  if (![sourceWidth, sourceHeight, size].every(value => Number.isFinite(value) && value > 0)) throw new Error('Invalid input dimensions');
  if (!['contain', 'cover', 'stretch'].includes(fit)) throw new Error('Unsupported input fit');
  const scale = fit === 'cover' ? Math.max(size / sourceWidth, size / sourceHeight) : Math.min(size / sourceWidth, size / sourceHeight);
  const width = fit === 'stretch' ? size : sourceWidth * scale;
  const height = fit === 'stretch' ? size : sourceHeight * scale;
  return { x: (size - width) / 2, y: (size - height) / 2, width, height, size, fit };
}

export function originalPoint(point, layout, mirror = false) {
  return {
    x: ((mirror ? layout.size - point.x : point.x) - layout.x) / layout.width,
    y: (point.y - layout.y) / layout.height,
  };
}
