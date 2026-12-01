import {
	ComponentInteraction,
	Constants,
	ForumChannel,
	Message,
	MessageFlags,
	PublicThreadChannel,
	type AnyThreadChannel,
	type Interaction,
	type PossiblyUncachedThread,
} from "oceanic.js";
import type DGClient from "../../structures/Client";
import { analyzeSuggestion, type SuggestionVerdict } from "./analyzer";
import { memberIsSuggestionStaff, parseSugestoesConfig, type SugestoesConfig } from "./config";
import { Sugestao } from "./model";
import type { ExistingSuggestionRef, SuggestionInput } from "./rules";
import { buildSuggestionFeedbackMessage, parseSuggestionCustomId } from "./views";

const SYNC_INTERVAL_MS = 5 * 60 * 1000;
const NEW_THREAD_MAX_AGE_MS = 5 * 60 * 1000;

let cachedConfig: SugestoesConfig | null = null;
let lastDiscordSyncAt = 0;

const inFlightThreads = new Set<string>();
const recheckCooldowns = new Map<string, number>();

export function getSugestoesConfig(): SugestoesConfig {
	if (!cachedConfig) {
		cachedConfig = parseSugestoesConfig(process.env);
	}
	return cachedConfig;
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchStarterMessage(thread: PublicThreadChannel): Promise<Message<PublicThreadChannel> | null> {
	const delays = [0, 800, 1800];

	for (const delay of delays) {
		if (delay > 0) {
			await sleep(delay);
		}
		try {
			const msg = await thread.getMessage(thread.id);
			if (msg) {
				return msg;
			}
		} catch {
			// Tenta listar mensagens do tópico caso a mensagem inicial ainda esteja indexando ou tenha outro ID.
		}

		try {
			const messages = await thread.getMessages({ limit: 5 });
			if (messages.length > 0) {
				const exact = messages.find((m) => m.id === thread.id);
				if (exact) {
					return exact;
				}
				const sorted = [...messages].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
				return sorted[0];
			}
		} catch {
			// Ignora e tenta novamente na próxima iteração.
		}
	}

	return null;
}

async function resolveTagNames(client: DGClient, thread: PublicThreadChannel): Promise<string[]> {
	if (!thread.appliedTags || thread.appliedTags.length === 0) {
		return [];
	}
	const parent = thread.parent ?? client.getChannel(thread.parentID);
	if (!parent || !(parent instanceof ForumChannel)) {
		return [];
	}
	const tagMap = new Map(parent.availableTags.map((tag) => [tag.id, tag.name]));
	return thread.appliedTags
		.map((id) => tagMap.get(id))
		.filter((name): name is string => typeof name === "string" && name.length > 0);
}

async function buildSuggestionInput(
	client: DGClient,
	thread: PublicThreadChannel,
	starterMessage: Message<PublicThreadChannel> | null,
): Promise<SuggestionInput> {
	const attachmentNames = starterMessage
		? Array.from(starterMessage.attachments.values()).map((a) =>
			a.contentType ? `${a.filename} (${a.contentType})` : a.filename,
		)
		: [];

	const appliedTagNames = await resolveTagNames(client, thread);

	return {
		title: thread.name ?? "",
		content: starterMessage?.content ?? "",
		attachmentNames,
		appliedTagNames,
	};
}

async function syncForumHistory(
	client: DGClient,
	config: SugestoesConfig,
	maxBackfill: number,
): Promise<void> {
	const now = Date.now();
	if (now - lastDiscordSyncAt < SYNC_INTERVAL_MS) {
		return;
	}
	lastDiscordSyncAt = now;

	try {
		const forum = client.getChannel(config.forumChannelId)
			?? await client.rest.channels.get(config.forumChannelId).catch(() => null);

		if (!forum || !("guildID" in forum)) {
			return;
		}

		const guildId = forum.guildID;
		const discovered = new Map<string, PublicThreadChannel>();

		const active = await client.rest.guilds.getActiveThreads(guildId).catch(() => null);
		if (active?.threads) {
			for (const t of active.threads) {
				if (t.parentID === config.forumChannelId && t.type === Constants.ChannelTypes.PUBLIC_THREAD) {
					discovered.set(t.id, t as PublicThreadChannel);
				}
			}
		}

		const archived = await client.rest.channels
			.getPublicArchivedThreads(config.forumChannelId, { limit: 100 })
			.catch(() => null);
		if (archived?.threads) {
			for (const t of archived.threads) {
				if (t.type === Constants.ChannelTypes.PUBLIC_THREAD) {
					discovered.set(t.id, t);
				}
			}
		}

		if (discovered.size === 0) {
			return;
		}

		const existingDocs = await Sugestao.find(
			{ threadId: { $in: Array.from(discovered.keys()) } },
			{ threadId: 1, content: 1 },
		).lean();
		const knownIds = new Set(existingDocs.map((d) => d.threadId));

		let fetchedCount = 0;
		for (const thread of discovered.values()) {
			if (knownIds.has(thread.id)) {
				continue;
			}

			let content = "";
			if (fetchedCount < maxBackfill) {
				fetchedCount++;
				const starter = await thread.getMessage(thread.id).catch(() => null);
				if (starter) {
					content = starter.content ?? "";
				}
			}

			await Sugestao.updateOne(
				{ threadId: thread.id },
				{
					$setOnInsert: {
						threadId: thread.id,
						guildId: thread.guildID,
						parentId: thread.parentID,
						authorId: thread.ownerID,
						title: thread.name,
						content,
						summary: "",
						status: "historico",
						feedbackMessageId: null,
						analyzedWithAI: false,
						createdAt: thread.threadMetadata?.createTimestamp ?? new Date(),
						updatedAt: new Date(),
					},
				},
				{ upsert: true },
			).catch((err) => console.error("[SUGESTOES] Erro ao indexar histórico:", err));
		}
	} catch (error) {
		console.error("[SUGESTOES] Erro ao sincronizar histórico do fórum:", error);
	}
}

async function loadExistingSuggestions(
	client: DGClient,
	config: SugestoesConfig,
	excludeThreadId: string,
): Promise<ExistingSuggestionRef[]> {
	await syncForumHistory(client, config, 20);

	const docs = await Sugestao.find(
		{
			parentId: config.forumChannelId,
			threadId: { $ne: excludeThreadId },
		},
		{ threadId: 1, title: 1, content: 1, summary: 1, status: 1 },
	)
		.sort({ createdAt: -1 })
		.limit(250)
		.lean();

	return docs.map((doc) => ({
		threadId: doc.threadId,
		title: doc.title,
		content: doc.content ?? "",
		summary: doc.summary ?? "",
		status: doc.status,
	}));
}

async function saveSuggestionAnalysis(
	thread: PublicThreadChannel,
	authorId: string,
	input: SuggestionInput,
	verdict: SuggestionVerdict,
	feedbackMessageId: string | null,
): Promise<void> {
	await Sugestao.updateOne(
		{ threadId: thread.id },
		{
			$set: {
				guildId: thread.guildID,
				parentId: thread.parentID,
				authorId,
				title: input.title,
				content: input.content,
				summary: verdict.resumo,
				status: verdict.verdictStatus,
				feedbackMessageId,
				analyzedWithAI: verdict.analyzedWithAI,
				updatedAt: new Date(),
			},
			$setOnInsert: {
				createdAt: thread.threadMetadata?.createTimestamp ?? new Date(),
			},
		},
		{ upsert: true },
	);
}

export async function startSugestoes(client: DGClient): Promise<void> {
	const config = getSugestoesConfig();
	if (!config.enabled) {
		return;
	}
	await syncForumHistory(client, config, 35);
	console.log(`[SUGESTOES] Monitoramento ativo no fórum ${config.forumChannelId} (IA: ${config.useAI ? "ativa" : "regras"}).`);
}

export async function handleForumThreadCreate(client: DGClient, thread: AnyThreadChannel): Promise<void> {
	const config = getSugestoesConfig();
	if (!config.enabled) {
		return;
	}
	if (thread.type !== Constants.ChannelTypes.PUBLIC_THREAD) {
		return;
	}
	if (thread.parentID !== config.forumChannelId) {
		return;
	}
	if (thread.ownerID === client.user.id) {
		return;
	}

	const createdAt = thread.threadMetadata?.createTimestamp;
	if (createdAt && Date.now() - createdAt.getTime() > NEW_THREAD_MAX_AGE_MS) {
		return;
	}

	if (inFlightThreads.has(thread.id)) {
		return;
	}
	inFlightThreads.add(thread.id);

	try {
		const alreadyAnalyzed = await Sugestao.exists({
			threadId: thread.id,
			status: { $ne: "historico" },
		});
		if (alreadyAnalyzed) {
			return;
		}

		const starterMessage = await fetchStarterMessage(thread);
		if (starterMessage?.author?.bot) {
			return;
		}

		const authorId = starterMessage?.author?.id ?? thread.ownerID;
		const input = await buildSuggestionInput(client, thread, starterMessage);
		const existing = await loadExistingSuggestions(client, config, thread.id);
		const verdict = await analyzeSuggestion(config, input, existing);

		const payload = buildSuggestionFeedbackMessage(authorId, thread.id, verdict);
		const sent = await thread.createMessage(payload);

		await saveSuggestionAnalysis(thread, authorId, input, verdict, sent.id);
	} catch (error) {
		console.error(`[SUGESTOES] Erro ao processar tópico ${thread.id}:`, error);
	} finally {
		inFlightThreads.delete(thread.id);
	}
}

export async function handleForumThreadDelete(_client: DGClient, thread: PossiblyUncachedThread): Promise<void> {
	const config = getSugestoesConfig();
	if (!config.enabled) {
		return;
	}
	if ("parentID" in thread && thread.parentID !== config.forumChannelId) {
		return;
	}
	await Sugestao.deleteOne({ threadId: thread.id, parentId: config.forumChannelId }).catch(() => undefined);
}

export function isSuggestionInteraction(interaction: Interaction): interaction is ComponentInteraction {
	if (!(interaction instanceof ComponentInteraction)) {
		return false;
	}
	return parseSuggestionCustomId(interaction.data.customID) !== null;
}

export async function handleSuggestionInteraction(
	client: DGClient,
	interaction: ComponentInteraction,
): Promise<void> {
	const parsed = parseSuggestionCustomId(interaction.data.customID);
	if (!parsed) {
		return;
	}

	const config = getSugestoesConfig();
	const isStaff = memberIsSuggestionStaff(interaction.member, config, client.allowedUsers);

	if (inFlightThreads.has(parsed.threadId)) {
		await interaction.createMessage({
			content: "Esta sugestão está sendo processada no momento. Aguarde alguns segundos.",
			flags: MessageFlags.EPHEMERAL,
		});
		return;
	}

	const existingDoc = await Sugestao.findOne({ threadId: parsed.threadId }).lean();
	const cachedChannel = client.getChannel(parsed.threadId);
	const thread = (cachedChannel instanceof PublicThreadChannel
		? cachedChannel
		: await client.rest.channels.get<PublicThreadChannel>(parsed.threadId).catch(() => null));

	if (!thread || thread.type !== Constants.ChannelTypes.PUBLIC_THREAD) {
		await interaction.createMessage({
			content: "Não foi possível localizar o tópico da sugestão.",
			flags: MessageFlags.EPHEMERAL,
		});
		return;
	}

	const authorId = existingDoc?.authorId ?? thread.ownerID;

	if (parsed.action === "delete") {
		if (!isStaff && interaction.user.id !== authorId) {
			await interaction.createMessage({
				content: "Apenas o autor da sugestão ou a equipe pode apagar esta sugestão.",
				flags: MessageFlags.EPHEMERAL,
			});
			return;
		}
		await interaction.deferUpdate();
		try {
			await client.rest.channels.delete(parsed.threadId, `Sugestão apagada por ${interaction.user.tag}`);
			await Sugestao.deleteOne({ threadId: parsed.threadId }).catch(() => undefined);
		} catch (error) {
			console.error(`[SUGESTOES] Erro ao apagar tópico ${parsed.threadId}:`, error);
			await interaction.createFollowup({
				content: "Não foi possível apagar a sugestão. Verifique se o bot tem permissão de gerenciar tópicos.",
				flags: MessageFlags.EPHEMERAL,
			}).catch(() => undefined);
		}
		return;
	}

	// Ação: recheck
	if (!isStaff && interaction.user.id !== authorId) {
		await interaction.createMessage({
			content: "Apenas o autor da sugestão ou a equipe pode solicitar uma nova verificação.",
			flags: MessageFlags.EPHEMERAL,
		});
		return;
	}

	const now = Date.now();
	const lastCheck = recheckCooldowns.get(parsed.threadId) ?? 0;
	const remainingMs = config.recheckCooldownMs - (now - lastCheck);
	if (!isStaff && remainingMs > 0) {
		const seconds = Math.ceil(remainingMs / 1000);
		await interaction.createMessage({
			content: `Aguarde ${seconds}s antes de reverificar esta sugestão novamente.`,
			flags: MessageFlags.EPHEMERAL,
		});
		return;
	}

	recheckCooldowns.set(parsed.threadId, now);
	inFlightThreads.add(parsed.threadId);
	await interaction.deferUpdate();

	try {
		// Busca dados atualizados da thread (título editado) e da mensagem inicial.
		const freshThread = await client.rest.channels
			.get<PublicThreadChannel>(parsed.threadId)
			.catch(() => thread);
		const starterMessage = await fetchStarterMessage(freshThread);
		const input = await buildSuggestionInput(client, freshThread, starterMessage);
		const existing = await loadExistingSuggestions(client, config, freshThread.id);
		const verdict = await analyzeSuggestion(config, input, existing);

		const payload = buildSuggestionFeedbackMessage(authorId, freshThread.id, verdict);
		await interaction.message.edit(payload);

		await saveSuggestionAnalysis(freshThread, authorId, input, verdict, interaction.message.id);
	} catch (error) {
		console.error(`[SUGESTOES] Erro ao reverificar tópico ${parsed.threadId}:`, error);
		await interaction.createFollowup({
			content: "Ocorreu um erro ao reverificar a sugestão. Tente novamente em instantes.",
			flags: MessageFlags.EPHEMERAL,
		}).catch(() => undefined);
	} finally {
		inFlightThreads.delete(parsed.threadId);
	}
}
