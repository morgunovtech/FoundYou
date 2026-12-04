import { describe, it, expect } from 'vitest';
import { generateSceneNarrative, withoutTheScreenItself } from '../sceneNarrative';
import type { BoundingBox } from '../../types/detection';

const IMG_W = 1000;
const IMG_H = 800;

function box(label: string, x: number, y: number, w: number, h: number, score = 0.9): BoundingBox {
  return { label, x, y, width: w, height: h, score };
}

describe('generateSceneNarrative', () => {
  it('returns empty message when no detections', () => {
    const result = generateSceneNarrative({ detections: [], imageWidth: IMG_W, imageHeight: IMG_H, lang: 'ru' });
    expect(result).toBe('Объекты не обнаружены.');
  });

  it('filters low-confidence detections', () => {
    const dets = [box('person', 400, 300, 100, 200, 0.3)];
    const result = generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'en' });
    expect(result).toBe('No objects detected.');
  });

  it('a lone object deep in the room is not «на переднем плане»', () => {
    /*
     * Reported from a phone: a photo of a hand holding a box, an armchair across the room behind
     * it. The only thing EfficientDet names is the chair — and the sentence read «На переднем
     * плане в центре — стул», with the actual foreground, the box, not in COCO's vocabulary at
     * all and so never mentioned.
     *
     * The box measured off that screenshot, as a share of the frame: x 0.21–0.58, y 0.16–0.44,
     * a tenth of the picture. Both depth readings said foreground and neither could say
     * otherwise — the absolute bar because 10 % clears the 8 % «large» line, and the
     * against-its-kind bar because a lone chair is compared with itself and always scores 1.
     */
    const chair = box('chair', 0.21 * IMG_W, 0.16 * IMG_H, 0.37 * IMG_W, 0.28 * IMG_H);
    const result = generateSceneNarrative({ detections: [chair], imageWidth: IMG_W, imageHeight: IMG_H, lang: 'ru' });
    expect(result).not.toMatch(/на переднем плане/i);
    expect(result).toContain('стул');
  });

  it('an object that fills the lower frame still reads as foreground', () => {
    // The control for the rule above: something held up close does reach the bottom of the frame.
    const held = box('book', 0.1 * IMG_W, 0.45 * IMG_H, 0.8 * IMG_W, 0.5 * IMG_H);
    const result = generateSceneNarrative({ detections: [held], imageWidth: IMG_W, imageHeight: IMG_H, lang: 'ru' });
    expect(result).toMatch(/на переднем плане/i);
  });

  it('puts a back row behind the front row instead of calling everyone foreground', () => {
    // The five person boxes MediaPipe returned for a group photo of five, at their measured
    // shares of the frame: 28 %, 25 %, 20 % for the front row and 15 % each for the two standing
    // behind. The absolute bar calls every one of them «large» and put all five in the foreground.
    const dets = [
      box('person', 30, 175, 500, 450), // front left, nearest — 28 %
      box('person', 420, 120, 360, 562), // front centre — 25 %
      box('person', 700, 150, 300, 528), // front right — 20 %
      box('person', 250, 30, 290, 419), // back left — 15 %
      box('person', 560, 30, 290, 419) // back right — 15 %
    ];
    const result = generateSceneNarrative({ detections: dets, imageWidth: 1000, imageHeight: 800, lang: 'ru' });
    expect(result.match(/переднем плане/gi)?.length).toBe(3);
    // The two behind are not lumped into one «3 человека» group with the person in front of them.
    expect(result).not.toMatch(/переднем плане в центре — 3/i);
  });

  it('keeps a lone distant object in the background although it is the biggest of its kind', () => {
    const dets = [box('person', 400, 300, 300, 400), box('car', 900, 380, 60, 30)];
    const result = generateSceneNarrative({ detections: dets, imageWidth: 1000, imageHeight: 800, lang: 'ru' });
    expect(result).toMatch(/заднем плане справа — автомобиль/i);
  });

  it('describes a single person in center', () => {
    const dets = [box('person', 350, 100, 300, 500)]; // large, center
    const result = generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'en' });
    expect(result).toContain('person');
    expect(result).toContain('center');
  });

  it('describes objects on the left and right', () => {
    const dets = [
      box('car', 50, 400, 150, 100), // left, small
      box('dog', 800, 500, 80, 60) // right, small
    ];
    const result = generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'en' });
    expect(result).toContain('left');
    expect(result).toContain('right');
  });

  it('groups multiple same-label detections', () => {
    const dets = [box('person', 100, 100, 50, 80), box('person', 200, 100, 50, 80), box('person', 300, 100, 50, 80)];
    const result = generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'en' });
    expect(result).toContain('3 people');
  });

  it('mentions objects between 0.4 and 0.5 as possible, people not', () => {
    const dets = [
      box('person', 350, 100, 300, 500),
      box('dog', 700, 500, 200, 150, 0.45),
      box('person', 50, 500, 100, 200, 0.45)
    ];
    const ru = generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'ru' });
    expect(ru).toBe('На переднем плане в центре — человек. Справа — возможно, собака.');
    const en = generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'en' });
    expect(en).toBe('A person in the foreground in the center. Possibly a dog on the right.');
  });

  it('puts the place first and the object last', () => {
    const dets = [box('person', 700, 100, 300, 500), box('car', 50, 600, 80, 50)];
    expect(generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'ru' })).toBe(
      'На переднем плане справа — человек. На заднем плане слева — автомобиль.'
    );
  });

  it('produces Russian narrative with localized labels', () => {
    const dets = [box('car', 400, 300, 350, 350)]; // large, center
    const result = generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'ru' });
    expect(result).toContain('автомобиль');
    expect(result).toContain('в центре');
  });

  it('produces Uzbek narrative', () => {
    const dets = [box('dog', 100, 400, 50, 40)]; // small, left
    const result = generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'uz' });
    expect(result).toContain('it');
    expect(result).toContain('chapda');
  });

  it('adds total count suffix for many objects', () => {
    const dets = Array.from({ length: 7 }, (_, i) => box('person', 100 + i * 80, 200, 40, 60));
    const result = generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'en' });
    expect(result).toContain('7 objects detected in total');
  });

  it('distinguishes foreground and background by size', () => {
    const dets = [
      box('person', 300, 100, 400, 600), // large → foreground
      box('car', 50, 600, 80, 50) // small → background
    ];
    const result = generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'en' });
    expect(result).toContain('foreground');
    expect(result).toContain('background');
  });
});

