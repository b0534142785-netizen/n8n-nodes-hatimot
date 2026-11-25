import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class HatimotApi implements ICredentialType {
	name = 'hatimotApi';

	displayName = 'חתימות דיגיטליות API';

	icon = 'file:../nodes/Hatimot/hatimot.svg' as const;

	documentationUrl = 'https://github.com/b0534142785-netizen/n8n-nodes-hatimot#readme';

	properties: INodeProperties[] = [
		{
			displayName:
				'את המפתח יוצרים באתר החתימות: מסך "הגדרות" ← "מפתח חדש". המפתח מתחיל ב-hk_ ומוצג רק פעם אחת, לכן מעתיקים אותו מיד.',
			name: 'notice',
			type: 'notice',
			default: '',
		},
		{
			displayName: 'כתובת האתר',
			name: 'baseUrl',
			type: 'string',
			default: '',
			required: true,
			placeholder: 'https://hatimot.vercel.app',
			description: 'הכתובת של אתר החתימות, בלי /api/v1 בסוף',
		},
		{
			displayName: 'מפתח אישי',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			placeholder: 'hk_...',
			description: 'המפתח מהמסך "הגדרות" באתר',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey.trim()}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL:
				'={{ String($credentials.baseUrl || "").trim().replace(/\\/+$/, "").replace(/\\/api\\/v1$/i, "") + "/api/v1" }}',
			url: '/me',
			method: 'GET',
		},
	};
}
