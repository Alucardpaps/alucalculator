import { beforeEach, describe, expect, it } from 'vitest';
import {
  BOARD_SCENE_H,
  BOARD_SCENE_W,
  MAX_FILE_CHARS,
  MAX_TOTAL_FILE_CHARS,
  SKETCH_STORAGE_KEY,
  createFile,
  createFreedraw,
  createImageElement,
  createStickyNote,
  decimatePoints,
  elementBounds,
  fitSize,
  freedrawAbsPoints,
  guardFiles,
  loadScene,
  removeWithBound,
  resizeElement,
  saveScene,
  sceneToUv,
  topmostAt,
  translateElement,
  uvToScene,
} from '@/lib/sketchpad/sketchStore';

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? (this.m.get(k) as string) : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}

const REQUIRED = [
  'id', 'type', 'x', 'y', 'width', 'height', 'angle', 'strokeColor', 'backgroundColor', 'fillStyle', 'strokeWidth',
  'strokeStyle', 'roughness', 'opacity', 'groupIds', 'frameId', 'roundness', 'seed', 'version', 'versionNonce',
  'isDeleted', 'boundElements', 'updated', 'link', 'locked',
];

beforeEach(() => {
  (globalThis as unknown as { localStorage: MemStorage }).localStorage = new MemStorage();
});

describe('element creation', () => {
  it('freedraw has every common field and relative points', () => {
    const el = createFreedraw([{ x: 100, y: 200 }, { x: 110, y: 205 }, { x: 90, y: 230 }], '#fff', 8);
    for (const k of REQUIRED) expect(el).toHaveProperty(k);
    expect(el.type).toBe('freedraw');
    expect(el.points?.[0]).toEqual([0, 0]);
    expect(el.points?.[2]).toEqual([-10, 30]);
    expect(el.x).toBe(100);
    expect(el.y).toBe(200);
    expect(el.width).toBe(20);
    expect(el.height).toBe(30);
    expect(el.strokeWidth).toBe(8);
    expect(el.isDeleted).toBe(false);
    expect(freedrawAbsPoints(el)[2]).toEqual({ x: 90, y: 230 });
  });
  it('a single point still makes a drawable dot', () => {
    const el = createFreedraw([{ x: 5, y: 5 }], '#fff', 4);
    expect(el.points?.length).toBe(2);
  });
  it('sticky note is a rectangle with bound text', () => {
    const [rect, text] = createStickyNote(10, 20, 'Check the bolt preload before assembly', '#fde68a');
    for (const k of REQUIRED) {
      expect(rect).toHaveProperty(k);
      expect(text).toHaveProperty(k);
    }
    expect(rect.type).toBe('rectangle');
    expect(rect.boundElements).toEqual([{ id: text.id, type: 'text' }]);
    expect(text.containerId).toBe(rect.id);
    expect(text.originalText).toContain('bolt preload');
    expect(text.text).toContain('\n');
    expect(text.fontFamily).toBeTypeOf('number');
    expect(text.x).toBeGreaterThanOrEqual(rect.x);
    expect(text.x + text.width).toBeLessThanOrEqual(rect.x + rect.width);
  });
  it('image element references its file', () => {
    const f = createFile('image/png', 'data:image/png;base64,AAAA');
    const el = createImageElement(f.id, 1, 2, 300, 200);
    for (const k of REQUIRED) expect(el).toHaveProperty(k);
    expect(el.fileId).toBe(f.id);
    expect(el.status).toBe('saved');
    expect(el.scale).toEqual([1, 1]);
  });
  it('ids are unique', () => {
    const ids = new Set(Array.from({ length: 200 }, () => createFreedraw([{ x: 0, y: 0 }, { x: 1, y: 1 }], '#fff', 2).id));
    expect(ids.size).toBe(200);
  });
});

describe('persistence', () => {
  it('round trips elements and files, dropping deleted ones', () => {
    const f = createFile('image/jpeg', 'data:image/jpeg;base64,AAAA');
    const pen = createFreedraw([{ x: 0, y: 0 }, { x: 10, y: 10 }], '#fff', 4);
    const gone = { ...createFreedraw([{ x: 0, y: 0 }, { x: 5, y: 5 }], '#fff', 4), isDeleted: true };
    const img = createImageElement(f.id, 50, 50, 100, 80);
    const r = saveScene([pen, gone, img], { [f.id]: f });
    expect(r.ok).toBe(true);
    const s = loadScene();
    expect(s?.version).toBe(1);
    expect(s?.elements.map((e) => e.id)).toEqual([pen.id, img.id]);
    expect(s?.files[f.id].dataURL).toBe(f.dataURL);
    expect(typeof s?.updated).toBe('number');
  });
  it('load is null for empty, corrupt or foreign data and never throws', () => {
    expect(loadScene()).toBeNull();
    localStorage.setItem(SKETCH_STORAGE_KEY, '{not json');
    expect(loadScene()).toBeNull();
    localStorage.setItem(SKETCH_STORAGE_KEY, JSON.stringify({ version: 9, elements: [] }));
    expect(loadScene()).toBeNull();
  });
  it('save survives a throwing storage', () => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(saveScene([], {}).ok).toBe(false);
  });
  it('unknown desktop elements are kept untouched', () => {
    const foreign = { ...createFreedraw([{ x: 0, y: 0 }, { x: 1, y: 1 }], '#fff', 2), type: 'ellipse' };
    saveScene([foreign], {});
    expect(loadScene()?.elements[0].type).toBe('ellipse');
  });
});

