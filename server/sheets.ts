import {
  getLogsSheetName,
  getServiceAccountAccessToken,
  isServiceAccountConfigured,
  type AnswerSourceLabel,
} from './sheetsLogger.ts';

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

export interface CatalogFetchResult {
  configured: boolean;
  sheetName: string;
  fetchedAt: string | null;
  rowCount: number;
  entries: CatalogEntry[];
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

const ALLOWED_HOSTS = new Set(['docs.google.com', 'spreadsheets.google.com']);
const DEFAULT_CATALOG_SHEET = 'Каталог';
const FETCH_TIMEOUT_MS = 8000;

export function getActiveSheetConfig(): { url: string; source: 'env' | 'none' } {
  const envUrl = (process.env.GOOGLE_SHEETS_URL || '').trim();
  if (envUrl) {
    return { url: envUrl, source: 'env' };
  }
  return { url: '', source: 'none' };
}

export function getCatalogSheetName(): string {
  const envName = (process.env.GOOGLE_SHEETS_CATALOG_SHEET || '').trim();
  return envName || DEFAULT_CATALOG_SHEET;
}

export function extractSpreadsheetId(rawUrl?: string): string | null {
  const sourceUrl = (rawUrl ?? getActiveSheetConfig().url).trim();
  if (sourceUrl) {
    try {
      const parsed = new URL(sourceUrl);
      if (parsed.protocol === 'https:' && ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
        const match = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
        if (match) {
          return match[1];
        }
      }
    } catch {
      // Fall through to optional GOOGLE_SHEETS_ID
    }
  }

  const envId = (process.env.GOOGLE_SHEETS_ID || '').trim();
  if (envId && /^[a-zA-Z0-9_-]+$/.test(envId)) {
    return envId;
  }

  return null;
}

export function extractGidFromUrl(rawUrl?: string): string {
  const sourceUrl = (rawUrl ?? getActiveSheetConfig().url).trim();
  if (!sourceUrl) {
    return '';
  }
  try {
    const parsed = new URL(sourceUrl);
    if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
      return '';
    }
    const queryGid = parsed.searchParams.get('gid') || '';
    if (queryGid && /^\d+$/.test(queryGid)) {
      return queryGid;
    }
    if (parsed.hash) {
      const hashMatch = parsed.hash.match(/gid=(\d+)/);
      if (hashMatch) {
        return hashMatch[1];
      }
    }
  } catch {
    return '';
  }
  return '';
}

export function normalizeSafeProductUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

interface SpreadsheetTabMeta {
  sheetId: number;
  title: string;
  index: number;
}

function normalizeHeader(header: string): string {
  return header.toLowerCase().replace(/[\s_-]+/g, '_').trim();
}

function normalizeTabTitle(title: string): string {
  return title.toLowerCase().trim();
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  const normalized = headers.map((h) => normalizeHeader(h));
  for (const candidate of candidates) {
    const target = normalizeHeader(candidate);
    const idx = normalized.indexOf(target);
    if (idx !== -1) return idx;
  }
  return -1;
}

function describeSheetsApiError(status: number, context: string): string {
  if (status === 403) {
    return `Нет доступа к ${context} (HTTP 403). Проверьте, что сервисному аккаунту выданы права редактора в таблице и включён Google Sheets API.`;
  }
  if (status === 404) {
    return `Не найден ${context} (HTTP 404). Проверьте GOOGLE_SHEETS_URL и название листа.`;
  }
  if (status === 401) {
    return `Ошибка авторизации Google Sheets API (HTTP 401). Проверьте корректность GOOGLE_SERVICE_ACCOUNT_JSON.`;
  }
  return `Google Sheets API вернул статус ${status} при чтении ${context}.`;
}

