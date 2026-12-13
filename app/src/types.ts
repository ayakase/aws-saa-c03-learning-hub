export type LessonType = 'video' | 'quiz' | 'slide' | 'link' | 'reading';

export interface SubtitleTrack {
  lang: string;
  label: string;
  path: string;
}

export interface Lesson {
  id: string;
  title: string;
  filename: string;
  relativePath: string;
  type: LessonType;
  targetUrl?: string | null;
  duration?: number;
  subtitles?: SubtitleTrack[];
  size: number;
}

export interface Section {
  id: string;
  folderName: string;
  title: string;
  duration?: number;
  lessons: Lesson[];
}

export interface CourseData {
  title: string;
  totalSections: number;
  totalLessons: number;
  totalVideos: number;
  totalDuration?: number;
  mainSlide?: string | null;
  sections: Section[];
}

export interface QuizQuestionData {
  id: string;
  isMulti: boolean;
  questionHtml: string;
  answersHtml: string[];
  feedbacksHtml?: string[];
  correctIndices: number[];
  explanationHtml?: string;
}

export interface QuizPayload {
  lessonId: string;
  quizId?: number | null;
  title: string;
  description?: string;
  passPercent: number;
  questions: QuizQuestionData[];
}

export interface QuizMeta {
  id: string;
  title: string;
  source: string;
  difficulty?: string | null;
  scopeType?: string | null;
  scopeLabel?: string | null;
  questionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface QuizQuestionState {
  selectedIndices?: number[];
  answers?: string[];
  submitted: boolean;
  flagged?: boolean;
}

export interface QuizResult {
  questions: Record<string, QuizQuestionState>;
  correct: number;
  wrong: number;
  total: number;
  score: string;
  updatedAt: string;
}

export interface ProgressData {
  completed: Record<string, boolean>;
  positions: Record<string, number>;
  notes: Record<string, string>;
  quizResults?: Record<string, QuizResult>;
  lastWatched?: string | null;
  playbackRate?: number;
  autoAdvance?: boolean;
  subtitleLanguage?: string;
}

export interface SubtitleSearchResult {
  id: string;
  sectionIndex: number;
  sectionTitle: string;
  lessonTitle: string;
  lessonPath: string;
  lang: 'vi' | 'en' | string;
  startTime: number;
  exactStartTime: number;
  endTime: number;
  timestampStr: string;
  snippet: string;
  score: number;
}
