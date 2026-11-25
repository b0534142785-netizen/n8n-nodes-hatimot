import { createHmac, timingSafeEqual } from 'crypto';
import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
	NodeApiError,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { hatimotRequest } from '../Hatimot/GenericFunctions';

/** כמה זמן הודעה נחשבת טרייה (שניות). */
const MAX_AGE_SECONDS = 5 * 60;

/** בודק את X-Hatimot-Signature: v1=hex(HMAC_SHA256(secret, `${timestamp}.${raw body}`)). */
export function verifySignature(
	secret: string,
	timestamp: string,
	rawBody: Buffer | string,
	signatureHeader: string,
	nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
	if (!secret || !timestamp || !signatureHeader) return false;
	const ts = Number(timestamp);
	if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > MAX_AGE_SECONDS) return false;
	const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
	const expected = createHmac('sha256', secret)
		.update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), body]))
		.digest('hex');
	// אפשר כמה חתימות מופרדות בפסיק (למשל בזמן החלפת סוד)
	return signatureHeader
		.split(',')
		.map((p) => p.trim())
		.filter((p) => p.startsWith('v1='))
		.some((p) => {
			const got = Buffer.from(p.slice(3), 'utf8');
			const want = Buffer.from(expected, 'utf8');
			return got.length === want.length && timingSafeEqual(got, want);
		});
}

export class HatimotTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'חתימות דיגיטליות - טריגר',
		name: 'hatimotTrigger',
		icon: { light: 'file:hatimot.svg', dark: 'file:hatimot.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'מתחיל תהליך כשמשהו קורה באתר החתימות: מסמך נשלח, נצפה, נחתם, בוטל...',
		defaults: { name: 'חתימות דיגיטליות - טריגר' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'hatimotApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'אין צורך להעתיק כתובת: כשמפעילים את התהליך, הנוד נרשם לבד באתר החתימות, וכשמכבים הוא נמחק משם.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'מתי להתחיל',
				name: 'events',
				type: 'multiOptions',
				required: true,
				options: [
					{ name: 'כל האירועים', value: '*' },
					{ name: 'בקשה נוצרה', value: 'request.created' },
					{ name: 'נשלח לחותם', value: 'signer.sent' },
					{ name: 'חותם פתח את המסמך', value: 'signer.viewed' },
					{ name: 'חותם חתם', value: 'signer.signed' },
					{ name: 'חותם סירב', value: 'signer.declined' },
					{ name: 'נשלחה תזכורת לחותם', value: 'signer.reminded' },
					{ name: 'כולם חתמו (המסמך החתום מוכן)', value: 'request.completed' },
					{ name: 'הבקשה נדחתה', value: 'request.declined' },
					{ name: 'הבקשה בוטלה', value: 'request.cancelled' },
					{ name: 'פג התוקף של הבקשה', value: 'request.expired' },
				],
				default: ['request.completed'],
			},
			{
				displayName: 'אפשרויות',
				name: 'options',
				type: 'collection',
				placeholder: 'הוספת אפשרות',
				default: {},
				options: [
					{
						displayName: 'רק למזהה חיצוני',
						name: 'externalId',
						type: 'string',
						default: '',
						description: 'להמשיך רק כשהאירוע שייך לבקשה עם המזהה החיצוני הזה',
					},
					{
						displayName: 'להמשיך גם בהודעת בדיקה',
						name: 'includePing',
						type: 'boolean',
						default: false,
						description: 'האם להמשיך גם כשמגיעה הודעת בדיקה (ping) מהאתר',
					},
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				const url = this.getNodeWebhookUrl('default');
				const res = (await hatimotRequest.call(this, 'GET', '/webhooks')) as IDataObject;
				const list = (res?.webhooks as IDataObject[]) ?? [];
				const mine = list.find((w) => data.webhookId && String(w.id) === String(data.webhookId));
				if (mine && mine.url === url && data.webhookSecret) return true;
				// התראה ישנה לאותה כתובת בלי סוד שמור: אי אפשר לאמת אותה, לכן מוחקים ויוצרים חדשה
				for (const w of list) {
					if (w.url === url) {
						await hatimotRequest.call(
							this,
							'DELETE',
							`/webhooks/${encodeURIComponent(String(w.id))}`,
						);
					}
				}
				delete data.webhookId;
				delete data.webhookSecret;
				return false;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default');
				let events = this.getNodeParameter('events', []) as string[];
				if (!events.length || events.includes('*')) events = ['*'];
				const res = (await hatimotRequest.call(this, 'POST', '/webhooks', {
					body: { url, events, description: `n8n: ${this.getWorkflow().name ?? ''}`.trim() },
				})) as IDataObject;
				if (!res?.id || !res?.secret) return false;
				const data = this.getWorkflowStaticData('node');
				data.webhookId = String(res.id);
				data.webhookSecret = String(res.secret);
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (data.webhookId) {
					try {
						await hatimotRequest.call(
							this,
							'DELETE',
							`/webhooks/${encodeURIComponent(String(data.webhookId))}`,
						);
					} catch (error) {
						// כבר נמחקה באתר: זה בסדר
						if ((error as NodeApiError).httpCode !== '404') return false;
					}
				}
				delete data.webhookId;
				delete data.webhookSecret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const res = this.getResponseObject();
		const headers = this.getHeaderData() as IDataObject;
		const secret = String(this.getWorkflowStaticData('node').webhookSecret ?? '');

		const body = (this.getBodyData() ?? {}) as IDataObject;
		const raw = (req as unknown as { rawBody?: Buffer | string }).rawBody;
		const rawBody =
			raw !== undefined && raw !== null && String(raw) !== '' ? raw : JSON.stringify(body);

		const ok = verifySignature(
			secret,
			String(headers['x-hatimot-timestamp'] ?? ''),
			rawBody,
			String(headers['x-hatimot-signature'] ?? ''),
		);
		if (!ok) {
			res.status(401).json({ error: 'invalid signature' });
			return { noWebhookResponse: true };
		}

		const options = this.getNodeParameter('options', {}) as IDataObject;
		const event = String(body.event ?? headers['x-hatimot-event'] ?? '');

		if (event === 'ping') {
			if (options.includePing !== true) return { webhookResponse: 'OK' };
		} else {
			const events = this.getNodeParameter('events', []) as string[];
			if (events.length && !events.includes('*') && !events.includes(event)) {
				return { webhookResponse: 'OK' };
			}
		}

		const wantedExternalId = String(options.externalId ?? '').trim();
		if (wantedExternalId) {
			const request = ((body.data as IDataObject)?.request ?? {}) as IDataObject;
			if (String(request.externalId ?? '') !== wantedExternalId) return { webhookResponse: 'OK' };
		}

		return {
			webhookResponse: 'OK',
			workflowData: [this.helpers.returnJsonArray(body)],
		};
	}
}
