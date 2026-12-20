import fs from 'node:fs';
import path from 'node:path';

export interface KnowledgeEntry {
  id: number;
  category: string;
  question: string;
  answer: string;
  tags: string;
}

export interface SheetsFetchResult {
  configured: boolean;
  source: 'env' | 'saved' | 'none';
  sheetUrl: string;
  csvUrl: string;
  fetchedAt: string | null;
  rowCount: number;
  categories: string[];
  entries: KnowledgeEntry[];
  error: string | null;
}

export interface MatchedRecommendation {
  category: string;
  title: string;
  summary: string;
  tags: string[];
  matchedFromSheet: boolean;
  relatedItems: Array<{
    category: string;
    question: string;
    answer: string;
    tags: string;
  }>;
}

const CONFIG_PATH = path.resolve(process.cwd(), '.sheets-config.json');
const ALLOWED_HOSTS = new Set(['docs.google.com', 'spreadsheets.google.com']);

let cachedRuntimeUrl = '';

function loadPersistedUrl(): string {
  if (cachedRuntimeUrl) {
    return cachedRuntimeUrl;
  }
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as { sheetUrl?: string };
      if (typeof parsed.sheetUrl === 'string' && parsed.sheetUrl.trim()) {
        cachedRuntimeUrl = parsed.sheetUrl.trim();
        return cachedRuntimeUrl;
      }
    }
  } catch {
    // Ignore malformed local config file
  }
  return '';
}

export function saveRuntimeSheetUrl(rawUrl: string): void {
  const trimmed = rawUrl.trim();
  cachedRuntimeUrl = trimmed;
  if (!trimmed) {
    if (fs.existsSync(CONFIG_PATH)) {
      fs.unlinkSync(CONFIG_PATH);
    }
    return;
  }
  fs.writeFileSync(CONFIG_PATH, JSON.stringify({ sheetUrl: trimmed }, null, 2), 'utf-8');
}

export function getActiveSheetConfig(): { url: string; source: 'env' | 'saved' | 'none' } {
  const saved = loadPersistedUrl();
  if (saved) {
    return { url: saved, source: 'saved' };
  }
  const envUrl = (process.env.GOOGLE_SHEETS_URL || '').trim();
  if (envUrl) {
    return { url: envUrl, source: 'env' };
  }
  return { url: '', source: 'none' };
}

export function normalizeGoogleSheetsCsvUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Укажите ссылку на Google-таблицу.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Некорректный формат ссылки. Вставьте полную ссылку https://docs.google.com/spreadsheets/...');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Разрешены только защищённые ссылки https://.');
  }

  if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error('Поддерживаются только ссылки на Google Sheets (docs.google.com).');
  }

  // Already a published CSV link
  if (parsed.pathname.includes('/pub') && parsed.searchParams.get('output') === 'csv') {
    return parsed.toString();
  }

  // Already an export?format=csv link
  if (parsed.pathname.includes('/export') && parsed.searchParams.get('format') === 'csv') {
    return parsed.toString();
  }

  // Standard Google Sheets link: /spreadsheets/d/<ID>/...
  const sheetMatch = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (!sheetMatch) {
    throw new Error('Не удалось найти идентификатор таблицы в ссылке. Проверьте ссылку на Google Sheets.');
  }

  const spreadsheetId = sheetMatch[1];
  let gid = parsed.searchParams.get('gid') || '';
  if (!gid && parsed.hash) {
    const hashMatch = parsed.hash.match(/gid=(\d+)/);
    if (hashMatch) {
      gid = hashMatch[1];
    }
  }

  const exportUrl = new URL(`https://docs.google.com/spreadsheets/d/${spreadsheetId}/export`);
  exportUrl.searchParams.set('format', 'csv');
  if (gid) {
    exportUrl.searchParams.set('gid', gid);
  }
  return exportUrl.toString();
}

export function parseCsv(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  const normalized = headers.map((h) => h.toLowerCase().trim());
  for (const candidate of candidates) {
    const idx = normalized.indexOf(candidate);
    if (idx !== -1) return idx;
  }
  return -1;
}

