import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Flag,
  HelpCircle,
  RotateCcw,
  Send,
  Filter,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { QuizPayload, QuizQuestionData, QuizQuestionState, QuizResult } from './types';

interface QuizViewProps {
  lessonId: string;
  lessonTitle: string;
  savedResult?: QuizResult;
  onSaveResult: (lessonId: string, result: QuizResult | null) => void;
  quizzesApiUrl?: string;
  authCode?: string;
  preloadedQuiz?: QuizPayload | null;
}

type QuestionFilter = 'all' | 'unanswered' | 'unsubmitted' | 'wrong' | 'flagged';
type QuestionStatus = 'unanswered' | 'selected' | 'correct' | 'wrong';

function isQuestionCorrect(q: QuizQuestionData, selected: number[]): boolean {
  if (selected.length === 0 || selected.length !== q.correctIndices.length) return false;
  const set = new Set(q.correctIndices);
  return selected.every(i => set.has(i));
}

export default function QuizView({
  lessonId,
  lessonTitle,
  savedResult,
  onSaveResult,
  quizzesApiUrl,
  authCode,
  preloadedQuiz
}: QuizViewProps) {
  const [quiz, setQuiz] = useState<QuizPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<QuestionFilter>('all');
  const [openExplanations, setOpenExplanations] = useState<Record<string, boolean>>({});
  const [mapCollapsed, setMapCollapsed] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  // Local question states keyed by question id
  const [questionStates, setQuestionStates] = useState<Record<string, QuizQuestionState>>({});
  const saveTimerRef = useRef<number | null>(null);
  const questionRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Fetch quiz JSON when lessonId changes
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setFilter('all');
    setOpenExplanations({});

    if (preloadedQuiz && preloadedQuiz.lessonId === lessonId) {
      setQuiz(preloadedQuiz);
      setQuestionStates(savedResult?.questions ? { ...savedResult.questions } : {});
      setLoading(false);
      return;
    }

    const fetchQuiz = async (): Promise<QuizPayload> => {
      if (quizzesApiUrl) {
        try {
          const url = new URL(quizzesApiUrl, window.location.origin);
          url.searchParams.set('id', lessonId);
          const headers: Record<string, string> = {};
          if (authCode) headers['Authorization'] = `Bearer ${authCode}`;
          const res = await fetch(url.toString(), { headers });
          if (res.ok) return (await res.json()) as QuizPayload;
        } catch {
          // Fallback to local server
        }
      }
      const localRes = await fetch(`/api/quiz?id=${encodeURIComponent(lessonId)}`);
      if (!localRes.ok) throw new Error(`HTTP ${localRes.status}`);
      return (await localRes.json()) as QuizPayload;
    };

    fetchQuiz()
      .then(data => {
        if (cancelled) return;
        setQuiz(data);
        setQuestionStates(savedResult?.questions ? { ...savedResult.questions } : {});
      })
      .catch(err => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Không tải được dữ liệu quiz');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [lessonId]);

  const computeStats = (questions: QuizQuestionData[], states: Record<string, QuizQuestionState>) => {
    let unanswered = 0;
    let selectedUnsubmitted = 0;
    let correct = 0;
    let wrong = 0;
    let flagged = 0;

    for (const q of questions) {
      const st = states[q.id];
      if (st?.flagged) flagged++;
      const sel = st?.selectedIndices || [];
      if (!st?.submitted) {
        if (sel.length > 0) selectedUnsubmitted++;
        else unanswered++;
      } else if (isQuestionCorrect(q, sel)) {
        correct++;
      } else {
        wrong++;
      }
    }

    const total = questions.length;
    const score = total > 0 ? ((correct / total) * 100).toFixed(1) : '0.0';
    return {
      unanswered,
      selectedUnsubmitted,
      correct,
      wrong,
      flagged,
      answered: total - unanswered,
      graded: correct + wrong,
      total,
      score
    };
  };

  const stats = useMemo(() => {
    if (!quiz) {
      return {
        unanswered: 0,
        selectedUnsubmitted: 0,
        correct: 0,
        wrong: 0,
        flagged: 0,
        answered: 0,
        graded: 0,
        total: 0,
        score: '0.0'
      };
    }
    return computeStats(quiz.questions, questionStates);
  }, [quiz, questionStates]);

  const persistStates = (nextStates: Record<string, QuizQuestionState>, immediate: boolean) => {
    if (!quiz) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const write = () => {
      const compact: Record<string, QuizQuestionState> = {};
      for (const q of quiz.questions) {
        const st = nextStates[q.id];
        if (!st) continue;
        const hasSel = (st.selectedIndices?.length || 0) > 0;
        if (hasSel || st.submitted || st.flagged) {
          compact[q.id] = {
            selectedIndices: st.selectedIndices || [],
            submitted: !!st.submitted,
            ...(st.flagged ? { flagged: true } : {})
          };
        }
      }
      const s = computeStats(quiz.questions, nextStates);
      onSaveResult(lessonId, {
        questions: compact,
        correct: s.correct,
        wrong: s.wrong,
        total: s.total,
        score: s.score,
        updatedAt: new Date().toISOString()
      });
    };

    if (immediate) write();
    else saveTimerRef.current = window.setTimeout(write, 250);
  };

  const getStatus = (q: QuizQuestionData): QuestionStatus => {
    const st = questionStates[q.id];
    const sel = st?.selectedIndices || [];
    if (!st?.submitted) return sel.length > 0 ? 'selected' : 'unanswered';
    return isQuestionCorrect(q, sel) ? 'correct' : 'wrong';
  };

  const handleToggleOption = (q: QuizQuestionData, optIdx: number) => {
    setQuestionStates(prev => {
      const cur = prev[q.id] || { selectedIndices: [], submitted: false };
      const curSel = cur.selectedIndices || [];
      let nextSel: number[];

      if (q.isMulti) {
        nextSel = curSel.includes(optIdx)
          ? curSel.filter(i => i !== optIdx)
          : [...curSel, optIdx].sort((a, b) => a - b);
      } else {
        nextSel = [optIdx];
      }

      const nextStates: Record<string, QuizQuestionState> = {
        ...prev,
        [q.id]: {
          ...cur,
          selectedIndices: nextSel,
          submitted: false // changing selection clears previous submitted state until re-submitted
        }
      };
      persistStates(nextStates, false);
      return nextStates;
    });
  };

  const handleToggleFlag = (qId: string) => {
    setQuestionStates(prev => {
      const cur = prev[qId] || { selectedIndices: [], submitted: false };
      const nextStates: Record<string, QuizQuestionState> = {
        ...prev,
        [qId]: { ...cur, flagged: !cur.flagged }
      };
      persistStates(nextStates, false);
      return nextStates;
    });
  };

  const handleSubmitSingle = (q: QuizQuestionData) => {
    const cur = questionStates[q.id];
    if (!cur?.selectedIndices || cur.selectedIndices.length === 0) return;

    setQuestionStates(prev => {
      const nextStates: Record<string, QuizQuestionState> = {
        ...prev,
        [q.id]: { ...prev[q.id], submitted: true }
      };
      persistStates(nextStates, true);
      return nextStates;
    });
  };

  const handleSubmitAll = () => {
    if (!quiz) return;
    let anySubmitted = false;
    let firstUnansweredId: string | null = null;

    const nextStates: Record<string, QuizQuestionState> = { ...questionStates };
    for (const q of quiz.questions) {
      const cur = nextStates[q.id];
      if (cur?.selectedIndices && cur.selectedIndices.length > 0) {
        nextStates[q.id] = { ...cur, submitted: true };
        anySubmitted = true;
      } else if (!firstUnansweredId) {
        firstUnansweredId = q.id;
      }
    }

    if (!anySubmitted && firstUnansweredId) {
      scrollToQuestion(firstUnansweredId);
      return;
    }

    setQuestionStates(nextStates);
    persistStates(nextStates, true);
  };

  const handleResetQuiz = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setQuestionStates({});
    setOpenExplanations({});
    setFilter('all');
    onSaveResult(lessonId, null);
  };

  const scrollToQuestion = (qId: string) => {
    // If current filter hides the clicked question, reset filter to 'all' first
    if (filter !== 'all') {
      setFilter('all');
      window.setTimeout(() => {
        questionRefs.current[qId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 30);
    } else {
      questionRefs.current[qId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setHighlightedId(qId);
    window.setTimeout(() => {
      setHighlightedId(cur => (cur === qId ? null : cur));
    }, 1200);
  };

  if (loading) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#070A12] text-slate-400 text-xs">
        <div className="flex flex-col items-center gap-2.5">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-amber-500 border-t-transparent" />
          <span>Đang tải đề thi...</span>
        </div>
      </div>
    );
  }

  if (error || !quiz) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#070A12] p-6 text-center">
        <div className="max-w-md rounded-xl border border-rose-500/20 bg-rose-500/5 p-5 text-xs text-rose-300">
          Không thể tải dữ liệu quiz ({error || 'Not found'}).
        </div>
      </div>
    );
  }

  const visibleQuestions = quiz.questions.filter(q => {
    const st = getStatus(q);
    if (filter === 'unanswered') return st === 'unanswered';
    if (filter === 'unsubmitted') return st === 'selected';
    if (filter === 'wrong') return st === 'wrong';
    if (filter === 'flagged') return !!questionStates[q.id]?.flagged;
    return true;
  });

  const passed = stats.graded > 0 && Number(stats.score) >= quiz.passPercent;

  return (
    <div className="h-full w-full overflow-y-auto bg-[#070A12] text-slate-100">
      {/* Top Sticky Score & Filter Header */}
      <div className="sticky top-0 z-20 border-b border-white/[0.08] bg-[#0B101D]/95 px-4 sm:px-6 py-2.5 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-200 truncate max-w-[260px] sm:max-w-sm">
              {quiz.title || lessonTitle}
            </span>
            <div className="flex items-center gap-2 rounded-md border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 font-mono text-[11px] tabular-nums">
              <span className={passed ? 'font-bold text-emerald-400' : 'font-bold text-amber-400'}>
                {stats.score}%
              </span>
              <span className="text-slate-600">/ {quiz.passPercent}%</span>
              <span className="text-emerald-400">✓ {stats.correct}</span>
              <span className="text-rose-400">✕ {stats.wrong}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <Filter className="mr-1 h-3 w-3 text-slate-500" />
            {(
              [
                { id: 'all', label: `Tất cả (${stats.total})` },
                { id: 'unanswered', label: `Chưa làm (${stats.unanswered})` },
                { id: 'unsubmitted', label: `Chưa submit (${stats.selectedUnsubmitted})` },
                { id: 'wrong', label: `Sai (${stats.wrong})` },
                { id: 'flagged', label: `Đánh dấu (${stats.flagged})` }
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                  filter === tab.id
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-white/[0.04] text-slate-400 hover:bg-white/[0.08] hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main 2-Column Exam Layout */}
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-5 px-4 sm:px-6 py-5 lg:grid-cols-[minmax(0,1fr)_272px] lg:items-start">
        {/* Left: Questions List */}
        <div className="flex flex-col gap-4 min-w-0 order-2 lg:order-1">
          {quiz.description && (
            <div
              className="rounded-xl border border-white/[0.08] bg-[#0D1322] px-4 py-3 text-xs text-slate-400 leading-relaxed"
              dangerouslySetInnerHTML={{ __html: quiz.description }}
            />
          )}

          {visibleQuestions.length === 0 ? (
            <div className="rounded-xl border border-white/[0.08] bg-[#0D1322] p-8 text-center text-xs text-slate-400">
              Không có câu hỏi nào khớp bộ lọc hiện tại.
            </div>
          ) : (
            visibleQuestions.map(q => {
              const originalNumber = quiz.questions.findIndex(item => item.id === q.id) + 1;
              const st = questionStates[q.id];
              const selected = st?.selectedIndices || [];
              const isSubmitted = !!st?.submitted;
              const status = getStatus(q);
              const isFlagged = !!st?.flagged;
              const correctSet = new Set(q.correctIndices);
              const showExp = !!openExplanations[q.id];

              return (
                <div
                  key={q.id}
                  ref={el => {
                    questionRefs.current[q.id] = el;
                  }}
                  className={`rounded-xl border bg-[#0D1322] p-4 sm:p-5 transition-all ${
                    highlightedId === q.id
                      ? 'border-amber-400 ring-2 ring-amber-500/40'
                      : 'border-white/[0.08] hover:border-white/[0.14]'
                  }`}
                >
                  {/* Question Header */}
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-white/[0.06] px-2 py-0.5 font-mono text-xs font-bold text-slate-200">
                        Câu {originalNumber}
                      </span>
                      {q.isMulti && (
                        <span className="rounded bg-sky-500/15 border border-sky-500/25 px-2 py-0.5 text-[11px] font-medium text-sky-300">
                          Chọn {q.correctIndices.length} đáp án
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                          status === 'correct'
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                            : status === 'wrong'
                              ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                              : status === 'selected'
                                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                : 'bg-white/[0.04] border-white/[0.12] text-slate-400'
                        }`}
                      >
                        {status === 'correct'
                          ? 'Đã submit • Đúng'
                          : status === 'wrong'
                            ? 'Đã submit • Sai'
                            : status === 'selected'
                              ? 'Đã chọn · Chưa submit'
                              : 'Chưa chọn'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleFlag(q.id)}
                        className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
                          isFlagged
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                            : 'border-white/[0.08] bg-white/[0.02] text-slate-400 hover:text-slate-200'
                        }`}
                        title="Đánh dấu câu cần xem lại"
                      >
                        <Flag className="h-3 w-3" />
                        <span>{isFlagged ? 'Đã gắn cờ' : 'Gắn cờ'}</span>
                      </button>

                      {q.explanationHtml && (
                        <button
                          type="button"
                          onClick={() =>
                            setOpenExplanations(prev => ({ ...prev, [q.id]: !prev[q.id] }))
                          }
                          className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-white/[0.02] px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/[0.06]"
                        >
                          <HelpCircle className="h-3 w-3 text-amber-400" />
                          <span>Giải thích</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Question Body */}
                  <div
                    className="prose prose-invert prose-sm max-w-none text-slate-100 mb-4 leading-relaxed [&_p]:my-1.5 [&_code]:rounded [&_code]:bg-white/10 [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-amber-300"
                    dangerouslySetInnerHTML={{ __html: q.questionHtml }}
                  />

                  {/* Options */}
                  <div className="flex flex-col gap-2">
                    {q.answersHtml.map((ansHtml, optIdx) => {
                      const isChecked = selected.includes(optIdx);
                      const isCorrectOption = correctSet.has(optIdx);
                      const feedback = q.feedbacksHtml?.[optIdx]?.trim();

                      let optionStyle =
                        'border-white/[0.08] bg-[#090D16]/70 hover:border-white/20 hover:bg-white/[0.04]';
                      if (isSubmitted) {
                        if (isChecked && isCorrectOption) {
                          optionStyle = 'border-emerald-500/60 bg-emerald-500/10 text-emerald-100';
                        } else if (isChecked && !isCorrectOption) {
                          optionStyle = 'border-rose-500/60 bg-rose-500/10 text-rose-100';
                        } else if (!isChecked && isCorrectOption) {
                          optionStyle = 'border-emerald-500/45 bg-emerald-500/[0.06] text-emerald-200';
                        }
                      } else if (isChecked) {
                        optionStyle = 'border-amber-500/55 bg-amber-500/10 text-amber-50';
                      }

                      return (
                        <label
                          key={optIdx}
                          className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-2.5 text-xs transition-colors ${optionStyle}`}
                        >
                          <input
                            type={q.isMulti ? 'checkbox' : 'radio'}
                            name={`quiz-${lessonId}-${q.id}`}
                            checked={isChecked}
                            onChange={() => handleToggleOption(q, optIdx)}
                            className="mt-0.5 h-4 w-4 flex-shrink-0 accent-amber-500 cursor-pointer"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <div
                                className="leading-relaxed [&_p]:m-0 [&_code]:rounded [&_code]:bg-white/10 [&_code]:px-1"
                                dangerouslySetInnerHTML={{ __html: ansHtml }}
                              />
                              {isSubmitted && isCorrectOption && (
                                <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-emerald-400 mt-0.5" />
                              )}
                              {isSubmitted && isChecked && !isCorrectOption && (
                                <XCircle className="h-4 w-4 flex-shrink-0 text-rose-400 mt-0.5" />
                              )}
                            </div>
                            {isSubmitted && feedback && (isChecked || isCorrectOption) && (
                              <div
                                className="mt-1.5 rounded bg-black/30 px-2.5 py-1.5 text-[11px] text-slate-300 border-l-2 border-amber-400/60"
                                dangerouslySetInnerHTML={{ __html: feedback }}
                              />
                            )}
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  {/* Per-Question Footer */}
                  <div className="mt-3.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={selected.length === 0}
                      onClick={() => handleSubmitSingle(q)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/90 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Send className="h-3 w-3" />
                      <span>{isSubmitted ? 'Đã chấm' : 'Submit Answer'}</span>
                    </button>
                  </div>

                  {/* Inline Explanation */}
                  {(showExp || (isSubmitted && status === 'wrong' && q.explanationHtml)) && q.explanationHtml && (
                    <div className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/[0.05] p-3 text-xs text-slate-300 leading-relaxed">
                      <div className="mb-1 font-semibold text-amber-300">Giải thích</div>
                      <div
                        className="[&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-4"
                        dangerouslySetInnerHTML={{ __html: q.explanationHtml }}
                      />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Right: Sticky Question Navigator Map */}
        <aside className="order-1 lg:order-2 lg:sticky lg:top-16 rounded-xl border border-white/[0.1] bg-[#0D1322] p-4 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              Bản đồ câu hỏi ({stats.total})
            </h3>
            <button
              type="button"
              onClick={() => setMapCollapsed(prev => !prev)}
              className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-[11px] text-slate-300 hover:bg-white/[0.08]"
            >
              {mapCollapsed ? (
                <>
                  <span>Mở</span>
                  <ChevronDown className="h-3 w-3" />
                </>
              ) : (
                <>
                  <span>Thu gọn</span>
                  <ChevronUp className="h-3 w-3" />
                </>
              )}
            </button>
          </div>

          {!mapCollapsed && (
            <>
              <div className="mt-3 grid grid-cols-6 sm:grid-cols-9 lg:grid-cols-5 gap-1.5">
                {quiz.questions.map((q, idx) => {
                  const st = getStatus(q);
                  const isFlagged = !!questionStates[q.id]?.flagged;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => scrollToQuestion(q.id)}
                      title={`Câu ${idx + 1}${isFlagged ? ' (Đã gắn cờ)' : ''}`}
                      className={`relative flex h-8 items-center justify-center rounded-md border font-mono text-xs font-bold transition-transform hover:scale-105 ${
                        st === 'correct'
                          ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                          : st === 'wrong'
                            ? 'border-rose-500/60 bg-rose-500/20 text-rose-300'
                            : st === 'selected'
                              ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                              : 'border-white/[0.12] bg-white/[0.04] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {idx + 1}
                      {isFlagged && (
                        <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400 ring-1 ring-[#0D1322]" />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Legend */}
              <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-white/[0.06] pt-3 text-[11px] text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm border border-white/20 bg-white/[0.04]" />
                  Chưa chọn ({stats.unanswered})
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm border border-amber-500/60 bg-amber-500/20" />
                  Chưa submit ({stats.selectedUnsubmitted})
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm border border-emerald-500/60 bg-emerald-500/20" />
                  Đúng ({stats.correct})
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm border border-rose-500/60 bg-rose-500/20" />
                  Sai ({stats.wrong})
                </span>
              </div>
            </>
          )}

          {/* Action Buttons */}
          <div className="mt-3 border-t border-white/[0.08] pt-3">
            <div className="mb-2 text-[11px] text-slate-400 tabular-nums">
              Đã chọn <span className="font-semibold text-slate-200">{stats.answered}/{stats.total}</span> • Đã chấm{' '}
              <span className="font-semibold text-slate-200">{stats.graded}/{stats.total}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResetQuiz}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.08]"
                title="Xóa đáp án đã lưu và làm lại"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Làm lại</span>
              </button>
              <button
                type="button"
                onClick={handleSubmitAll}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-amber-400"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Submit All ({stats.answered}/{stats.total})</span>
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
