import { useState } from 'react';
import { ArrowRight, Coffee, ExternalLink } from 'lucide-react';
import type { CategoryItem, KnowledgeEntry, MatchedRecommendation, SheetsResponse } from '../types';
import { COFFEE_IMAGES, SUBSCRIPTION_SPOTLIGHT } from '../data/categories';

export type SpotlightTab = 'recommendation' | 'subscription';

interface RecommendationPanelProps {
  activeCategory: CategoryItem;
  activeTab: SpotlightTab;
  onTabChange: (tab: SpotlightTab) => void;
  recommendation: MatchedRecommendation | null;
  sheetsState: SheetsResponse | null;
  onAskPrompt: (prompt: string, categoryId?: CategoryItem['id']) => void;
}

function getCategoryImage(categoryText: string, fallbackImage: string): { src: string; alt: string } {
  const lower = categoryText.toLowerCase();
  if (lower.includes('помол') || lower.includes('завар') || lower.includes('воронк') || lower.includes('турк')) {
    return {
      src: COFFEE_IMAGES.grind,
      alt: 'Молотый кофе и керамическая воронка для заваривания',
    };
  }
  if (lower.includes('подписк')) {
    return {
      src: COFFEE_IMAGES.subscription,
      alt: 'Крафтовые упаковки кофе по подписке',
    };
  }
  if (lower.includes('хранен')) {
    return {
      src: COFFEE_IMAGES.storage,
      alt: 'Банка для хранения свежеобжаренного кофе и чашка эспрессо',
    };
  }
  if (lower.includes('достав') || lower.includes('оплат') || lower.includes('возврат')) {
    return {
      src: COFFEE_IMAGES.subscription,
      alt: 'Подготовленная коробка с заказом кофе',
    };
  }
  return {
    src: fallbackImage,
    alt: 'Свежеобжаренные зёрна кофе',
  };
}

function toSafeHttpUrl(rawUrl?: string): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function findSubscriptionEntry(entries: KnowledgeEntry[]): KnowledgeEntry | null {
  return (
    entries.find((e) =>
      `${e.category} ${e.question} ${e.tags}`.toLowerCase().includes('подписк')
    ) || null
  );
}

