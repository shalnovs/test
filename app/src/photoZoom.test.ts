import { expect, it } from 'vitest';
import { fittedSize, zoomScroll } from './usePhotoZoom';
it('fits photographs without stretching and rejects unmeasured images', () => {
  expect(fittedSize(1600, 1200, 800, 400)?.width).toBeCloseTo(1600 / 3);
  expect(fittedSize(1600, 1200, 800, 400)?.height).toBe(400);
  expect(fittedSize(200, 100, 800, 400)).toEqual({ width: 200, height: 100 });
  expect(fittedSize(0, 1200, 800, 400)).toBeNull();
});
it('keeps the image point under the cursor while zooming, including centered margins', () => {
  expect(
    zoomScroll(
      { width: 400, height: 400 },
      { width: 800, height: 400 },
      1,
      3,
      { left: 0, top: 0 },
      { x: 500, y: 100 },
    ),
  ).toEqual({ left: 400, top: 200 });
  expect(
    zoomScroll(
      { width: 800, height: 400 },
      { width: 800, height: 400 },
      2,
      3,
      { left: 200, top: 100 },
      { x: 400, y: 200 },
    ),
  ).toEqual({ left: 500, top: 250 });
});
it('clamps scroll on zoom-out so the whole image becomes visible', () => {
  expect(
    zoomScroll(
      { width: 600, height: 300 },
      { width: 800, height: 400 },
      8,
      1,
      { left: 4000, top: 1800 },
      { x: 790, y: 390 },
    ),
  ).toEqual({ left: 0, top: 0 });
});
