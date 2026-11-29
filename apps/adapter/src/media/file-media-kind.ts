/** MsgType=file 音视频白名单分类（扩展名优先，MIME 兜底） */

const VOICE_EXT = new Set(['amr', 'mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'wma']);
const VIDEO_EXT = new Set(['mp4', 'mov', 'mkv', 'avi', 'webm']);

const MIME_TO_KIND: Record<string, 'voice' | 'video'> = {
  'audio/amr': 'voice',
  'audio/mpeg': 'voice',
  'audio/mp3': 'voice',
  'audio/wav': 'voice',
  'audio/x-wav': 'voice',
  'audio/mp4': 'voice',
  'audio/m4a': 'voice',
  'audio/aac': 'voice',
  'audio/ogg': 'voice',
  'audio/opus': 'voice',
  'audio/x-ms-wma': 'voice',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/x-matroska': 'video',
  'video/x-msvideo': 'video',
  'video/webm': 'video',
};

function extFromFileName(fileName?: string): string | null {
  if (!fileName) return null;
  const base = fileName.trim();
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return null;
  return base.slice(dot + 1).toLowerCase();
}

function kindFromExtension(ext: string): 'voice' | 'video' | null {
  if (VOICE_EXT.has(ext)) return 'voice';
  if (VIDEO_EXT.has(ext)) return 'video';
  return null;
}

function kindFromMime(mime?: string): 'voice' | 'video' | null {
  if (!mime) return null;
  const normalized = mime.split(';')[0]!.trim().toLowerCase();
  const mapped = MIME_TO_KIND[normalized];
  if (mapped) return mapped;
  if (normalized.startsWith('audio/')) return 'voice';
  if (normalized.startsWith('video/')) return 'video';
  return null;
}

export function classifyFileMedia(input: {
  fileName?: string;
  mime?: string;
}): 'voice' | 'video' | null {
  const ext = extFromFileName(input.fileName);
  if (ext) {
    const byExt = kindFromExtension(ext);
    if (byExt) return byExt;
  }
  return kindFromMime(input.mime);
}