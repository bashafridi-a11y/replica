import { describe, expect, it } from 'vitest';
import { newEraseArea } from '../shared/erase';
import { composite, cropFor, eraseKey, inpaintFrame, LAMA_SIZE, modelInput } from '../shared/inpaint';

/** a W×H frame: a smooth horizontal gradient with a white square in the middle */
function frame(W = 320, H = 180) {
  const f = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const sq = Math.abs(x - W / 2) < 15 && Math.abs(y - H / 2) < 15;
      f.set(sq ? [255, 255, 255, 255] : [40 + (x * 100) / W, 80, 120, 255], p);
    }
  return f;
}
const area = () => ({ ...newEraseArea('ai'), x: 0.5, y: 0.5, w: 0.16, h: 0.28, feather: 0.2 });

describe('AI eraser plumbing', () => {
  it('crops a square with room around the areas, inside the frame', () => {
    const c = cropFor([area()], 320, 180);
    expect(c.size).toBeGreaterThanOrEqual(90);
    expect(c.size).toBeLessThanOrEqual(180);
    expect(c.x).toBeGreaterThanOrEqual(0);
    expect(c.x + c.size).toBeLessThanOrEqual(320);
    expect(c.y + c.size).toBeLessThanOrEqual(180);
    // the area's centre is inside the crop
    expect(160).toBeGreaterThan(c.x);
    expect(160).toBeLessThan(c.x + c.size);
  });

  it('the mask covers the area (slightly grown) and nothing far from it', () => {
    const f = frame();
    const crop = cropFor([area()], 320, 180);
    const { image, mask } = modelInput(f, 320, 180, crop, [area()]);
    const n = LAMA_SIZE;
    const centre = Math.round(((160 - crop.x) / crop.size) * n);
    const mid = Math.round(((90 - crop.y) / crop.size) * n);
    expect(mask[mid * n + centre]).toBe(1);
    expect(mask[0]).toBe(0);
    expect(image.length).toBe(3 * n * n);
    expect(Math.max(...image.subarray(0, 1000))).toBeLessThanOrEqual(1);
  });

  it('blends the model output inside the area only, and accepts 0..1 or 0..255 output', async () => {
    for (const range of [1, 255]) {
      const f = frame();
      const orig = f.slice();
      // stand-in model: paints everything mid-grey
      await inpaintFrame(f, 320, 180, [area()], async () => new Float32Array(3 * LAMA_SIZE * LAMA_SIZE).fill(0.5 * range));
      const at = (x: number, y: number) => [...f.subarray((y * 320 + x) * 4, (y * 320 + x) * 4 + 3)];
      expect(at(160, 90)).toEqual([128, 128, 128]); // the white square is gone
      expect(at(10, 10)).toEqual([...orig.subarray((10 * 320 + 10) * 4, (10 * 320 + 10) * 4 + 3)]); // far away: untouched
    }
  });

  it('a different set of areas gives a different key (so old processing is not reused)', () => {
    const a = area();
    expect(eraseKey([a])).toBe(eraseKey([{ ...a }]));
    expect(eraseKey([a])).not.toBe(eraseKey([{ ...a, x: 0.51 }]));
  });

  it('composite leaves pixels outside every area alone even inside the crop', () => {
    const f = frame();
    const orig = f.slice();
    const crop = cropFor([area()], 320, 180);
    composite(f, 320, 180, crop, [area()], new Float32Array(3 * LAMA_SIZE * LAMA_SIZE));
    const p = ((crop.y + 2) * 320 + crop.x + 2) * 4; // a crop corner, outside the oval
    expect([...f.subarray(p, p + 4)]).toEqual([...orig.subarray(p, p + 4)]);
  });
});
