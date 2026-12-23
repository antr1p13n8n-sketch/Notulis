export interface MeetingActionItem {
  id: string;
  task: string;
  assignee: string;
  dueDate: string;
  completed: boolean;
}

export interface MeetingTopicSlice {
  topic: string;
  sharePercent: number;
  tone: string;
}

export interface MeetingSpeakerHighlight {
  label: string;
  contributionFocus: string;
  sharePercent: number;
}

export interface MeetingRecordingAnalysis {
  analyzedAtIso: string;
  sourceType: "audio+transcript" | "transcript";
  effectivenessScore: number;
  clarityScore: number;
  actionabilityScore: number;
  sentiment: string;
  pacingLabel: string;
  wordCount: number;
  estimatedWpm: number;
  executiveVerdict: string;
  strengths: string[];
  improvements: string[];
  risksAndBlockers: string[];
  topicBreakdown: MeetingTopicSlice[];
  speakerHighlights: MeetingSpeakerHighlight[];
}

export interface NotulisKitData {
  generatedAtIso: string;
  emailSubject: string;
  emailBody: string;
  whatsappSummary: string;
  formalMemo: string;
  followUpTitle: string;
  followUpAgenda: string[];
}

export type DecisionNodeType = "topic" | "decision" | "action" | "risk" | "speaker";

export interface DecisionGraphNode {
  id: string;
  label: string;
  type: DecisionNodeType;
  detail: string;
  owner?: string;
  priority: "Tinggi" | "Sedang" | "Rendah";
}

export interface DecisionGraphLink {
  source: string;
  target: string;
  relation: string;
}

export interface ContradictionGapItem {
  severity: "Kritis" | "Sedang" | "Rendah";
  title: string;
  evidence: string;
  recommendation: string;
}

export interface MeetingDecisionGraph {
  generatedAtIso: string;
  alignmentScore: number;
  urgencyLevel: "Rendah" | "Sedang" | "Tinggi" | "Kritis";
  executiveInsight: string;
  nodes: DecisionGraphNode[];
  links: DecisionGraphLink[];
  contradictionsAndGaps: ContradictionGapItem[];
  strategicQuestions: string[];
}

export interface MeetingDecryptedContent {
  title: string;
  transcript: string;
  summary: string;
  keyPoints: string[];
  decisions: string[];
  actionItems: MeetingActionItem[];
  personalNotes: string;
  participants: string[];
  locationLabel?: string;
  documentNumber?: string;
  chairperson?: string;
  notulisName?: string;
  analysis?: MeetingRecordingAnalysis;
  notulisKit?: NotulisKitData;
  decisionGraph?: MeetingDecisionGraph;
  driveAudioFileId?: string;
  driveAudioFileName?: string;
  driveAudioMimeType?: string;
  driveAudioSizeBytes?: number;
  driveAudioSyncedAtIso?: string;
}

export interface MeetingNoteRecord {
  id: string;
  ownerId: string;
  encryptedPayload: string;
  encryptionIv: string;
  language: string;
  durationSeconds: number;
  calendarEventId?: string;
  meetingDate: string;
  isArchived: boolean;
  createdAtIso: string;
  updatedAtIso: string;
  // Decrypted client-side view (never written in plaintext to Firestore)
  content: MeetingDecryptedContent;
  decryptionError?: boolean;
}

export interface LocationReminderItem {
  id: string;
  ownerId: string;
  title: string;
  locationName: string;
  meetingId?: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  triggerOn: "arrive" | "leave";
  isActive: boolean;
  lastTriggeredAt?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface CalendarEventItem {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  startIso: string;
  endIso: string;
  htmlLink?: string;
  attendees: string[];
}

export interface LanguageOption {
  code: string;
  label: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: "auto", label: "Otomatis (Multi-Bahasa)" },
  { code: "id", label: "Bahasa Indonesia" },
  { code: "en", label: "English" },
  { code: "ja", label: "日本語 (Jepang)" },
  { code: "zh", label: "中文 (Mandarin)" },
  { code: "ko", label: "한국어 (Korea)" },
  { code: "ar", label: "العربية (Arab)" },
  { code: "es", label: "Español (Spanyol)" },
  { code: "fr", label: "Français (Prancis)" },
  { code: "de", label: "Deutsch (Jerman)" },
];

export interface UserVaultProfile {
  uid: string;
  email?: string;
  displayName?: string;
  e2eeSalt?: string;
  e2eeVerificationHash?: string;
  e2eeEnabled: boolean;
  autoDriveBackup: boolean;
  driveBackupFileId?: string;
  lastBackupAt?: string;
}

export interface ConfirmDialogRequest {
  title: string;
  description: string;
  confirmLabel: string;
  variant?: "primary" | "danger";
  onConfirm: () => Promise<void> | void;
}
