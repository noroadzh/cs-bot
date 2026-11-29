import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import { AsrService } from '../src/media/asr.service.js';
import { classifyFileMedia } from '../src/media/file-media-kind.js';
import { setConfig, resetConfig } from './__setup__/test-helpers.js';

describe('classifyFileMedia', () => {
  it('report.mp3 → voice', () => {
    expect(classifyFileMedia({ fileName: 'report.mp3' })).toBe('voice');
  });

  it('clip.mp4 → video', () => {
    expect(classifyFileMedia({ fileName: 'clip.mp4' })).toBe('video');
  });

  it('doc.pdf → null', () => {
    expect(classifyFileMedia({ fileName: 'doc.pdf' })).toBeNull();
  });

  it('无扩展名 + audio/mpeg → voice', () => {
    expect(classifyFileMedia({ fileName: 'noext', mime: 'audio/mpeg' })).toBe('voice');
  });

  it('扩展名大小写不敏感', () => {
    expect(classifyFileMedia({ fileName: 'REPORT.MP3' })).toBe('voice');
    expect(classifyFileMedia({ fileName: 'CLIP.MP4' })).toBe('video');
  });

  it('优先文件名扩展名而非 mime', () => {
    expect(classifyFileMedia({ fileName: 'x.mp3', mime: 'video/mp4' })).toBe('voice');
    expect(classifyFileMedia({ fileName: 'x.mp4', mime: 'audio/mpeg' })).toBe('video');
  });

  it.each([
    'amr',
    'mp3',
    'wav',
    'm4a',
    'aac',
    'ogg',
    'opus',
    'wma',
  ])('音频白名单 .%s → voice', (ext) => {
    expect(classifyFileMedia({ fileName: `f.${ext}` })).toBe('voice');
  });

  it.each(['mp4', 'mov', 'mkv', 'avi', 'webm'])('视频白名单 .%s → video', (ext) => {
    expect(classifyFileMedia({ fileName: `f.${ext}` })).toBe('video');
  });

  it('mime audio/* 兜底 → voice', () => {
    expect(classifyFileMedia({ mime: 'audio/custom' })).toBe('voice');
  });

  it('mime video/* 兜底 → video', () => {
    expect(classifyFileMedia({ mime: 'video/custom' })).toBe('video');
  });

  it('无输入 → null', () => {
    expect(classifyFileMedia({})).toBeNull();
  });
});

describe('AsrService media matrix', () => {
  beforeEach(() => {
    setConfig({
      ASR_BASE_URL: 'https://asr.example',
      ASR_API_KEY: 'k',
      MAX_VIDEO_BYTES: 1024,
      MAX_VOICE_BYTES: 512,
      ASR_TIMEOUT_MS: 5000,
    });
  });
  afterEach(() => resetConfig());

  it('视频超限抛错（供调用方写 miss）', async () => {
    const svc = new AsrService(async () => Buffer.from('audio'));
    await expect(svc.prepareForAsr(Buffer.alloc(2048), 'video')).rejects.toThrow(/media too large/);
  });

  it('视频先抽音轨再得到 wav 缓冲', async () => {
    const extract = jest.fn(async () => Buffer.from('wav-bytes'));
    const svc = new AsrService(extract);
    const prepared = await svc.prepareForAsr(Buffer.from('mp4'), 'video');
    expect(extract).toHaveBeenCalled();
    expect(prepared.filename).toBe('audio.wav');
    expect(prepared.buf.toString()).toBe('wav-bytes');
  });

  it('抽音轨失败向上抛出', async () => {
    const svc = new AsrService(async () => {
      throw new Error('ffmpeg unavailable');
    });
    await expect(svc.prepareForAsr(Buffer.from('mp4'), 'video')).rejects.toThrow(/ffmpeg unavailable/);
  });

  it('语音不抽轨直接 amr 文件名', async () => {
    const extract = jest.fn(async () => Buffer.from('x'));
    const svc = new AsrService(extract);
    const prepared = await svc.prepareForAsr(Buffer.from('amr'), 'voice');
    expect(extract).not.toHaveBeenCalled();
    expect(prepared.filename).toBe('audio.amr');
  });

  it('VIDEO_KEYFRAME_COUNT=0 时不抽帧', async () => {
    setConfig({ VIDEO_KEYFRAME_COUNT: 0, MAX_VIDEO_BYTES: 10_000 });
    const svc = new AsrService(async () => Buffer.from('a'));
    const frames = await svc.extractKeyframes(Buffer.from('mp4'));
    expect(frames).toEqual([]);
  });
});