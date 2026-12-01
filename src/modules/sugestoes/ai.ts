import fetch from "node-fetch";
import type { SugestoesConfig } from "./config";
import type { LexicalMatch, SuggestionInput } from "./rules";

export interface AISimilarMatch {
	threadId: string;
	titulo: string;
	nivel: "identica" | "parecida";
	motivo: string;
}

export interface AIAnalysisResult {
	fazSentido: boolean;
	motivoSentido: string;
	ideiaUnica: boolean;
	motivoIdeiaUnica: string;
	segueModelo: boolean;
	secoesFaltandoOuFracas: string[];
	detalhesModelo: string;
	ehVaga: boolean;
	motivoVaga: string;
	ehRepetida: boolean;
	similares: AISimilarMatch[];
	resumo: string;
	sugestoesMelhoria: string[];
}

export function extractCandidateText(json: any): string {
	const parts = json?.candidates?.[0]?.content?.parts;
	if (!Array.isArray(parts) || parts.length === 0) {
		return "";
	}
	return parts
		.filter((p: any) => !p?.thought && typeof p?.text === "string")
		.map((p: any) => p.text)
		.join("\n")
		.trim();
}

export function extractJsonObject(raw: string): any | null {
	const cleaned = raw
		.replace(/^```(?:json)?\s*/i, "")
		.replace(/\s*```$/i, "")
		.trim();

	try {
		return JSON.parse(cleaned);
	} catch {
		const start = cleaned.indexOf("{");
		const end = cleaned.lastIndexOf("}");
		if (start >= 0 && end > start) {
			try {
				return JSON.parse(cleaned.slice(start, end + 1));
			} catch {
				return null;
			}
		}
		return null;
	}
}

export function sanitizeAIResponse(
	rawJson: any,
	validCandidates: LexicalMatch[],
): AIAnalysisResult | null {
	if (!rawJson || typeof rawJson !== "object") {
		return null;
	}

	const candidateById = new Map(validCandidates.map((c) => [c.threadId, c]));

	const rawSimilares = Array.isArray(rawJson.similares) ? rawJson.similares : [];
	const similares: AISimilarMatch[] = [];
	const seenIds = new Set<string>();

	for (const item of rawSimilares) {
		if (!item || typeof item !== "object") continue;
		const threadId = String(item.threadId ?? "").trim();
		const candidate = candidateById.get(threadId);
		if (!candidate || seenIds.has(threadId)) continue;
		seenIds.add(threadId);

		const nivel = item.nivel === "identica" ? "identica" : "parecida";
		similares.push({
			threadId,
			titulo: candidate.title,
			nivel,
			motivo: typeof item.motivo === "string" && item.motivo.trim()
				? item.motivo.trim().slice(0, 220)
				: "Tema semelhante ao desta sugestão.",
		});
	}

	const secoesFaltandoOuFracas = Array.isArray(rawJson.secoesFaltandoOuFracas)
		? rawJson.secoesFaltandoOuFracas
			.filter((s: unknown): s is string => typeof s === "string" && s.trim().length > 0)
			.map((s: string) => s.trim())
			.slice(0, 8)
		: [];

	const sugestoesMelhoria = Array.isArray(rawJson.sugestoesMelhoria)
		? rawJson.sugestoesMelhoria
			.filter((s: unknown): s is string => typeof s === "string" && s.trim().length > 0)
			.map((s: string) => s.trim().slice(0, 220))
			.slice(0, 5)
		: [];

	const ehRepetida =
		typeof rawJson.ehRepetida === "boolean"
			? rawJson.ehRepetida
			: similares.some((s) => s.nivel === "identica");

	return {
		fazSentido: typeof rawJson.fazSentido === "boolean" ? rawJson.fazSentido : true,
		motivoSentido: typeof rawJson.motivoSentido === "string" ? rawJson.motivoSentido.trim().slice(0, 260) : "",
		ideiaUnica: typeof rawJson.ideiaUnica === "boolean" ? rawJson.ideiaUnica : true,
		motivoIdeiaUnica: typeof rawJson.motivoIdeiaUnica === "string" ? rawJson.motivoIdeiaUnica.trim().slice(0, 260) : "",
		segueModelo: typeof rawJson.segueModelo === "boolean" ? rawJson.segueModelo : secoesFaltandoOuFracas.length === 0,
		secoesFaltandoOuFracas,
		detalhesModelo: typeof rawJson.detalhesModelo === "string" ? rawJson.detalhesModelo.trim().slice(0, 260) : "",
		ehVaga: typeof rawJson.ehVaga === "boolean" ? rawJson.ehVaga : false,
		motivoVaga: typeof rawJson.motivoVaga === "string" ? rawJson.motivoVaga.trim().slice(0, 260) : "",
		ehRepetida,
		similares: similares.slice(0, 5),
		resumo: typeof rawJson.resumo === "string" ? rawJson.resumo.trim().slice(0, 240) : "",
		sugestoesMelhoria,
	};
}

