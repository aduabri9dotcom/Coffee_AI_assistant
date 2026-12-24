export type CategoryId =
  | 'all'
  | 'selection'
  | 'grind'
  | 'subscription'
  | 'storage'
  | 'delivery';

export interface CategoryItem {
  id: CategoryId;
  title: string;
  subtitle: string;
  starterPrompt: string;
  image: string;
  imageAlt: string;
  cardKicker: string;
  cardTitle: string;
  cardSummary: string;
  cardNotes: string[];
  actionLabel: string;
  actionPrompt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  isError?: boolean;
}

export interface KnowledgeEntry {
  id: number;
  category: string;
  question: string;
  answer: string;
  tags: string;
}

export interface CatalogEntry {
  id: number;
  name: string;
  country: string;
  flavorProfile: string;
  price: string;
  productUrl: string;
}

export interface SheetsResponse {
  configured: boolean;
  source: 'env' | 'saved' | 'none';
  sheetUrl: string;
  csvUrl: string;
  fetchedAt: string | null;
  rowCount: number;
  categories: string[];
  entries: KnowledgeEntry[];
  catalogCount?: number;
  catalog?: CatalogEntry[];
  error: string | null;
}

export interface MatchedRecommendation {
  sourceType?: 'knowledge' | 'catalog';
  category: string;
  title: string;
  summary: string;
  tags: string[];
  country?: string;
  price?: string;
  flavorProfile?: string;
  productUrl?: string;
  matchedFromSheet: boolean;
  relatedItems: Array<{
    category: string;
    question: string;
    answer: string;
    tags: string;
    country?: string;
    price?: string;
    productUrl?: string;
  }>;
}

export interface ChatApiResponse {
  reply: string;
  recommendation: MatchedRecommendation | null;
  sheetsMeta: {
    configured: boolean;
    rowCount: number;
    fetchedAt: string | null;
    error: string | null;
    source: 'env' | 'saved' | 'none';
  };
}
