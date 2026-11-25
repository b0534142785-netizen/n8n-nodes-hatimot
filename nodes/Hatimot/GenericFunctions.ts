import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';

export type HatimotContext =
	| IExecuteFunctions
	| ILoadOptionsFunctions
	| IHookFunctions
	| IWebhookFunctions;

export const CREDENTIAL_NAME = 'hatimotApi';

/** כתובת ה-API: בלי "/" בסוף, ועם /api/v1 פעם אחת בלבד. */
export function apiBase(baseUrl: unknown): string {
	const url = String(baseUrl ?? '')
		.trim()
		.replace(/\/+$/, '')
		.replace(/\/api\/v1$/i, '');
	return `${url}/api/v1`;
}

/** הודעות בעברית לפי הקוד, למקרה שהשרת לא שלח הודעה. */
const CODE_MESSAGES: Record<string, string> = {
	unauthorized: 'חסר מפתח אישי',
	invalid_api_key: 'המפתח האישי שגוי או מבוטל',
	account_not_approved: 'החשבון לא מאושר, או שהגישה הוסרה',
	forbidden: 'אין הרשאה לפעולה הזאת',
	not_found: 'לא נמצא (או ששייך לחשבון אחר)',
	validation_error: 'המידע שנשלח לא תקין',
	invalid_pdf: 'הקובץ אינו PDF, או שהוא נעול בסיסמה',
	file_too_large: 'הקובץ גדול מ-3 מגה',
	conflict: 'המצב של המסמך לא מאפשר את הפעולה הזאת',
	drive_disconnected: 'החיבור לגוגל דרייב פג. צריך לחבר אותו מחדש באתר.',
	original_missing: 'הקובץ המקורי נמחק מהדרייב',
	whatsapp_not_configured: 'אין חיבור לוואטסאפ (Green API) באתר',
	whatsapp_failed: 'השליחה בוואטסאפ נכשלה',
	no_channel: 'אין וואטסאפ וגם אין מייל מחובר באתר, ולכן אי אפשר לשלוח',
	email_failed: 'השליחה במייל (Gmail) נכשלה',
	idempotency_in_progress: 'בקשה עם אותו מפתח נגד כפילות עוד רצה. כדאי לנסות שוב בעוד רגע.',
	rate_limited: 'יותר מדי בקשות. כדאי לחכות דקה ולנסות שוב.',
	drive_error: 'תקלה בגוגל דרייב',
	server_error: 'תקלה בשרת של אתר החתימות',
};

interface ApiErrorBody {
	code?: string;
	message?: string;
	field?: string;
}

function decodeBody(data: unknown): unknown {
	if (data instanceof ArrayBuffer) data = Buffer.from(data);
	if (Buffer.isBuffer(data)) data = data.toString('utf8');
	if (typeof data === 'string') {
		try {
			return JSON.parse(data);
		} catch {
			return data;
		}
	}
	return data;
}

type ResponseLike = { status?: number; data?: unknown; body?: unknown; headers?: IDataObject };

/**
 * מוציא את { error: { code, message, field } } מתוך שגיאה של בקשת HTTP.
 * n8n לפעמים עוטף את השגיאה המקורית (NodeApiError), ולכן מחפשים גם בתוך cause ו-errorResponse.
 */
export function extractApiError(error: unknown): {
	status?: number;
	body?: ApiErrorBody;
	retryAfter?: number;
} {
	const candidates: unknown[] = [];
	const queue: unknown[] = [error];
	while (queue.length && candidates.length < 6) {
		const c = queue.shift() as IDataObject | undefined;
		if (!c || typeof c !== 'object') continue;
		candidates.push(c);
		queue.push(c.cause, c.errorResponse, c.reason);
	}
	let response: ResponseLike | undefined;
	let httpCode: unknown;
	for (const c of candidates as Array<{ response?: ResponseLike; httpCode?: unknown }>) {
		if (!response && c.response && typeof c.response === 'object') response = c.response;
		if (httpCode === undefined && c.httpCode) httpCode = c.httpCode;
	}
	const status = Number(response?.status ?? httpCode) || undefined;
	const data = decodeBody(response?.data ?? response?.body);
	let body: ApiErrorBody | undefined;
	if (data && typeof data === 'object' && 'error' in (data as IDataObject)) {
		const inner = (data as IDataObject).error;
		if (inner && typeof inner === 'object') body = inner as ApiErrorBody;
		else if (typeof inner === 'string') body = { message: inner };
	}
	const headers = response?.headers ?? {};
	const retryRaw = headers['retry-after'] ?? headers['Retry-After'];
	const retryAfter = retryRaw !== undefined ? Number(retryRaw) : undefined;
	return { status, body, retryAfter: Number.isFinite(retryAfter) ? retryAfter : undefined };
}