describe('generateSceneNarrative — face boxes', () => {
  it('ignores face detections: they duplicate the person, not a scene object', () => {
    const dets = [box('person', 350, 100, 300, 500), box('face', 450, 120, 100, 110)];
    const result = generateSceneNarrative({ detections: dets, imageWidth: IMG_W, imageHeight: IMG_H, lang: 'en' });
    expect(result).toContain('person');
    expect(result).not.toContain('face');
    expect(result).not.toContain('2 ');
  });

  it('reports no objects when only faces were detected', () => {
    const result = generateSceneNarrative({
      detections: [box('face', 450, 120, 100, 110)],
      imageWidth: IMG_W,
      imageHeight: IMG_H,
      lang: 'ru'
    });
    expect(result).toBe('Объекты не обнаружены.');
  });
});

describe('withoutTheScreenItself', () => {
  const found = [box('laptop', 100, 100, 800, 600), box('person', 400, 300, 100, 200), box('face', 420, 310, 40, 40)];

  it('drops the device the detector makes of a screen capture and keeps people', () => {
    expect(withoutTheScreenItself(found, true).map((d) => d.label)).toEqual(['person', 'face']);
    expect(withoutTheScreenItself([box('tv', 0, 0, 10, 10), box('cell phone', 0, 0, 10, 10)], true)).toEqual([]);
  });
  it('leaves a photograph as it is', () => {
    expect(withoutTheScreenItself(found, false)).toBe(found);
  });
});
