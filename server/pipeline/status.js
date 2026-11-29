export const pipelineStages = [
  'uploaded', 'validating', 'extracting', 'ocr', 'classifying',
  'detecting_chapters', 'mapping_knowledge', 'generating_questions',
  'verifying_questions', 'completed', 'failed', 'needs_review',
]

export const stageProgress = {
  uploaded: 0, validating: 8, extracting: 22, ocr: 38, classifying: 52,
  detecting_chapters: 64, mapping_knowledge: 75, generating_questions: 86,
  verifying_questions: 94, completed: 100, failed: 100, needs_review: 38,
}
