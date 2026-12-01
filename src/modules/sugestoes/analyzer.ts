import { analyzeSuggestionWithAI, type AISimilarMatch } from "./ai";
import type { SugestoesConfig } from "./config";
import type { SugestaoStatus } from "./model";
import { analyzeSuggestionRules, type ExistingSuggestionRef, type SuggestionInput } from "./rules";

export interface SuggestionVerdict {
	verdictStatus: Exclude<SugestaoStatus, "historico">;
	analyzedWithAI: boolean;
	fazSentido: { ok: boolean; motivo: string };
	ideiaUnica: { ok: boolean; motivo: string };
	segueModelo: { ok: boolean; faltandoOuFracas: string[]; motivo: string };
	ehVaga: { vaga: boolean; motivo: string };
	repetida: {
		status: "nao" | "parecida" | "repetida";
		matches: AISimilarMatch[];
	};
	resumo: string;
	sugestoesMelhoria: string[];
}

function buildFallbackSummary(input: SuggestionInput): string {
	const clean = input.content.replace(/\s+/g, " ").trim();
	if (!clean) {
		return input.title.trim();
	}
	return `${input.title.trim()} — ${clean}`.slice(0, 220);
}

export async function analyzeSuggestion(
	config: SugestoesConfig,
	input: SuggestionInput,
	existing: ExistingSuggestionRef[],
): Promise<SuggestionVerdict> {
	const rules = analyzeSuggestionRules(input, existing);
	const ai = await analyzeSuggestionWithAI(config, input, rules.candidatosParaIA);

	if (ai) {
		const faltandoOuFracas = [
			...new Set([
				...rules.secoesFaltando,
				...rules.secoesFracas,
				...ai.secoesFaltandoOuFracas,
			]),
		];

		const segueModeloOk =
			ai.segueModelo &&
			rules.tituloValido &&
			rules.secoesFaltando.length === 0 &&
			faltandoOuFracas.length === 0;

		const repetidaStatus: "nao" | "parecida" | "repetida" =
			ai.ehRepetida || ai.similares.some((s) => s.nivel === "identica")
				? "repetida"
				: ai.similares.length > 0
					? "parecida"
					: "nao";

		const melhorias = [...new Set([...ai.sugestoesMelhoria, ...rules.sugestoesMelhoria])].slice(0, 5);

		let verdictStatus: SuggestionVerdict["verdictStatus"] = "aprovada";
		if (!ai.fazSentido) {
			verdictStatus = "invalida";
		} else if (repetidaStatus === "repetida") {
			verdictStatus = "repetida";
		} else if (!segueModeloOk || !ai.ideiaUnica || ai.ehVaga) {
			verdictStatus = "ajustes";
		}

		return {
			verdictStatus,
			analyzedWithAI: true,
			fazSentido: {
				ok: ai.fazSentido,
				motivo: ai.motivoSentido || (ai.fazSentido ? "Ideia coerente com o servidor." : "A proposta não faz sentido como sugestão."),
			},
			ideiaUnica: {
				ok: ai.ideiaUnica,
				motivo: ai.motivoIdeiaUnica || (ai.ideiaUnica ? "Apenas uma ideia principal." : "Há mais de uma ideia misturada no mesmo tópico."),
			},
			segueModelo: {
				ok: segueModeloOk,
				faltandoOuFracas,
				motivo: segueModeloOk
					? "Estrutura completa seguindo o modelo."
					: ai.detalhesModelo || (faltandoOuFracas.length > 0
						? `Faltam ou precisam de mais detalhes: ${faltandoOuFracas.join(", ")}.`
						: "O formato ou título não segue completamente o modelo."),
			},
			ehVaga: {
				vaga: ai.ehVaga,
				motivo: ai.motivoVaga || (ai.ehVaga ? "Sugestão muito vaga; faltam detalhes práticos." : ""),
			},
			repetida: {
				status: repetidaStatus,
				matches: ai.similares,
			},
			resumo: ai.resumo || buildFallbackSummary(input),
			sugestoesMelhoria: verdictStatus === "aprovada" ? [] : melhorias,
		};
	}

	// Fallback determinístico (sem IA)
	const faltandoOuFracas = [...new Set([...rules.secoesFaltando, ...rules.secoesFracas])];
	const lexicalSimilar: AISimilarMatch[] = rules.similaresLexicais
		.filter((m) => m.score >= 0.32)
		.slice(0, 3)
		.map((m) => ({
			threadId: m.threadId,
			titulo: m.title,
			nivel: m.score >= 0.52 || (m.titleScore >= 0.72 && m.bodyScore >= 0.28) ? "identica" : "parecida",
			motivo: `Similaridade textual estimada em ${Math.round(m.score * 100)}%.`,
		}));

	const repetidaStatus: "nao" | "parecida" | "repetida" =
		rules.ehRepetidaHeuristica || lexicalSimilar.some((m) => m.nivel === "identica")
			? "repetida"
			: lexicalSimilar.length > 0
				? "parecida"
				: "nao";

	let verdictStatus: SuggestionVerdict["verdictStatus"] = "aprovada";
	if (!rules.fazSentidoHeuristica) {
		verdictStatus = "invalida";
	} else if (repetidaStatus === "repetida") {
		verdictStatus = "repetida";
	} else if (!rules.segueModelo || rules.multiplasIdeiasSuspeita || rules.pareceVaga) {
		verdictStatus = "ajustes";
	}

	return {
		verdictStatus,
		analyzedWithAI: false,
		fazSentido: {
			ok: rules.fazSentidoHeuristica,
			motivo: rules.motivoSentidoHeuristica,
		},
		ideiaUnica: {
			ok: !rules.multiplasIdeiasSuspeita,
			motivo: rules.multiplasIdeiasSuspeita
				? "O texto parece misturar mais de uma ideia no mesmo tópico."
				: "Foco em uma única proposta.",
		},
		segueModelo: {
			ok: rules.segueModelo,
			faltandoOuFracas,
			motivo: rules.segueModelo
				? "Todas as seções obrigatórias do modelo foram encontradas."
				: !rules.tituloValido
					? "O título está muito curto ou genérico, e verifique as seções obrigatórias."
					: `Seções ausentes ou incompletas: ${faltandoOuFracas.join(", ")}.`,
		},
		ehVaga: {
			vaga: rules.pareceVaga,
			motivo: rules.pareceVaga
				? "A descrição está muito curta ou superficial para explicar problema, causas e funcionamento na prática."
				: "",
		},
		repetida: {
			status: repetidaStatus,
			matches: lexicalSimilar,
		},
		resumo: buildFallbackSummary(input),
		sugestoesMelhoria: verdictStatus === "aprovada" ? [] : rules.sugestoesMelhoria,
	};
}