export async function fetchLiveSheetsKnowledge(overrideUrl?: string): Promise<SheetsFetchResult> {
  const active = overrideUrl
    ? { url: overrideUrl.trim(), source: 'saved' as const }
    : getActiveSheetConfig();

  if (!active.url) {
    return {
      configured: false,
      source: 'none',
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      error: null,
    };
  }

  let csvUrl: string;
  try {
    csvUrl = normalizeGoogleSheetsCsvUrl(active.url);
  } catch (err) {
    return {
      configured: true,
      source: active.source,
      sheetUrl: active.url,
      csvUrl: '',
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      error: err instanceof Error ? err.message : 'Некорректная ссылка на таблицу.',
    };
  }

  try {
    const bustUrl = new URL(csvUrl);
    bustUrl.searchParams.set('_ts', String(Date.now()));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);

    const response = await fetch(bustUrl.toString(), {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
        Accept: 'text/csv, text/plain;q=0.9, */*;q=0.8',
      },
      redirect: 'follow',
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      return {
        configured: true,
        source: active.source,
        sheetUrl: active.url,
        csvUrl,
        fetchedAt: null,
        rowCount: 0,
        categories: [],
        entries: [],
        error: `Google Sheets вернул статус ${response.status}. Убедитесь, что открыт доступ по ссылке («Все, у кого есть ссылка — Читатель»).`,
      };
    }

    const contentType = response.headers.get('content-type') || '';
    const body = await response.text();

    // Google redirects private sheets to an HTML login page with 200 OK
    if (contentType.includes('text/html') || body.trim().startsWith('<!DOCTYPE html') || body.includes('accounts.google.com/ServiceLogin')) {
      return {
        configured: true,
        source: active.source,
        sheetUrl: active.url,
        csvUrl,
        fetchedAt: null,
        rowCount: 0,
        categories: [],
        entries: [],
        error: 'Таблица закрыта для чтения. Откройте доступ: «Поделиться» → «Все, у кого есть ссылка» → «Читатель», либо опубликуйте её в формате CSV.',
      };
    }

    const rows = parseCsv(body);
    if (rows.length < 2) {
      return {
        configured: true,
        source: active.source,
        sheetUrl: active.url,
        csvUrl,
        fetchedAt: new Date().toISOString(),
        rowCount: 0,
        categories: [],
        entries: [],
        error: 'Таблица пуста или содержит только строку заголовков.',
      };
    }

    const headers = rows[0];
    const categoryIdx = findColumnIndex(headers, ['category', 'категория']);
    const questionIdx = findColumnIndex(headers, ['question', 'вопрос']);
    const answerIdx = findColumnIndex(headers, ['answer', 'ответ']);
    const tagsIdx = findColumnIndex(headers, ['tags', 'теги', 'тег']);

    if (questionIdx === -1 && answerIdx === -1) {
      return {
        configured: true,
        source: active.source,
        sheetUrl: active.url,
        csvUrl,
        fetchedAt: null,
        rowCount: 0,
        categories: [],
        entries: [],
        error: 'Не найдены обязательные столбцы category, question, answer, tags в первой строке таблицы.',
      };
    }

    const entries: KnowledgeEntry[] = [];
    const categorySet = new Set<string>();

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const category = (categoryIdx >= 0 ? r[categoryIdx] : '') || 'Общее';
      const question = questionIdx >= 0 ? r[questionIdx] || '' : '';
      const answer = answerIdx >= 0 ? r[answerIdx] || '' : '';
      const tags = tagsIdx >= 0 ? r[tagsIdx] || '' : '';

      if (!question && !answer) continue;

      categorySet.add(category);
      entries.push({
        id: i,
        category,
        question,
        answer,
        tags,
      });
    }

    return {
      configured: true,
      source: active.source,
      sheetUrl: active.url,
      csvUrl,
      fetchedAt: new Date().toISOString(),
      rowCount: entries.length,
      categories: Array.from(categorySet),
      entries,
      error: null,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      configured: true,
      source: active.source,
      sheetUrl: active.url,
      csvUrl,
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      error: isAbort
        ? 'Превышено время ожидания ответа от Google Sheets. Попробуйте ещё раз.'
        : `Не удалось загрузить таблицу: ${err instanceof Error ? err.message : 'ошибка сети'}`,
    };
  }
}

export function formatKnowledgeForPrompt(entries: KnowledgeEntry[]): string {
  if (!entries.length) {
    return 'АКТУАЛЬНАЯ БАЗА ЗНАНИЙ (Google Sheets): не подключена или пуста. Если клиент спрашивает о конкретных сортах, ценах, наличии, акциях, условиях подписки, доставки, оплаты или возврата магазина — честно сообщи, что эти данные сейчас не загружены в базу знаний, не придумывай их и предложи обратиться к менеджеру магазина.';
  }

  const lines = entries.map((entry, idx) => {
    const parts = [
      `#${idx + 1}`,
      `category: ${entry.category}`,
      `question: ${entry.question}`,
      `answer: ${entry.answer}`,
      `tags: ${entry.tags || '—'}`,
    ];
    return parts.join(' | ');
  });

  return [
    `АКТУАЛЬНАЯ БАЗА ЗНАНИЙ (Google Sheets, записей: ${entries.length}):`,
    'Опирайся строго на эти данные. Не выдумывай отсутствующие товары, цены или условия.',
    ...lines,
  ].join('\n');
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3);
}

export function matchKnowledgeRecommendation(
  entries: KnowledgeEntry[],
  userMessage: string,
  assistantReply: string,
  activeCategory?: string
): MatchedRecommendation | null {
  if (!entries.length) {
    return null;
  }

  const queryTokens = tokenize(`${userMessage} ${activeCategory || ''}`);
  const replyTokens = tokenize(assistantReply);

  const scored = entries.map((entry) => {
    const haystack = `${entry.category} ${entry.question} ${entry.answer} ${entry.tags}`.toLowerCase();
    let score = 0;

    for (const token of queryTokens) {
      if (entry.tags.toLowerCase().includes(token)) score += 4;
      if (entry.category.toLowerCase().includes(token)) score += 3;
      if (entry.question.toLowerCase().includes(token)) score += 3;
      if (entry.answer.toLowerCase().includes(token)) score += 1;
    }

    for (const token of replyTokens) {
      if (entry.question.toLowerCase().includes(token) && token.length >= 5) score += 1.5;
      if (entry.tags.toLowerCase().includes(token) && token.length >= 5) score += 1.5;
    }

    if (activeCategory && activeCategory !== 'all' && haystack.includes(activeCategory.toLowerCase())) {
      score += 2;
    }

    return { entry, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.filter((item) => item.score > 0).slice(0, 3);
  if (!top.length) {
    return null;
  }

  const primary = top[0].entry;
  const parsedTags = primary.tags
    .split(/[,;|]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 4);

  return {
    category: primary.category,
    title: primary.question,
    summary: primary.answer,
    tags: parsedTags,
    matchedFromSheet: true,
    relatedItems: top.slice(1).map((item) => ({
      category: item.entry.category,
      question: item.entry.question,
      answer: item.entry.answer,
      tags: item.entry.tags,
    })),
  };
}