function buildAIPrompt(input: SuggestionInput, candidates: LexicalMatch[]): string {
	const candidateList = candidates.length > 0
		? candidates
			.map((c, idx) => `${idx + 1}. [ID: ${c.threadId}] Título: "${c.title}" | Trecho: "${c.excerpt.slice(0, 220)}"`)
			.join("\n")
		: "(Nenhuma sugestão anterior registrada)";

	const tagsText = input.appliedTagNames && input.appliedTagNames.length > 0
		? input.appliedTagNames.join(", ")
		: "Nenhuma";

	const attachmentsText = input.attachmentNames.length > 0
		? input.attachmentNames.join(", ")
		: "Nenhum";

	return `Você é o avaliador automático do canal de fórum de sugestões da Craftsapiens (servidor de Minecraft com aulas educativas, Survival Geopolítico com Towny, Slimefun, EventWar e economia em moeda Sapiens).

Avalie a nova sugestão com base nas Diretrizes oficiais:
📋 Estrutura obrigatória:
1. Introdução e Problema: Apresentar o assunto e explicar qual é o problema ou o que falta no servidor para melhorar (evitar pontos soltos).
2. Causas do Problema: Por que isso acontece? Falta sistema? Economia desbalanceada? Falta incentivo?
3. Solução: Apresentar a ideia e mostrar como ela resolve ou melhora o problema.
4. Na Prática: Explicar como funcionaria no jogo (comandos, itens ou regras que precisariam mudar, como evitar abusos, exemplos práticos).

📌 Regras:
- Apenas uma ideia por tópico (não misturar assuntos diferentes).
- Se tiver prints, vídeos ou exemplos, enviar junto (Anexos é opcional quando não houver).
- Evitar sugestões vagas (ex: apenas "a volta do geo1" sem explicar por que e como funcionaria).
- A ideia precisa fazer sentido como uma sugestão séria e coerente para o servidor. Marque "fazSentido": false SEMPRE que a sugestão for:
  * estúpida, absurda, sem lógica, piada/meme ou trollagem (mesmo que tente preencher o modelo, ex.: "dar OP/admin para todos", "liberar hack/grief", "deletar o servidor", "destruir a economia de propósito");
  * texto sem nexo, confuso, desconexo, spam ou impossível de entender;
  * pedido puramente egoísta sem benefício ao servidor (ex.: "me dá VIP grátis") ou assunto fora do canal (denúncia, revisão de banimento, reporte de bug sem proposta).
  Explique objetivamente em "motivoSentido" por que a ideia não faz sentido ou é inviável.

📝 Modelo esperado (o Título do fórum já conta como Título):
Título:
Introdução e Problema:
Causas:
Solução:
Na Prática:
Anexos (se houver):

--- NOVA SUGESTÃO ---
Título do tópico: ${input.title}
Tags aplicadas: ${tagsText}
Anexos enviados: ${attachmentsText}
Conteúdo da mensagem inicial:
"""
${input.content.slice(0, 3500)}
"""

--- SUGESTÕES EXISTENTES PARA COMPARAR DUPLICIDADE ---
${candidateList}

Responda APENAS com um objeto JSON válido (sem markdown, sem comentários) seguindo exatamente este formato:
{
  "fazSentido": boolean,
  "motivoSentido": "Explicação curta em português",
  "ideiaUnica": boolean,
  "motivoIdeiaUnica": "Explicação curta se misturou mais de uma ideia ou confirmação curta",
  "segueModelo": boolean,
  "secoesFaltandoOuFracas": ["Introdução e Problema", "Causas", "Solução", "Na Prática"],
  "detalhesModelo": "Explicação curta sobre o preenchimento do modelo",
  "ehVaga": boolean,
  "motivoVaga": "Explicação curta se for vaga/superficial ou vazio se não for",
  "ehRepetida": boolean,
  "similares": [
    {
      "threadId": "ID exato da lista acima",
      "nivel": "identica" ou "parecida",
      "motivo": "Por que é repetida ou parecida"
    }
  ],
  "resumo": "Resumo objetivo em 1 frase da ideia proposta",
  "sugestoesMelhoria": ["Dica prática 1", "Dica prática 2"]
}

Regras importantes para sua resposta:
- Em "similares", use SOMENTE "threadId" exatamente igual a um [ID: ...] da lista fornecida.
- Marque "ehRepetida": true apenas se existir uma sugestão "identica" (mesma proposta central) na lista. Se for apenas um tema relacionado mas proposta diferente, use "ehRepetida": false e inclua em "similares" com "nivel": "parecida".
- Se o autor seguiu a estrutura com clareza (mesmo usando pequenas variações nos nomes dos títulos das seções, como "Causas do Problema" ou "1. Introdução"), considere "segueModelo": true desde que todas as 4 seções obrigatórias estejam realmente respondidas com conteúdo útil.
- Se "segueModelo" for true, "fazSentido" for true, "ideiaUnica" for true, "ehVaga" for false e "ehRepetida" for false, deixe "sugestoesMelhoria" como array vazio [].`;
}

