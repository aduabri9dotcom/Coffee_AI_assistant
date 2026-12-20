import {
  Archive,
  Coffee,
  Compass,
  Repeat,
  SlidersHorizontal,
  Truck,
} from 'lucide-react';
import type { CategoryId, CategoryItem } from '../types';

interface CategorySidebarProps {
  categories: CategoryItem[];
  activeCategory: CategoryId;
  onSelectCategory: (category: CategoryItem, shouldSendPrompt: boolean) => void;
}

const CATEGORY_ICONS: Record<CategoryId, typeof Coffee> = {
  all: Compass,
  selection: Coffee,
  grind: SlidersHorizontal,
  subscription: Repeat,
  storage: Archive,
  delivery: Truck,
};

export function CategorySidebar({
  categories,
  activeCategory,
  onSelectCategory,
}: CategorySidebarProps) {
  return (
    <aside
      aria-label="Категории консультации"
      className="flex h-full flex-col bg-[#F3ECE1]/80 px-3.5 py-5 sm:px-5 sm:py-6 lg:border-r lg:border-[#E2D6C3]"
    >
      <div className="min-h-0 flex-1 overflow-y-auto coffee-scroll pr-1">
        <div className="mb-4 px-1.5 sm:mb-5 sm:px-2">
          <h2 className="font-display text-[22px] font-semibold leading-tight text-[#2B1D14]">
            Темы беседы
          </h2>
          <p className="mt-1 text-[13px] text-[#6C5849]">
            Выберите раздел, чтобы начать или уточнить вопрос
          </p>
        </div>

        <nav className="space-y-1.5" aria-label="Разделы помощи">
          {categories.map((category) => {
            const Icon = CATEGORY_ICONS[category.id];
            const isActive = activeCategory === category.id;

            return (
              <button
                key={category.id}
                type="button"
                onClick={() => onSelectCategory(category, category.id !== 'all')}
                className={`group flex min-h-[48px] w-full items-start gap-3 rounded-xl px-3 py-3 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B5A34] ${
                  isActive
                    ? 'bg-[#2B1D14] text-[#FFFDF9]'
                    : 'text-[#2B1D14] hover:bg-[#E9DEC9]/75'
                }`}
              >
                <span
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 ${
                    isActive
                      ? 'bg-[#FFFDF9]/12 text-[#E9DEC9]'
                      : 'bg-[#FFFDF9] text-[#6C5849] border border-[#E2D6C3] group-hover:text-[#2B1D14]'
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.7} />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold leading-snug lg:truncate">
                    {category.title}
                  </span>
                  <span
                    className={`mt-0.5 block text-[12.5px] leading-snug lg:truncate ${
                      isActive ? 'text-[#E9DEC9]/80' : 'text-[#6C5849]'
                    }`}
                  >
                    {category.subtitle}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}
