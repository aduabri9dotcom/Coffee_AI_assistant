import { useCallback, useEffect, useMemo, useState } from 'react';
import { CATEGORIES, WELCOME_MESSAGE } from './data/categories';
import type {
  CategoryId,
  CategoryItem,
  ChatApiResponse,
  ChatMessage,
  MatchedRecommendation,
  SheetsResponse,
} from './types';
import { CategorySidebar } from './components/CategorySidebar';
import { ChatPanel } from './components/ChatPanel';
import { RecommendationPanel, type SpotlightTab } from './components/RecommendationPanel';

type MobilePane = 'categories' | 'chat' | 'card';

function formatNowTime(): string {
  return new Date().toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function createWelcomeMessage(): ChatMessage {
  return {
    id: 'welcome',
    role: 'assistant',
    content: WELCOME_MESSAGE,
    timestamp: formatNowTime(),
  };
}

async function readJsonSafely<T>(response: Response): Promise<T | null> {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    return null;
  }
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export default function App() {
  const [messages, setMessages] = useState<ChatMessage[]>(() => [createWelcomeMessage()]);
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [activeCategoryId, setActiveCategoryId] = useState<CategoryId>('all');
  const [spotlightTab, setSpotlightTab] = useState<SpotlightTab>('recommendation');
  const [recommendation, setRecommendation] = useState<MatchedRecommendation | null>(null);
  const [mobilePane, setMobilePane] = useState<MobilePane>('chat');

  const [sheetsState, setSheetsState] = useState<SheetsResponse | null>(null);

  const activeCategory = useMemo(
    () => CATEGORIES.find((c) => c.id === activeCategoryId) ?? CATEGORIES[0],
    [activeCategoryId]
  );

  const fetchSheets = useCallback(async () => {
    try {
      const response = await fetch('/api/sheets', { cache: 'no-store' });
      const data = await readJsonSafely<SheetsResponse>(response);
      if (data) {
        setSheetsState(data);
      }
    } catch {
      // Keep UI quiet on background read failure
    }
  }, []);

  useEffect(() => {
    void fetchSheets();
  }, [fetchSheets]);

  const handleSendMessage = useCallback(
    async (explicitText?: string, categoryOverride?: CategoryId) => {
      const textToSend = (explicitText ?? inputValue).trim();
      if (!textToSend || isLoading) return;

      const targetCategoryId = categoryOverride ?? activeCategoryId;
      if (categoryOverride) {
        setActiveCategoryId(categoryOverride);
        if (categoryOverride === 'subscription') {
          setSpotlightTab('subscription');
        } else {
          setSpotlightTab('recommendation');
        }
      }

      setMobilePane('chat');

      const userMessage: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: textToSend,
        timestamp: formatNowTime(),
      };

      const historyPayload = messages
        .filter((m) => !m.isError)
        .map((m) => ({ role: m.role, content: m.content }));

      setMessages((prev) => [...prev, userMessage]);
      if (!explicitText || explicitText === inputValue) {
        setInputValue('');
      }
      setIsLoading(true);

      const categoryLabel =
        CATEGORIES.find((c) => c.id === targetCategoryId)?.title ?? 'Все темы';

      const requestId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

      try {
        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: textToSend,
            activeCategory: targetCategoryId === 'all' ? 'all' : categoryLabel,
            history: historyPayload,
            requestId,
          }),
        });

        const data = await readJsonSafely<Partial<ChatApiResponse> & { error?: string }>(response);

        if (!response.ok || !data?.reply) {
          const fallbackError =
            response.status === 502 || response.status === 503 || response.status === 504
              ? 'Сервер не успел обработать запрос. Пожалуйста, отправьте сообщение ещё раз.'
              : 'Не удалось получить ответ от консультанта. Попробуйте ещё раз.';
          throw new Error(data?.error || fallbackError);
        }

        const assistantMessage: ChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: data.reply,
          timestamp: formatNowTime(),
        };

        setMessages((prev) => [...prev, assistantMessage]);

        if (data.recommendation) {
          setRecommendation(data.recommendation);
          if (targetCategoryId === 'subscription') {
            setSpotlightTab('subscription');
          } else {
            setSpotlightTab('recommendation');
          }
        }

        if (data.sheetsMeta) {
          setSheetsState((prev) =>
            prev
              ? {
                  ...prev,
                  configured: data.sheetsMeta!.configured,
                  rowCount: data.sheetsMeta!.rowCount,
                  fetchedAt: data.sheetsMeta!.fetchedAt,
                  error: data.sheetsMeta!.error,
                  source: data.sheetsMeta!.source,
                }
              : null
          );
        }
      } catch (err) {
        const errorText =
          err instanceof Error
            ? err.message
            : 'Произошла ошибка при обращении к серверу. Попробуйте повторить запрос.';
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            content: errorText,
            timestamp: formatNowTime(),
            isError: true,
          },
        ]);
      } finally {
        setIsLoading(false);
      }
    },
    [activeCategoryId, inputValue, isLoading, messages]
  );

  const handleSelectCategory = useCallback(
    (category: CategoryItem, shouldSendPrompt: boolean) => {
      setActiveCategoryId(category.id);
      if (category.id === 'subscription') {
        setSpotlightTab('subscription');
      } else {
        setSpotlightTab('recommendation');
      }

      if (shouldSendPrompt && !isLoading) {
        void handleSendMessage(category.starterPrompt, category.id);
      } else {
        setMobilePane('chat');
      }
    },
    [handleSendMessage, isLoading]
  );

  const handleResetConversation = useCallback(() => {
    setMessages([createWelcomeMessage()]);
    setInputValue('');
    setRecommendation(null);
    setActiveCategoryId('all');
    setSpotlightTab('recommendation');
    setMobilePane('chat');
  }, []);

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#FAF6F0] text-[#2B1D14]">
      {/* Top Bar Contract: Brand wordmark — concise single-line nav links — 1 primary action */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2.5 border-b border-[#E2D6C3] bg-[#FFFDF9] px-3.5 sm:h-16 sm:gap-8 sm:px-7">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setMobilePane('chat');
          }}
          className="font-display min-w-0 truncate text-[19px] font-semibold tracking-tight text-[#2B1D14] min-[390px]:text-[21px] sm:shrink-0 sm:whitespace-nowrap sm:text-[26px]"
        >
          Кофейный консультант
        </a>

        <nav
          aria-label="Основная навигация"
          className="hidden items-center gap-7 text-[14px] font-medium text-[#6C5849] md:flex"
        >
          <button
            type="button"
            onClick={() => {
              setMobilePane('chat');
            }}
            className="shrink-0 whitespace-nowrap transition-colors hover:text-[#2B1D14] hover:underline underline-offset-4"
          >
            Диалог
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveCategoryId('selection');
              setSpotlightTab('recommendation');
              setMobilePane('card');
            }}
            className="shrink-0 whitespace-nowrap transition-colors hover:text-[#2B1D14] hover:underline underline-offset-4"
          >
            Подбор
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveCategoryId('subscription');
              setSpotlightTab('subscription');
              setMobilePane('card');
            }}
            className="shrink-0 whitespace-nowrap transition-colors hover:text-[#2B1D14] hover:underline underline-offset-4"
          >
            Подписка
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveCategoryId('delivery');
              setSpotlightTab('recommendation');
              setMobilePane('card');
            }}
            className="shrink-0 whitespace-nowrap transition-colors hover:text-[#2B1D14] hover:underline underline-offset-4"
          >
            Доставка
          </button>
        </nav>

        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={handleResetConversation}
            className="min-h-[36px] shrink-0 whitespace-nowrap rounded-lg bg-[#2B1D14] px-3 py-1.5 text-[12px] font-semibold text-[#FAF6F0] transition-colors hover:bg-[#462F20] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5A34] sm:px-4 sm:py-2 sm:text-[13px]"
          >
            Новый диалог
          </button>
        </div>
      </header>

      {/* Mobile / tablet compact pane switcher */}
      <div className="grid shrink-0 grid-cols-3 gap-1 border-b border-[#E2D6C3] bg-[#F3ECE1] p-1.5 lg:hidden">
        {(
          [
            { id: 'categories', label: 'Категории' },
            { id: 'chat', label: 'Диалог' },
            { id: 'card', label: 'Карточка' },
          ] as Array<{ id: MobilePane; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMobilePane(tab.id)}
            className={`min-h-[40px] min-w-0 truncate whitespace-nowrap rounded-lg px-2 py-2 text-[12.5px] font-semibold transition-colors sm:px-3 sm:text-[13px] ${
              mobilePane === tab.id
                ? 'bg-[#FFFDF9] text-[#2B1D14] shadow-xs'
                : 'text-[#6C5849] hover:text-[#2B1D14]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Main Three-Zone Workspace */}
      <main className="grid min-h-0 w-full flex-1 grid-cols-1 lg:grid-cols-[276px_minmax(0,1fr)_356px]">
        {/* Zone 1: Category list */}
        <div className={`min-h-0 min-w-0 ${mobilePane === 'categories' ? 'block' : 'hidden'} lg:block`}>
          <CategorySidebar
            categories={CATEGORIES}
            activeCategory={activeCategoryId}
            onSelectCategory={handleSelectCategory}
          />
        </div>

        {/* Zone 2: Conversation window */}
        <div className={`min-h-0 min-w-0 ${mobilePane === 'chat' ? 'block' : 'hidden'} lg:block`}>
          <ChatPanel
            messages={messages}
            inputValue={inputValue}
            onInputChange={setInputValue}
            onSendMessage={(text, catId) => void handleSendMessage(text, catId)}
            isLoading={isLoading}
            onResetConversation={handleResetConversation}
            activeCategoryTitle={activeCategory.title}
          />
        </div>

        {/* Zone 3: Recommended product or subscription card */}
        <div className={`min-h-0 min-w-0 ${mobilePane === 'card' ? 'block' : 'hidden'} lg:block`}>
          <RecommendationPanel
            activeCategory={activeCategory}
            activeTab={spotlightTab}
            onTabChange={setSpotlightTab}
            recommendation={recommendation}
            sheetsState={sheetsState}
            onAskPrompt={(prompt, catId) => void handleSendMessage(prompt, catId)}
          />
        </div>
      </main>
    </div>
  );
}