export async function analyzeSuggestionWithAI(
	config: SugestoesConfig,
	input: SuggestionInput,
	candidates: LexicalMatch[],
): Promise<AIAnalysisResult | null> {
	if (!config.useAI || !config.aiUrl) {
		return null;
	}

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 20000);

	try {
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
		};
		if (config.aiKey) {
			headers.Authorization = config.aiKey;
		}

		const promptText = buildAIPrompt(input, candidates);
		const generationConfigs: Array<Record<string, unknown>> = [
			{
				temperature: 0.2,
				maxOutputTokens: 4096,
				responseMimeType: "application/json",
				thinkingConfig: { thinkingLevel: "minimal" },
			},
			{
				temperature: 0.2,
				maxOutputTokens: 4096,
				responseMimeType: "application/json",
			},
			{
				temperature: 0.2,
				maxOutputTokens: 4096,
			},
		];

		let response: Awaited<ReturnType<typeof fetch>> | null = null;
		for (const generationConfig of generationConfigs) {
			response = await fetch(config.aiUrl, {
				method: "POST",
				headers,
				body: JSON.stringify({
					model: config.aiModel || undefined,
					contents: [
						{
							role: "user",
							parts: [{ text: promptText }],
						},
					],
					generationConfig,
				}),
				signal: controller.signal as any,
			});
			if (response.status !== 400) {
				break;
			}
		}

		if (!response || !response.ok) {
			const status = response ? `${response.status} ${response.statusText}` : "sem resposta";
			const errText = response ? await response.text().catch(() => "") : "";
			console.error(`[SUGESTOES] Erro HTTP na IA: ${status}`, errText.slice(0, 400));
			return null;
		}

		const json = await response.json();
		const finishReason = json?.candidates?.[0]?.finishReason;
		const text = extractCandidateText(json);
		if (!text) {
			console.error("[SUGESTOES] Resposta vazia da IA:", JSON.stringify(json));
			return null;
		}

		const parsed = extractJsonObject(text);
		const sanitized = sanitizeAIResponse(parsed, candidates);
		if (!sanitized) {
			console.error(`[SUGESTOES] JSON inválido retornado pela IA (finishReason=${finishReason}):`, text.slice(0, 1500));
			return null;
		}

		return sanitized;
	} catch (error) {
		console.error("[SUGESTOES] Falha ao consultar IA (usando fallback por regras):", error);
		return null;
	} finally {
		clearTimeout(timeout);
	}
}