async function fetchSpreadsheetTabs(
  spreadsheetId: string,
  accessToken: string
): Promise<{ tabs: SpreadsheetTabMeta[]; error: string | null }> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties(sheetId,title,index)`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        tabs: [],
        error: describeSheetsApiError(response.status, 'метаданных таблицы'),
      };
    }

    const data = (await response.json()) as {
      sheets?: Array<{
        properties?: {
          sheetId?: unknown;
          title?: unknown;
          index?: unknown;
        };
      }>;
    };

    const tabs: SpreadsheetTabMeta[] = [];
    if (Array.isArray(data.sheets)) {
      for (const sheet of data.sheets) {
        const props = sheet?.properties;
        if (typeof props?.title === 'string' && props.title.trim()) {
          tabs.push({
            sheetId: typeof props.sheetId === 'number' ? props.sheetId : -1,
            title: props.title.trim(),
            index: typeof props.index === 'number' ? props.index : tabs.length,
          });
        }
      }
    }

    tabs.sort((a, b) => a.index - b.index);
    return { tabs, error: null };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      tabs: [],
      error: isAbort
        ? 'Превышено время ожидания ответа от Google Sheets API.'
        : 'Не удалось получить структуру таблицы через Google Sheets API.',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export function resolveKnowledgeTabTitle(
  tabs: SpreadsheetTabMeta[],
  gid: string,
  catalogSheetName = getCatalogSheetName(),
  logsSheetName = getLogsSheetName()
): string | null {
  if (!tabs.length) {
    return null;
  }

  const excludedTitles = new Set([
    normalizeTabTitle(catalogSheetName),
    normalizeTabTitle(logsSheetName),
  ]);

  if (gid) {
    const matched = tabs.find((tab) => String(tab.sheetId) === gid);
    if (matched && !excludedTitles.has(normalizeTabTitle(matched.title))) {
      return matched.title;
    }
  }

  const firstContentTab = tabs.find((tab) => !excludedTitles.has(normalizeTabTitle(tab.title)));
  return firstContentTab ? firstContentTab.title : null;
}

async function fetchSheetValues(
  spreadsheetId: string,
  sheetTitle: string,
  rangeSuffix: string,
  accessToken: string
): Promise<{ rows: string[][]; error: string | null }> {
  const escapedTitle = sheetTitle.replace(/'/g, "''");
  const range = encodeURIComponent(`'${escapedTitle}'!${rangeSuffix}`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${range}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        rows: [],
        error: describeSheetsApiError(response.status, `листа «${sheetTitle}»`),
      };
    }

    const data = (await response.json()) as { values?: unknown };
    const rows = Array.isArray(data.values)
      ? data.values
          .map((row) =>
            Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : []
          )
          .filter((row) => row.some((cell) => cell.length > 0))
      : [];

    return { rows, error: null };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      rows: [],
      error: isAbort
        ? `Превышено время ожидания чтения листа «${sheetTitle}».`
        : `Не удалось прочитать лист «${sheetTitle}» через Google Sheets API.`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchLiveSheetsKnowledge(overrideUrl?: string): Promise<SheetsFetchResult> {
  const active = overrideUrl
    ? { url: overrideUrl.trim(), source: 'saved' as const }
    : getActiveSheetConfig();

  const spreadsheetId = extractSpreadsheetId(overrideUrl);
  if (!spreadsheetId) {
    const hasRawUrl = Boolean(active.url);
    return {
      configured: hasRawUrl,
      source: hasRawUrl ? active.source : 'none',
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      error: hasRawUrl
        ? 'Не удалось определить идентификатор таблицы из GOOGLE_SHEETS_URL.'
        : null,
    };
  }

  if (!isServiceAccountConfigured()) {
    return {
      configured: true,
      source: active.url ? active.source : 'env',
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      error: 'Не настроен GOOGLE_SERVICE_ACCOUNT_JSON для авторизованного чтения таблицы.',
    };
  }

  let accessToken: string | null = null;
  try {
    accessToken = await getServiceAccountAccessToken();
  } catch {
    accessToken = null;
  }

  if (!accessToken) {
    return {
      configured: true,
      source: active.url ? active.source : 'env',
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      error: 'Не удалось авторизоваться в Google Sheets API. Проверьте GOOGLE_SERVICE_ACCOUNT_JSON.',
    };
  }

  const gid = extractGidFromUrl(overrideUrl);
  const { tabs, error: tabsError } = await fetchSpreadsheetTabs(spreadsheetId, accessToken);
  if (tabsError) {
    return {
      configured: true,
      source: active.url ? active.source : 'env',
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      error: tabsError,
    };
  }

  const knowledgeTabTitle = resolveKnowledgeTabTitle(tabs, gid);
  if (!knowledgeTabTitle) {
    return {
      configured: true,
      source: active.url ? active.source : 'env',
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      error: 'В таблице не найден лист базы знаний (отличный от «Каталог» и «Логи»).',
    };
  }

  const { rows, error: valuesError } = await fetchSheetValues(
    spreadsheetId,
    knowledgeTabTitle,
    'A:Z',
    accessToken
  );

  if (valuesError) {
    return {
      configured: true,
      source: active.url ? active.source : 'env',
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      error: valuesError,
    };
  }

  if (rows.length < 2) {
    return {
      configured: true,
      source: active.url ? active.source : 'env',
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: new Date().toISOString(),
      rowCount: 0,
      categories: [],
      entries: [],
      error: 'Лист базы знаний пуст или содержит только строку заголовков.',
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
      source: active.url ? active.source : 'env',
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      error: 'Не найдены обязательные столбцы category, question, answer, tags в первой строке листа базы знаний.',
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
    source: active.url ? active.source : 'env',
    sheetUrl: '',
    csvUrl: '',
    fetchedAt: new Date().toISOString(),
    rowCount: entries.length,
    categories: Array.from(categorySet),
    entries,
    error: null,
  };
}

export function parseCatalogRows(rows: string[][], sheetName: string): CatalogFetchResult {
  if (rows.length < 2) {
    return {
      configured: true,
      sheetName,
      fetchedAt: new Date().toISOString(),
      rowCount: 0,
      entries: [],
      error: null,
    };
  }

  const headers = rows[0];
  const nameIdx = findColumnIndex(headers, ['название_сорта', 'название', 'сорт', 'name']);
  const countryIdx = findColumnIndex(headers, ['страна', 'происхождение', 'country']);
  const flavorIdx = findColumnIndex(headers, [
    'вкусовой_профиль',
    'вкус',
    'профиль',
    'flavor_profile',
  ]);
  const priceIdx = findColumnIndex(headers, ['цена', 'стоимость', 'цена_250г', 'price']);
  const urlIdx = findColumnIndex(headers, [
    'ссылка_на_товар',
    'ссылка',
    'url',
    'product_url',
  ]);

  if (nameIdx === -1) {
    return {
      configured: true,
      sheetName,
      fetchedAt: null,
      rowCount: 0,
      entries: [],
      error: `Лист «${sheetName}» не содержит обязательный столбец название_сорта.`,
    };
  }

  const entries: CatalogEntry[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const name = (r[nameIdx] || '').trim();
    if (!name) continue;

    const country = countryIdx >= 0 ? (r[countryIdx] || '').trim() : '';
    const flavorProfile = flavorIdx >= 0 ? (r[flavorIdx] || '').trim() : '';
    const price = priceIdx >= 0 ? (r[priceIdx] || '').trim() : '';
    const rawLink = urlIdx >= 0 ? (r[urlIdx] || '').trim() : '';
    const productUrl = normalizeSafeProductUrl(rawLink);

    entries.push({
      id: i,
      name,
      country,
      flavorProfile,
      price,
      productUrl,
    });
  }

  return {
    configured: true,
    sheetName,
    fetchedAt: new Date().toISOString(),
    rowCount: entries.length,
    entries,
    error: null,
  };
}

export async function fetchLiveCatalog(overrideUrl?: string): Promise<CatalogFetchResult> {
  const sheetName = getCatalogSheetName();
  const spreadsheetId = extractSpreadsheetId(overrideUrl);

  if (!spreadsheetId) {
    return {
      configured: false,
      sheetName,
      fetchedAt: null,
      rowCount: 0,
      entries: [],
      error: null,
    };
  }

  if (!isServiceAccountConfigured()) {
    return {
      configured: true,
      sheetName,
      fetchedAt: null,
      rowCount: 0,
      entries: [],
      error: 'Не настроен GOOGLE_SERVICE_ACCOUNT_JSON для чтения листа «Каталог».',
    };
  }

  let accessToken: string | null = null;
  try {
    accessToken = await getServiceAccountAccessToken();
  } catch {
    accessToken = null;
  }

  if (!accessToken) {
    return {
      configured: true,
      sheetName,
      fetchedAt: null,
      rowCount: 0,
      entries: [],
      error: 'Не удалось авторизоваться в Google Sheets API. Проверьте GOOGLE_SERVICE_ACCOUNT_JSON.',
    };
  }

  const { rows, error } = await fetchSheetValues(spreadsheetId, sheetName, 'A:Z', accessToken);
  if (error) {
    return {
      configured: true,
      sheetName,
      fetchedAt: null,
      rowCount: 0,
      entries: [],
      error,
    };
  }

  return parseCatalogRows(rows, sheetName);
}

export function formatKnowledgeForPrompt(entries: KnowledgeEntry[]): string {
  if (!entries.length) {
    return 'АКТУАЛЬНАЯ БАЗА ЗНАНИЙ (не подключена или пуста). Если клиент спрашивает о конкретных условиях подписки, доставки, оплаты, возврата, наличии или акциях, которых нет ниже — честно сообщи об этом и предложи обратиться к менеджеру магазина.';
  }

  const lines = entries.map((entry, idx) => {
    return [
      `#${idx + 1}`,
      `category: ${entry.category}`,
      `question: ${entry.question}`,
      `answer: ${entry.answer}`,
      `tags: ${entry.tags || '—'}`,
    ].join(' | ');
  });

  return [
    `АКТУАЛЬНАЯ БАЗА ЗНАНИЙ (записей: ${entries.length}):`,
    'Используй этот источник для вопросов о помоле, подписке, хранении, доставке, оплате, возврате и общих правилах магазина. Не выдумывай отсутствующие условия.',
    ...lines,
  ].join('\n');
}

