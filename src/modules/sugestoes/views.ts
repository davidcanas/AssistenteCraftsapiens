import {
	ButtonStyles,
	ComponentTypes,
	type CreateMessageOptions,
	type EmbedField,
	type EmbedOptions,
} from "oceanic.js";
import type { SuggestionVerdict } from "./analyzer";
import { SUGESTAO_MODELO_COPIAR, SUGESTAO_PREFIX } from "./config";

const EMBED_FIELD_MAX = 1024;
const COLOR_APPROVED = 0x2ecc71;
const COLOR_ADJUST = 0xf39c12;
const COLOR_REJECTED = 0xe74c3c;

function truncate(text: string, max: number): string {
	if (text.length <= max) {
		return text;
	}
	return `${text.slice(0, max - 3)}...`;
}

export function buildSuggestionCustomId(action: "recheck" | "delete", threadId: string): string {
	return `${SUGESTAO_PREFIX}${action}:${threadId}`;
}

export function parseSuggestionCustomId(customId: string): { action: "recheck" | "delete"; threadId: string } | null {
	if (!customId.startsWith(SUGESTAO_PREFIX)) {
		return null;
	}
	const rest = customId.slice(SUGESTAO_PREFIX.length);
	const [action, threadId] = rest.split(":");
	if ((action === "recheck" || action === "delete") && threadId) {
		return { action, threadId };
	}
	return null;
}

export function buildSuggestionFeedbackMessage(
	authorId: string,
	threadId: string,
	verdict: SuggestionVerdict,
): CreateMessageOptions {
	const isApproved = verdict.verdictStatus === "aprovada";
	const color = isApproved
		? COLOR_APPROVED
		: verdict.verdictStatus === "ajustes"
			? COLOR_ADJUST
			: COLOR_REJECTED;

	const title = isApproved
		? "✅ Sugestão dentro das diretrizes"
		: verdict.verdictStatus === "repetida"
			? "🔁 Sugestão possivelmente repetida"
			: verdict.verdictStatus === "invalida"
				? "❌ Sugestão sem nexo ou inviável"
				: "⚠️ Sugestão precisa de ajustes";

	const statusLines = [
		`${verdict.fazSentido.ok ? "✅" : "❌"} **Faz sentido:** ${verdict.fazSentido.motivo}`,
		`${verdict.ideiaUnica.ok ? "✅" : "❌"} **Ideia única:** ${verdict.ideiaUnica.motivo}`,
		`${verdict.segueModelo.ok ? "✅" : "❌"} **Segue o modelo:** ${verdict.segueModelo.motivo}`,
		verdict.repetida.status === "nao"
			? "✅ **Originalidade:** Nenhuma sugestão repetida encontrada."
			: verdict.repetida.status === "parecida"
				? "⚠️ **Originalidade:** Existem tópicos parecidos, mas com foco diferente."
				: "❌ **Originalidade:** Esta ideia parece repetir uma sugestão já existente.",
	];

	if (verdict.ehVaga.vaga && verdict.ehVaga.motivo) {
		statusLines.push(`⚠️ **Detalhamento:** ${verdict.ehVaga.motivo}`);
	}

	const fields: EmbedField[] = [
		{
			name: "📋 Resumo da Verificação",
			value: truncate(statusLines.join("\n"), EMBED_FIELD_MAX),
		},
	];

	if (verdict.repetida.matches.length > 0) {
		const relatedText = verdict.repetida.matches
			.map((m) => `• <#${m.threadId}> (${m.nivel === "identica" ? "repetida" : "parecida"}) — ${m.motivo}`)
			.join("\n");
		fields.push({
			name: verdict.repetida.status === "repetida" ? "🔎 Sugestões Existentes Similares" : "💡 Tópicos Relacionados",
			value: truncate(relatedText, EMBED_FIELD_MAX),
		});
	}

	if (!isApproved && verdict.sugestoesMelhoria.length > 0) {
		const tips = verdict.sugestoesMelhoria.map((s) => `• ${s}`).join("\n");
		fields.push({
			name: "🛠️ O que ajustar",
			value: truncate(tips, EMBED_FIELD_MAX),
		});
	}

	if (!isApproved && (!verdict.segueModelo.ok || verdict.ehVaga.vaga)) {
		fields.push({
			name: "📝 Modelo para copiar",
			value: `\`\`\`\n${SUGESTAO_MODELO_COPIAR}\n\`\`\``,
		});
	}

	const description = isApproved
		? `Obrigado pela contribuição, <@${authorId}>! Sua sugestão segue a estrutura e as regras do canal e está pronta para a comunidade discutir e avaliar.`
		: verdict.verdictStatus === "invalida"
			? `⚠️ Olá, <@${authorId}>! Esta sugestão foi sinalizada como **sem nexo, absurda ou inviável** para o servidor.\nSe quiser reformular com uma proposta real, edite a mensagem inicial e clique em **Reverificar sugestão**, ou clique em **Apagar sugestão** para remover o tópico.`
			: `Olá, <@${authorId}>! Analisei sua sugestão com base nas diretrizes do canal e encontrei alguns pontos para revisar.\nVocê pode **editar sua mensagem inicial ou título** e clicar em **Reverificar sugestão**, ou remover o tópico em **Apagar sugestão**.`;

	const embed: EmbedOptions = {
		title,
		description,
		color,
		fields,
		footer: {
			text: `Verificação automática (${verdict.analyzedWithAI ? "IA + Regras" : "Regras"})`,
		},
		timestamp: new Date().toISOString(),
	};

	const components: CreateMessageOptions["components"] = isApproved
		? []
		: [
			{
				type: ComponentTypes.ACTION_ROW,
				components: [
					{
						type: ComponentTypes.BUTTON,
						style: ButtonStyles.PRIMARY,
						customID: buildSuggestionCustomId("recheck", threadId),
						label: "Reverificar sugestão",
						emoji: { name: "🔄" },
					},
					{
						type: ComponentTypes.BUTTON,
						style: ButtonStyles.DANGER,
						customID: buildSuggestionCustomId("delete", threadId),
						label: "Apagar sugestão",
						emoji: { name: "🗑️" },
					},
				],
			},
		];

	return {
		embeds: [embed],
		components,
	};
}
