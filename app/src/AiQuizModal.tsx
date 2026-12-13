import React, { useEffect, useState } from 'react';
import { Sparkles, X, Loader2, CheckSquare, Square } from 'lucide-react';
import { Lesson, QuizMeta, QuizPayload, Section } from './types';

interface AiQuizModalProps {
  isOpen: boolean;
  onClose: () => void;
  sections: Section[];
  currentLesson: Lesson | null;
  completedIds: string[];
  quizzesApiUrl: string;
  authCode: string;
  onGenerated: (quiz: QuizPayload, meta: QuizMeta) => void;
}

const MODEL_OPTIONS = [
  { id: 'google/gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite', price: '$0.25 / $1.50' },
  { id: 'google/gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', price: '$0.30 / $2.50' },
  { id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B', price: 'Free' },
  { id: 'openai/gpt-5-nano', label: 'GPT-5 Nano', price: '$0.05 / $0.40' },
  { id: 'openai/gpt-5.4-nano', label: 'GPT-5.4 Nano', price: '$0.20 / $1.25' },
  { id: 'openai/gpt-oss-20b', label: 'OpenAI gpt-oss-20b', price: '$0.03 / $0.13' }
];

export default function AiQuizModal({
  isOpen,
  onClose,
  sections,
  currentLesson,
  completedIds,
  quizzesApiUrl,
  authCode,
  onGenerated
}: AiQuizModalProps) {
  const [scopeType, setScopeType] = useState<'lesson' | 'multi_section' | 'topic'>('lesson');
  const [multiSectionIds, setMultiSectionIds] = useState<string[]>([]);
  const [topic, setTopic] = useState<string>('');
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [questionCount, setQuestionCount] = useState<number>(5);
  const [questionType, setQuestionType] = useState<'mixed' | 'single' | 'multi'>('mixed');
  const [language, setLanguage] = useState<'en' | 'vi' | 'bilingual'>('bilingual');
  const [style, setStyle] = useState<'scenario' | 'concept'>('scenario');
  const [model, setModel] = useState<string>('google/gemini-3.1-flash-lite');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (currentLesson) {
      const secId = currentLesson.id.split('/')[0];
      setMultiSectionIds([secId]);
      setScopeType(currentLesson.type === 'video' ? 'lesson' : 'multi_section');
    } else if (sections.length > 0) {
      setMultiSectionIds([sections[0].id]);
      setScopeType('multi_section');
    }
  }, [isOpen, currentLesson, sections]);

  if (!isOpen) return null;

  const toggleMultiSection = (secId: string) => {
    setMultiSectionIds(prev =>
      prev.includes(secId) ? prev.filter(id => id !== secId) : [...prev, secId]
    );
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (scopeType === 'topic' && !topic.trim()) {
      setError('Vui lòng nhập chủ đề cần tạo quiz.');
      return;
    }

    setGenerating(true);
    try {
      const genRes = await fetch('/api/ai-quiz/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scopeType,
          lessonId: currentLesson?.id || null,
          sectionIds: scopeType === 'multi_section' ? multiSectionIds : [],
          topic: topic.trim(),
          completedIds,
          difficulty,
          questionCount,
          questionType,
          language,
          style,
          model
        })
      });

      const genData = await genRes.json();
      if (!genRes.ok || !genData.quiz) {
        throw new Error(genData.error || `Lỗi tạo quiz (${genRes.status})`);
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authCode) headers['Authorization'] = `Bearer ${authCode}`;

      const saveRes = await fetch(quizzesApiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: genData.quiz.lessonId,
          title: genData.quiz.title,
          source: 'ai',
          difficulty: genData.difficulty || difficulty,
          scopeType: genData.scopeType || scopeType,
          scopeLabel: genData.scopeLabel || '',
          quiz: genData.quiz
        })
      });

      const saveData = await saveRes.json();
      if (!saveRes.ok || !saveData.quiz) {
        throw new Error(saveData.error || `Lỗi lưu quiz lên D1 (${saveRes.status})`);
      }

      onGenerated(saveData.data || genData.quiz, saveData.quiz);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo quiz AI.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 sm:p-6 backdrop-blur-sm"
      onClick={() => !generating && onClose()}
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#0B101D] shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-amber-400" />
            <h3 className="text-base font-semibold text-slate-100">Tạo Quiz bằng AI & Lưu lên D1</h3>
          </div>
          <button
            type="button"
            disabled={generating}
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-white/[0.06] hover:text-slate-100 disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleGenerate} className="space-y-5 p-6 text-sm">
          {/* Scope Selector */}
          <div>
            <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400">
              Phạm vi nội dung (Scope)
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              {[
                { id: 'lesson', label: 'Bài hiện tại', disabled: !currentLesson || currentLesson.type !== 'video' },
                { id: 'multi_section', label: 'Theo Chương', disabled: sections.length === 0 },
                { id: 'topic', label: 'Chủ đề tự nhập', disabled: false }
              ].map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => setScopeType(opt.id as typeof scopeType)}
                  className={`min-h-[42px] rounded-xl border px-3.5 py-2.5 text-center font-medium transition-colors disabled:opacity-40 ${
                    scopeType === opt.id
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                      : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {scopeType === 'lesson' && currentLesson && (
              <p className="mt-2.5 rounded-xl border border-white/[0.06] bg-[#070A12] px-4 py-2.5 text-slate-300 truncate">
                Bài: <span className="font-medium text-amber-300">{currentLesson.title}</span>
              </p>
            )}

            {scopeType === 'multi_section' && (
              <div className="mt-2.5 rounded-xl border border-white/[0.08] bg-[#070A12] p-2.5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                  <span className="text-xs text-slate-400">
                    {multiSectionIds.length > 0
                      ? `Đã chọn ${multiSectionIds.length} chương`
                      : `Đang lấy theo ${completedIds.length} bài đã hoàn thành`}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {currentLesson && (
                      <button
                        type="button"
                        onClick={() => setMultiSectionIds([currentLesson.id.split('/')[0]])}
                        className="rounded-md border border-white/[0.08] px-2 py-1 text-[11px] text-slate-300 hover:bg-white/[0.06]"
                      >
                        Chương hiện tại
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setMultiSectionIds(sections.map(s => s.id))}
                      className="rounded-md border border-white/[0.08] px-2 py-1 text-[11px] text-slate-300 hover:bg-white/[0.06]"
                    >
                      Chọn tất cả
                    </button>
                    <button
                      type="button"
                      onClick={() => setMultiSectionIds([])}
                      className="rounded-md border border-white/[0.08] px-2 py-1 text-[11px] text-slate-300 hover:bg-white/[0.06]"
                    >
                      Bỏ chọn tất cả
                    </button>
                  </div>
                </div>
                <div className="max-h-56 overflow-y-auto space-y-1">
                  {sections.map(s => {
                    const checked = multiSectionIds.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleMultiSection(s.id)}
                        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-slate-200 hover:bg-white/[0.05]"
                      >
                        {checked ? (
                          <CheckSquare className="h-4 w-4 flex-shrink-0 text-amber-400" />
                        ) : (
                          <Square className="h-4 w-4 flex-shrink-0 text-slate-500" />
                        )}
                        <span className="truncate">{s.title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {scopeType === 'topic' && (
              <input
                type="text"
                value={topic}
                onChange={e => setTopic(e.target.value)}
                placeholder="VD: VPC Peering vs Transit Gateway, S3 Lifecycle & Glacier..."
                className="mt-2.5 min-h-[44px] w-full rounded-xl border border-white/[0.1] bg-[#070A12] px-4 py-2.5 text-sm text-slate-200 placeholder-slate-500 outline-none focus:border-amber-500/60"
              />
            )}
          </div>

          {/* Difficulty & Question Count */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                Độ khó
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'easy', label: 'Dễ' },
                  { id: 'medium', label: 'Chuẩn thi' },
                  { id: 'hard', label: 'Khó' }
                ].map(d => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setDifficulty(d.id as typeof difficulty)}
                    className={`min-h-[42px] rounded-xl border py-2 font-medium transition-colors ${
                      difficulty === d.id
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                        : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                Số câu hỏi
              </label>
              <div className="grid grid-cols-4 gap-2">
                {[5, 10, 15, 20].map(n => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setQuestionCount(n)}
                    className={`min-h-[42px] rounded-xl border py-2 font-mono font-medium transition-colors ${
                      questionCount === n
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                        : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Question Type & Style */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                Loại câu hỏi
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'mixed', label: 'Hỗn hợp' },
                  { id: 'single', label: '1 đáp án' },
                  { id: 'multi', label: 'Nhiều đáp án' }
                ].map(qt => (
                  <button
                    key={qt.id}
                    type="button"
                    onClick={() => setQuestionType(qt.id as typeof questionType)}
                    className={`min-h-[42px] rounded-xl border px-2 py-2 text-xs sm:text-sm font-medium transition-colors ${
                      questionType === qt.id
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                        : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    {qt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                Phong cách
              </label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'scenario', label: 'Tình huống (Scenario)' },
                  { id: 'concept', label: 'Kiến thức (Concept)' }
                ].map(st => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStyle(st.id as typeof style)}
                    className={`min-h-[42px] rounded-xl border px-2.5 py-2 text-xs sm:text-sm font-medium transition-colors ${
                      style === st.id
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                        : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Language */}
          <div>
            <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400">
              Ngôn ngữ
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {[
                { id: 'bilingual', label: 'Song ngữ (Đề Anh · Giải thích Việt)' },
                { id: 'en', label: 'Tiếng Anh (Chuẩn đề thi AWS)' },
                { id: 'vi', label: 'Tiếng Việt' }
              ].map(lang => (
                <button
                  key={lang.id}
                  type="button"
                  onClick={() => setLanguage(lang.id as typeof language)}
                  className={`min-h-[42px] rounded-xl border px-3 py-2 text-xs sm:text-sm font-medium transition-colors ${
                    language === lang.id
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                      : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
                  }`}
                >
                  {lang.label}
                </button>
              ))}
            </div>
          </div>

          {/* Model AI */}
          <div>
            <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400">
              Model AI
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {MODEL_OPTIONS.map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setModel(m.id)}
                  className={`flex min-h-[46px] flex-col items-start justify-center rounded-xl border px-3.5 py-2 text-left transition-colors ${
                    model === m.id
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                      : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06]'
                  }`}
                >
                  <span className="text-xs font-semibold leading-tight">{m.label}</span>
                  <span className="mt-0.5 text-[11px] text-slate-400">{m.price}</span>
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-white/[0.08] pt-4">
            <button
              type="button"
              disabled={generating}
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-white/[0.1] px-4 py-2 font-medium text-slate-300 hover:bg-white/[0.06] disabled:opacity-40"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={generating}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-amber-500 px-5 py-2 font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
            >
              {generating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Đang tạo & lưu lên D1...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  <span>Tạo Quiz & Lưu D1</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
