import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { SYSTEM_INSTRUCTION } from './server/systemInstruction.ts';
import {
  fetchLiveSheetsKnowledge,
  formatKnowledgeForPrompt,
  matchKnowledgeRecommendation,
  normalizeGoogleSheetsCsvUrl,
  saveRuntimeSheetUrl,
} from './server/sheets.ts';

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

// Downloadable CSV template matching required structure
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

// Live read of configured Google Sheet
app.get('/api/sheets', async (_req, res) => {
  try {
    const result = await fetchLiveSheetsKnowledge();
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  } catch (err) {
    res.status(500).json({
      configured: false,
      source: 'none',
      sheetUrl: '',
      csvUrl: '',
      fetchedAt: null,
      rowCount: 0,
      categories: [],
      entries: [],
      error: err instanceof Error ? err.message : 'Ошибка загрузки Google Sheets.',
    });
  }
});

// Save & validate Google Sheets URL
app.post('/api/sheets/config', async (req, res) => {
  const rawUrl = typeof req.body?.sheetUrl === 'string' ? req.body.sheetUrl.trim() : '';
  if (!rawUrl) {
    res.status(400).json({ error: 'Введите ссылку на Google-таблицу.' });
    return;
  }

  try {
    normalizeGoogleSheetsCsvUrl(rawUrl);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Некорректная ссылка на таблицу.',
    });
    return;
  }

  const testResult = await fetchLiveSheetsKnowledge(rawUrl);
  if (testResult.error) {
    res.status(422).json(testResult);
    return;
  }

  saveRuntimeSheetUrl(rawUrl);
  res.setHeader('Cache-Control', 'no-store');
  res.json(testResult);
});

// Clear saved runtime Google Sheets URL
app.delete('/api/sheets/config', async (_req, res) => {
  saveRuntimeSheetUrl('');
  const result = await fetchLiveSheetsKnowledge();
  res.setHeader('Cache-Control', 'no-store');
  res.json(result);
});

interface ChatHistoryItem {
  role: 'user' | 'assistant';
  content: string;
}

// Primary chat endpoint: fetches live Google Sheets data on EVERY turn
app.post('/api/chat', async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  const activeCategory = typeof req.body?.activeCategory === 'string' ? req.body.activeCategory.trim() : '';
  const rawHistory: ChatHistoryItem[] = Array.isArray(req.body?.history) ? req.body.history : [];

  if (!message) {
    res.status(400).json({ error: 'Сообщение не может быть пустым.' });
    return;
  }

  try {
    // Always fetch fresh Google Sheets rows on every new customer request
    const sheets = await fetchLiveSheetsKnowledge();
    const knowledgeBlock = formatKnowledgeForPrompt(sheets.entries);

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

    const finalTurnText = `${knowledgeBlock}\n\n${categoryHint}Запрос клиента:\n${message}`;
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

    const recommendation = matchKnowledgeRecommendation(
      sheets.entries,
      message,
      reply,
      activeCategory
    );

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      reply,
      recommendation,
      sheetsMeta: {
        configured: sheets.configured,
        rowCount: sheets.rowCount,
        fetchedAt: sheets.fetchedAt,
        error: sheets.error,
        source: sheets.source,
      },
    });
  } catch (err) {
    const messageText = err instanceof Error ? err.message : 'Ошибка обращения к модели Gemini.';
    let userFacingError = messageText;
    let statusCode = 502;

    if (messageText.includes('API_KEY_INVALID') || messageText.includes('PERMISSION_DENIED') || messageText.includes('GEMINI_API_KEY')) {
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
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