export function formatCatalogForPrompt(entries: CatalogEntry[]): string {
  if (!entries.length) {
    return 'АКТУАЛЬНЫЙ КАТАЛОГ СОРТОВ (лист «Каталог»): данные каталога сейчас не загружены или пусты. Не придумывай названия сортов, цены или ссылки на товары.';
  }

  const lines = entries.map((item, idx) => {
    return [
      `#${idx + 1}`,
      `название_сорта: ${item.name}`,
      `страна: ${item.country || 'не указана'}`,
      `вкусовой_профиль: ${item.flavorProfile || 'не указан'}`,
      `цена_за_250г: ${item.price || 'не указана'}`,
      `ссылка_на_товар: ${item.productUrl || '—'}`,
    ].join(' | ');
  });

  return [
    `АКТУАЛЬНЫЙ КАТАЛОГ СОРТОВ (лист «Каталог», позиций: ${entries.length}):`,
    'Правила работы с каталогом (строго соблюдай):',
    '- При подборе кофе опирайся на этот каталог и учитывай вкусовые предпочтения клиента: кислотность, сладость, плотность и степень обжарки.',
    '- Рекомендуй не более трёх подходящих позиций за один ответ.',
    '- Для каждого рекомендованного сорта указывай название сорта, страну, вкусовой профиль и цену за 250 граммов (как в каталоге).',
    '- Кратко объясняй, почему сорт подходит клиенту.',
    '- Показывай ссылку на товар только если ссылка_на_товар заполнена (не «—»). Оформляй её в виде [Перейти к товару](URL).',
    '- Не придумывай товары, цены и ссылки, которых нет в списке ниже.',
    ...lines,
  ].join('\n');
}