describe('size guard', () => {
  it('skips a file over 1.5 MB and removes its image element', () => {
    const big = createFile('image/png', 'd'.repeat(MAX_FILE_CHARS + 1));
    const small = createFile('image/png', 'd'.repeat(1000));
    const els = [createImageElement(big.id, 0, 0, 10, 10), createImageElement(small.id, 0, 0, 10, 10)];
    const r = saveScene(els, { [big.id]: big, [small.id]: small });
    expect(r.dropped).toEqual([big.id]);
    const s = loadScene();
    expect(Object.keys(s?.files ?? {})).toEqual([small.id]);
    expect(s?.elements.length).toBe(1);
  });
  it('keeps the total under 4.5 MB (oldest first) and ignores unreferenced files', () => {
    const files: Record<string, ReturnType<typeof createFile>> = {};
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const f = { ...createFile('image/png', 'd'.repeat(1.4 * 1024 * 1024)), created: i };
      files[f.id] = f;
      ids.push(f.id);
    }
    const orphan = createFile('image/png', 'd'.repeat(100));
    files[orphan.id] = orphan;
    const g = guardFiles(files, new Set(ids));
    const total = Object.values(g.files).reduce((n, f) => n + f.dataURL.length, 0);
    expect(total).toBeLessThanOrEqual(MAX_TOTAL_FILE_CHARS);
    expect(Object.keys(g.files)).toEqual(ids.slice(0, 3));
    expect(g.dropped).toEqual([ids[3]]);
    expect(g.files[orphan.id]).toBeUndefined();
  });
});

describe('geometry helpers', () => {
  it('maps uv to scene coordinates (y flips) and back', () => {
    expect(uvToScene(0, 1)).toEqual({ x: 0, y: 0 });
    expect(uvToScene(1, 0)).toEqual({ x: BOARD_SCENE_W, y: BOARD_SCENE_H });
    expect(uvToScene(0.5, 0.5)).toEqual({ x: BOARD_SCENE_W / 2, y: BOARD_SCENE_H / 2 });
    expect(BOARD_SCENE_W).toBe(2250);
    expect(BOARD_SCENE_H).toBe(1200);
    const uv = sceneToUv({ x: 562.5, y: 300 });
    expect(uv.u).toBeCloseTo(0.25);
    expect(uv.v).toBeCloseTo(0.75);
  });
  it('decimates long strokes keeping the end points', () => {
    const pts = Array.from({ length: 2000 }, (_, i) => ({ x: i, y: 0 }));
    const d = decimatePoints(pts, 600);
    expect(d.length).toBe(600);
    expect(d[0].x).toBe(0);
    expect(d[599].x).toBe(1999);
  });
  it('fitSize keeps the aspect ratio', () => {
    expect(fitSize(1600, 1000, 800, 800)).toEqual({ w: 800, h: 500 });
  });
  it('hit-tests strokes by distance and notes by box, bound text goes to its container', () => {
    const pen = createFreedraw([{ x: 0, y: 0 }, { x: 100, y: 0 }], '#fff', 4);
    const [rect, text] = createStickyNote(300, 300, 'hi', '#fde68a');
    const els = [pen, rect, text];
    expect(topmostAt(els, { x: 50, y: 5 }, 8)?.id).toBe(pen.id);
    expect(topmostAt(els, { x: 50, y: 40 }, 8)).toBeNull();
    expect(topmostAt(els, { x: 400, y: 400 }, 8)?.id).toBe(rect.id);
  });
  it('move / resize / delete treat the note and its text as one', () => {
    const [rect, text] = createStickyNote(100, 100, 'hello', '#fde68a');
    const moved = translateElement([rect, text], rect.id, 10, -20);
    expect(moved[0].x).toBe(110);
    expect(moved[1].y).toBe(text.y - 20);
    expect(moved[0].version).toBe(rect.version + 1);
    expect(rect.x).toBe(100); // input untouched
    const big = resizeElement([rect, text], rect.id, 600, 400);
    expect(big[0].width).toBe(600);
    expect(big[1].x).toBeCloseTo(rect.x + (600 - text.width) / 2);
    expect(resizeElement([rect, text], rect.id, 5, 5)[0].width).toBe(60);
    expect(removeWithBound([rect, text], rect.id)).toEqual([]);
    expect(elementBounds(rect)).toEqual({ minX: 100, minY: 100, maxX: 420, maxY: 330 });
  });
});
