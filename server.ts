import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { SYSTEM_INSTRUCTION } from './server/systemInstruction.ts';
import {
  buildCatalogRecommendation,
  classifyQuestionCategory,
  detectAnswerSource,
  extractSpreadsheetId,
  fetchLiveCatalog,
  fetchLiveSheetsKnowledge,
  formatCatalogForPrompt,
  formatKnowledgeForPrompt,
  matchKnowledgeRecommendation,
} from './server/sheets.ts';
import {
  appendAnalyticsLog,
  isServiceAccountConfigured,
} from './server/sheetsLogger.ts';

const PORT = Number(process.env.PORT) || 3000;
const app = express();

app.use(express.json({ limit: '1mb' }));

// Shared Gemini client utility (server-only)
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Не найден GEMINI_API_KEY на сервере. Проверьте настройки секретов.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Health check for Render and monitoring (exposes no secrets or spreadsheet URLs)
app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    sheetsConfigured: Boolean(extractSpreadsheetId()),
    loggingConfigured: isServiceAccountConfigured(),
  });
});

// Downloadable CSV template matching required knowledge base structure
app.get('/api/sheets/template.csv', (_req, res) => {
  const csvContent = [
    '\uFEFFcategory,question,answer,tags',
    'Подбор кофе,"Название и описание сорта из вашего ассортимента","Вставьте реальный вкус, обжарку, способ заваривания, вес и цену из вашего прайса","эспрессо, шоколад, орехи"',
    'Выбор помола,"Какой помол выбрать для турки, эспрессо, воронки и аэропресса?","Укажите ваши доступные варианты помола и рекомендации","помол, турка, воронка, аэропресс"',
    'Подписка на кофе,"Как оформить, поставить на паузу или отменить подписку?","Укажите актуальные условия подписки вашего магазина","подписка, периодичность, пауза"',
    'Хранение кофе,"Как правильно хранить свежеобжаренный кофе?","Укажите рекомендации по срокам и условиям хранения","хранение, зерно, молотый"',
    'Доставка, оплата и возврат,"Условия доставки, оплаты и возврата","Укажите актуальные сроки, тарифы, способы оплаты и правила возврата","доставка, оплата, возврат"',
  ].join('\r\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="coffee-knowledge-template.csv"');
  res.send(csvContent);
});

// Live read of configured knowledge base and catalog (never exposes private sheet URLs or logs)
app.get('/api/sheets', async (_req, res) => {
  try {
    const [knowledge, catalog] = await Promise.all([
      fetchLiveSheetsKnowledge(),
      fetchLiveCatalog(),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: knowledge.configured,
      source: knowledge.source,
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: knowledge.fetchedAt,
      rowCount: knowledge.rowCount,
      categories: knowledge.categories,
      entries: knowledge.entries,
      catalogCount: catalog.rowCount,
      catalog: catalog.entries,
      error: knowledge.error ? 'Не удалось обновить данные магазина.' : null,
    });
  } catch {
    res.status(500).json({
      configured: false,
      source: 'none',
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      catalogCount: 0,
      catalog: [],
      error: 'Ошибка загрузки данных.',
    });
  }
});

// Live read of the «Каталог» sheet only
app.get('/api/catalog', async (_req, res) => {
  try {
    const catalog = await fetchLiveCatalog();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured: catalog.configured,
      fetchedAt: catalog.fetchedAt,
      rowCount: catalog.rowCount,
      entries: catalog.entries,
      error: catalog.error ? 'Не удалось загрузить каталог.' : null,
    });
  } catch {
    res.status(500).json({
      configured: false,
      fetchedAt: null,
      rowCount: 0,
      entries: [],
      error: 'Ошибка загрузки каталога.',
    });
  }
});

interface ChatHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

