import crypto from 'node:crypto';

export type AnswerSourceLabel =
  | 'Из базы знаний'
  | 'Из каталога'
  | 'Смешанный ответ'
  | 'Общий ответ';

interface ServiceAccountCredentials {
  clientEmail: string;
  privateKey: string;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

export interface AppendLogInput {
  spreadsheetId: string;
  requestId?: string;
  question: string;
  category: string;
  answerSource: AnswerSourceLabel;
}

export interface AppendLogResult {
  logged: boolean;
  reason?: string;
}

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DEFAULT_LOGS_SHEET = 'Логи';
const DEFAULT_LOG_TIMEZONE = 'Asia/Barnaul';
const LOG_TIMEOUT_MS = 6000;
const MAX_SEEN_REQUEST_IDS = 1000;

let tokenCache: CachedToken | null = null;
const seenRequestIds = new Set<string>();
const seenRequestOrder: string[] = [];

function normalizePrivateKey(rawKey: string): string {
  const trimmed = rawKey.trim().replace(/^"|"$/g, '');
  return trimmed.replace(/\\n/g, '\n');
}

function getServiceAccountCredentials(): ServiceAccountCredentials | null {
  const jsonEnv = (process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!jsonEnv) {
    return null;
  }

  try {
    const parsed = JSON.parse(jsonEnv) as {
      client_email?: unknown;
      private_key?: unknown;
    };
    if (
      typeof parsed.client_email === 'string' &&
      parsed.client_email.trim() &&
      typeof parsed.private_key === 'string' &&
      parsed.private_key.trim()
    ) {
      return {
        clientEmail: parsed.client_email.trim(),
        privateKey: normalizePrivateKey(parsed.private_key),
      };
    }
  } catch {
    return null;
  }

  return null;
}

export function isServiceAccountConfigured(): boolean {
  return getServiceAccountCredentials() !== null;
}

export function getLogsSheetName(): string {
  const envName = (process.env.GOOGLE_SHEETS_LOGS_SHEET || '').trim();
  return envName || DEFAULT_LOGS_SHEET;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function createSignedJwt(credentials: ServiceAccountCredentials): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: credentials.clientEmail,
      scope: SHEETS_SCOPE,
      aud: TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(credentials.privateKey);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export async function getServiceAccountAccessToken(): Promise<string | null> {
  const credentials = getServiceAccountCredentials();
  if (!credentials) {
    return null;
  }

  if (tokenCache && tokenCache.expiresAtMs - 60_000 > Date.now()) {
    return tokenCache.accessToken;
  }

  const assertion = createSignedJwt(credentials);
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), LOG_TIMEOUT_MS);

  try {
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`OAuth token exchange failed with status ${response.status}`);
    }

    const data = (await response.json()) as {
      access_token?: unknown;
      expires_in?: unknown;
    };

    if (typeof data.access_token !== 'string' || !data.access_token) {
      throw new Error('OAuth token response missing access_token');
    }

    const expiresInSec =
      typeof data.expires_in === 'number' && data.expires_in > 0 ? data.expires_in : 3600;

    tokenCache = {
      accessToken: data.access_token,
      expiresAtMs: Date.now() + expiresInSec * 1000,
    };

    return tokenCache.accessToken;
  } finally {
    clearTimeout(timeoutId);
  }
}

function formatLogTimestamp(): string {
  const timeZone = (process.env.LOG_TIMEZONE || DEFAULT_LOG_TIMEZONE).trim();
  try {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());
  } catch {
    return new Date().toISOString().replace('T', ' ').slice(0, 19);
  }
}

function rememberRequestId(requestId: string): boolean {
  if (seenRequestIds.has(requestId)) {
    return false;
  }
  seenRequestIds.add(requestId);
  seenRequestOrder.push(requestId);
  if (seenRequestOrder.length > MAX_SEEN_REQUEST_IDS) {
    const oldest = seenRequestOrder.shift();
    if (oldest) {
      seenRequestIds.delete(oldest);
    }
  }
  return true;
}

export async function appendAnalyticsLog(input: AppendLogInput): Promise<AppendLogResult> {
  if (!input.spreadsheetId || !/^[a-zA-Z0-9_-]+$/.test(input.spreadsheetId)) {
    return { logged: false, reason: 'missing_spreadsheet_id' };
  }

  if (!isServiceAccountConfigured()) {
    return { logged: false, reason: 'missing_service_account' };
  }

  // Deduplicate repeated requests carrying the same client requestId
  if (input.requestId) {
    const normalizedId = input.requestId.trim().slice(0, 128);
    if (normalizedId && !rememberRequestId(normalizedId)) {
      return { logged: false, reason: 'duplicate_request_skipped' };
    }
  }

  try {
    const accessToken = await getServiceAccountAccessToken();
    if (!accessToken) {
      return { logged: false, reason: 'auth_unavailable' };
    }

    const sheetName = getLogsSheetName().replace(/'/g, "''");
    const range = encodeURIComponent(`'${sheetName}'!A:D`);
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${input.spreadsheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;

    const timestamp = formatLogTimestamp();
    // Clip excessively long question text safely while preserving original meaning
    const questionText = input.question.trim().slice(0, 4000);
    const categoryText = input.category.trim() || 'Общие вопросы';

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), LOG_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          majorDimension: 'ROWS',
          values: [[timestamp, questionText, categoryText, input.answerSource]],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        console.warn(`[sheets-logger] Append failed with HTTP ${response.status}`);
        return { logged: false, reason: `http_${response.status}` };
      }

      return { logged: true };
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (err) {
    const code = err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'append_error';
    console.warn(`[sheets-logger] Analytics write skipped (${code})`);
    return { logged: false, reason: code };
  }
}