const STOP_TOKENS = new Set([
  'какой',
  'какая',
  'какие',
  'каком',
  'нужен',
  'нужна',
  'нужны',
  'можно',
  'хочу',
  'есть',
  'кофе',
  'скажите',
  'подскажите',
  'пожалуйста',
  'спасибо',
  'расскажите',
  'помогите',
  'подходит',
  'выбрать',
  'узнать',
  'лучше',
  'сколько',
  'когда',
  'будет',
  'очень',
  'этого',
  'после',
  'через',
  'если',
  'для',
  'как',
  'что',
  'или',
  'при',
  'это',
  'все',
  'вам',
  'ваш',
  'вас',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOP_TOKENS.has(token));
}

export function classifyQuestionCategory(userMessage: string, activeCategory?: string): string {
  const lower = userMessage.toLowerCase();

  if (/(возврат|вернуть|претензи|брак|испорчен|обмен)/.test(lower)) {
    return 'Возврат';
  }
  if (/(оплат|карт|сбп|чек|наличн|безнал)/.test(lower)) {
    return 'Оплата';
  }
  if (/(достав|курьер|пвз|почт|сдэк|привез|прид[её]т|срок доставки|стоимость доставки|самовывоз)/.test(lower)) {
    return 'Доставка';
  }
  if (/(подписк|регулярн|пауза|приостанов|отмен.*подписк|периодичност)/.test(lower)) {
    return 'Подписка';
  }
  if (/(хранен|хранит|холодильник|морозилк|свежест|срок годност|выдох|упаковк|банк)/.test(lower)) {
    return 'Хранение';
  }
  if (/(помол|молоть|кофемолк|турк|джезв|эспрессо|воронк|v60|аэропресс|френч|кемекс|гейзер|мокк)/.test(lower)) {
    return 'Выбор помола';
  }
  if (/(подобрать|посовет|сорт|зерн|вкус|кисл|слад|гор[еь]ч|плотн|обжарк|эфиоп|бразил|колумб|кени|арабик|робуст|шоколад|орех|ягод|фрукт|цветоч|декаф|цена|каталог)/.test(lower)) {
    return 'Подбор кофе';
  }

  if (activeCategory && activeCategory !== 'all') {
    const clean = activeCategory.trim();
    if (clean === 'Подписка на кофе') return 'Подписка';
    if (clean === 'Хранение кофе') return 'Хранение';
    if (clean === 'Доставка, оплата и возврат') return 'Доставка и оплата';
    return clean;
  }

  return 'Общие вопросы';
}

