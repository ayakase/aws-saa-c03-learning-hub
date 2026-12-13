import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Play,
  CheckCircle2,
  Circle,
  BookOpen,
  FileText,
  ExternalLink,
  Search,
  ChevronDown,
  ChevronRight,
  Clock,
  Sparkles,
  Keyboard,
  FileCode,
  ShieldCheck,
  X,
  Sliders,
  MessageSquare,
  Languages,
  Command,
  Cloud,
  CheckSquare,
  Square,
  Menu
} from 'lucide-react';
import { useContainer, findGestureCoordinator } from '@videojs/react';
import { VideoPlayer, VideoSkin, Video } from '@videojs/react/video';
import { CourseData, ProgressData, Lesson, Section, SubtitleSearchResult, QuizResult, QuizMeta, QuizPayload } from './types';

const PROGRESS_API_URL = import.meta.env.VITE_PROGRESS_API_URL || '/api/progress';
const PROGRESS_AUTH_CODE = import.meta.env.VITE_PROGRESS_AUTH_CODE || '';
const QUIZZES_API_URL = PROGRESS_API_URL.startsWith('http')
  ? `${PROGRESS_API_URL.replace(/\/api\/progress\/?$/, '')}/api/quizzes`
  : '/api/quizzes';

function getProgressHeaders(includeJson = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (PROGRESS_AUTH_CODE) headers['Authorization'] = `Bearer ${PROGRESS_AUTH_CODE}`;
  return headers;
}

function getProgressBeaconUrl(): string {
  if (!PROGRESS_AUTH_CODE) return PROGRESS_API_URL;
  const url = new URL(PROGRESS_API_URL, window.location.origin);
  url.searchParams.set('auth', PROGRESS_AUTH_CODE);
  return url.toString();
}
import QuizView from './QuizView';
import ScriptPanel from './ScriptPanel';
import AiQuizModal from './AiQuizModal';

function FullSurfaceFullscreenGesture() {
  const container = useContainer();

  useEffect(() => {
    if (!container) return;

    const disableDoubleTapSeek = () => {
      const coordinator = findGestureCoordinator(container);
      if (!coordinator) return false;

      let updated = false;
      for (const binding of coordinator.bindings) {
        if (binding.type === 'doubletap' && binding.action === 'seekStep') {
          binding.disabled = true;
          updated = true;
        }
      }
      return updated;
    };

    if (disableDoubleTapSeek()) return;

    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) disableDoubleTapSeek();
    });
    const timer = window.setTimeout(() => {
      if (!cancelled) disableDoubleTapSeek();
    }, 50);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [container]);

  return null;
}

function formatDuration(sec: number = 0, style: 'short' | 'long' = 'short', allowZero: boolean = false): string {
  if (isNaN(sec) || sec < 0 || (!allowZero && sec === 0)) return style === 'short' ? '--:--' : '0m';
  const totalSec = Math.round(sec);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  if (style === 'short') {
    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }
  return `${minutes}m`;
}

