import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECT_ROOT, type Asset, type Project } from '../schema/project.js';
import { readProject, stableStringify } from '../schema/io.js';

export type MaterialItem = {
  id: string;
  kind: Asset['kind'];
  spec: string;
  required: boolean;
  provenance?: string;
};

export type MaterialRequest = { items: MaterialItem[] };

/** Pure derivation from shots' mediaRef / annotations / sourceRefs. No free-form agent text. */
export function deriveMaterialRequest(p: Project): MaterialRequest {
  const items: MaterialItem[] = [];
  items.push({
    id: 'narration',
    kind: 'narration',
    spec: `一整条连续中文解说：按 script.md 顺序念完 ${p.beats.length} 拍（${p.beats.map(b => b.narration).join('')}），一次录完、不要按拍分文件；放到 inbox/narration.*，目标时长约 ${p.meta.targetDuration}s（软目标）`,
    required: true,
  });
  for (const shot of p.shots) {
    if (shot.type !== 'demo') continue;
    const ann = (shot.annotations[0] ?? {}) as Record<string, unknown>;
    const repetitions = Number(ann.repetitions ?? 3);
    const minDuration = Math.max(6, repetitions * 2 + Number(shot.duration ?? 0));
    items.push({
      id: `demo:${shot.id}`,
      kind: 'demo',
      spec: [
        `机位：${ann.camera ?? '侧面 45°'}`,
        `角度：${ann.angle ?? '低机位'}`,
        `动作次数：${repetitions} 次`,
        `最短时长：${minDuration.toFixed(1)}s`,
        `分辨率：${p.meta.width}×${p.meta.height}`,
        `帧率：${p.meta.fps}fps（恒定帧率）`,
        `是否收音：${ann.recordAudio === true ? '是' : '否'}`,
        `文件：${shot.mediaRef ?? shot.id + '.mp4'} 放 inbox/`,
      ].join('；'),
      required: true,
    });
  }
  const entryIds = [...new Set([...p.sourceRefs.map(r => r.id), ...p.shots.flatMap(s => s.sourceRefs)])];
  const hasRule = p.meta.category === 'rule' || p.shots.some(s => s.type === 'rule');
  if (entryIds.length > 0 || hasRule) {
    items.push({
      id: 'knowledge',
      kind: 'knowledge',
      spec: `讲义条目 ${entryIds.join(', ') || '(待指定)'}：把用户自己的讲义/笔记原文放 inbox/knowledge/，导入后按条目编号逐字引用、不改写`,
      required: hasRule,
    });
  }
  items.push({
    id: 'music',
    kind: 'music',
    spec: '可选配乐：npx hyperframes media-use resolve --local-only 或本地 MusicGen；>15s 片子建议配乐，也可自备有授权曲目',
    required: false,
    provenance: 'local-only',
  });
  items.push({
    id: 'sfx',
    kind: 'sfx',
    spec: '可选音效：21 个离线自带音效 / npx hyperframes media-use resolve --local-only；用于圈注与转场提示',
    required: false,
    provenance: 'local-only',
  });
  return { items };
}

/** A view of project.json, regenerated on demand — never a second source of truth. */
export function writeMaterialRequest(slug: string): MaterialRequest {
  const request = deriveMaterialRequest(readProject(slug));
  const dir = join(PROJECT_ROOT, slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'material-request.json'), `${stableStringify(request)}\n`, 'utf8');
  return request;
}
