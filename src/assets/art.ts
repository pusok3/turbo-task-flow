import type { ImageSourcePropType } from 'react-native';

export const BUILT_IN_ART_KEYS = [
  'video-editing',
  'work-jacket',
  'camera',
  'pattern-making',
  'sewing-machine',
  'denim-tools',
  'clapperboard',
  'microphone',
  'folder',
  'scissors',
  'color-grading',
  'captions',
  'audio-waveform',
  'needle-thread',
  'iron',
  'completion-crt',
] as const;

export type BuiltInArtKey = (typeof BUILT_IN_ART_KEYS)[number];

export const TEMPLATE_COVER_KEYS: readonly BuiltInArtKey[] = [
  'video-editing',
  'work-jacket',
  'camera',
  'pattern-making',
  'sewing-machine',
  'denim-tools',
  'clapperboard',
];

export const STEP_ICON_KEYS: readonly BuiltInArtKey[] = [
  'microphone',
  'folder',
  'scissors',
  'color-grading',
  'captions',
  'audio-waveform',
  'sewing-machine',
  'needle-thread',
  'iron',
  'camera',
  'denim-tools',
  'pattern-making',
  'clapperboard',
  'video-editing',
  'work-jacket',
];

/** All illustrations that can be picked for a cover or a step. */
export const PICKABLE_ART_KEYS: readonly BuiltInArtKey[] = BUILT_IN_ART_KEYS.filter(
  (key) => key !== 'completion-crt',
);

export const COMPLETION_ART_KEY: BuiltInArtKey = 'completion-crt';

/** Fallback image used for task cards when a task has no supplied/edited image. */
export const DEFAULT_TASK_IMAGE_ART_KEY: BuiltInArtKey = 'folder';

export const STICKER_SOURCES: Record<BuiltInArtKey, ImageSourcePropType> = {
  'video-editing': require('../../assets/art/stickers/video-editing.png'),
  'work-jacket': require('../../assets/art/stickers/work-jacket.png'),
  camera: require('../../assets/art/stickers/camera.png'),
  'pattern-making': require('../../assets/art/stickers/pattern-making.png'),
  'sewing-machine': require('../../assets/art/stickers/sewing-machine.png'),
  'denim-tools': require('../../assets/art/stickers/denim-tools.png'),
  clapperboard: require('../../assets/art/stickers/clapperboard.png'),
  microphone: require('../../assets/art/stickers/microphone.png'),
  folder: require('../../assets/art/stickers/folder.png'),
  scissors: require('../../assets/art/stickers/scissors.png'),
  'color-grading': require('../../assets/art/stickers/color-grading.png'),
  captions: require('../../assets/art/stickers/captions.png'),
  'audio-waveform': require('../../assets/art/stickers/audio-waveform.png'),
  'needle-thread': require('../../assets/art/stickers/needle-thread.png'),
  iron: require('../../assets/art/stickers/iron.png'),
  'completion-crt': require('../../assets/art/stickers/completion-crt.png'),
};

/** Original gray-background fallback PNGs from the design kit. */
export const TILE_SOURCES: Record<BuiltInArtKey, ImageSourcePropType> = {
  'video-editing': require('../../assets/art/tiles/video-editing.png'),
  'work-jacket': require('../../assets/art/tiles/work-jacket.png'),
  camera: require('../../assets/art/tiles/camera.png'),
  'pattern-making': require('../../assets/art/tiles/pattern-making.png'),
  'sewing-machine': require('../../assets/art/tiles/sewing-machine.png'),
  'denim-tools': require('../../assets/art/tiles/denim-tools.png'),
  clapperboard: require('../../assets/art/tiles/clapperboard.png'),
  microphone: require('../../assets/art/tiles/microphone.png'),
  folder: require('../../assets/art/tiles/folder.png'),
  scissors: require('../../assets/art/tiles/scissors.png'),
  'color-grading': require('../../assets/art/tiles/color-grading.png'),
  captions: require('../../assets/art/tiles/captions.png'),
  'audio-waveform': require('../../assets/art/tiles/audio-waveform.png'),
  'needle-thread': require('../../assets/art/tiles/needle-thread.png'),
  iron: require('../../assets/art/tiles/iron.png'),
  'completion-crt': require('../../assets/art/tiles/completion-crt.png'),
};

export function artLabel(key: string): string {
  return key
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function isBuiltInArtKey(value: unknown): value is BuiltInArtKey {
  return typeof value === 'string' && (BUILT_IN_ART_KEYS as readonly string[]).includes(value);
}

export function stickerSource(key: string | null | undefined): ImageSourcePropType | null {
  if (!isBuiltInArtKey(key)) return null;
  return STICKER_SOURCES[key];
}

export function tileSource(key: string | null | undefined): ImageSourcePropType | null {
  if (!isBuiltInArtKey(key)) return null;
  return TILE_SOURCES[key];
}
