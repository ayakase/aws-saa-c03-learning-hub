import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageSquare,
  Plus,
  Trash2,
  Send,
  Sparkles,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X
} from 'lucide-react';
import { SubtitleSearchResult, SubtitleTrack } from './types';
import MarkdownMessage from './MarkdownMessage';

interface ScriptCue {
  start: number;
  end: number;
  text: string;
}

interface ScriptParagraph {
  start: number;
  text: string;
}

interface ChatConversation {
  id: string;
  lessonId: string;
  lessonTitle: string;
  title: string;
  subtitleLang: string;
  model: string;
  messageCount?: number;
  createdAt: string;
  updatedAt: string;
}

interface ChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

interface ScriptPanelProps {
  isOpen: boolean;
  lessonId: string;
  lessonTitle: string;
  subtitles: SubtitleTrack[];
  preferredLang?: string;
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  onSeek: (timeSec: number) => void;
}

const MODEL_STORAGE_KEY = 'aws_saa_ai_model';
const SCRIPT_COL_STORAGE_KEY = 'aws_saa_show_script_col';

const MODEL_OPTIONS = [
  { id: 'google/gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite ($0.25/$1.50)' },
  { id: 'google/gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite ($0.30/$2.50)' },
  { id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B (Free)' },
  { id: 'openai/gpt-5-nano', label: 'GPT-5 Nano ($0.05/$0.40)' },
  { id: 'openai/gpt-5.4-nano', label: 'GPT-5.4 Nano ($0.20/$1.25)' },
  { id: 'openai/gpt-oss-20b', label: 'OpenAI gpt-oss-20b ($0.03/$0.13)' }
];

function parseVttTime(ts: string): number {
  const clean = ts.trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.some(Number.isNaN)) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

function formatCueTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function parseVttCues(vtt: string): ScriptCue[] {
  const lines = vtt.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const cues: ScriptCue[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.includes('-->')) {
      const [rawStart, rawEnd] = line.split('-->');
      const start = parseVttTime(rawStart);
      const end = parseVttTime((rawEnd || '').trim().split(/\s+/)[0]);
      i++;
      const textLines: string[] = [];
      while (i < lines.length && lines[i].trim() !== '') {
        textLines.push(lines[i].trim().replace(/<[^>]+>/g, ''));
        i++;
      }
      const joined = textLines.join(' ').replace(/\s+/g, ' ').trim();
      if (joined) {
        cues.push({ start, end, text: joined });
      }
    }
    i++;
  }

  return cues;
}

