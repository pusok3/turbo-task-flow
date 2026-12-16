export const STARTER_CATEGORIES = [
  { id: 'd1f0a5e0-0000-4000-8000-000000000001', label: 'Editing' },
  { id: 'd1f0a5e0-0000-4000-8000-000000000002', label: 'Sewing' },
  { id: 'd1f0a5e0-0000-4000-8000-000000000003', label: 'Filming' },
  { id: 'd1f0a5e0-0000-4000-8000-000000000004', label: 'Other' },
] as const;

export type StarterStep = {
  id: string;
  title: string;
  notes?: string;
  assetKey: string | null;
};

export type StarterTemplate = {
  id: string;
  title: string;
  categoryId: string;
  coverAsset: string;
  description: string;
  steps: StarterStep[];
};

/**
 * Stable starter IDs let every install recognize the same built-in examples.
 * They are seeded clean (not queued for upload) because they ship with the app.
 * Editing or deleting one through the UI creates normal local changes. If a
 * Drive copy exists, a pull can update the local example; an explicit conflict
 * protects diverging edits.
 */
export const STARTER_SEED_TIMESTAMP = '2026-01-01T00:00:00.000Z';

const editingTemplateId = 'a7e1c001-0001-4000-8000-000000000001';
const sewingTemplateId = 'a7e1c002-0002-4000-8000-000000000001';

function editingStep(number: number): string {
  return `a7e1c001-0001-4001-8000-${String(number).padStart(12, '0')}`;
}

function sewingStep(number: number): string {
  return `a7e1c002-0002-4001-8000-${String(number).padStart(12, '0')}`;
}

/**
 * Editable examples, not universal instructions. The sewing sequence is a
 * starting point; construction varies with the jacket design and zipper or
 * facing method.
 */
export const STARTER_TEMPLATES: readonly StarterTemplate[] = [
  {
    id: editingTemplateId,
    title: 'Edit YouTube Video',
    categoryId: STARTER_CATEGORIES[0].id,
    coverAsset: 'video-editing',
    description:
      'Example workflow for a 12-step YouTube edit. Use it as-is or edit it to match how you work.',
    steps: [
      { id: editingStep(1), title: 'Record and finalize voiceover', assetKey: 'microphone' },
      { id: editingStep(2), title: 'Import and organize footage', assetKey: 'folder' },
      { id: editingStep(3), title: 'Rough cut the video', assetKey: 'scissors' },
      {
        id: editingStep(4),
        title: 'Align voiceover and refine pacing',
        assetKey: 'audio-waveform',
      },
      {
        id: editingStep(5),
        title: 'Plan visual storytelling and B-roll',
        assetKey: 'video-editing',
      },
      {
        id: editingStep(6),
        title: 'Add motion graphics and memes',
        assetKey: 'video-editing',
      },
      { id: editingStep(7), title: 'Add sound effects', assetKey: 'audio-waveform' },
      { id: editingStep(8), title: 'Add background music', assetKey: 'audio-waveform' },
      { id: editingStep(9), title: 'Color grade', assetKey: 'color-grading' },
      { id: editingStep(10), title: 'Add and review captions', assetKey: 'captions' },
      { id: editingStep(11), title: 'Review full edit', assetKey: 'clapperboard' },
      { id: editingStep(12), title: 'Export final video', assetKey: 'video-editing' },
    ],
  },
  {
    id: sewingTemplateId,
    title: 'Sew Jacket Lining',
    categoryId: STARTER_CATEGORIES[1].id,
    coverAsset: 'work-jacket',
    description:
      'Example sequence for lining a jacket. Construction varies with the design and zipper or facing method.',
    steps: [
      {
        id: sewingStep(1),
        title: "Review the jacket's construction plan",
        assetKey: 'pattern-making',
      },
      { id: sewingStep(2), title: 'Cut lining and facing pieces', assetKey: 'scissors' },
      { id: sewingStep(3), title: 'Assemble lining body', assetKey: 'sewing-machine' },
      {
        id: sewingStep(4),
        title: 'Assemble and attach lining sleeves',
        assetKey: 'sewing-machine',
      },
      {
        id: sewingStep(5),
        title: 'Join lining to jacket/facing as appropriate',
        assetKey: 'needle-thread',
      },
      {
        id: sewingStep(6),
        title: 'Finish cuffs and hem, leaving a turning opening if bagging',
        assetKey: 'sewing-machine',
      },
      {
        id: sewingStep(7),
        title: 'Turn, check alignment and close opening',
        assetKey: 'needle-thread',
      },
      { id: sewingStep(8), title: 'Press and inspect', assetKey: 'iron' },
    ],
  },
];

const STARTER_CATEGORY_IDS = new Set<string>(STARTER_CATEGORIES.map((category) => category.id));
const STARTER_TEMPLATE_IDS = new Set<string>(STARTER_TEMPLATES.map((template) => template.id));
const STARTER_STEP_IDS = new Set<string>(
  STARTER_TEMPLATES.flatMap((template) => template.steps.map((step) => step.id)),
);

/** Identifies bundled example records with deterministic IDs. */
export function isStarterRecordId(entityType: string, entityId: string): boolean {
  if (entityType === 'category') return STARTER_CATEGORY_IDS.has(entityId);
  if (entityType === 'template') return STARTER_TEMPLATE_IDS.has(entityId);
  if (entityType === 'template_step') return STARTER_STEP_IDS.has(entityId);
  return false;
}