export default function App() {
  const [course, setCourse] = useState<CourseData | null>(null);
  const [progress, setProgress] = useState<ProgressData>({
    completed: {},
    positions: {},
    notes: {},
    lastWatched: null,
    playbackRate: 1.0,
    autoAdvance: true,
    subtitleLanguage: 'vi'
  });
  const [currentLesson, setCurrentLesson] = useState<Lesson | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'uncompleted' | 'completed'>('all');
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const [scriptOpen, setScriptOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('aws_saa_script_open') === 'true';
    } catch {
      return false;
    }
  });

  const updateScriptOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setScriptOpen(prev => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      try {
        localStorage.setItem('aws_saa_script_open', String(resolved));
      } catch {
        // Ignore storage errors
      }
      return resolved;
    });
  }, []);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showAiQuizModal, setShowAiQuizModal] = useState(false);
  const [aiQuizzes, setAiQuizzes] = useState<QuizMeta[]>([]);
  const [aiQuizzesExpanded, setAiQuizzesExpanded] = useState(true);
  const [activeAiQuiz, setActiveAiQuiz] = useState<QuizMeta | null>(null);
  const [preloadedAiQuiz, setPreloadedAiQuiz] = useState<QuizPayload | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [customSubUrl, setCustomSubUrl] = useState<string | null>(null);
  const [searchMode, setSearchMode] = useState<'lessons' | 'subtitles'>('lessons');
  const [subtitleResults, setSubtitleResults] = useState<SubtitleSearchResult[]>([]);
  const [isSearchingSubtitles, setIsSearchingSubtitles] = useState(false);
  const [subLangFilter, setSubLangFilter] = useState<'all' | 'vi' | 'en'>('all');
  const [controlsOpacity, setControlsOpacity] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('aws_saa_controls_opacity');
      if (saved !== null) {
        const parsed = Number(saved);
        if (!Number.isNaN(parsed)) return Math.min(100, Math.max(0, parsed));
      }
    } catch {
      // Ignore storage errors
    }
    return 20;
  });

  const updateControlsOpacity = useCallback((value: number) => {
    const clamped = Math.min(100, Math.max(0, value));
    setControlsOpacity(clamped);
    try {
      localStorage.setItem('aws_saa_controls_opacity', String(clamped));
    } catch {
      // Ignore storage errors
    }
  }, []);

  const videoRef = useRef<HTMLVideoElement>(null);
  const skinWrapperRef = useRef<HTMLDivElement>(null);
  const pendingSeekRef = useRef<{ lessonId: string; time: number } | null>(null);
  const restoredLessonRef = useRef<string | null>(null);
  const isApplyingSubRef = useRef<boolean>(false);
  const lastThrottledTimeRef = useRef<number>(0);
  const notesTextareaRef = useRef<HTMLTextAreaElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedPosRef = useRef<number>(0);
  const progressRef = useRef<ProgressData>(progress);
  progressRef.current = progress;

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3000);
  };

  const saveProgressToBackend = useCallback(async (newProgress: ProgressData) => {
    try {
      setSaveStatus('saving');
      const res = await fetch(PROGRESS_API_URL, {
        method: 'POST',
        headers: getProgressHeaders(true),
        body: JSON.stringify(newProgress)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSaveStatus('saved');
    } catch (e) {
      console.error('Failed to save progress:', e);
    }
  }, []);

  const savePosition = useCallback((lessonId: string, time: number, syncBackend: boolean = false, duration?: number) => {
    if (!lessonId || isNaN(time)) return;
    lastSavedPosRef.current = time;

    const validDur = duration && !isNaN(duration) && duration > 0 ? duration : 0;
    const reachedEndWindow = validDur > 0 && time >= validDur * 0.9;

    setProgress(prev => {
      const shouldMarkDone = reachedEndWindow && !prev.completed[lessonId];
      const updated: ProgressData = {
        ...prev,
        positions: { ...prev.positions, [lessonId]: time },
        completed: shouldMarkDone
          ? { ...prev.completed, [lessonId]: true }
          : prev.completed
      };
      if (shouldMarkDone) {
        showToast('Đã đánh dấu hoàn thành bài học');
      }
      if (syncBackend || shouldMarkDone) {
        saveProgressToBackend(updated);
      }
      return updated;
    });
  }, [saveProgressToBackend]);

  // Initial Data Fetch
  useEffect(() => {
    async function loadData() {
      try {
        const [cRes, pRes] = await Promise.all([
          fetch('/api/course').then(r => r.json()),
          fetch(PROGRESS_API_URL, { headers: getProgressHeaders() }).then(r => {
            if (!r.ok) throw new Error(`Progress HTTP ${r.status}`);
            return r.json();
          })
        ]);
        setCourse(cRes);
        if (!pRes.subtitleLanguage) {
          pRes.subtitleLanguage = 'vi';
        }
        setProgress(pRes);

        const all: Lesson[] = [];
        cRes.sections.forEach((s: Section) => s.lessons.forEach((l: Lesson) => all.push(l)));

        let initial: Lesson | null = null;
        if (pRes.lastWatched) {
          initial = all.find(l => l.id === pRes.lastWatched) || null;
        }
        if (!initial && all.length > 0) {
          initial = all[0];
        }

        if (initial) {
          setCurrentLesson(initial);
          const secId = initial.id.split('/')[0];
          setExpandedSections({ [secId]: true });
        }

        // Load saved AI quizzes from D1
        try {
          const qUrl = new URL(QUIZZES_API_URL, window.location.origin);
          qUrl.searchParams.set('source', 'ai');
          const qRes = await fetch(qUrl.toString(), { headers: getProgressHeaders() });
          if (qRes.ok) {
            const qData = await qRes.json();
            if (Array.isArray(qData.quizzes)) {
              setAiQuizzes(qData.quizzes);
            }
          }
        } catch {
          // Ignore AI quiz list load failure
        }
      } catch (err) {
        console.error('Failed to load course data:', err);
      }
    }
    loadData();
  }, []);

  const allLessons = useMemo(() => {
    if (!course) return [];
    const list: Lesson[] = [];
    course.sections.forEach(s => s.lessons.forEach(l => list.push(l)));
    return list;
  }, [course]);

  // Overall Duration & Completion Stats
  const stats = useMemo(() => {
    const totalCount = allLessons.length;
    let completedCount = 0;
    let totalDurationSec = 0;
    let watchedDurationSec = 0;

    allLessons.forEach(l => {
      const dur = l.duration || 0;
      totalDurationSec += dur;

      if (progress.completed[l.id]) {
        completedCount++;
        watchedDurationSec += dur;
      } else if (progress.positions[l.id]) {
        watchedDurationSec += Math.min(progress.positions[l.id], dur);
      }
    });

    const percentCount = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
    const percentTime = totalDurationSec > 0 ? Math.round((watchedDurationSec / totalDurationSec) * 100) : 0;

    return {
      totalCount,
      completedCount,
      percentCount,
      totalDurationSec,
      watchedDurationSec,
      percentTime,
      totalDurationFormatted: formatDuration(totalDurationSec, 'long'),
      watchedDurationFormatted: formatDuration(watchedDurationSec, 'long')
    };
  }, [allLessons, progress.completed, progress.positions]);

  const currentSection = useMemo(() => {
    if (!course || !currentLesson) return null;
    return course.sections.find(s => currentLesson.id.startsWith(s.id)) || null;
  }, [course, currentLesson]);

  const markComplete = useCallback((lessonId: string) => {
    if (!lessonId) return;
    setProgress(prev => {
      if (prev.completed[lessonId]) return prev;
      const updated = {
        ...prev,
        completed: { ...prev.completed, [lessonId]: true }
      };
      showToast('Đã đánh dấu hoàn thành bài học');
      saveProgressToBackend(updated);
      return updated;
    });
  }, [saveProgressToBackend]);

  const toggleComplete = (lessonId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setProgress(prev => {
      const updated = { ...prev };
      const newCompleted = { ...prev.completed };
      if (newCompleted[lessonId]) {
        delete newCompleted[lessonId];
      } else {
        newCompleted[lessonId] = true;
        showToast('Đã đánh dấu hoàn thành bài học');
      }
      updated.completed = newCompleted;
      saveProgressToBackend(updated);
      return updated;
    });
  };

  const handleSelectLesson = (lesson: Lesson) => {
    if (videoRef.current && currentLesson && currentLesson.type === 'video') {
      const video = videoRef.current;
      savePosition(currentLesson.id, video.currentTime, true, video.duration || currentLesson.duration);
    }
    restoredLessonRef.current = null;
    setCustomSubUrl(null);
    setActiveAiQuiz(null);
    setPreloadedAiQuiz(null);
    setCurrentLesson(lesson);
    const secId = lesson.id.split('/')[0];
    setExpandedSections(prev => ({ ...prev, [secId]: true }));
    setMobileMenuOpen(false); // Close mobile drawer on selection

    setProgress(prev => {
      const updated = { ...prev, lastWatched: lesson.id };
      saveProgressToBackend(updated);
      return updated;
    });
  };

  const navigateLesson = (delta: number) => {
    if (!currentLesson || allLessons.length === 0) return;
    const idx = allLessons.findIndex(l => l.id === currentLesson.id);
    if (idx === -1) return;
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < allLessons.length) {
      handleSelectLesson(allLessons[nextIdx]);
    } else if (nextIdx >= allLessons.length) {
      showToast('Đã đến bài học cuối cùng');
    }
  };

  const applySubtitleLanguage = useCallback((lang: string) => {
    const video = videoRef.current;
    if (!video || !video.textTracks) return;

    isApplyingSubRef.current = true;
    try {
      for (let i = 0; i < video.textTracks.length; i++) {
        const track = video.textTracks[i];
        if (track.kind !== 'subtitles' && track.kind !== 'captions') continue;
        if (lang === 'off') {
          track.mode = 'disabled';
        } else if (track.language === lang) {
          track.mode = 'showing';
        } else {
          track.mode = 'disabled';
        }
      }
    } finally {
      setTimeout(() => {
        isApplyingSubRef.current = false;
      }, 0);
    }
  }, []);

  const setSubtitleLanguage = (lang: string) => {
    applySubtitleLanguage(lang);
    setProgress(prev => {
      const updated = { ...prev, subtitleLanguage: lang };
      saveProgressToBackend(updated);
      return updated;
    });
    if (lang === 'vi') showToast('Phụ đề: Tiếng Việt');
    else if (lang === 'en') showToast('Phụ đề: English');
    else showToast('Đã tắt phụ đề');
  };

  // Sync native textTracks changes (from VideoSkin captions menu) back to React state
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !video.textTracks || !currentLesson || currentLesson.type !== 'video') return;

    const handleTrackChange = () => {
      if (isApplyingSubRef.current || restoredLessonRef.current !== currentLesson.id) return;
      let activeLang = 'off';
      for (let i = 0; i < video.textTracks.length; i++) {
        const track = video.textTracks[i];
        if ((track.kind === 'subtitles' || track.kind === 'captions') && track.mode === 'showing') {
          activeLang = track.language || 'custom';
          break;
        }
      }
      if (activeLang !== 'custom' && activeLang !== progressRef.current.subtitleLanguage) {
        setProgress(prev => {
          const updated = { ...prev, subtitleLanguage: activeLang };
          saveProgressToBackend(updated);
          return updated;
        });
      }
    };

    video.textTracks.addEventListener('change', handleTrackChange);
    return () => {
      video.textTracks.removeEventListener('change', handleTrackChange);
    };
  }, [currentLesson?.id, saveProgressToBackend]);

  // Video lifecycle handlers
  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video || !currentLesson || currentLesson.type !== 'video') return;

    video.playbackRate = progressRef.current.playbackRate || 1.0;

    if (pendingSeekRef.current && pendingSeekRef.current.lessonId === currentLesson.id) {
      video.currentTime = pendingSeekRef.current.time;
      pendingSeekRef.current = null;
      restoredLessonRef.current = currentLesson.id;
    } else if (restoredLessonRef.current !== currentLesson.id) {
      const savedPos = progressRef.current.positions[currentLesson.id] || 0;
      const dur = video.duration || currentLesson.duration || 0;
      if (savedPos > 0 && (dur <= 0 || savedPos < dur - 3)) {
        video.currentTime = savedPos;
      }
      restoredLessonRef.current = currentLesson.id;
    }

    applySubtitleLanguage(progressRef.current.subtitleLanguage || 'vi');
    video.play().catch(() => {});
  };

  const handlePlayerRateChange = () => {
    const video = videoRef.current;
    if (!video) return;
    const rate = video.playbackRate;
    if (rate && rate !== progressRef.current.playbackRate) {
      setProgress(prev => {
        const updated = { ...prev, playbackRate: rate };
        saveProgressToBackend(updated);
        return updated;
      });
    }
  };

  const handleSeeked = () => {
    const video = videoRef.current;
    if (video && currentLesson) {
      savePosition(currentLesson.id, video.currentTime, true, video.duration || currentLesson.duration);
    }
  };

  const handlePause = () => {
    const video = videoRef.current;
    if (video && currentLesson) {
      savePosition(currentLesson.id, video.currentTime, true, video.duration || currentLesson.duration);
    }
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video || !currentLesson) return;
    const dur = video.duration || currentLesson.duration || 0;
    const justReachedEndWindow =
      dur > 0 && video.currentTime >= dur * 0.9 && !progressRef.current.completed[currentLesson.id];

    const now = Date.now();
    if (justReachedEndWindow || now - lastThrottledTimeRef.current > 3000) {
      lastThrottledTimeRef.current = now;
      if (!video.paused || justReachedEndWindow) {
        savePosition(currentLesson.id, video.currentTime, justReachedEndWindow, dur);
      }
    }
  };

  const handleEnded = () => {
    if (!currentLesson) return;
    const dur = videoRef.current?.duration || currentLesson.duration || 0;
    if (dur > 0) {
      savePosition(currentLesson.id, dur, true, dur);
    } else {
      markComplete(currentLesson.id);
    }
    if (progressRef.current.autoAdvance) {
      setTimeout(() => navigateLesson(1), 1200);
    }
  };

  useEffect(() => {
    const handleBeforeUnload = () => {
      const video = videoRef.current;
      if (video && currentLesson && currentLesson.type === 'video') {
        const time = video.currentTime;
        const dur = video.duration || currentLesson.duration || 0;
        const currentPrg = progressRef.current;
        const reachedEndWindow = dur > 0 && time >= dur * 0.9;
        const payload = JSON.stringify({
          ...currentPrg,
          positions: { ...currentPrg.positions, [currentLesson.id]: time },
          completed: reachedEndWindow
            ? { ...currentPrg.completed, [currentLesson.id]: true }
            : currentPrg.completed
        });
        const blob = new Blob([payload], { type: 'application/json' });
        navigator.sendBeacon(getProgressBeaconUrl(), blob);
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handleBeforeUnload);
    };
  }, [currentLesson]);

  const toggleAutoAdvance = () => {
    setProgress(prev => {
      const updated = { ...prev, autoAdvance: !prev.autoAdvance };
      saveProgressToBackend(updated);
      return updated;
    });
  };

  const handleNoteChange = (text: string) => {
    if (!currentLesson) return;
    setSaveStatus('saving');
    setProgress(prev => ({
      ...prev,
      notes: { ...prev.notes, [currentLesson.id]: text }
    }));

    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      setProgress(prev => {
        saveProgressToBackend(prev);
        return prev;
      });
    }, 800);
  };

  const insertTimestamp = () => {
    const video = videoRef.current;
    const timeSec = video ? Math.floor(video.currentTime) : 0;
    const mins = String(Math.floor(timeSec / 60)).padStart(2, '0');
    const secs = String(timeSec % 60).padStart(2, '0');
    const tag = `[${mins}:${secs}] `;

    const ta = notesTextareaRef.current;
    if (!ta || !currentLesson) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const currentText = progress.notes[currentLesson.id] || '';
    const newText = currentText.substring(0, start) + tag + currentText.substring(end);

    handleNoteChange(newText);
    setTimeout(() => {
      ta.focus();
      ta.setSelectionRange(start + tag.length, start + tag.length);
    }, 50);
  };

  const handleNoteClick = () => {
    const ta = notesTextareaRef.current;
    const video = videoRef.current;
    if (!ta || !video || !currentLesson) return;
    const pos = ta.selectionStart;
    const text = progress.notes[currentLesson.id] || '';
    const slice = text.slice(Math.max(0, pos - 10), Math.min(text.length, pos + 10));
    const match = slice.match(/\[(\d{1,2}):(\d{2})\]/);
    if (match) {
      const seekSec = parseInt(match[1]) * 60 + parseInt(match[2]);
      video.currentTime = seekSec;
      showToast(`Đã tua đến ${match[1]}:${match[2]}`);
    }
  };

  const handleDropSrt = (e: React.DragEvent) => {
    e.preventDefault();
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      const file = files[0];
      if (file.name.endsWith('.srt') || file.name.endsWith('.vtt')) {
        const reader = new FileReader();
        reader.onload = () => {
          let text = reader.result as string;
          if (file.name.endsWith('.srt')) {
            text = 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
          }
          const blob = new Blob([text], { type: 'text/vtt' });
          const url = URL.createObjectURL(blob);
          setCustomSubUrl(url);
          showToast(`Đã nạp file phụ đề: ${file.name}`);
        };
        reader.readAsText(file);
      }
    }
  };

  // Subtitle Search Debounced Effect (Elasticsearch)
  useEffect(() => {
    if (searchMode !== 'subtitles') return;
    const q = searchQuery.trim();
    if (!q) {
      setSubtitleResults([]);
      setIsSearchingSubtitles(false);
      return;
    }

    setIsSearchingSubtitles(true);
    const timer = setTimeout(async () => {
      try {
        let url = `/api/search?q=${encodeURIComponent(q)}`;
        if (subLangFilter !== 'all') {
          url += `&lang=${subLangFilter}`;
        }
        const res = await fetch(url);
        const data = await res.json();
        setSubtitleResults(data.results || []);
      } catch (err) {
        console.error('Subtitle search error:', err);
      } finally {
        setIsSearchingSubtitles(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [searchQuery, searchMode, subLangFilter]);

  const handleSelectSubtitleHit = (hit: SubtitleSearchResult) => {
    const target = allLessons.find(
      l => l.relativePath === hit.lessonPath || l.relativePath.endsWith(hit.lessonPath) || hit.lessonPath.endsWith(l.relativePath)
    );
    if (target) {
      const seekSec = hit.exactStartTime !== undefined ? hit.exactStartTime : hit.startTime;
      if (currentLesson?.id === target.id && videoRef.current) {
        videoRef.current.currentTime = seekSec;
        videoRef.current.play().catch(() => {});
      } else {
        pendingSeekRef.current = { lessonId: target.id, time: seekSec };
        handleSelectLesson(target);
      }
      setMobileMenuOpen(false);
      showToast(`Đã chuyển đến ${hit.lessonTitle} @ ${hit.timestampStr}`);
    } else {
      showToast(`Không tìm thấy video cho bài học này`);
    }
  };

  const handleSaveQuizResult = useCallback((lessonId: string, result: QuizResult | null) => {
    setProgress(prev => {
      const nextQuizResults = { ...(prev.quizResults || {}) };
      if (result === null) {
        delete nextQuizResults[lessonId];
      } else {
        nextQuizResults[lessonId] = result;
      }
      const updated: ProgressData = { ...prev, quizResults: nextQuizResults };
      saveProgressToBackend(updated);
      return updated;
    });
  }, [saveProgressToBackend]);

  // Keyboard Shortcuts (capture phase so app keys like Space/C/S/N/P work consistently)
  useEffect(() => {
    const isTextInputTarget = (el: HTMLElement | null): boolean => {
      if (!el) return false;
      if (el.isContentEditable) return true;
      const tag = el.tagName;
      if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (tag === 'INPUT') {
        const type = (el as HTMLInputElement).type;
        return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(type);
      }
      return false;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyA' || e.key.toLowerCase() === 'a')) {
        if (currentLesson?.type === 'video' && (currentLesson.subtitles?.length || 0) > 0) {
          e.preventDefault();
          e.stopPropagation();
          updateScriptOpen(prev => !prev);
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      if (isTextInputTarget(target)) return;

      const video = videoRef.current;
      const inPlayer = !!target?.closest('.aws-vjs-skin');

      if (e.code === 'Space' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (video) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            if (video.paused) video.play().catch(() => {});
            else video.pause();
          }
        }
        return;
      }

      if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        e.stopPropagation();
        if (currentLesson) toggleComplete(currentLesson.id);
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        e.stopPropagation();
        navigateLesson(1);
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        e.stopPropagation();
        navigateLesson(-1);
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        e.stopPropagation();
        const cur = progress.subtitleLanguage || 'vi';
        const next = cur === 'vi' ? 'en' : (cur === 'en' ? 'off' : 'vi');
        setSubtitleLanguage(next);
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        e.stopPropagation();
        if (currentLesson?.type === 'video' && (currentLesson.subtitles?.length || 0) > 0) {
          updateScriptOpen(prev => !prev);
        }
      } else if (e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key === 'k')) {
        e.preventDefault();
        e.stopPropagation();
        searchInputRef.current?.focus();
      } else if (!inPlayer) {
        if (e.key === 'k') {
          e.preventDefault();
          if (video) {
            if (video.paused) video.play().catch(() => {});
            else video.pause();
          }
        } else if (e.code === 'ArrowRight') {
          e.preventDefault();
          if (video) video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 5);
        } else if (e.code === 'ArrowLeft') {
          e.preventDefault();
          if (video) video.currentTime = Math.max(0, video.currentTime - 5);
        } else if (e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          const fsTarget = skinWrapperRef.current?.querySelector('.aws-vjs-skin') || video;
          if (fsTarget) {
            if (!document.fullscreenElement) fsTarget.requestFullscreen().catch(() => {});
            else document.exitFullscreen().catch(() => {});
          }
        }
      }
    };

    // Prevent focused buttons from firing click on Space keyup
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (isTextInputTarget(target)) return;
      if (videoRef.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
    };
  }, [currentLesson, progress.subtitleLanguage]);

  if (!course) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#090D16] text-slate-300">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-amber-500 border-t-transparent" />
          <p className="text-xs font-medium tracking-wide text-slate-400">Đang tải AWS Learning Hub...</p>
        </div>
      </div>
    );
  }

  const isCurrentDone = currentLesson ? !!progress.completed[currentLesson.id] : false;

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-[#090D16] text-slate-100 antialiased selection:bg-amber-500/20 selection:text-amber-300">
      {/* HEADER */}
      <header className="z-30 flex h-14 flex-shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#0D1322]/90 px-3 sm:px-5 backdrop-blur-md">
        {/* Brand & Mobile Toggle */}
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.03] text-slate-300 hover:text-white"
            title="Mở danh sách bài học"
          >
            <Menu className="h-4 w-4" />
          </button>

          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-amber-500 to-orange-600 text-slate-950 shadow-md shadow-amber-500/10 flex-shrink-0">
            <Cloud className="h-4 w-4 stroke-[2.5]" />
          </div>
          <div className="flex flex-col overflow-hidden">
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-xs tracking-tight text-white whitespace-nowrap">AWS SAA-C03</span>
              <span className="hidden sm:inline rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                Stephane Maarek
              </span>
            </div>
            <span className="text-[10px] sm:text-[11px] text-slate-400 font-medium truncate">
              {stats.completedCount}/{stats.totalCount} bài ({stats.percentTime}%)
            </span>
          </div>
        </div>

        {/* Global Progress Metrics (Desktop & Tablet) */}
        <div className="hidden lg:flex items-center gap-4 max-w-md flex-1 mx-8">
          <div className="flex-1 flex flex-col gap-1">
            <div className="flex justify-between text-[11px] font-medium">
              <span className="text-slate-400">
                Đã học <span className="font-mono text-slate-200 font-semibold">{stats.watchedDurationFormatted}</span> / {stats.totalDurationFormatted}
              </span>
              <span className="font-mono text-amber-400 font-semibold">{stats.percentTime}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-400 transition-all duration-300 ease-out"
                style={{ width: `${stats.percentTime}%` }}
              />
            </div>
          </div>
          <div className="flex flex-col items-end border-l border-white/[0.08] pl-3">
            <span className="font-mono text-xs font-semibold text-slate-200">
              {stats.completedCount}/{stats.totalCount}
            </span>
            <span className="text-[10px] text-slate-400">bài hoàn thành</span>
          </div>
        </div>

        {/* Header Actions */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {course.mainSlide && (
            <a
              href={`/media?path=${encodeURIComponent(course.mainSlide)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 sm:px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-white/[0.15] hover:bg-white/[0.08] hover:text-white"
            >
              <FileText className="h-3.5 w-3.5 text-amber-400" />
              <span className="hidden md:inline">Slides v49</span>
            </a>
          )}
          <button
            onClick={() => setShowAiQuizModal(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/15 px-2 sm:px-2.5 py-1.5 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/25"
            title="Tạo Quiz mới bằng AI & lưu lên Cloudflare D1"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Tạo Quiz AI</span>
          </button>
          <button
            onClick={() => setShowShortcutsModal(true)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.03] text-slate-400 transition-colors hover:border-white/[0.15] hover:bg-white/[0.08] hover:text-white"
            title="Phím tắt nhanh"
          >
            <Keyboard className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* BODY */}
      <div className="flex flex-1 min-h-0 overflow-hidden relative">
        {/* MOBILE BACKDROP OVERLAY */}
        {mobileMenuOpen && (
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 z-30 bg-black/70 backdrop-blur-sm md:hidden"
          />
        )}

        {/* SIDEBAR (Desktop Drawer + Mobile Slide-over) */}
        <aside
          className={`
            fixed inset-y-0 left-0 z-40 w-80 sm:w-96 transform transition-transform duration-200 ease-in-out md:relative md:translate-x-0 md:flex md:w-96 flex-shrink-0 flex-col border-r border-white/[0.08] bg-[#0B101D]
            ${mobileMenuOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full md:translate-x-0'}
          `}
        >
          {/* Mobile Header Inside Sidebar */}
          <div className="md:hidden flex items-center justify-between p-3 border-b border-white/[0.08] bg-[#0E1526]">
            <span className="font-bold text-xs text-slate-200">Danh Sách 33 Chương</span>
            <button
              onClick={() => setMobileMenuOpen(false)}
              className="p-1 rounded text-slate-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Search & Filter Bar */}
          <div className="border-b border-white/[0.08] p-3 space-y-2 bg-[#0E1526]/50">
            {/* Search Scope Switcher */}
            <div className="grid grid-cols-2 gap-1 rounded-md bg-[#070A12] p-0.5 border border-white/[0.06]">
              <button
                onClick={() => setSearchMode('lessons')}
                className={`flex items-center justify-center gap-1.5 rounded py-1 text-[11px] font-medium transition-all ${
                  searchMode === 'lessons'
                    ? 'bg-amber-500 text-slate-950 font-bold shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <BookOpen className="h-3 w-3" />
                <span>Bài học ({allLessons.length})</span>
              </button>
              <button
                onClick={() => setSearchMode('subtitles')}
                className={`flex items-center justify-center gap-1.5 rounded py-1 text-[11px] font-medium transition-all ${
                  searchMode === 'subtitles'
                    ? 'bg-sky-500 text-slate-950 font-bold shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                <span>Lời thoại (ES)</span>
              </button>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={
                  searchMode === 'subtitles'
                    ? 'Tìm từ khóa trong lời thoại (Glacier, SQS)...'
                    : 'Tìm bài học...'
                }
                className="w-full rounded-md border border-white/[0.08] bg-[#070A12] py-1.5 pl-8 pr-8 text-xs text-slate-200 placeholder-slate-500 outline-none transition-all focus:border-amber-500/80 focus:ring-1 focus:ring-amber-500/50"
              />
              {searchQuery ? (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>

            {/* Filter Pills based on Search Mode */}
            {searchMode === 'lessons' ? (
              <div className="grid grid-cols-3 gap-1 rounded-md bg-[#070A12] p-0.5 border border-white/[0.06]">
                {(['all', 'uncompleted', 'completed'] as const).map(f => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    className={`rounded py-1 text-[11px] font-medium transition-all ${
                      filter === f
                        ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {f === 'all' && 'Tất cả'}
                    {f === 'uncompleted' && 'Chưa học'}
                    {f === 'completed' && 'Đã học'}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-1 text-[11px]">
                <span className="text-slate-500 text-[10px]">Ngôn ngữ:</span>
                <div className="flex items-center gap-1 rounded bg-[#070A12] p-0.5 border border-white/[0.06]">
                  {(['all', 'vi', 'en'] as const).map(l => (
                    <button
                      key={l}
                      onClick={() => setSubLangFilter(l)}
                      className={`rounded px-2 py-0.5 font-mono text-[10px] font-medium transition-all ${
                        subLangFilter === l
                          ? 'bg-sky-500 text-slate-950 font-bold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {l === 'all' ? 'Tất cả' : l.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Section & Lesson Tree OR Subtitle Search Results */}
          <div className="flex-1 overflow-y-auto pb-10">
            {searchMode === 'subtitles' ? (
              <div className="p-3 space-y-2.5">
                {isSearchingSubtitles ? (
                  <div className="flex flex-col items-center justify-center py-8 text-slate-500 text-xs gap-2">
                    <div className="h-4 w-4 animate-spin rounded-full border-2 border-sky-500 border-t-transparent" />
                    <span>Đang tìm kiếm trong 6,600+ đoạn lời thoại...</span>
                  </div>
                ) : !searchQuery.trim() ? (
                  <div className="rounded-lg border border-white/[0.04] bg-[#0E1526]/40 p-4 text-center text-xs text-slate-400 space-y-2">
                    <Sparkles className="h-5 w-5 text-sky-400 mx-auto" />
                    <p className="font-medium text-slate-200">Tìm kiếm chính xác bằng Elasticsearch</p>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Nhập bất kỳ thuật ngữ AWS nào (VD: <span className="font-mono text-amber-400">Glacier</span>, <span className="font-mono text-amber-400">Dead Letter Queue</span>, <span className="font-mono text-amber-400">Aurora Global</span>...) để nhảy ngay đến giây thầy giảng giải từ đó.
                    </p>
                  </div>
                ) : subtitleResults.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    Không tìm thấy đoạn phụ đề nào chứa "{searchQuery}".
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between text-[11px] text-slate-400 px-1">
                      <span>Tìm thấy <strong className="text-sky-400">{subtitleResults.length}</strong> kết quả</span>
                      <span className="text-[10px] text-slate-500">Click để tua video</span>
                    </div>
                    {subtitleResults.map(hit => (
                      <div
                        key={hit.id}
                        onClick={() => handleSelectSubtitleHit(hit)}
                        className="cursor-pointer rounded-lg border border-white/[0.06] bg-[#0E1526]/70 p-2.5 transition-all hover:border-sky-500/50 hover:bg-[#131C33] group"
                      >
                        <div className="flex items-center justify-between gap-1 mb-1.5">
                          <span className="truncate text-xs font-semibold text-slate-200 group-hover:text-sky-300" title={hit.lessonTitle}>
                            {hit.lessonTitle}
                          </span>
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <span className={`rounded px-1.5 py-0.2 font-mono text-[9px] font-bold ${
                              hit.lang === 'vi' ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' : 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                            }`}>
                              {hit.lang.toUpperCase()}
                            </span>
                            <span className="flex items-center gap-0.5 rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-400 border border-amber-500/20">
                              <Clock className="h-2.5 w-2.5" />
                              {hit.timestampStr}
                            </span>
                          </div>
                        </div>
                        <p
                          className="text-[11px] leading-relaxed text-slate-300 line-clamp-3 bg-black/20 p-1.5 rounded border border-white/[0.03]"
                          dangerouslySetInnerHTML={{ __html: hit.snippet }}
                        />
                        <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-500">
                          <span className="truncate max-w-[180px]">{hit.sectionTitle}</span>
                          <span className="text-sky-400/90 font-medium group-hover:translate-x-0.5 transition-transform">Phát @ {hit.timestampStr} →</span>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            ) : (
              <div className="divide-y divide-white/[0.04]">
                {/* Quick Hint to switch to subtitle search if user typed something */}
                {searchQuery.trim().length >= 2 && (
                  <div className="p-2.5 bg-sky-950/20 border-b border-sky-500/20 flex items-center justify-between text-[11px]">
                    <span className="text-slate-300 truncate">
                      Tìm "<strong className="text-sky-400">{searchQuery}</strong>" trong phụ đề?
                    </span>
                    <button
                      onClick={() => setSearchMode('subtitles')}
                      className="ml-2 flex-shrink-0 rounded bg-sky-500 px-2 py-0.5 font-semibold text-slate-950 hover:bg-sky-400 transition-colors"
                    >
                      Tìm bằng ES →
                    </button>
                  </div>
                )}
            {aiQuizzes.length > 0 && (
              <div className="border-b border-white/[0.06] bg-amber-500/[0.03]">
                <div
                  onClick={() => setAiQuizzesExpanded(prev => !prev)}
                  className="flex cursor-pointer items-center justify-between px-3.5 py-2.5 transition-colors hover:bg-white/[0.03]"
                >
                  <div className="flex items-center gap-2">
                    {aiQuizzesExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 text-amber-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-amber-400" />
                    )}
                    <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                    <span className="text-xs font-semibold text-amber-300">
                      AI Quizzes ({aiQuizzes.length})
                    </span>
                  </div>
                </div>
                {aiQuizzesExpanded && (
                  <div className="pb-1.5">
                    {aiQuizzes.map(aq => {
                      const isActive = activeAiQuiz?.id === aq.id;
                      const res = progress.quizResults?.[aq.id];
                      return (
                        <div
                          key={aq.id}
                          onClick={() => {
                            setActiveAiQuiz(aq);
                            setPreloadedAiQuiz(null);
                            setMobileMenuOpen(false);
                          }}
                          className={`group flex cursor-pointer items-center justify-between gap-2 px-4 py-2 text-xs transition-colors ${
                            isActive
                              ? 'bg-amber-500/15 text-amber-200 border-l-2 border-amber-400'
                              : 'text-slate-300 hover:bg-white/[0.04]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{aq.title}</div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-500">
                              <span>{aq.questionCount} câu</span>
                              {aq.difficulty && <span>• {aq.difficulty}</span>}
                              {res && (
                                <span className="text-emerald-400 font-semibold">• {res.score}%</span>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={async e => {
                              e.stopPropagation();
                              try {
                                const delUrl = new URL(QUIZZES_API_URL, window.location.origin);
                                delUrl.searchParams.set('id', aq.id);
                                await fetch(delUrl.toString(), {
                                  method: 'DELETE',
                                  headers: getProgressHeaders()
                                });
                                setAiQuizzes(prev => prev.filter(item => item.id !== aq.id));
                                if (activeAiQuiz?.id === aq.id) setActiveAiQuiz(null);
                              } catch {
                                // Ignore delete error
                              }
                            }}
                            className="rounded p-1 text-slate-500 opacity-0 group-hover:opacity-100 hover:bg-red-500/15 hover:text-red-300 transition-opacity"
                            title="Xóa AI Quiz"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {course.sections.map((sec, sIdx) => {
              const q = searchQuery.toLowerCase().trim();
              let secCompleted = 0;
              const filteredLessons = sec.lessons.filter(l => {
                const isDone = !!progress.completed[l.id];
                if (isDone) secCompleted++;
                if (filter === 'completed' && !isDone) return false;
                if (filter === 'uncompleted' && isDone) return false;
                if (q) {
                  return (
                    l.title.toLowerCase().includes(q) || sec.title.toLowerCase().includes(q)
                  );
                }
                return true;
              });

              if (filteredLessons.length === 0 && q) return null;

              const isExpanded = !!expandedSections[sec.id];
              const isAllDone = sec.lessons.length > 0 && secCompleted === sec.lessons.length;
              const secDur = formatDuration(sec.duration || 0, 'long');

              return (
                <div key={sec.id} className="group">
                  {/* Section Title Header */}
                  <div
                    onClick={() =>
                      setExpandedSections(prev => ({ ...prev, [sec.id]: !prev[sec.id] }))
                    }
                    className="flex cursor-pointer items-center justify-between px-3.5 py-2.5 transition-colors hover:bg-white/[0.03]"
                  >
                    <div className="flex items-center gap-2 overflow-hidden flex-1">
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-slate-500" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 flex-shrink-0 text-slate-500" />
                      )}
                      <span className="font-mono text-xs font-semibold text-amber-500/90">
                        {String(sIdx + 1).padStart(2, '0')}
                      </span>
                      <span className="truncate text-xs font-medium text-slate-200" title={sec.title}>
                        {sec.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-shrink-0 ml-2">
                      <span className="font-mono text-[10px] text-slate-500">
                        {secDur}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          isAllDone
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/20'
                            : 'bg-white/[0.04] text-slate-400'
                        }`}
                      >
                        {secCompleted}/{sec.lessons.length}
                      </span>
                    </div>
                  </div>

                  {/* Section Lessons */}
                  {isExpanded && (
                    <div className="bg-[#070A12]/80 divide-y divide-white/[0.02]">
                      {filteredLessons.map(lesson => {
                        const isDone = !!progress.completed[lesson.id];
                        const isActive = currentLesson?.id === lesson.id;
                        const dur = lesson.duration || 0;
                        const rawPos = progress.positions[lesson.id] || 0;
                        const watchedSec = isDone ? dur : Math.min(Math.max(rawPos, 0), dur);
                        const progressRatio = dur > 0 ? (isDone ? 1 : Math.min(1, Math.max(0, watchedSec / dur))) : 0;
                        const progressPct = Math.round(progressRatio * 100);
                        const ringRadius = 6.5;
                        const ringCircumference = 2 * Math.PI * ringRadius;

                        let TypeIcon = Play;
                        if (lesson.type === 'quiz') TypeIcon = BookOpen;
                        else if (lesson.type === 'slide') TypeIcon = FileText;
                        else if (lesson.type === 'link') TypeIcon = ExternalLink;
                        else if (lesson.type === 'reading') TypeIcon = FileCode;

                        return (
                          <div
                            key={lesson.id}
                            onClick={() => handleSelectLesson(lesson)}
                            className={`flex cursor-pointer items-center justify-between gap-2.5 px-4 py-2 text-xs transition-colors ${
                              isActive
                                ? 'bg-amber-500/[0.08] text-amber-300 font-medium border-l-2 border-amber-500'
                                : 'text-slate-400 hover:bg-white/[0.03] hover:text-slate-200'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 overflow-hidden flex-1">
                              <button
                                onClick={e => toggleComplete(lesson.id, e)}
                                className={`flex-shrink-0 transition-colors ${
                                  isDone ? 'text-emerald-400' : 'text-slate-600 hover:text-slate-400'
                                }`}
                                title={isDone ? 'Đã hoàn thành' : 'Đánh dấu đã học'}
                              >
                                {isDone ? (
                                  <CheckSquare className="h-3.5 w-3.5" />
                                ) : (
                                  <Square className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <TypeIcon
                                className={`h-3.5 w-3.5 flex-shrink-0 ${
                                  isActive ? 'text-amber-400' : 'text-slate-500'
                                }`}
                              />
                              <span className="truncate" title={lesson.title}>
                                {lesson.title}
                              </span>
                            </div>

                            {dur > 0 && (
                              <div
                                className="flex items-center gap-1.5 flex-shrink-0"
                                title={`${progressPct}% (${formatDuration(watchedSec, 'short', true)} / ${formatDuration(dur, 'short')})`}
                              >
                                <span className="font-mono text-[10px] tabular-nums">
                                  <span
                                    className={
                                      isDone
                                        ? 'text-emerald-400'
                                        : watchedSec > 0
                                          ? 'text-amber-300'
                                          : 'text-slate-500'
                                    }
                                  >
                                    {formatDuration(watchedSec, 'short', true)}
                                  </span>
                                  <span className="text-slate-600">/</span>
                                  <span className="text-slate-500">{formatDuration(dur, 'short')}</span>
                                </span>
                                <svg
                                  viewBox="0 0 16 16"
                                  className="h-4 w-4 -rotate-90 flex-shrink-0"
                                  role="progressbar"
                                  aria-valuenow={progressPct}
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  aria-label={`Tiến độ bài học ${progressPct}%`}
                                >
                                  <circle
                                    cx="8"
                                    cy="8"
                                    r={ringRadius}
                                    fill="none"
                                    stroke="currentColor"
                                    className="text-white/15"
                                    strokeWidth="2"
                                  />
                                  {progressRatio > 0 && (
                                    <circle
                                      cx="8"
                                      cy="8"
                                      r={ringRadius}
                                      fill="none"
                                      stroke="currentColor"
                                      className={isDone ? 'text-emerald-400' : 'text-amber-400'}
                                      strokeWidth="2"
                                      strokeLinecap="round"
                                      strokeDasharray={ringCircumference}
                                      strokeDashoffset={ringCircumference * (1 - progressRatio)}
                                    />
                                  )}
                                </svg>
                              </div>
                            )}

                            {dur <= 0 && lesson.type === 'quiz' && (() => {
                              const qr = progress.quizResults?.[lesson.id];
                              if (!qr || qr.correct + qr.wrong === 0) return null;
                              const passed = Number(qr.score) >= 70;
                              return (
                                <span
                                  className={`flex-shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                                    passed
                                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/20'
                                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/20'
                                  }`}
                                  title={`Kết quả gần nhất: ${qr.correct}/${qr.total} câu đúng (${qr.score}%)`}
                                >
                                  {qr.correct}/{qr.total}
                                </span>
                              );
                            })()}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
              </div>
            )}
          </div>
        </aside>

        {/* MAIN STAGE */}
        <main className="flex flex-1 flex-col min-w-0 overflow-hidden bg-[#070A12]">
          {/* Lesson Header Ribbon */}
          <div className="flex h-12 flex-shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#0B101D] px-3 sm:px-5">
            <div className="flex items-center gap-2 overflow-hidden flex-1 mr-2">
              <span className="hidden sm:inline rounded bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-400 uppercase">
                {currentSection?.folderName.split(' - ')[0] || 'AWS'}
              </span>
              <span className="hidden sm:inline text-slate-500 text-xs">/</span>
              <span className="truncate text-xs font-semibold text-slate-200">
                {currentLesson?.title || 'Chọn bài học để bắt đầu'}
              </span>
              {currentLesson?.duration ? (
                <span className="hidden md:inline font-mono text-[11px] text-slate-500 ml-1">
                  ({formatDuration(currentLesson.duration, 'short')})
                </span>
              ) : null}
            </div>

            {/* Nav & Tools Controls */}
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <div
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0d1221] border border-white/10 text-xs text-slate-300"
                title="Độ mờ thanh điều khiển video (0% = trong suốt hoàn toàn)"
              >
                <Sliders className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={controlsOpacity}
                  onChange={(e) => updateControlsOpacity(Number(e.target.value))}
                  aria-label="Độ mờ thanh điều khiển video"
                  className="w-16 h-1 accent-amber-500 cursor-pointer"
                />
                <span className="w-7 text-right tabular-nums text-[11px] font-medium text-slate-400">
                  {controlsOpacity}%
                </span>
              </div>

              <button
                onClick={toggleAutoAdvance}
                className={`hidden md:inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
                  progress.autoAdvance
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                    : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:text-slate-200'
                }`}
                title="Tự động chuyển sang bài kế tiếp khi xem xong"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    progress.autoAdvance ? 'bg-amber-400' : 'bg-slate-600'
                  }`}
                />
                <span>Tự chuyển</span>
              </button>
            </div>
          </div>

          {/* Stage + Collapsible Notes Side Panel */}
          <div className="relative flex flex-1 min-h-0 overflow-hidden">
            {/* Video Player / Document Viewport */}
            <div
              className="relative flex-1 min-w-0 min-h-0 bg-black flex items-center justify-center overflow-hidden"
              onDragOver={e => e.preventDefault()}
              onDrop={handleDropSrt}
            >
              {activeAiQuiz ? (
                <QuizView
                  key={activeAiQuiz.id}
                  lessonId={activeAiQuiz.id}
                  lessonTitle={activeAiQuiz.title}
                  savedResult={progress.quizResults?.[activeAiQuiz.id]}
                  onSaveResult={handleSaveQuizResult}
                  quizzesApiUrl={QUIZZES_API_URL}
                  authCode={PROGRESS_AUTH_CODE}
                  preloadedQuiz={preloadedAiQuiz}
                />
              ) : currentLesson?.type === 'video' ? (
                <div
                  ref={skinWrapperRef}
                  onPointerDownCapture={() => {
                    if (scriptOpen) updateScriptOpen(false);
                  }}
                  className="absolute inset-0 flex items-center justify-center"
                >
                  <VideoPlayer key={currentLesson.id}>
                    <VideoSkin
                      className="aws-vjs-skin"
                      style={{ '--bar-alpha': controlsOpacity / 100 } as React.CSSProperties}
                    >
                      <FullSurfaceFullscreenGesture />
                      <Video
                        ref={videoRef}
                        src={`/media?path=${encodeURIComponent(currentLesson.relativePath)}`}
                        playsInline
                        crossOrigin="anonymous"
                        onLoadedMetadata={handleLoadedMetadata}
                        onRateChange={handlePlayerRateChange}
                        onSeeked={handleSeeked}
                        onPause={handlePause}
                        onTimeUpdate={handleTimeUpdate}
                        onEnded={handleEnded}
                      >
                        {currentLesson.subtitles?.map(sub => (
                          <track
                            key={sub.lang}
                            kind="subtitles"
                            src={`/api/subtitle?path=${encodeURIComponent(sub.path)}`}
                            srcLang={sub.lang}
                            label={sub.label}
                            default={progress.subtitleLanguage === sub.lang}
                          />
                        ))}

                        {customSubUrl && (
                          <track
                            kind="subtitles"
                            src={customSubUrl}
                            srcLang="custom"
                            label="Custom Sub"
                            default
                          />
                        )}
                      </Video>
                    </VideoSkin>
                  </VideoPlayer>
                </div>
              ) : currentLesson?.type === 'quiz' ? (
                <QuizView
                  key={currentLesson.id}
                  lessonId={currentLesson.id}
                  lessonTitle={currentLesson.title}
                  savedResult={progress.quizResults?.[currentLesson.id]}
                  onSaveResult={handleSaveQuizResult}
                  quizzesApiUrl={QUIZZES_API_URL}
                  authCode={PROGRESS_AUTH_CODE}
                />
              ) : currentLesson?.type === 'reading' ? (
                <iframe
                  src={`/media?path=${encodeURIComponent(currentLesson.relativePath)}`}
                  className="h-full w-full border-none bg-[#090D16]"
                  sandbox="allow-scripts allow-same-origin allow-forms"
                  title={currentLesson.title}
                />
              ) : currentLesson?.type === 'link' ? (
                <div className="flex flex-col items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0E1526] p-6 text-center max-w-sm m-4">
                  <ExternalLink className="h-10 w-10 text-amber-500" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">{currentLesson.title}</h3>
                    <p className="mt-1 text-xs text-slate-400">Tài liệu tham khảo liên kết ngoài</p>
                  </div>
                  <a
                    href={currentLesson.targetUrl || '#'}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-flex items-center gap-1.5 rounded bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400"
                  >
                    <span>Mở liên kết</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              ) : (
                <div className="text-center text-slate-500 text-xs">
                  Chọn bài học từ danh sách bên trái để bắt đầu
                </div>
              )}

              {/* Persistent Floating AI Chat Toggle Button (exact same spot open/closed for easy spam-toggling) */}
              {currentLesson?.type === 'video' &&
                (currentLesson.subtitles?.length || 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => updateScriptOpen(prev => !prev)}
                    className={`absolute top-2 right-3 z-40 inline-flex h-8 min-w-[92px] items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold shadow-lg transition-colors ${
                      scriptOpen
                        ? 'border-amber-500/40 bg-[#151D33] text-amber-300 hover:bg-[#1C2744]'
                        : 'border-white/15 bg-[#0B101D] text-slate-200 hover:border-amber-500/60 hover:text-amber-300'
                    }`}
                    title={scriptOpen ? 'Đóng AI Chat (Alt + A)' : 'Mở AI Chat (Alt + A)'}
                  >
                    {scriptOpen ? (
                      <>
                        <X className="h-3.5 w-3.5" />
                        <span>Đóng</span>
                      </>
                    ) : (
                      <>
                        <MessageSquare className="h-3.5 w-3.5 text-amber-400" />
                        <span>AI Chat</span>
                      </>
                    )}
                  </button>
                )}

              {/* Floating Script + AI Chat Sidebar over Video (kept mounted to preserve scroll & state) */}
              {currentLesson?.type === 'video' &&
                (currentLesson.subtitles?.length || 0) > 0 && (
                  <ScriptPanel
                    isOpen={scriptOpen}
                    lessonId={currentLesson.id}
                    lessonTitle={currentLesson.title}
                    subtitles={currentLesson.subtitles || []}
                    preferredLang={progress.subtitleLanguage}
                    videoRef={videoRef}
                    onSeek={(sec) => {
                      const video = videoRef.current;
                      if (video) {
                        video.currentTime = sec;
                        video.play().catch(() => {});
                      }
                    }}
                  />
                )}
            </div>
          </div>
        </main>
      </div>

      {/* TOAST NOTIFICATION */}
      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#0E1526] px-3.5 py-2 text-xs font-medium text-slate-200 shadow-xl shadow-black/80">
          <Sparkles className="h-3.5 w-3.5 text-amber-400" />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* AI QUIZ GENERATOR MODAL */}
      <AiQuizModal
        isOpen={showAiQuizModal}
        onClose={() => setShowAiQuizModal(false)}
        sections={course.sections}
        currentLesson={currentLesson}
        completedIds={Object.keys(progress.completed).filter(k => progress.completed[k])}
        quizzesApiUrl={QUIZZES_API_URL}
        authCode={PROGRESS_AUTH_CODE}
        onGenerated={(quiz, meta) => {
          setAiQuizzes(prev => [meta, ...prev.filter(q => q.id !== meta.id)]);
          setPreloadedAiQuiz(quiz);
          setActiveAiQuiz(meta);
          setAiQuizzesExpanded(true);
          showToast('Đã tạo & lưu Quiz AI lên D1');
        }}
      />

      {/* SHORTCUTS MODAL */}
      {showShortcutsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-xl border border-white/[0.1] bg-[#0E1526] p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
              <div className="flex items-center gap-2 font-semibold text-xs text-slate-100">
                <Command className="h-4 w-4 text-amber-500" />
                <span>Bảng Phím Tắt Nhanh</span>
              </div>
              <button
                onClick={() => setShowShortcutsModal(false)}
                className="text-slate-400 hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 space-y-2 text-xs text-slate-300">
              <div className="flex items-center justify-between py-1 border-b border-white/[0.04]">
                <span>Phát / Tạm dừng</span>
                <kbd className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-amber-400 text-[10px]">
                  Space / K
                </kbd>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-white/[0.04]">
                <span>Tua lại / Tua tới 5s</span>
                <kbd className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-amber-400 text-[10px]">
                  ← / →
                </kbd>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-white/[0.04]">
                <span>Đổi phụ đề</span>
                <kbd className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-amber-400 text-[10px]">S</kbd>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-white/[0.04]">
                <span>Đánh dấu hoàn thành</span>
                <kbd className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-amber-400 text-[10px]">C</kbd>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-white/[0.04]">
                <span>Bài tiếp theo / trước</span>
                <kbd className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-amber-400 text-[10px]">N / P</kbd>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-white/[0.04]">
                <span>Mở / Đóng Ghi chú</span>
                <kbd className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-amber-400 text-[10px]">G</kbd>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-white/[0.04]">
                <span>Toàn màn hình</span>
                <kbd className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-amber-400 text-[10px]">F</kbd>
              </div>
              <div className="flex items-center justify-between py-1">
                <span>Tìm kiếm bài học</span>
                <kbd className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-amber-400 text-[10px]">/</kbd>
              </div>
            </div>
            <div className="mt-5 flex justify-end">
              <button
                onClick={() => setShowShortcutsModal(false)}
                className="rounded bg-amber-500 px-3.5 py-1 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
