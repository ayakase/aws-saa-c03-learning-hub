import { useEffect, useState } from 'react';

export const AI_MODEL_OPTIONS = [
  { id: 'google/gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite', price: '$0.25 / $1.50' },
  { id: 'google/gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', price: '$0.30 / $2.50' },
  { id: 'google/gemini-3-flash-preview', label: 'Gemini 3 Flash', price: '$0.50 / $3.00' },
  { id: 'google/gemini-3.5-flash', label: 'Gemini 3.5 Flash', price: '$1.50 / $9.00' },
  { id: 'google/gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro', price: '$2.00 / $12.00' },
  { id: 'anthropic/claude-haiku-4.5', label: 'Claude Haiku 4.5', price: '$1.00 / $5.00' },
  { id: 'anthropic/claude-sonnet-4.6', label: 'Claude Sonnet 4.6', price: '$3.00 / $15.00' },
  { id: 'anthropic/claude-opus-4.6', label: 'Claude Opus 4.6', price: '$5.00 / $25.00' },
  { id: 'openai/gpt-5-nano', label: 'GPT-5 Nano', price: '$0.05 / $0.40' },
  { id: 'openai/gpt-5.4-nano', label: 'GPT-5.4 Nano', price: '$0.20 / $1.25' },
  { id: 'openai/gpt-5-mini', label: 'GPT-5 Mini', price: '$0.25 / $2.00' },
  { id: 'openai/gpt-5.4-mini', label: 'GPT-5.4 Mini', price: '$0.75 / $4.50' },
  { id: 'openai/gpt-5.5', label: 'GPT-5.5', price: '$5.00 / $30.00' }
] as const;

export type AiModelId = (typeof AI_MODEL_OPTIONS)[number]['id'];

const MODEL_STORAGE_KEY = 'aws_saa_ai_model';
const MODEL_CHANGE_EVENT = 'aws-saa-ai-model-change';
export const DEFAULT_AI_MODEL = AI_MODEL_OPTIONS[0].id;

export function isAiModelId(value: unknown): value is AiModelId {
  return AI_MODEL_OPTIONS.some(option => option.id === value);
}

function readSelectedAiModel(): AiModelId {
  if (typeof window === 'undefined') return DEFAULT_AI_MODEL;
  try {
    const saved = window.localStorage.getItem(MODEL_STORAGE_KEY);
    return isAiModelId(saved) ? saved : DEFAULT_AI_MODEL;
  } catch {
    return DEFAULT_AI_MODEL;
  }
}

export function useSelectedAiModel(): [AiModelId, (model: AiModelId) => void] {
  const [selectedModel, setSelectedModel] = useState(readSelectedAiModel);

  useEffect(() => {
    const syncModel = (event: Event) => {
      const changedModel = event instanceof CustomEvent ? event.detail : null;
      setSelectedModel(isAiModelId(changedModel) ? changedModel : readSelectedAiModel());
    };

    window.addEventListener(MODEL_CHANGE_EVENT, syncModel);
    window.addEventListener('storage', syncModel);
    return () => {
      window.removeEventListener(MODEL_CHANGE_EVENT, syncModel);
      window.removeEventListener('storage', syncModel);
    };
  }, []);

  const chooseModel = (model: AiModelId) => {
    setSelectedModel(model);
    try {
      window.localStorage.setItem(MODEL_STORAGE_KEY, model);
    } catch {
      // Keep the selection usable for this session if storage is unavailable.
    }
    window.dispatchEvent(new CustomEvent(MODEL_CHANGE_EVENT, { detail: model }));
  };

  return [selectedModel, chooseModel];
}
