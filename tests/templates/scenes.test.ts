import { expect, test } from 'vitest';
import { parseProject, type Project, type Shot } from '../../src/schema/project';
import { generateMotionSidecar, renderScene, type TemplateContext } from '../../src/templates/index';

const project: Project = parseProject({
  version: 1,
  slug: 'scenes',
  meta: { title: '走步', category: 'rule' },
  narration: { audioRef: 'assets/narration.wav', duration: 12 },
});

const ctx: TemplateContext = { project, fontFacePath: 'assets/fonts/NotoSansSC-Regular.woff2' };

const shot = (overrides: Partial<Shot> = {}): Shot => parseProject({
  version: 1, slug: 'scenes',
  shots: [{
    id: 'rule-1', type: 'rule', beatId: 'beat-1', start: 1.5, duration: 4.5,
    variables: { text: '走步：中枢脚不得移动', clauseId: 'notes-1', color: '#fff' },
    sourceRefs: ['notes-1'],
    ...overrides,
  }],
}).shots[0];

function clipAttrs(html: string): Record<string, string> {
  const tag = html.match(/<(?:div|section)\s+[^>]*class="clip"[^>]*>/)?.[0] ?? '';
  return Object.fromEntries([...tag.matchAll(/([a-z-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
}

test('test_scene_html_has_clip_template_timeline_and_stable_ids', () => {
  const html = renderScene(shot(), ctx);
  expect(html).toContain('<template>');
  expect(html).toContain('window.__timelines["rule-1"]');
  expect(html).toContain('data-composition-variables');
  expect(clipAttrs(html)).toMatchObject({
    class: 'clip', 'data-start': expect.any(String), 'data-duration': expect.any(String), id: expect.any(String),
  });
  expect(clipAttrs(html)['data-start']).toBe('1.5');
  expect(html).toContain('data-var-text');
  expect(html).toContain('data-var-src');
  expect(html).toContain('var(--');
});

test('test_caption_host_is_single_captions_track', () => {
  const caption = renderScene(shot({ id: 'caption-1', type: 'caption' }), ctx);
  expect(caption.match(/data-track-kind="captions"/g)).toHaveLength(1);
  expect(renderScene(shot(), ctx)).not.toContain('data-track-kind="captions"');
  expect(renderScene(shot({ id: 'title-1', type: 'title' }), ctx)).not.toContain('data-track-kind="captions"');
});

test('test_chinese_font_face_and_relative_asset_paths', () => {
  const html = renderScene(shot({ id: 'demo-1', type: 'demo', variables: { src: 'assets/demo-walking.mp4' } }), ctx);
  expect(html).toContain('@font-face');
  expect(html).toContain('assets/fonts/NotoSansSC-Regular.woff2');
  expect(html).not.toMatch(/\/assets\//);
  expect(html).not.toMatch(/https?:\/\//);
  expect(html).toContain('<video');
  expect(html).toContain('data-media-start');
  expect(html).toContain('data-playback-rate');
});

test('test_motion_sidecar_assertions_from_motion_intent', () => {
  const withIntent = shot({
    motionIntent: [
      { kind: 'appearsBy', selector: '#rule-1-text', bySec: 2 },
      { kind: 'before', selector: '#rule-1-text', a: '#rule-1-text', b: '#rule-1-marker' },
      { kind: 'keepsMoving', selector: '#rule-1-marker' },
    ],
  });
  const doc = generateMotionSidecar(withIntent);
  expect(doc.duration).toBe(4.5);
  expect(doc.assertions.map(a => a.kind)).toEqual(expect.arrayContaining(['appearsBy', 'before', 'keepsMoving']));
  expect(doc.assertions.find(a => a.kind === 'appearsBy')).toMatchObject({ selector: '#rule-1-text', bySec: 2 });
  expect(() => renderScene(shot({ type: 'shot3d' }), ctx)).toThrow(/shot3d/);
});
