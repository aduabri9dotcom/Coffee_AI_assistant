import React, { useEffect, useRef } from 'react';
import { Coffee, RotateCcw, SendHorizontal } from 'lucide-react';
import type { CategoryId, ChatMessage } from '../types';
import { QUICK_PROMPTS } from '../data/categories';
import { RichText } from './RichText';

interface ChatPanelProps {
  messages: ChatMessage[];
  inputValue: string;
  onInputChange: (value: string) => void;
  onSendMessage: (text?: string, categoryId?: CategoryId) => void;
  isLoading: boolean;
  onResetConversation: () => void;
  activeCategoryTitle: string;
}

export function ChatPanel({
  messages,
  inputValue,
  onInputChange,
  onSendMessage,
  isLoading,
  onResetConversation,
  activeCategoryTitle,
}: ChatPanelProps) {
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isLoading]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(Math.max(el.scrollHeight, 36), 120);
    el.style.height = `${nextHeight}px`;
  }, [inputValue]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!inputValue.trim() || isLoading) return;
    onSendMessage(inputValue);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!inputValue.trim() || isLoading) return;
      onSendMessage(inputValue);
    }
  };

  return (
    <section
      aria-label="Окно диалога"
      className="flex h-full min-h-0 flex-col bg-[#FAF6F0]"
    >
      {/* Subtle dialog header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E2D6C3] bg-[#FFFDF9]/80 px-3.5 py-2.5 sm:gap-4 sm:px-7 sm:py-3.5">
        <div className="min-w-0">
          <span className="block truncate text-[13px] font-semibold text-[#2B1D14]">
            {activeCategoryTitle}
          </span>
        </div>

        <button
          type="button"
          onClick={onResetConversation}
          disabled={isLoading || messages.length <= 1}
          className="flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1.5 text-[12px] font-medium text-[#6C5849] transition-colors hover:bg-[#F3ECE1] hover:text-[#2B1D14] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[#8B5A34] sm:px-2.5 sm:text-[12.5px]"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
          <span>Сбросить чат</span>
        </button>
      </div>

      {/* Scrollable conversation history */}
      <div className="min-h-0 flex-1 overflow-y-auto coffee-scroll px-4 py-6 sm:px-7">
        <div className="mx-auto flex w-full max-w-[740px] flex-col gap-5">
          {messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            const isWelcome = idx === 0 && msg.role === 'assistant';

            return (
              <div
                key={msg.id}
                className={`animate-message-in flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                {!isUser && (
                  <div
                    aria-hidden="true"
                    className="mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E2D6C3] bg-[#FFFDF9] text-[#5C3D28]"
                  >
                    <Coffee className="h-4 w-4" strokeWidth={1.7} />
                  </div>
                )}

                <div
                  className={`max-w-[88%] sm:max-w-[82%] ${
                    isUser
                      ? 'rounded-2xl rounded-br-sm bg-[#2B1D14] px-5 py-3.5 text-[#FAF6F0]'
                      : msg.isError
                      ? 'rounded-2xl rounded-bl-sm border border-[#D8B4AB] bg-[#FCF4F2] px-5 py-3.5 text-[#6F2C20]'
                      : 'rounded-2xl rounded-bl-sm border border-[#E2D6C3] bg-[#FFFDF9] px-5 py-4 text-[#2B1D14]'
                  }`}
                >
                  {isWelcome && (
                    <p className="mb-1.5 text-[12px] font-medium text-[#8B5A34]">
                      Кофейный консультант
                    </p>
                  )}

                  <RichText text={msg.content} inverted={isUser} />

                  <div
                    className={`mt-2 text-[11.5px] tabular-nums ${
                      isUser ? 'text-[#E9DEC9]/75 text-right' : 'text-[#8C7868]'
                    }`}
                  >
                    {msg.timestamp}
                  </div>
                </div>
              </div>
            );
          })}

          {isLoading && (
            <div className="animate-message-in flex items-start gap-3">
              <div
                aria-hidden="true"
                className="mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E2D6C3] bg-[#FFFDF9] text-[#5C3D28]"
              >
                <Coffee className="h-4 w-4" strokeWidth={1.7} />
              </div>

              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-3 rounded-2xl rounded-bl-sm border border-[#E2D6C3] bg-[#FFFDF9] px-5 py-4 text-[14px] text-[#6C5849]"
              >
                <span>Подбираю ответ</span>
                <span className="flex items-center gap-1" aria-hidden="true">
                  <span className="brewing-dot h-1.5 w-1.5 rounded-full bg-[#8B5A34]" />
                  <span
                    className="brewing-dot h-1.5 w-1.5 rounded-full bg-[#8B5A34]"
                    style={{ animationDelay: '0.18s' }}
                  />
                  <span
                    className="brewing-dot h-1.5 w-1.5 rounded-full bg-[#8B5A34]"
                    style={{ animationDelay: '0.36s' }}
                  />
                </span>
              </div>
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Quick prompts + composer */}
      <div className="shrink-0 border-t border-[#E2D6C3] bg-[#FFFDF9]/90 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-7 sm:pt-3 sm:pb-4">
        <div className="mx-auto w-full max-w-[740px]">
          <div
            className="mb-2.5 grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:gap-2"
            aria-label="Быстрые запросы"
          >
            {QUICK_PROMPTS.map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={isLoading}
                onClick={() => onSendMessage(item.prompt, item.categoryId)}
                className="flex min-h-[40px] min-w-0 items-center justify-center rounded-lg border border-[#DDD1BE] bg-[#FAF6F0] px-2.5 py-2 text-center text-[12px] font-medium leading-tight text-[#2B1D14] transition-colors duration-150 hover:border-[#8B5A34] hover:bg-[#F3ECE1] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[#8B5A34] sm:min-h-0 sm:shrink-0 sm:whitespace-nowrap sm:px-3 sm:py-1.5 sm:text-[12.5px]"
              >
                {item.label}
              </button>
            ))}
          </div>

          <form
            onSubmit={handleSubmit}
            className="flex items-end gap-2 rounded-xl border border-[#D8CBB8] bg-[#FFFDF9] p-1.5 shadow-[0_1px_2px_rgba(43,29,20,0.03)] transition-all duration-150 focus-within:border-[#8B5A34] focus-within:shadow-[0_2px_10px_rgba(43,29,20,0.06)]"
          >
            <label htmlFor="coffee-chat-input" className="sr-only">
              Ваш вопрос консультанту
            </label>
            <textarea
              ref={textareaRef}
              id="coffee-chat-input"
              rows={1}
              value={inputValue}
              onChange={(e) => onInputChange(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isLoading}
              placeholder="Напишите вопрос о кофе…"
              className="max-h-[120px] min-h-[38px] min-w-0 flex-1 resize-none bg-transparent px-2.5 py-[7px] text-[15px] leading-[1.45] text-[#2B1D14] placeholder:text-[#968272] focus:outline-none disabled:opacity-60 sm:min-h-[36px] sm:px-3 sm:text-[14px]"
            />
            <button
              type="submit"
              disabled={isLoading || !inputValue.trim()}
              aria-label="Отправить сообщение"
              className="flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#2B1D14] text-[13px] font-semibold text-[#FAF6F0] transition-colors duration-150 hover:bg-[#462F20] disabled:cursor-not-allowed disabled:bg-[#EAE1D3] disabled:text-[#8B7767] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5A34] sm:h-9 sm:w-auto sm:px-3.5"
            >
              <span className="hidden sm:inline">Отправить</span>
              <SendHorizontal className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