function findMentionedCatalogEntries(
  catalogEntries: CatalogEntry[],
  assistantReply: string
): CatalogEntry[] {
  if (!catalogEntries.length || !assistantReply.trim()) {
    return [];
  }

  const replyLower = assistantReply.toLowerCase();
  const matched: CatalogEntry[] = [];

  for (const item of catalogEntries) {
    const nameLower = item.name.toLowerCase().trim();
    if (nameLower && replyLower.includes(nameLower)) {
      matched.push(item);
      continue;
    }

    if (item.productUrl && replyLower.includes(item.productUrl.toLowerCase())) {
      matched.push(item);
      continue;
    }

    const nameTokens = tokenize(item.name);
    if (nameTokens.length >= 2) {
      const hits = nameTokens.filter((t) => replyLower.includes(t)).length;
      if (hits >= Math.min(2, nameTokens.length)) {
        matched.push(item);
      }
    }
  }

  return matched.slice(0, 3);
}

function findMatchedKnowledgeEntries(
  entries: KnowledgeEntry[],
  userMessage: string,
  assistantReply: string,
  activeCategory?: string
): KnowledgeEntry[] {
  if (!entries.length) {
    return [];
  }

  const queryTokens = tokenize(`${userMessage} ${activeCategory && activeCategory !== 'all' ? activeCategory : ''}`);
  const replyTokens = new Set(tokenize(assistantReply));

  const scored = entries.map((entry) => {
    const qLower = entry.question.toLowerCase();
    const aLower = entry.answer.toLowerCase();
    const cLower = entry.category.toLowerCase();
    const tLower = entry.tags.toLowerCase();

    let queryScore = 0;
    let replyAnswerOverlap = 0;

    for (const token of queryTokens) {
      if (tLower.includes(token)) queryScore += 4;
      if (cLower.includes(token)) queryScore += 2.5;
      if (qLower.includes(token)) queryScore += 3;
      if (aLower.includes(token)) queryScore += 1;
    }

    const answerTokens = tokenize(entry.answer);
    for (const token of answerTokens) {
      if (replyTokens.has(token)) {
        replyAnswerOverlap += 1;
      }
    }

    return {
      entry,
      queryScore,
      replyAnswerOverlap,
      totalScore: queryScore + replyAnswerOverlap * 1.6,
    };
  });

  scored.sort((a, b) => b.totalScore - a.totalScore);
  return scored
    .filter((item) => item.replyAnswerOverlap >= 2 || (item.queryScore >= 4 && item.replyAnswerOverlap >= 1))
    .slice(0, 3)
    .map((item) => item.entry);
}

