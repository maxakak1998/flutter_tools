// Re-export all sync modules

export {
  SyncChunkFile,
  SyncEdgeFile,
  SyncManifest,
  ImportResult,
  SyncConflict,
  computeContentHash,
  computeEdgeHash,
  stableStringify,
  KNOWN_SYNC_FIELDS,
  canonicalSyncFile,
} from './format.js';

export {
  exportChunk,
  exportEdge,
  exportChunkToFile,
  removeChunkFile,
  exportAll,
} from './export.js';

export {
  importAll,
  importPulled,
  resolveConflict,
  readManifestOrEmpty,
} from './import.js';

export {
  deriveDisplayConfidence,
  formatConflictReport,
  mergeBlockedBy,
  readConflictIds,
} from './merge.js';

export {
  createAutoExporter,
  type AutoExporter,
} from './auto-export.js';

export {
  migrateV1toV2,
  type MigrationResult,
} from './migrate.js';

export {
  exportAttachment,
  removeAttachmentSyncFile,
  importAttachments,
  gcOrphanBytesForRefs,
  attachmentSyncDir,
  attachmentBytesDir,
  type SyncAttachmentFile,
  type AttachmentImportResult,
} from './attachment-sync.js';