function groupIntoParagraphs(cues: ScriptCue[]): ScriptParagraph[] {
  if (cues.length === 0) return [];
  const paragraphs: ScriptParagraph[] = [];
  let buffer: string[] = [];
  let paraStart = cues[0].start;

  for (let i = 0; i < cues.length; i++) {
    const cur = cues[i];
    if (buffer.length === 0) paraStart = cur.start;
    buffer.push(cur.text);

    const next = cues[i + 1];
    const gap = next ? next.start - cur.end : 0;
    const endsSentence = /[.!?…]["')\]]*$/.test(cur.text);
    const shouldBreak =
      !next ||
      gap > 2.5 ||
      (endsSentence && buffer.length >= 4) ||
      buffer.length >= 8;

    if (shouldBreak) {
      paragraphs.push({
        start: paraStart,
        text: buffer.join(' ')
      });
      buffer = [];
    }
  }

  return paragraphs;
}

function findActiveParagraphIndex(paragraphs: ScriptParagraph[], time: number): number {
  for (let i = paragraphs.length - 1; i >= 0; i--) {
    if (time + 0.2 >= paragraphs[i].start) {
      return i;
    }
  }
  return -1;
}

export default function ScriptPanel({
  isOpen,
  lessonId,
  lessonTitle,
  subtitles,
  preferredLang,
  videoRef,
  onSeek
}: ScriptPanelProps) {
  const [selectedLang, setSelectedLang] = useState<string>(() => {
    if (preferredLang && preferredLang !== 'off' && subtitles.some(s => s.lang === preferredLang)) {
      return preferredLang;
    }
    return subtitles[0]?.lang || 'vi';
  });
  const [cues, setCues] = useState<ScriptCue[]>([]);
  const [loadingScript, setLoadingScript] = useState(false);
  const [scriptQuery, setScriptQuery] = useState('');
  const [scriptHits, setScriptHits] = useState<SubtitleSearchResult[]>([]);
  const [searchingScript, setSearchingScript] = useState(false);
  const [showScriptCol, setShowScriptCol] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SCRIPT_COL_STORAGE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  // AI Chat state
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingConvs, setLoadingConvs] = useState(false);
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(MODEL_STORAGE_KEY);
      if (saved && MODEL_OPTIONS.some(m => m.id === saved)) return saved;
    } catch {
      // Ignore storage errors
    }
    return MODEL_OPTIONS[0].id;
  });

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const paraRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [activeParaIdx, setActiveParaIdx] = useState<number>(-1);
  const [autoFollow, setAutoFollow] = useState<boolean>(true);

  const toggleScriptCol = () => {
    setShowScriptCol(prev => {
      const next = !prev;
      try {
        localStorage.setItem(SCRIPT_COL_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleModelChange = (modelId: string) => {
    setSelectedModel(modelId);
    try {
      localStorage.setItem(MODEL_STORAGE_KEY, modelId);
    } catch {
      // Ignore storage errors
    }
  };

  useEffect(() => {
    if (!subtitles.some(s => s.lang === selectedLang)) {
      const next =
        preferredLang && preferredLang !== 'off' && subtitles.some(s => s.lang === preferredLang)
          ? preferredLang
          : subtitles[0]?.lang || '';
      if (next) setSelectedLang(next);
    }
  }, [subtitles, preferredLang, selectedLang]);

  const activeTrack = subtitles.find(s => s.lang === selectedLang) || subtitles[0];

  // Fetch subtitle VTT & parse cues
  useEffect(() => {
    if (!activeTrack) {
      setCues([]);
      return;
    }
    let cancelled = false;
    setLoadingScript(true);

    fetch(`/api/subtitle?path=${encodeURIComponent(activeTrack.path)}`)
      .then(res => res.text())
      .then(vtt => {
        if (!cancelled) setCues(parseVttCues(vtt));
      })
      .catch(() => {
        if (!cancelled) setCues([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingScript(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTrack?.path]);

  const paragraphs = useMemo(() => groupIntoParagraphs(cues), [cues]);

  // Track video playback position to highlight active subtitle paragraph
  useEffect(() => {
    const video = videoRef?.current;
    if (!video || paragraphs.length === 0) {
      setActiveParaIdx(-1);
      return;
    }

    const syncActivePara = () => {
      const nextIdx = findActiveParagraphIndex(paragraphs, video.currentTime);
      setActiveParaIdx(prev => (prev === nextIdx ? prev : nextIdx));
    };

    syncActivePara();
    if (!isOpen || !showScriptCol) return;

    video.addEventListener('timeupdate', syncActivePara);
    video.addEventListener('seeked', syncActivePara);
    return () => {
      video.removeEventListener('timeupdate', syncActivePara);
      video.removeEventListener('seeked', syncActivePara);
    };
  }, [videoRef, paragraphs, isOpen, showScriptCol, lessonId]);

  // Auto-scroll to active subtitle paragraph
  useEffect(() => {
    if (!isOpen || !showScriptCol || !autoFollow || scriptQuery.trim() || activeParaIdx < 0) {
      return;
    }
    paraRefs.current[activeParaIdx]?.scrollIntoView({
      behavior: 'smooth',
      block: 'center'
    });
  }, [activeParaIdx, isOpen, showScriptCol, autoFollow, scriptQuery]);
  const fullContextText = useMemo(
    () => paragraphs.map(p => `[${formatCueTime(p.start)}] ${p.text}`).join('\n\n'),
    [paragraphs]
  );

  // Load saved conversations for this lesson
  useEffect(() => {
    setScriptQuery('');
    setScriptHits([]);
    let cancelled = false;
    setLoadingConvs(true);
    setChatError(null);
    setMessages([]);
    setActiveConvId(null);

    fetch(`/api/chat/conversations?lessonId=${encodeURIComponent(lessonId)}`)
      .then(res => res.json())
      .then(data => {
        if (cancelled) return;
        const list: ChatConversation[] = data.conversations || [];
        setConversations(list);
        if (list.length > 0) {
          setActiveConvId(list[0].id);
        }
      })
      .catch(() => {
        if (!cancelled) setConversations([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingConvs(false);
      });

    return () => {
      cancelled = true;
    };
  }, [lessonId]);

  // Load messages when active conversation changes
  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/chat/conversations/${encodeURIComponent(activeConvId)}`)
      .then(res => res.json())
      .then(data => {
        if (cancelled) return;
        setMessages(data.messages || []);
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeConvId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages, sending]);

  // Search within current video's subtitles via Elasticsearch
  useEffect(() => {
    const q = scriptQuery.trim();
    if (!q) {
      setScriptHits([]);
      setSearchingScript(false);
      return;
    }

    let cancelled = false;
    setSearchingScript(true);
    const timer = window.setTimeout(() => {
      const langParam = activeTrack?.lang ? `&lang=${encodeURIComponent(activeTrack.lang)}` : '';
      fetch(
        `/api/search?q=${encodeURIComponent(q)}${langParam}&lessonPath=${encodeURIComponent(lessonId)}`
      )
        .then(res => res.json())
        .then(data => {
          if (!cancelled) setScriptHits(data.results || []);
        })
        .catch(() => {
          if (!cancelled) setScriptHits([]);
        })
        .finally(() => {
          if (!cancelled) setSearchingScript(false);
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [scriptQuery, activeTrack?.lang, lessonId]);

  const handleAskAboutParagraph = (para: ScriptParagraph) => {
    setInputText(
      `Giải thích kỹ đoạn này [${formatCueTime(para.start)}]:\n"${para.text}"\n\n`
    );
    inputRef.current?.focus();
  };

  const createNewConversation = async (): Promise<ChatConversation | null> => {
    setChatError(null);
    try {
      const res = await fetch('/api/chat/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lessonId,
          lessonTitle,
          subtitleLang: activeTrack?.lang || selectedLang,
          subtitleContext: fullContextText,
          model: selectedModel
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const conv: ChatConversation = data.conversation;
      setConversations(prev => [conv, ...prev]);
      setActiveConvId(conv.id);
      setMessages([]);
      return conv;
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Không tạo được hội thoại mới');
      return null;
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    try {
      const res = await fetch(`/api/chat/conversations/${encodeURIComponent(convId)}`, {
        method: 'DELETE'
      });
      if (!res.ok) return;
      setConversations(prev => {
        const remaining = prev.filter(c => c.id !== convId);
        if (activeConvId === convId) {
          setActiveConvId(remaining[0]?.id || null);
        }
        return remaining;
      });
    } catch {
      // Ignore
    }
  };

  const handleSendMessage = async (overrideText?: string) => {
    const content = (overrideText ?? inputText).trim();
    if (!content || sending) return;

    setChatError(null);
    setSending(true);
    if (!overrideText) setInputText('');

    try {
      let targetConvId = activeConvId;
      if (!targetConvId) {
        const created = await createNewConversation();
        if (!created) {
          setSending(false);
          if (!overrideText) setInputText(content);
          return;
        }
        targetConvId = created.id;
      }

      const tempUserId = `temp-user-${Date.now()}`;
      const streamAiId = `streaming-ai-${Date.now()}`;
      setMessages(prev => [
        ...prev,
        {
          id: tempUserId,
          conversationId: targetConvId!,
          role: 'user',
          content,
          createdAt: new Date().toISOString()
        }
      ]);

      const res = await fetch(`/api/chat/conversations/${encodeURIComponent(targetConvId)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, model: selectedModel, stream: true })
      });

      if (!res.ok || !res.body) {
        let errMsg = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson.error) errMsg = errJson.error;
        } catch {
          // Ignore parse errors
        }
        setMessages(prev => prev.filter(m => m.id !== tempUserId));
        if (!overrideText) setInputText(content);
        throw new Error(errMsg);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let streamStarted = false;

      const processEvent = (ev: any) => {
        if (ev.type === 'start') {
          if (ev.userMessage) {
            setMessages(prev => [
              ...prev.filter(m => m.id !== tempUserId),
              ev.userMessage
            ]);
          }
          if (ev.conversation) {
            setConversations(prev => {
              const others = prev.filter(c => c.id !== ev.conversation.id);
              return [ev.conversation, ...others];
            });
          }
        } else if (ev.type === 'delta' && ev.content) {
          if (!streamStarted) {
            streamStarted = true;
            setMessages(prev => [
              ...prev,
              {
                id: streamAiId,
                conversationId: targetConvId!,
                role: 'assistant',
                content: ev.content,
                createdAt: new Date().toISOString()
              }
            ]);
          } else {
            setMessages(prev =>
              prev.map(m => (m.id === streamAiId ? { ...m, content: m.content + ev.content } : m))
            );
          }
        } else if (ev.type === 'done') {
          if (ev.assistantMessage) {
            setMessages(prev => [
              ...prev.filter(m => m.id !== streamAiId),
              ev.assistantMessage
            ]);
          }
          if (ev.conversation) {
            setConversations(prev => {
              const others = prev.filter(c => c.id !== ev.conversation.id);
              return [ev.conversation, ...others];
            });
          }
        } else if (ev.type === 'error') {
          setMessages(prev => prev.filter(m => m.id !== streamAiId));
          throw new Error(ev.error || 'Lỗi stream từ AI');
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sepIdx: number;
        while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
          const rawEvent = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          for (const line of rawEvent.split('\n')) {
            if (!line.startsWith('data:')) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;
            const parsed = JSON.parse(jsonStr);
            processEvent(parsed);
          }
        }
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Lỗi gửi tin nhắn');
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxHeight = 216; // ~10 lines (10 * 20px line-height + 16px vertical padding)
    const nextHeight = Math.max(68, Math.min(el.scrollHeight, maxHeight));
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [inputText]);

  return (
    <aside
      aria-hidden={!isOpen}
      className={`absolute inset-y-0 right-0 z-30 flex flex-col border-l border-white/[0.14] bg-[#0B101D] shadow-2xl w-[92vw] md:w-auto max-w-[96vw] ${
        isOpen ? 'visible opacity-100 pointer-events-auto' : 'invisible opacity-0 pointer-events-none'
      }`}
    >
      {/* Top Header (leaves right room for persistent top-right toggle button) */}
      <div className="flex h-12 items-center justify-between border-b border-white/[0.08] bg-[#0E1526] pl-3.5 pr-[112px]">
        <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
          <MessageSquare className="h-3.5 w-3.5" />
          <span>AI Chat</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleScriptCol}
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
              showScriptCol
                ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                : 'border-white/[0.1] bg-[#070A12] text-slate-300 hover:text-white'
            }`}
            title={showScriptCol ? 'Thu gọn cột Script để chat rộng hơn' : 'Mở cột Script song song'}
          >
            {showScriptCol ? (
              <PanelLeftClose className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            )}
            <span>{showScriptCol ? 'Ẩn Script' : 'Hiện Script'}</span>
          </button>

          {subtitles.length > 1 && (
            <div className="flex rounded border border-white/[0.08] bg-[#070A12] p-0.5 text-[10px] font-semibold">
              {subtitles.map(sub => (
                <button
                  key={sub.lang}
                  type="button"
                  onClick={() => setSelectedLang(sub.lang)}
                  className={`rounded px-1.5 py-0.5 uppercase transition-colors ${
                    activeTrack?.lang === sub.lang
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {sub.lang}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main Content: Side-by-Side 2 Columns on md+ when Script is visible */}
      <div className="flex flex-1 min-h-0 flex-col md:flex-row">
        {/* Left Column: Full-height Paragraph Script */}
        {showScriptCol && (
          <div className="flex max-h-[38%] md:max-h-none md:w-[340px] lg:w-[370px] flex-shrink-0 flex-col border-b md:border-b-0 md:border-r border-white/[0.08] bg-[#090D16] min-h-0">
            <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5 text-[11px] font-medium text-slate-400">
              <span>
                Subtitle {(activeTrack?.lang || selectedLang).toUpperCase()} ({paragraphs.length} đoạn)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAutoFollow(v => !v)}
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                    autoFollow
                      ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                      : 'border-white/[0.08] text-slate-500 hover:text-slate-300'
                  }`}
                  title="Tự động cuộn theo vị trí video"
                >
                  {autoFollow ? 'Theo dõi: Bật' : 'Theo dõi: Tắt'}
                </button>
              </div>
            </div>

            <div className="border-b border-white/[0.06] px-3 py-1.5 bg-[#070A12]">
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 h-3 w-3 text-slate-500" />
                <input
                  type="text"
                  value={scriptQuery}
                  onChange={e => setScriptQuery(e.target.value)}
                  placeholder="Tìm trong subtitle video này..."
                  aria-label="Tìm trong subtitle video này"
                  className="w-full rounded-md border border-white/[0.08] bg-[#0D1322] py-1 pl-7 pr-7 text-[11px] text-slate-200 placeholder-slate-500 outline-none focus:border-amber-500/60"
                />
                {scriptQuery && (
                  <button
                    type="button"
                    onClick={() => setScriptQuery('')}
                    className="absolute right-2 text-slate-500 hover:text-slate-200"
                    title="Xóa tìm kiếm"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 select-text">
              {scriptQuery.trim() ? (
                searchingScript ? (
                  <div className="py-8 text-center text-xs text-slate-400">Đang tìm trong ES...</div>
                ) : scriptHits.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    Không tìm thấy từ khóa này trong video.
                  </div>
                ) : (
                  scriptHits.map(hit => {
                    const seekSec = hit.exactStartTime !== undefined ? hit.exactStartTime : hit.startTime;
                    const plainSnippet = hit.snippet.replace(/<[^>]+>/g, '');
                    return (
                      <div
                        key={hit.id}
                        className="group rounded-lg border border-white/[0.06] bg-[#0D1322] p-2.5 hover:border-amber-500/35 transition-colors"
                      >
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onSeek(seekSec)}
                            className="rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300 hover:bg-amber-500/25"
                            title="Tua tới đoạn này"
                          >
                            {formatCueTime(seekSec)}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleAskAboutParagraph({ start: seekSec, text: plainSnippet })
                            }
                            className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-amber-500/20"
                          >
                            Hỏi AI
                          </button>
                        </div>
                        <div
                          onClick={() => onSeek(seekSec)}
                          className="cursor-pointer text-[12px] leading-relaxed text-slate-300 [&_mark]:rounded [&_mark]:bg-amber-500/25 [&_mark]:px-0.5 [&_mark]:text-amber-200"
                          dangerouslySetInnerHTML={{ __html: hit.snippet }}
                        />
                      </div>
                    );
                  })
                )
              ) : loadingScript ? (
                <div className="py-8 text-center text-xs text-slate-400">Đang tải script...</div>
              ) : paragraphs.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  Video này chưa có phụ đề.
                </div>
              ) : (
                paragraphs.map((para, idx) => {
                  const isActive = idx === activeParaIdx;
                  return (
                    <div
                      key={`${para.start}-${idx}`}
                      ref={el => {
                        paraRefs.current[idx] = el;
                      }}
                      className={`group rounded-lg p-1.5 -mx-1.5 border transition-colors ${
                        isActive
                          ? 'border-amber-500/35 bg-amber-500/10'
                          : 'border-transparent hover:bg-white/[0.03]'
                      }`}
                    >
                      <p className={`text-[12.5px] leading-relaxed ${isActive ? 'text-slate-100' : 'text-slate-200'}`}>
                        <button
                          type="button"
                          onClick={() => onSeek(para.start)}
                          className={`mr-1.5 inline-block rounded px-1.5 py-0.5 font-mono text-[10px] align-baseline transition-colors ${
                            isActive
                              ? 'bg-amber-500 text-slate-950 font-semibold'
                              : 'bg-white/[0.08] text-amber-400 hover:bg-amber-500/20 hover:text-amber-300'
                          }`}
                          title="Tua tới đoạn này"
                        >
                          {formatCueTime(para.start)}
                        </button>
                        {para.text}
                        <button
                          type="button"
                          onClick={() => handleAskAboutParagraph(para)}
                          className="ml-1.5 inline-block rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-amber-500/20 align-baseline"
                          title="Đưa đoạn này vào ô chat AI"
                        >
                          Hỏi AI
                        </button>
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Right Column: Fixed-width Full-height AI Chat */}
        <div className="flex flex-1 md:flex-none w-full md:w-[440px] lg:w-[460px] flex-shrink-0 min-w-0 min-h-0 flex-col bg-[#0B101D]">
          {/* Multi-Conversation Selector Bar */}
          <div className="flex items-center gap-1.5 border-b border-white/[0.06] bg-[#0D1322] px-3 py-2">
            <MessageSquare className="h-3.5 w-3.5 text-amber-400 flex-shrink-0" />
            <select
              value={activeConvId || ''}
              onChange={e => setActiveConvId(e.target.value || null)}
              disabled={loadingConvs || conversations.length === 0}
              aria-label="Chọn cuộc hội thoại"
              className="flex-1 min-w-0 rounded-md border border-white/[0.1] bg-[#070A12] px-2 py-1 text-xs text-slate-200 outline-none focus:border-amber-500/70 truncate"
            >
              {conversations.length === 0 ? (
                <option value="">Hội thoại mới (chưa lưu)</option>
              ) : (
                conversations.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.title} ({c.messageCount ?? 0})
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              onClick={() => createNewConversation()}
              disabled={sending}
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
              title="Tạo cuộc hội thoại mới"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Mới</span>
            </button>

            {activeConvId && (
              <button
                type="button"
                onClick={() => handleDeleteConversation(activeConvId)}
                disabled={sending}
                className="rounded-md border border-white/[0.08] bg-[#070A12] p-1.5 text-slate-400 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
                title="Xóa cuộc hội thoại hiện tại"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Chat Messages */}
          <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3 text-xs">
            {loadingConvs ? (
              <div className="flex h-32 items-center justify-center text-slate-400">
                Đang tải hội thoại...
              </div>
            ) : messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-6 text-center">
                <div className="mb-2 flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
                  <Sparkles className="h-4 w-4" />
                </div>
                <p className="text-xs font-medium text-slate-200">
                  Hỏi AI về nội dung bài học
                </p>
                <p className="mt-0.5 max-w-[290px] text-[11px] text-slate-400">
                  Toàn bộ subtitle đã được nạp sẵn làm context đầu cho cuộc hội thoại này.
                </p>

                <div className="mt-4 flex flex-col gap-1.5 w-full">
                  {[
                    'Tóm tắt các ý chính quan trọng nhất trong bài này',
                    'Giải thích dễ hiểu phần kỹ thuật chính kèm ví dụ thực tế',
                    'Những điểm hay ra thi AWS SAA-C03 từ bài học này là gì?'
                  ].map(prompt => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={sending || loadingScript}
                      onClick={() => handleSendMessage(prompt)}
                      className="rounded-lg border border-white/[0.08] bg-[#0D1322] px-3 py-2 text-left text-[11px] text-slate-300 transition-colors hover:border-amber-500/35 hover:bg-amber-500/10 hover:text-amber-100 disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map(msg => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed select-text ${
                      msg.role === 'user'
                        ? 'bg-amber-500/20 border border-amber-500/35 text-amber-50 whitespace-pre-wrap'
                        : 'bg-[#0D1322] border border-white/[0.08] text-slate-200'
                    }`}
                  >
                    {msg.role === 'assistant' ? (
                      <MarkdownMessage content={msg.content} />
                    ) : (
                      msg.content
                    )}
                  </div>
                </div>
              ))
            )}

            {sending && !messages.some(m => m.id.startsWith('streaming-ai-')) && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#0D1322] px-3 py-2 text-xs text-slate-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                  <span>AI đang suy nghĩ...</span>
                </div>
              </div>
            )}

            {chatError && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                {chatError}
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Bottom Composer */}
          <div className="border-t border-white/[0.08] bg-[#0E1526] p-2.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <select
                value={selectedModel}
                onChange={e => handleModelChange(e.target.value)}
                aria-label="Chọn model AI"
                className="rounded border border-white/[0.08] bg-[#090D16] px-2 py-0.5 text-[10px] text-slate-300 outline-none focus:border-amber-500/60"
              >
                {MODEL_OPTIONS.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <span className="text-[10px] text-slate-500">Enter gửi · Shift+Enter xuống dòng</span>
            </div>

            <div className="flex items-stretch gap-2">
              <textarea
                ref={inputRef}
                rows={3}
                value={inputText}
                onChange={e => setInputText(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSendMessage();
                  }
                }}
                placeholder="Hỏi AI về nội dung subtitle..."
                className="min-h-[68px] flex-1 resize-none rounded-lg border border-white/[0.1] bg-[#070A12] px-3 py-2 text-xs leading-5 text-slate-100 placeholder-slate-500 outline-none focus:border-amber-500/70"
              />
              <button
                type="button"
                disabled={sending || !inputText.trim() || loadingScript}
                onClick={() => handleSendMessage()}
                className="inline-flex w-10 flex-shrink-0 items-center justify-center rounded-lg bg-amber-500 text-slate-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
                title="Gửi câu hỏi"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