export function detectAnswerSource(
  knowledgeEntries: KnowledgeEntry[],
  catalogEntries: CatalogEntry[],
  userMessage: string,
  assistantReply: string,
  activeCategory?: string
): {
  sourceLabel: AnswerSourceLabel;
  mentionedCatalog: CatalogEntry[];
  matchedKnowledge: KnowledgeEntry[];
} {
  const mentionedCatalog = findMentionedCatalogEntries(catalogEntries, assistantReply);
  const matchedKnowledge = findMatchedKnowledgeEntries(
    knowledgeEntries,
    userMessage,
    assistantReply,
    activeCategory
  );

  const usedCatalog = mentionedCatalog.length > 0;
  const usedKnowledge = matchedKnowledge.length > 0;

  let sourceLabel: AnswerSourceLabel = 'Общий ответ';
  if (usedCatalog && usedKnowledge) {
    sourceLabel = 'Смешанный ответ';
  } else if (usedCatalog) {
    sourceLabel = 'Из каталога';
  } else if (usedKnowledge) {
    sourceLabel = 'Из базы знаний';
  }

  return {
    sourceLabel,
    mentionedCatalog,
    matchedKnowledge,
  };
}

export function buildCatalogRecommendation(
  mentionedCatalog: CatalogEntry[]
): MatchedRecommendation | null {
  if (!mentionedCatalog.length) {
    return null;
  }

  const primary = mentionedCatalog[0];
  const tags = primary.flavorProfile
    .split(/[,;|/]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 4);

  return {
    sourceType: 'catalog',
    category: primary.country ? `Каталог · ${primary.country}` : 'Каталог',
    title: primary.name,
    summary: primary.flavorProfile || 'Свежеобжаренный кофе из актуального каталога.',
    tags,
    country: primary.country || undefined,
    price: primary.price || undefined,
    flavorProfile: primary.flavorProfile || undefined,
    productUrl: primary.productUrl || undefined,
    matchedFromSheet: true,
    relatedItems: mentionedCatalog.slice(1, 3).map((item) => ({
      category: item.country || 'Каталог',
      question: item.name,
      answer: [item.flavorProfile, item.price ? `${item.price} / 250 г` : '']
        .filter(Boolean)
        .join(' · '),
      tags: item.country,
      country: item.country || undefined,
      price: item.price || undefined,
      productUrl: item.productUrl || undefined,
    })),
  };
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
    sourceType: 'knowledge',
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