export function RecommendationPanel({
  activeCategory,
  activeTab,
  onTabChange,
  recommendation,
  sheetsState,
  onAskPrompt,
}: RecommendationPanelProps) {
  const [imageFailed, setImageFailed] = useState<Record<string, boolean>>({});

  const entries = sheetsState?.entries ?? [];
  const isSheetConnected = Boolean(sheetsState?.configured && !sheetsState?.error && entries.length > 0);
  const subscriptionEntry = isSheetConnected ? findSubscriptionEntry(entries) : null;

  const isSubscriptionView = activeTab === 'subscription';

  // Derive media and copy strictly from real sheet data or non-fabricated editorial guides
  const visual = isSubscriptionView
    ? { src: SUBSCRIPTION_SPOTLIGHT.image, alt: SUBSCRIPTION_SPOTLIGHT.imageAlt }
    : recommendation
    ? getCategoryImage(recommendation.category, activeCategory.image)
    : { src: activeCategory.image, alt: activeCategory.imageAlt };

  const showFallback = Boolean(imageFailed[visual.src]);

  return (
    <aside
      aria-label="Карточка рекомендации или подписки"
      className="flex h-full min-h-0 flex-col bg-[#F3ECE1]/60 px-3.5 py-4 sm:px-5 sm:py-6 lg:border-l lg:border-[#E2D6C3]"
    >
      {/* Clean segmented control */}
      <div
        role="tablist"
        aria-label="Режим карточки"
        className="mb-4 grid shrink-0 grid-cols-2 rounded-xl border border-[#E2D6C3] bg-[#EAE0D0] p-1 sm:mb-5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'recommendation'}
          onClick={() => onTabChange('recommendation')}
          className={`min-h-[40px] min-w-0 truncate whitespace-nowrap rounded-lg px-2 py-2 text-[12.5px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#8B5A34] sm:px-3 sm:text-[13px] ${
            activeTab === 'recommendation'
              ? 'bg-[#FFFDF9] text-[#2B1D14] shadow-xs'
              : 'text-[#6C5849] hover:text-[#2B1D14]'
          }`}
        >
          Рекомендация
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'subscription'}
          onClick={() => onTabChange('subscription')}
          className={`min-h-[40px] min-w-0 truncate whitespace-nowrap rounded-lg px-2 py-2 text-[12.5px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#8B5A34] sm:px-3 sm:text-[13px] ${
            activeTab === 'subscription'
              ? 'bg-[#FFFDF9] text-[#2B1D14] shadow-xs'
              : 'text-[#6C5849] hover:text-[#2B1D14]'
          }`}
        >
          Подписка
        </button>
      </div>

      {/* Scrollable card content */}
      <div className="min-h-0 flex-1 overflow-y-auto coffee-scroll pr-0.5">
        <article className="overflow-hidden rounded-2xl border border-[#E2D6C3] bg-[#FFFDF9]">
          {/* Editorial coffee visual with zero-broken-image fallback */}
          <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#EAE0D0]">
            {!showFallback ? (
              <img
                src={visual.src}
                alt={visual.alt}
                referrerPolicy="no-referrer"
                onError={() =>
                  setImageFailed((prev) => ({
                    ...prev,
                    [visual.src]: true,
                  }))
                }
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#EFE5D6] to-[#DFD0BA] p-6 text-center text-[#5C3D28]">
                <Coffee className="h-8 w-8 opacity-75" strokeWidth={1.5} />
                <span className="mt-2 font-display text-lg font-semibold">
                  {isSubscriptionView ? SUBSCRIPTION_SPOTLIGHT.title : activeCategory.cardTitle}
                </span>
              </div>
            )}
          </div>

          <div className="p-5">
            {isSubscriptionView ? (
              <>
                <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[#8B5A34]">
                  <span className="font-medium">
                    {subscriptionEntry ? subscriptionEntry.category : SUBSCRIPTION_SPOTLIGHT.kicker}
                  </span>
                </div>

                <h3 className="mt-2 font-display text-[25px] font-semibold leading-[1.15] text-[#2B1D14]">
                  {subscriptionEntry ? subscriptionEntry.question : SUBSCRIPTION_SPOTLIGHT.title}
                </h3>

                <p className="mt-3 text-[13.5px] leading-[1.6] text-[#564336]">
                  {subscriptionEntry ? subscriptionEntry.answer : SUBSCRIPTION_SPOTLIGHT.summary}
                </p>

                {!subscriptionEntry && (
                  <ul className="mt-4 space-y-2 border-t border-[#EEE5D8] pt-4 text-[13px] text-[#6C5849]">
                    {SUBSCRIPTION_SPOTLIGHT.steps.map((step, i) => (
                      <li key={step} className="flex items-start gap-2.5">
                        <span className="mt-0.5 tabular-nums font-semibold text-[#8B5A34]">
                          0{i + 1}
                        </span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <button
                  type="button"
                  onClick={() => onAskPrompt(SUBSCRIPTION_SPOTLIGHT.actionPrompt, 'subscription')}
                  className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#2B1D14] px-4 py-3 text-center text-[13.5px] font-semibold leading-snug text-[#FAF6F0] transition-colors hover:bg-[#462F20] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5A34]"
                >
                  <span>{SUBSCRIPTION_SPOTLIGHT.actionLabel}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </button>
              </>
            ) : recommendation && recommendation.matchedFromSheet ? (
              <>
                <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[#8B5A34]">
                  <span className="font-medium">{recommendation.category}</span>
                </div>

                <h3 className="mt-2 font-display text-[24px] font-semibold leading-[1.15] text-[#2B1D14]">
                  {recommendation.title}
                </h3>

                <p className="mt-3 text-[13.5px] leading-[1.6] text-[#564336]">
                  {recommendation.summary}
                </p>

                {recommendation.sourceType === 'catalog' && recommendation.price && (
                  <p className="mt-3 text-[15px] font-semibold tabular-nums text-[#2B1D14]">
                    {recommendation.price}
                    {!/250/.test(recommendation.price) && (
                      <span className="ml-1.5 text-[12.5px] font-normal text-[#6C5849]">
                        за 250 г
                      </span>
                    )}
                  </p>
                )}

                {recommendation.tags.length > 0 && (
                  <p className="mt-3 border-t border-[#EEE5D8] pt-3 text-[12px] text-[#6C5849]">
                    {recommendation.tags.join(' · ')}
                  </p>
                )}

                {recommendation.relatedItems.length > 0 && (
                  <div className="mt-4 border-t border-[#EEE5D8] pt-4">
                    <p className="mb-2 text-[12px] font-semibold text-[#6C5849]">
                      {recommendation.sourceType === 'catalog'
                        ? 'Другие подходящие сорта'
                        : 'Похожие вопросы'}
                    </p>
                    <div className="space-y-2">
                      {recommendation.relatedItems.map((item, idx) => (
                        <button
                          key={`${item.question}-${idx}`}
                          type="button"
                          onClick={() => onAskPrompt(item.question)}
                          className="block w-full rounded-xl border border-[#E2D6C3] bg-[#FAF6F0] px-3 py-2.5 text-left transition-colors hover:bg-[#F3ECE1] focus-visible:outline-2 focus-visible:outline-[#8B5A34]"
                        >
                          <span className="block text-[12.5px] font-semibold text-[#2B1D14]">
                            {item.question}
                          </span>
                          <span className="mt-0.5 line-clamp-2 block text-[12px] text-[#6C5849]">
                            {item.answer}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {recommendation.sourceType === 'catalog' && toSafeHttpUrl(recommendation.productUrl) && (
                  <a
                    href={toSafeHttpUrl(recommendation.productUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#CDBAA0] bg-[#FAF6F0] px-4 py-2.5 text-center text-[13.5px] font-semibold leading-snug text-[#2B1D14] transition-colors hover:bg-[#F3ECE1] focus-visible:outline-2 focus-visible:outline-[#8B5A34]"
                  >
                    <span>Перейти к товару</span>
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                  </a>
                )}

                <button
                  type="button"
                  onClick={() =>
                    onAskPrompt(`Расскажите подробнее про: ${recommendation.title}`)
                  }
                  className={`${
                    recommendation.sourceType === 'catalog' && toSafeHttpUrl(recommendation.productUrl)
                      ? 'mt-2.5'
                      : 'mt-5'
                  } flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#2B1D14] px-4 py-3 text-center text-[13.5px] font-semibold leading-snug text-[#FAF6F0] transition-colors hover:bg-[#462F20] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5A34]`}
                >
                  <span>Уточнить детали</span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </button>
              </>
            ) : (
              <>
                <div className="flex items-center gap-1.5 text-[12px] text-[#8B5A34]">
                  <span className="font-medium">{activeCategory.cardKicker}</span>
                </div>

                <h3 className="mt-2 font-display text-[25px] font-semibold leading-[1.15] text-[#2B1D14]">
                  {activeCategory.cardTitle}
                </h3>

                <p className="mt-3 text-[13.5px] leading-[1.6] text-[#564336]">
                  {activeCategory.cardSummary}
                </p>

                <p className="mt-4 border-t border-[#EEE5D8] pt-3.5 text-[12.5px] leading-relaxed text-[#6C5849]">
                  {activeCategory.cardNotes.join(' · ')}
                </p>

                <button
                  type="button"
                  onClick={() =>
                    onAskPrompt(activeCategory.actionPrompt, activeCategory.id)
                  }
                  className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#2B1D14] px-4 py-3 text-center text-[13.5px] font-semibold leading-snug text-[#FAF6F0] transition-colors hover:bg-[#462F20] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5A34]"
                >
                  <span>{activeCategory.actionLabel}</span>
                  <ArrowRight className="h-4 w-4 shrink-0" />
                </button>
              </>
            )}
          </div>
        </article>
      </div>
    </aside>
  );
}
