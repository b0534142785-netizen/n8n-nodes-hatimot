import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeProperties,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	fileSourceFields,
	fieldsInputFields,
	orderField,
	REQUEST_STATUSES,
	returnAllFields,
	sendOptions,
	signerValues,
} from './descriptions';
import { fileNameFromTitle, hatimotRequest, parseJson } from './GenericFunctions';

const idField = (
	show: Record<string, string[]>,
	displayName: string,
	description?: string,
): INodeProperties => ({
	displayName,
	name: 'id',
	type: 'string',
	required: true,
	default: '',
	displayOptions: { show },
	description,
});

const REQ = (...operation: string[]) => ({ resource: ['request'], operation });
const TPL = (...operation: string[]) => ({ resource: ['template'], operation });
const WH = (...operation: string[]) => ({ resource: ['webhook'], operation });

export class Hatimot implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'חתימות דיגיטליות',
		name: 'hatimot',
		icon: { light: 'file:hatimot.svg', dark: 'file:hatimot.dark.svg' },
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + " · " + $parameter["resource"]}}',
		description: 'שליחת מסמכים לחתימה דיגיטלית, תבניות, והורדת המסמך החתום',
		defaults: { name: 'חתימות דיגיטליות' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'hatimotApi', required: true }],
		properties: [
			{
				displayName: 'סוג',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'בקשת חתימה', value: 'request' },
					{ name: 'תבנית', value: 'template' },
					{ name: 'התראה', value: 'webhook', description: 'כתובות שמקבלות הודעה כשמשהו קורה' },
				],
				default: 'request',
			},

			// ===== בקשת חתימה =====
			{
				displayName: 'פעולה',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['request'] } },
				options: [
					{
						name: 'יצירה מקובץ',
						value: 'create',
						description: 'שליחת קובץ PDF לחתימה',
						action: 'יצירת בקשת חתימה מקובץ',
					},
					{
						name: 'יצירה מתבנית',
						value: 'createFromTemplate',
						description: 'שליחת תבנית שמורה לחתימה',
						action: 'יצירת בקשת חתימה מתבנית',
					},
					{ name: 'קבלת פרטים', value: 'get', action: 'קבלת פרטים של בקשת חתימה' },
					{ name: 'רשימה', value: 'getAll', action: 'רשימת בקשות חתימה' },
					{
						name: 'ביטול',
						value: 'cancel',
						description: 'רק לבקשה שמחכה לחתימות',
						action: 'ביטול בקשת חתימה',
					},
					{
						name: 'שליחה מחדש',
						value: 'resend',
						description: 'שליחת הקישור שוב (וואטסאפ ומייל) למי שתורו עכשיו ועוד לא חתם',
						action: 'שליחה מחדש של בקשת חתימה',
					},
					{
						name: 'תזכורת',
						value: 'remind',
						description: 'כמו שליחה מחדש, אבל נרשם כתזכורת',
						action: 'תזכורת לחותמים',
					},
					{
						name: 'הארכת תוקף',
						value: 'extend',
						description: 'עובד גם על בקשה שפג תוקפה (מחזיר אותה להמתנה)',
						action: 'הארכת תוקף של בקשת חתימה',
					},
					{
						name: 'היסטוריה',
						value: 'getEvents',
						description: 'כל מה שקרה בבקשה: נשלח, נצפה, נחתם ועוד',
						action: 'היסטוריה של בקשת חתימה',
					},
					{
						name: 'הורדת קובץ',
						value: 'download',
						description: 'המסמך החתום או המקורי, כקובץ',
						action: 'הורדת קובץ של בקשת חתימה',
					},
					{
						name: 'תיעוד מלא',
						value: 'getAudit',
						description: 'החותמים, הזמנים, האימות, האירועים וטביעות הקבצים',
						action: 'תיעוד מלא של בקשת חתימה',
					},
				],
				default: 'create',
			},

			// --- יצירה מקובץ ---
			{
				displayName: 'שם המסמך',
				name: 'title',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'הסכם שירות',
				displayOptions: { show: REQ('create') },
				description: 'הכותרת שהחותמים יראו',
			},
			...fileSourceFields(REQ('create')),

			// --- יצירה מתבנית ---
			{
				displayName: 'תבנית שם או מזהה',
				name: 'templateId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getTemplates' },
				required: true,
				default: '',
				displayOptions: { show: REQ('createFromTemplate') },
				description:
					'בוחרים מהרשימה, או כותבים מזהה בעזרת <a href="https://docs.n8n.io/code/expressions/">ביטוי</a>',
			},
			{
				displayName: 'שם המסמך',
				name: 'title',
				type: 'string',
				default: '',
				displayOptions: { show: REQ('createFromTemplate') },
				description: 'לא חובה. בלי זה, השם של התבנית.',
			},

			// --- חותמים (בשתי הדרכים) ---
			{
				displayName: 'חותמים',
				name: 'signers',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'הוספת חותם',
				required: true,
				default: { signer: [{ name: '' }] },
				displayOptions: { show: REQ('create') },
				description: '1 עד 10 חותמים. המספר של כל חותם (לשדות) לפי הסדר כאן, מתחיל ב-0.',
				options: [{ displayName: 'חותם', name: 'signer', values: signerValues }],
			},
			{
				displayName: 'חותמים לפי תפקיד',
				name: 'roleSigners',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'הוספת חותם',
				required: true,
				default: { signer: [{ name: '' }] },
				displayOptions: { show: REQ('createFromTemplate') },
				description: 'חותם אחד לכל תפקיד בתבנית',
				options: [
					{
						displayName: 'חותם',
						name: 'signer',
						values: [
							{
								displayName: 'תפקיד שם או מזהה',
								name: 'role',
								type: 'options',
								typeOptions: {
									loadOptionsMethod: 'getTemplateRoles',
									loadOptionsDependsOn: ['templateId'],
								},
								default: '',
								description:
									'התפקיד בתבנית (למשל לקוח). בביטוי: המספר של התפקיד, מתחיל ב-0. <a href="https://docs.n8n.io/code/expressions/">ביטויים</a>.',
							},
							...signerValues,
						],
					},
				],
			},
			{
				...orderField(REQ('create')),
			},
			{
				...orderField(REQ('createFromTemplate'), true),
			},
			...fieldsInputFields(REQ('create'), 'מספר החותם'),
			{
				displayName: 'מילוי מראש',
				name: 'prefill',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'הוספת שדה למילוי',
				default: {},
				displayOptions: { show: REQ('createFromTemplate') },
				options: [
					{
						displayName: 'שדה',
						name: 'item',
						values: [
							{
								displayName: 'שדה (מזהה או תווית)',
								name: 'key',
								type: 'string',
								default: '',
								description: 'המזהה או התווית של השדה בתבנית',
							},
							{
								displayName: 'ערך',
								name: 'value',
								type: 'string',
								default: '',
							},
						],
					},
				],
			},
			sendOptions(REQ('create', 'createFromTemplate')),

			// --- פעולות על בקשה קיימת ---
			idField(
				REQ('get', 'cancel', 'resend', 'remind', 'extend', 'getEvents', 'download', 'getAudit'),
				'מזהה הבקשה',
				'ה-id שחזר ביצירת הבקשה, או שהגיע בהתראה',
			),
			{
				displayName: 'סיבת הביטול',
				name: 'reason',
				type: 'string',
				default: '',
				displayOptions: { show: REQ('cancel') },
			},
			{
				displayName: 'מזהה חותם',
				name: 'signerId',
				type: 'string',
				default: '',
				displayOptions: { show: REQ('resend', 'remind') },
				description: 'לא חובה. בלי זה, נשלח לכל מי שתורו עכשיו ועוד לא חתם.',
			},
			{
				displayName: 'דרך השליחה',
				name: 'channel',
				type: 'options',
				options: [
					{ name: 'וואטסאפ ומייל', value: 'both' },
					{ name: 'רק וואטסאפ', value: 'whatsapp' },
					{ name: 'רק מייל', value: 'email' },
				],
				default: 'both',
				displayOptions: { show: REQ('resend', 'remind') },
			},
			{
				displayName: 'כמה ימים להאריך',
				name: 'days',
				type: 'number',
				required: true,
				default: 7,
				typeOptions: { minValue: 1, maxValue: 365 },
				displayOptions: { show: REQ('extend') },
			},
			{
				displayName: 'איזה קובץ',
				name: 'fileType',
				type: 'options',
				options: [
					{ name: 'המסמך החתום', value: 'signed', description: 'רק כשכולם חתמו' },
					{ name: 'המסמך המקורי', value: 'original' },
				],
				default: 'signed',
				displayOptions: { show: REQ('download') },
			},
			{
				displayName: 'שם הקובץ שיוצא מהנוד',
				name: 'binaryPropertyName',
				type: 'string',
				default: 'data',
				required: true,
				displayOptions: { show: REQ('download') },
				description: 'השם שהקובץ (binary) יקבל בתוצאה. בדרך כלל data.',
			},

			// --- רשימה ---
			...returnAllFields(REQ('getAll')),
			{
				displayName: 'סינון',
				name: 'filters',
				type: 'collection',
				placeholder: 'הוספת סינון',
				default: {},
				displayOptions: { show: REQ('getAll') },
				options: [
					{
						displayName: 'מצב',
						name: 'status',
						type: 'multiOptions',
						options: REQUEST_STATUSES,
						default: [],
					},
					{
						displayName: 'חיפוש',
						name: 'q',
						type: 'string',
						default: '',
						description: 'חיפוש בשם המסמך ובשמות החותמים',
					},
					{
						displayName: 'מקור',
						name: 'source',
						type: 'options',
						options: [
							{ name: 'מהאתר', value: 'web' },
							{ name: 'מה-API', value: 'api' },
							{ name: 'מתבנית', value: 'template' },
						],
						default: 'api',
					},
					{
						displayName: 'מזהה חיצוני',
						name: 'externalId',
						type: 'string',
						default: '',
					},
					{
						displayName: 'מזהה תבנית',
						name: 'templateId',
						type: 'string',
						default: '',
					},
					{
						displayName: 'נוצר מתאריך',
						name: 'createdFrom',
						type: 'dateTime',
						default: '',
					},
					{
						displayName: 'נוצר עד תאריך',
						name: 'createdTo',
						type: 'dateTime',
						default: '',
					},
				],
			},

			// ===== תבנית =====
			{
				displayName: 'פעולה',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['template'] } },
				options: [
					{ name: 'יצירה', value: 'create', action: 'יצירת תבנית' },
					{ name: 'קבלת פרטים', value: 'get', action: 'קבלת פרטים של תבנית' },
					{ name: 'רשימה', value: 'getAll', action: 'רשימת תבניות' },
					{ name: 'עדכון', value: 'update', action: 'עדכון תבנית' },
					{ name: 'מחיקה', value: 'delete', action: 'מחיקת תבנית' },
				],
				default: 'create',
			},
			{
				displayName: 'שם התבנית',
				name: 'name',
				type: 'string',
				required: true,
				default: '',
				displayOptions: { show: TPL('create') },
			},
			...fileSourceFields(TPL('create')),
			{
				displayName: 'תפקידים',
				name: 'roles',
				type: 'string',
				typeOptions: { multipleValues: true, multipleValueButtonText: 'הוספת תפקיד' },
				default: [],
				placeholder: 'לקוח',
				displayOptions: { show: TPL('create') },
				description: 'מי חותם על התבנית, לפי הסדר (למשל: לקוח, ערב). המספר של כל תפקיד מתחיל ב-0.',
			},
			{ ...orderField(TPL('create')) },
			...fieldsInputFields(TPL('create'), 'מספר התפקיד'),
			idField(TPL('get', 'update', 'delete'), 'מזהה התבנית'),
			{
				displayName: 'מה לעדכן',
				name: 'updateFields',
				type: 'collection',
				placeholder: 'הוספת שדה לעדכון',
				default: {},
				displayOptions: { show: TPL('update') },
				options: [
					{ displayName: 'שם התבנית', name: 'name', type: 'string', default: '' },
					{
						displayName: 'תפקידים',
						name: 'roles',
						type: 'string',
						typeOptions: { multipleValues: true, multipleValueButtonText: 'הוספת תפקיד' },
						default: [],
					},
					{
						displayName: 'סדר החתימה',
						name: 'order',
						type: 'options',
						options: [
							{ name: 'כולם יחד', value: 'parallel' },
							{ name: 'לפי הסדר', value: 'sequential' },
						],
						default: 'parallel',
					},
					{
						displayName: 'שדות (JSON)',
						name: 'fieldsJson',
						type: 'json',
						default: '[]',
						description: 'כל השדות של התבנית מחדש, בפורמט של ה-API. signer = המספר של התפקיד.',
					},
				],
			},
			...returnAllFields(TPL('getAll')),

			// ===== התראה =====
			{
				displayName: 'פעולה',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['webhook'] } },
				options: [
					{ name: 'רשימה', value: 'getAll', action: 'רשימת התראות' },
					{ name: 'מחיקה', value: 'delete', action: 'מחיקת התראה' },
					{
						name: 'בדיקה',
						value: 'test',
						description: 'שליחת הודעת ping לכתובת',
						action: 'בדיקת התראה',
					},
					{
						name: 'משלוחים אחרונים',
						value: 'getDeliveries',
						description: 'מה נשלח לאחרונה, ואם הצליח',
						action: 'משלוחים אחרונים של התראות',
					},
				],
				default: 'getAll',
			},
			idField(WH('delete', 'test'), 'מזהה ההתראה'),
			{
				displayName: 'כמה',
				name: 'limit',
				type: 'number',
				default: 50,
				typeOptions: { minValue: 1, maxValue: 200 },
				displayOptions: { show: WH('getDeliveries') },
				description: 'המספר המקסימלי של תוצאות',
			},
		],
	};

	methods = {
		loadOptions: {
			async getTemplates(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const res = (await hatimotRequest.call(this, 'GET', '/templates')) as IDataObject;
				const templates = (res?.templates as IDataObject[]) ?? [];
				return templates.map((t) => ({
					name: String(t.name ?? t.id),
					value: String(t.id),
					description: Array.isArray(t.roles) ? `תפקידים: ${t.roles.join(', ')}` : undefined,
				}));
			},
			async getTemplateRoles(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const templateId = this.getCurrentNodeParameter('templateId') as string;
				if (!templateId) return [];
				const t = (await hatimotRequest.call(
					this,
					'GET',
					`/templates/${encodeURIComponent(templateId)}`,
				)) as IDataObject;
				const roles = Array.isArray(t?.roles) ? (t.roles as string[]) : [];
				return roles.map((r, i) => ({ name: `${i + 1}. ${r}`, value: String(i) }));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const result = await runOperation.call(this, resource, operation, i);
				for (const r of result) out.push({ ...r, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					const e = error as { message?: string; description?: string };
					out.push({
						json: { error: e.message ?? String(error), details: e.description ?? null },
						pairedItem: { item: i },
					});
					continue;
				}
				// שגיאה שכבר עטופה (עם ההודעה בעברית) עוברת כמו שהיא
				const wrapped = error as NodeApiError | NodeOperationError;
				if (error instanceof NodeApiError || error instanceof NodeOperationError) throw wrapped;
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [out];
	}
}

// ---------- עזרים ----------

function json(data: unknown): INodeExecutionData[] {
	if (Array.isArray(data)) return data.map((d) => ({ json: d as IDataObject }));
	if (data && typeof data === 'object') return [{ json: data as IDataObject }];
	return [{ json: { result: (data as string) ?? null } }];
}

async function readPdfBase64(this: IExecuteFunctions, i: number): Promise<string> {
	const prop = this.getNodeParameter('binaryPropertyName', i) as string;
	this.helpers.assertBinaryData(i, prop);
	const buffer = await this.helpers.getBinaryDataBuffer(i, prop);
	if (buffer.subarray(0, 4).toString('latin1') !== '%PDF') {
		throw new NodeOperationError(this.getNode(), 'הקובץ שנכנס לנוד אינו PDF', { itemIndex: i });
	}
	if (buffer.length > 3 * 1024 * 1024) {
		throw new NodeOperationError(this.getNode(), 'הקובץ גדול מ-3 מגה', { itemIndex: i });
	}
	return buffer.toString('base64');
}

async function fileBody(this: IExecuteFunctions, i: number): Promise<IDataObject> {
	const source = this.getNodeParameter('fileSource', i) as string;
	if (source === 'url') {
		const url = String(this.getNodeParameter('pdfUrl', i)).trim();
		if (!/^https:\/\//i.test(url)) {
			throw new NodeOperationError(this.getNode(), 'הקישור לקובץ חייב להתחיל ב-https://', {
				itemIndex: i,
			});
		}
		return { pdfUrl: url };
	}
	return { pdfBase64: await readPdfBase64.call(this, i) };
}

function cleanSigner(s: IDataObject): IDataObject {
	const signer: IDataObject = { name: String(s.name ?? '').trim() };
	if (String(s.phone ?? '').trim()) signer.phone = String(s.phone).trim();
	if (String(s.email ?? '').trim()) signer.email = String(s.email).trim();
	signer.otp = s.otp === true;
	const question = String(s.verifyQuestion ?? '').trim();
	const answer = String(s.verifyAnswer ?? '').trim();
	if (question || answer) signer.verify = { question, answer };
	return signer;
}

export function buildFieldsFromList(list: IDataObject[]): IDataObject[] {
	return list.map((f) => {
		const field: IDataObject = {
			type: f.type,
			page: Number(f.page ?? 0),
			x: Number(f.x),
			y: Number(f.y),
			w: Number(f.w),
			h: Number(f.h),
			signer: Number(f.signer) < 0 ? null : Number(f.signer ?? 0),
		};
		if (f.required === 'yes') field.required = true;
		if (f.required === 'no') field.required = false;
		if (String(f.id ?? '').trim()) field.id = String(f.id).trim();
		if (String(f.label ?? '').trim()) field.label = String(f.label).trim();
		const value = String(f.value ?? '');
		if (value !== '') field.value = f.type === 'checkbox' ? value.trim() === 'true' : value;
		return field;
	});
}

function readFields(this: IExecuteFunctions, i: number): IDataObject[] | undefined {
	const mode = this.getNodeParameter('fieldsMode', i, 'none') as string;
	if (mode === 'list') {
		const raw = this.getNodeParameter('fields', i, {}) as IDataObject;
		const list = (raw.field as IDataObject[]) ?? [];
		return list.length ? buildFieldsFromList(list) : undefined;
	}
	if (mode === 'json') {
		const parsed = parseJson(this, this.getNodeParameter('fieldsJson', i), 'שדות (JSON)', i);
		if (parsed === undefined) return undefined;
		if (!Array.isArray(parsed)) {
			throw new NodeOperationError(this.getNode(), 'השדות (JSON) צריכים להיות רשימה [ ... ]', {
				itemIndex: i,
			});
		}
		return parsed as IDataObject[];
	}
	return undefined;
}

function applySendOptions(
	this: IExecuteFunctions,
	i: number,
	body: IDataObject,
): IDataObject | undefined {
	const options = this.getNodeParameter('options', i, {}) as IDataObject;
	for (const key of ['message', 'webhookUrl', 'externalId']) {
		if (String(options[key] ?? '').trim()) body[key] = String(options[key]).trim();
	}
	// אתר החתימות דורש הודעה לחותמים
	if (!body.message) {
		throw new NodeOperationError(this.getNode(), 'צריך לכתוב הודעה לחותמים (באפשרויות: הודעה לחותמים)', { itemIndex: i });
	}
	for (const key of ['expiresInDays', 'reminderEveryDays']) {
		if (options[key] !== undefined && options[key] !== '') body[key] = Number(options[key]);
	}
	if (options.sendWhatsApp !== undefined) body.sendWhatsApp = options.sendWhatsApp === true;
	if (options.sendEmail !== undefined) body.sendEmail = options.sendEmail === true;
	if (options.metadata !== undefined) {
		const metadata = parseJson(this, options.metadata, 'מידע נוסף (JSON)', i);
		if (metadata && typeof metadata === 'object' && Object.keys(metadata).length) {
			body.metadata = metadata as IDataObject;
		}
	}
	const key = String(options.idempotencyKey ?? '').trim();
	return key ? { 'Idempotency-Key': key } : undefined;
}

async function runOperation(
	this: IExecuteFunctions,
	resource: string,
	operation: string,
	i: number,
): Promise<INodeExecutionData[]> {
	const req = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, extra = {}) =>
		hatimotRequest.call(this, method, path, { itemIndex: i, ...extra });
	const id = () => encodeURIComponent(String(this.getNodeParameter('id', i)).trim());

	if (resource === 'request') {
		switch (operation) {
			case 'create': {
				const signers = (
					((this.getNodeParameter('signers', i, {}) as IDataObject).signer as IDataObject[]) ?? []
				).map(cleanSigner);
				if (!signers.length || signers.some((s) => !s.name)) {
					throw new NodeOperationError(this.getNode(), 'צריך לפחות חותם אחד, ולכל חותם שם', {
						itemIndex: i,
					});
				}
				const body: IDataObject = {
					title: String(this.getNodeParameter('title', i)).trim(),
					...(await fileBody.call(this, i)),
					signers,
					order: this.getNodeParameter('order', i, 'parallel') as string,
				};
				const fields = readFields.call(this, i);
				if (fields) body.fields = fields;
				const headers = applySendOptions.call(this, i, body);
				return json(await req('POST', '/requests', { body, headers }));
			}
			case 'createFromTemplate': {
				const templateId = String(this.getNodeParameter('templateId', i)).trim();
				const rows =
					((this.getNodeParameter('roleSigners', i, {}) as IDataObject).signer as IDataObject[]) ??
					[];
				const signers: IDataObject[] = [];
				rows.forEach((row, n) => {
					const roleRaw = String(row.role ?? '').trim();
					const index = roleRaw === '' ? n : Number(roleRaw);
					if (!Number.isInteger(index) || index < 0) {
						throw new NodeOperationError(
							this.getNode(),
							`התפקיד "${roleRaw}" לא תקין. צריך לבחור מהרשימה, או מספר שמתחיל ב-0.`,
							{ itemIndex: i },
						);
					}
					if (signers[index]) {
						throw new NodeOperationError(
							this.getNode(),
							`יש שני חותמים לאותו תפקיד (${index + 1})`,
							{
								itemIndex: i,
							},
						);
					}
					signers[index] = cleanSigner(row);
				});
				for (let n = 0; n < signers.length; n++) {
					if (!signers[n] || !signers[n].name) {
						throw new NodeOperationError(
							this.getNode(),
							`חסר חותם לתפקיד מספר ${n + 1} בתבנית, או שחסר לו שם`,
							{ itemIndex: i },
						);
					}
				}
				const body: IDataObject = { templateId, signers };
				const title = String(this.getNodeParameter('title', i, '')).trim();
				if (title) body.title = title;
				const order = this.getNodeParameter('order', i, 'template') as string;
				if (order !== 'template') body.order = order;
				const prefillRows =
					((this.getNodeParameter('prefill', i, {}) as IDataObject).item as IDataObject[]) ?? [];
				const prefill: IDataObject = {};
				for (const p of prefillRows) {
					const k = String(p.key ?? '').trim();
					if (k) prefill[k] = String(p.value ?? '');
				}
				if (Object.keys(prefill).length) body.prefill = prefill;
				const headers = applySendOptions.call(this, i, body);
				return json(await req('POST', '/requests', { body, headers }));
			}
			case 'get':
				return json(await req('GET', `/requests/${id()}`));
			case 'getAll': {
				const returnAll = this.getNodeParameter('returnAll', i) as boolean;
				const limit = returnAll ? Infinity : (this.getNodeParameter('limit', i) as number);
				const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
				const qs: IDataObject = {};
				if (Array.isArray(filters.status) && filters.status.length)
					qs.status = filters.status.join(',');
				for (const key of ['q', 'source', 'externalId', 'templateId']) {
					if (String(filters[key] ?? '').trim()) qs[key] = String(filters[key]).trim();
				}
				for (const key of ['createdFrom', 'createdTo']) {
					if (filters[key]) qs[key] = new Date(String(filters[key])).toISOString();
				}
				const all: IDataObject[] = [];
				let cursor: string | null = null;
				do {
					const page = { ...qs, limit: Math.min(100, limit - all.length) } as IDataObject;
					if (cursor) page.cursor = cursor;
					const res = (await req('GET', '/requests', { qs: page })) as IDataObject;
					const list = (res?.requests as IDataObject[]) ?? [];
					all.push(...list);
					cursor = (res?.nextCursor as string) || null;
					if (!list.length) break;
				} while (cursor && all.length < limit);
				return json(all.slice(0, limit === Infinity ? undefined : limit));
			}
			case 'cancel': {
				const reason = String(this.getNodeParameter('reason', i, '')).trim();
				return json(
					await req('POST', `/requests/${id()}/cancel`, { body: reason ? { reason } : {} }),
				);
			}
			case 'resend':
			case 'remind': {
				const body: IDataObject = {};
				const signerId = String(this.getNodeParameter('signerId', i, '')).trim();
				if (signerId) body.signerId = signerId;
				const channel = this.getNodeParameter('channel', i, 'both') as string;
				if (channel === 'whatsapp' || channel === 'email') body.channel = channel;
				return json(await req('POST', `/requests/${id()}/${operation}`, { body }));
			}
			case 'extend': {
				const days = Number(this.getNodeParameter('days', i));
				return json(
					await req('POST', `/requests/${id()}/extend`, { body: { expiresInDays: days } }),
				);
			}
			case 'getEvents': {
				const res = (await req('GET', `/requests/${id()}/events`)) as IDataObject;
				return json((res?.events as IDataObject[]) ?? []);
			}
			case 'getAudit':
				return json(await req('GET', `/requests/${id()}/audit`));
			case 'download': {
				const requestId = id();
				const fileType = this.getNodeParameter('fileType', i) as string;
				const prop = this.getNodeParameter('binaryPropertyName', i) as string;
				const info = (await req('GET', `/requests/${requestId}`)) as IDataObject;
				const res = (await req('GET', `/requests/${requestId}/files/${fileType}`, {
					binary: true,
				})) as { body: unknown };
				const raw = res?.body;
				const buffer = Buffer.isBuffer(raw)
					? raw
					: raw instanceof ArrayBuffer
						? Buffer.from(raw)
						: Buffer.from(String(raw ?? ''), 'binary');
				const fileName = fileNameFromTitle(info?.title, fileType === 'signed' ? ' - חתום' : '');
				const binary = await this.helpers.prepareBinaryData(buffer, fileName, 'application/pdf');
				return [
					{
						json: {
							id: info?.id ?? requestId,
							title: info?.title ?? null,
							status: info?.status ?? null,
							fileType,
							fileName,
							size: buffer.length,
						},
						binary: { [prop]: binary },
					},
				];
			}
		}
	}

	if (resource === 'template') {
		switch (operation) {
			case 'create': {
				const roles = (this.getNodeParameter('roles', i, []) as string[])
					.map((r) => String(r).trim())
					.filter(Boolean);
				const body: IDataObject = {
					name: String(this.getNodeParameter('name', i)).trim(),
					...(await fileBody.call(this, i)),
					order: this.getNodeParameter('order', i, 'parallel') as string,
				};
				if (roles.length) body.roles = roles;
				const fields = readFields.call(this, i);
				if (fields) body.fields = fields;
				return json(await req('POST', '/templates', { body }));
			}
			case 'get':
				return json(await req('GET', `/templates/${id()}`));
			case 'getAll': {
				const res = (await req('GET', '/templates')) as IDataObject;
				const list = (res?.templates as IDataObject[]) ?? [];
				const returnAll = this.getNodeParameter('returnAll', i) as boolean;
				return json(returnAll ? list : list.slice(0, this.getNodeParameter('limit', i) as number));
			}
			case 'update': {
				const u = this.getNodeParameter('updateFields', i, {}) as IDataObject;
				const body: IDataObject = {};
				if (String(u.name ?? '').trim()) body.name = String(u.name).trim();
				if (Array.isArray(u.roles) && u.roles.length)
					body.roles = (u.roles as string[]).map((r) => String(r).trim()).filter(Boolean);
				if (u.order) body.order = u.order;
				if (u.fieldsJson !== undefined) {
					const fields = parseJson(this, u.fieldsJson, 'שדות (JSON)', i);
					if (fields !== undefined) {
						if (!Array.isArray(fields)) {
							throw new NodeOperationError(
								this.getNode(),
								'השדות (JSON) צריכים להיות רשימה [ ... ]',
								{
									itemIndex: i,
								},
							);
						}
						body.fields = fields as IDataObject[];
					}
				}
				if (!Object.keys(body).length) {
					throw new NodeOperationError(this.getNode(), 'לא נבחר שום דבר לעדכון', { itemIndex: i });
				}
				return json(await req('PATCH', `/templates/${id()}`, { body }));
			}
			case 'delete': {
				const templateId = String(this.getNodeParameter('id', i)).trim();
				await req('DELETE', `/templates/${id()}`);
				return json({ deleted: true, id: templateId });
			}
		}
	}

	if (resource === 'webhook') {
		switch (operation) {
			case 'getAll': {
				const res = (await req('GET', '/webhooks')) as IDataObject;
				return json((res?.webhooks as IDataObject[]) ?? []);
			}
			case 'delete': {
				const webhookId = String(this.getNodeParameter('id', i)).trim();
				await req('DELETE', `/webhooks/${id()}`);
				return json({ deleted: true, id: webhookId });
			}
			case 'test':
				return json(await req('POST', `/webhooks/${id()}/test`, { body: {} }));
			case 'getDeliveries': {
				const limit = this.getNodeParameter('limit', i, 50) as number;
				const res = (await req('GET', '/webhooks/deliveries', { qs: { limit } })) as IDataObject;
				return json((res?.deliveries as IDataObject[]) ?? []);
			}
		}
	}

	throw new NodeOperationError(this.getNode(), `הפעולה "${operation}" לא מוכרת`, { itemIndex: i });
}