// Primary chat endpoint: fetches live KB and live «Каталог» on EVERY turn (never passes «Логи» to Gemini)
app.post('/api/chat', async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const activeCategory =
    typeof req.body?.activeCategory === 'string' ? req.body.activeCategory.trim() : '';
  const requestId =
    typeof req.body?.requestId === 'string' ? req.body.requestId.trim().slice(0, 128) : '';
  const rawHistory: ChatHistoryItem[] = Array.isArray(req.body?.history) ? req.body.history : [];

  if (!message) {
    res.status(400).json({ error: 'Сообщение не может быть пустым.' });
    return;
  }

  try {
    // Strictly separate sources: Knowledge Base and Catalog fetched fresh per request; Logs are never read here
    const [sheets, catalog] = await Promise.all([
      fetchLiveSheetsKnowledge(),
      fetchLiveCatalog(),
    ]);

    const knowledgeBlock = formatKnowledgeForPrompt(sheets.entries);
    const catalogBlock = formatCatalogForPrompt(catalog.entries);

    // Build stateless multi-turn conversation replay (limit last 16 messages for clean context)
    const sanitizedHistory = rawHistory
      .filter(
        (item) =>
          item &&
          (item.role === 'user' || item.role === 'assistant') &&
          typeof item.content === 'string' &&
          item.content.trim().length > 0
      )
      .slice(-16);

    const inputSteps: Array<
      | { type: 'user_input'; content: Array<{ type: 'text'; text: string }> }
      | { type: 'model_output'; content: Array<{ type: 'text'; text: string }> }
    > = sanitizedHistory.map((item) =>
      item.role === 'user'
        ? { type: 'user_input', content: [{ type: 'text', text: item.content }] }
        : { type: 'model_output', content: [{ type: 'text', text: item.content }] }
    );

    const categoryHint =
      activeCategory && activeCategory !== 'all'
        ? `Текущая выбранная категория интерфейса: ${activeCategory}\n\n`
        : '';

    const finalTurnText = [
      knowledgeBlock,
      '',
      catalogBlock,
      '',
      `${categoryHint}Запрос клиента:\n${message}`,
    ].join('\n');

    inputSteps.push({
      type: 'user_input',
      content: [{ type: 'text', text: finalTurnText }],
    });

    const ai = getGeminiClient();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: SYSTEM_INSTRUCTION,
      input: inputSteps,
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    });

    const reply = (interaction.output_text || '').trim();
    if (!reply) {
      res.status(502).json({
        error: 'Ассистент не вернул текстовый ответ. Пожалуйста, попробуйте отправить вопрос ещё раз.',
      });
      return;
    }

    const questionCategory = classifyQuestionCategory(message, activeCategory);
    const { sourceLabel, mentionedCatalog } = detectAnswerSource(
      sheets.entries,
      catalog.entries,
      message,
      reply,
      activeCategory
    );

    const recommendation =
      buildCatalogRecommendation(mentionedCatalog) ||
      matchKnowledgeRecommendation(sheets.entries, message, reply, activeCategory);

    // Non-blocking append-only analytics write to «Логи» in RAW mode
    const spreadsheetId = extractSpreadsheetId();
    if (spreadsheetId) {
      await appendAnalyticsLog({
        spreadsheetId,
        requestId,
        question: message,
        category: questionCategory,
        answerSource: sourceLabel,
      });
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      reply,
      recommendation,
      sheetsMeta: {
        configured: sheets.configured,
        rowCount: sheets.rowCount,
        fetchedAt: sheets.fetchedAt,
        error: sheets.error ? 'unavailable' : null,
        source: sheets.source,
      },
    });
  } catch (err) {
    const messageText = err instanceof Error ? err.message : 'Ошибка обращения к модели Gemini.';
    let userFacingError = 'Не удалось получить ответ от консультанта. Попробуйте ещё раз.';
    let statusCode = 502;

    if (
      messageText.includes('API_KEY_INVALID') ||
      messageText.includes('PERMISSION_DENIED') ||
      messageText.includes('GEMINI_API_KEY')
    ) {
      statusCode = 403;
      userFacingError = 'Ошибка ключа API Gemini. Проверьте настройку ключа в разделе Settings > Secrets.';
    } else if (messageText.includes('RESOURCE_EXHAUSTED') || messageText.includes('429')) {
      statusCode = 429;
      userFacingError = 'Превышен лимит запросов к Gemini API. Подождите немного и попробуйте снова.';
    }

    res.status(statusCode).json({ error: userFacingError });
  }
});

// Always return JSON for unmatched /api/* routes
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'Запрошенный метод API не найден.' });
});

// Global Express JSON error handler (prevents HTML error pages on /api/*)
app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.path.startsWith('/api/')) {
    const msg = err instanceof Error ? err.message : 'Внутренняя ошибка сервера.';
    res.status(500).json({ error: msg });
    return;
  }
  next(err);
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
