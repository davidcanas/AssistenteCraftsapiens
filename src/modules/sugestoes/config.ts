import type { Member } from "oceanic.js";

export const DEFAULT_SUGESTOES_FORUM_ID = "1046099110329057394";
export const SUGESTAO_PREFIX = "sugestoes:";

export const SUGESTAO_MODELO_COPIAR = [
	"Título:",
	"Introdução e Problema:",
	"Causas:",
	"Solução:",
	"Na Prática:",
	"Anexos (se houver):",
].join("\n");

export const DEFAULT_STAFF_ROLE_IDS = [
	"959259258829021255",
	"917900552225054750",
	"901251917991256124",
	"939956623441555558",
];

export interface SugestoesConfig {
	enabled: boolean;
	forumChannelId: string;
	useAI: boolean;
	aiUrl: string | null;
	aiKey: string | null;
	aiModel: string | null;
	staffRoleIds: string[];
	recheckCooldownMs: number;
}

function parseIdList(raw: string | undefined): string[] {
	return (raw ?? "")
		.split(",")
		.map((id) => id.trim())
		.filter((id) => id.length > 0);
}

export function parseSugestoesConfig(env: Record<string, string | undefined> = process.env): SugestoesConfig {
	const enabled = env.SUGESTOES_ENABLED !== "false";
	const forumChannelId = (env.SUGESTOES_FORUM_ID ?? "").trim() || DEFAULT_SUGESTOES_FORUM_ID;
	const aiUrl = (env.AI_URL ?? "").trim() || null;
	const aiKey = (env.AI_KEY ?? "").trim() || null;
	const aiModel = (env.AI_MODEL ?? "").trim() || null;
	const useAI = env.SUGESTOES_USE_AI !== "false" && aiUrl !== null;

	const envRoles = [
		...parseIdList(env.SUGESTOES_STAFF_ROLE_IDS),
		...parseIdList(env.TICKETS_STAFF_ROLE_IDS),
	];
	const staffRoleIds = [...new Set([...DEFAULT_STAFF_ROLE_IDS, ...envRoles])];

	return {
		enabled,
		forumChannelId,
		useAI,
		aiUrl,
		aiKey,
		aiModel,
		staffRoleIds,
		recheckCooldownMs: 15000,
	};
}

export function memberIsSuggestionStaff(
	member: Member | null | undefined,
	config: SugestoesConfig,
	allowedUsers: readonly string[] = [],
): boolean {
	if (!member) {
		return false;
	}
	if (allowedUsers.includes(member.id)) {
		return true;
	}
	if (
		member.permissions.has("ADMINISTRATOR") ||
		member.permissions.has("MANAGE_GUILD") ||
		member.permissions.has("MANAGE_THREADS")
	) {
		return true;
	}
	return member.roles.some((roleId) => config.staffRoleIds.includes(roleId));
}