export function toNodeApiError(
	ctx: HatimotContext,
	error: unknown,
	itemIndex?: number,
): NodeApiError {
	const { status, body } = extractApiError(error);
	const code = body?.code;
	let message = body?.message || (code ? CODE_MESSAGES[code] : undefined);
	if (!message) {
		if (status === 401) message = CODE_MESSAGES.invalid_api_key;
		else if (status === 404) message = CODE_MESSAGES.not_found;
		else if (status) message = `אתר החתימות החזיר שגיאה (קוד ${status})`;
		else message = `אין חיבור לאתר החתימות: ${(error as Error)?.message ?? ''}`.trim();
	}
	const parts: string[] = [];
	if (code) parts.push(`קוד: ${code}`);
	if (body?.field) parts.push(`שדה: ${body.field}`);
	if (status) parts.push(`HTTP ${status}`);
	// אובייקט פשוט ולא השגיאה עצמה: NodeApiError שמקבל NodeApiError מחזיר אותו בלי ההודעה שלנו
	const errorResponse: JsonObject = {
		message,
		code: code ?? null,
		field: body?.field ?? null,
		httpCode: status ? String(status) : null,
	};
	return new NodeApiError(ctx.getNode(), errorResponse, {
		itemIndex,
		message,
		description: parts.join(' · ') || undefined,
		httpCode: status ? String(status) : undefined,
	});
}

export interface RequestExtras {
	qs?: IDataObject;
	body?: IDataObject;
	headers?: IDataObject;
	itemIndex?: number;
	/** להורדת קובץ: מחזיר Buffer וכותרות */
	binary?: boolean;
}

/** בקשה ל-API. ב-429 מחכה לפי Retry-After (עד 10 שניות) ומנסה שוב עד פעמיים. */
export async function hatimotRequest(
	this: HatimotContext,
	method: IHttpRequestMethods,
	path: string,
	extras: RequestExtras = {},
): Promise<unknown> {
	const credentials = await this.getCredentials(CREDENTIAL_NAME);
	const options: IHttpRequestOptions = {
		method,
		url: `${apiBase(credentials.baseUrl)}${path}`,
		headers: { Accept: extras.binary ? 'application/pdf' : 'application/json', ...extras.headers },
		qs: extras.qs,
		json: !extras.binary,
	};
	if (extras.body !== undefined) {
		options.body = extras.body;
		options.json = true;
	}
	if (extras.binary) {
		options.encoding = 'arraybuffer';
		options.returnFullResponse = true;
		options.json = false;
	}

	for (let attempt = 0; ; attempt++) {
		try {
			return await this.helpers.httpRequestWithAuthentication.call(this, CREDENTIAL_NAME, options);
		} catch (error) {
			const { status, retryAfter } = extractApiError(error);
			if (status === 429 && attempt < 2) {
				const wait = Math.min(Math.max(retryAfter ?? 2, 1), 10);
				await sleep(wait * 1000);
				continue;
			}
			throw toNodeApiError(this, error, extras.itemIndex);
		}
	}
}

/** שדה JSON מהמשתמש: טקסט או אובייקט. */
export function parseJson(
	ctx: HatimotContext,
	value: unknown,
	fieldName: string,
	itemIndex?: number,
): unknown {
	if (value === undefined || value === null || value === '') return undefined;
	if (typeof value !== 'string') return value;
	try {
		return JSON.parse(value);
	} catch {
		throw new NodeOperationError(ctx.getNode(), `השדה "${fieldName}" אינו JSON תקין`, {
			itemIndex,
		});
	}
}

/** שם קובץ בטוח מהכותרת של המסמך. */
export function fileNameFromTitle(title: unknown, suffix = ''): string {
	const base =
		String(title ?? '')
			.replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.slice(0, 120) || 'document';
	return `${base}${suffix}.pdf`;
}
