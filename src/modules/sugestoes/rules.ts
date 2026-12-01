import levenshteinDistance from "../../utils/levenshteinDistance";

export interface ExistingSuggestionRef {
	threadId: string;
	title: string;
	content: string;
	summary?: string;
	status?: string;
}

export interface SuggestionInput {
	title: string;
	content: string;
	attachmentNames: string[];
	appliedTagNames?: string[];
}

export interface LexicalMatch {
	threadId: string;
	title: string;
	score: number;
	titleScore: number;
	bodyScore: number;
	excerpt: string;
}

export interface ParsedSections {
	titulo: string;
	introducao: string;
	causas: string;
	solucao: string;
	naPratica: string;
	anexos: string;
}

export type RequiredSectionKey = "introducao" | "causas" | "solucao" | "naPratica";

export const REQUIRED_SECTION_LABELS: Record<RequiredSectionKey, string> = {
	introducao: "Introdução e Problema",
	causas: "Causas",
	solucao: "Solução",
	naPratica: "Na Prática",
};

export interface RuleAnalysisResult {
	sections: ParsedSections;
	tituloValido: boolean;
	secoesPresentes: string[];
	secoesFaltando: string[];
	secoesFracas: string[];
	segueModelo: boolean;
	pareceVaga: boolean;
	multiplasIdeiasSuspeita: boolean;
	fazSentidoHeuristica: boolean;
	motivoSentidoHeuristica: string;
	similaresLexicais: LexicalMatch[];
	ehRepetidaHeuristica: boolean;
	candidatosParaIA: LexicalMatch[];
	sugestoesMelhoria: string[];
}

const STOPWORDS = new Set([
	"a", "as", "o", "os", "um", "uma", "uns", "umas", "de", "da", "do", "das", "dos",
	"em", "na", "no", "nas", "nos", "para", "pra", "por", "pelo", "pela", "pelos", "pelas",
	"com", "sem", "sob", "sobre", "entre", "ate", "e", "ou", "mas", "porem", "contudo",
	"que", "quem", "qual", "quais", "onde", "como", "quando", "porque", "pois", "entao",
	"se", "caso", "isso", "isto", "aquilo", "esse", "essa", "este", "esta", "aquele", "aquela",
	"ser", "estar", "ter", "haver", "fazer", "poder", "dever", "ir", "vir", "fica", "ficar",
	"foi", "era", "sao", "tem", "tinha", "vai", "vao", "pode", "podem", "deve", "devem",
	"meu", "minha", "seu", "sua", "nosso", "nossa", "muito", "muita", "muitos", "muitas",
	"pouco", "pouca", "mais", "menos", "ja", "ainda", "tambem", "so", "apenas", "nao", "sim",
	"ao", "aos", "a", "as", "ele", "ela", "eles", "elas", "voce", "voces", "eu", "nos",
	"servidor", "server", "craftsapiens", "jogo", "ideia", "sugestao", "titulo", "introducao",
	"problema", "causas", "solucao", "pratica", "anexos", "houver",
]);

const GENERIC_TITLES = new Set([
	"sugestao", "sugestoes", "ideia", "ideias", "ajuda", "teste", "test", "melhoria", "pedido", "novo", "nova",
]);

const PLACEHOLDER_VALUES = new Set([
	"-", "--", "---", ".", "..", "...", "nada", "nenhum", "nenhuma", "n/a", "na", "nao sei", "sei la", "nada a declarar", "sem", "vazio",
]);

export function normalizeText(text: string): string {
	return text
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.trim();
}

export function tokenize(text: string): string[] {
	const normalized = normalizeText(text);
	const matches = normalized.match(/[a-z0-9]{2,}/g);
	if (!matches) {
		return [];
	}
	return matches.filter((token) => !STOPWORDS.has(token));
}

function jaccardSimilarity(tokensA: string[], tokensB: string[]): number {
	if (tokensA.length === 0 || tokensB.length === 0) {
		return 0;
	}
	const setA = new Set(tokensA);
	const setB = new Set(tokensB);
	let intersection = 0;
	for (const token of setA) {
		if (setB.has(token)) {
			intersection++;
		}
	}
	const union = setA.size + setB.size - intersection;
	return union === 0 ? 0 : intersection / union;
}

function buildBigrams(tokens: string[]): string[] {
	const bigrams: string[] = [];
	for (let i = 0; i < tokens.length - 1; i++) {
		bigrams.push(`${tokens[i]}_${tokens[i + 1]}`);
	}
	return bigrams;
}

function normalizedLevenshteinRatio(a: string, b: string): number {
	if (!a && !b) return 1;
	if (!a || !b) return 0;
	const maxLen = Math.max(a.length, b.length);
	if (maxLen === 0) return 1;
	const dist = levenshteinDistance(a, b);
	return Math.max(0, 1 - dist / maxLen);
}

type SectionKey = keyof ParsedSections;

const SECTION_PATTERNS: Array<{ key: SectionKey; regex: RegExp }> = [
	{ key: "titulo", regex: /^titulo(?:\s+da\s+(?:sugestao|ideia))?(?:\s*[:\-–—]|$)/ },
	{ key: "introducao", regex: /^(?:1\s*[.)-]\s*|\b1\s+)?(?:introducao(?:\s+e\s+problema)?|problema(?:\s+e\s+introducao)?)(?:\s*[:\-–—]|$)/ },
	{ key: "causas", regex: /^(?:2\s*[.)-]\s*|\b2\s+)?causas?(?:\s+do\s+problema)?(?:\s*[:\-–—]|$)/ },
	{ key: "solucao", regex: /^(?:3\s*[.)-]\s*|\b3\s+)?soluc(?:ao|oes)(?:\s*[:\-–—]|$)/ },
	{ key: "naPratica", regex: /^(?:4\s*[.)-]\s*|\b4\s+)?(?:na\s+pratica|como\s+funcionaria(?:\s+na\s+pratica)?)(?:\s*[:\-–—]|$)/ },
	{ key: "anexos", regex: /^anexos?(?:\s*\(se\s+houver\))?(?:\s*[:\-–—]|$)/ },
];

function stripLineFormatting(line: string): string {
	return line
		.replace(/^[\s>*_~`#\-•]+/, "")
		.replace(/\p{Extended_Pictographic}|\uFE0F|\u20E3/gu, "")
		.replace(/[*_`~]/g, "")
		.trim();
}

function detectSectionHeader(rawLine: string): { key: SectionKey; inlineRest: string } | null {
	const cleaned = stripLineFormatting(rawLine);
	if (!cleaned) {
		return null;
	}
	const normalized = normalizeText(cleaned);

	for (const { key, regex } of SECTION_PATTERNS) {
		const match = normalized.match(regex);
		if (match) {
			const colonIndex = cleaned.search(/[:\-–—]/);
			const inlineRest = colonIndex >= 0 ? cleaned.slice(colonIndex + 1).trim() : "";
			return { key, inlineRest };
		}
	}
	return null;
}

export function parseTemplateSections(title: string, content: string): ParsedSections {
	const sections: ParsedSections = {
		titulo: title.trim(),
		introducao: "",
		causas: "",
		solucao: "",
		naPratica: "",
		anexos: "",
	};

	const buffers: Record<SectionKey, string[]> = {
		titulo: [],
		introducao: [],
		causas: [],
		solucao: [],
		naPratica: [],
		anexos: [],
	};

	let currentKey: SectionKey | null = null;
	const lines = content.split(/\r?\n/);

	for (const line of lines) {
		const header = detectSectionHeader(line);
		if (header) {
			currentKey = header.key;
			if (header.inlineRest) {
				buffers[currentKey].push(header.inlineRest);
			}
			continue;
		}
		if (currentKey) {
			buffers[currentKey].push(line);
		}
	}

	if (buffers.titulo.length > 0 && !sections.titulo) {
		sections.titulo = buffers.titulo.join(" ").trim();
	}
	sections.introducao = buffers.introducao.join("\n").trim();
	sections.causas = buffers.causas.join("\n").trim();
	sections.solucao = buffers.solucao.join("\n").trim();
	sections.naPratica = buffers.naPratica.join("\n").trim();
	sections.anexos = buffers.anexos.join("\n").trim();

	return sections;
}

function isSectionContentMeaningful(value: string): { present: boolean; meaningful: boolean } {
	const trimmed = value.trim();
	if (!trimmed) {
		return { present: false, meaningful: false };
	}
	const normalized = normalizeText(trimmed);
	if (PLACEHOLDER_VALUES.has(normalized)) {
		return { present: true, meaningful: false };
	}
	const alphaNum = normalized.replace(/[^a-z0-9]/g, "");
	if (alphaNum.length < 12) {
		return { present: true, meaningful: false };
	}
	return { present: true, meaningful: true };
}

function hasHeaderInContent(content: string, targetKey: SectionKey): boolean {
	for (const line of content.split(/\r?\n/)) {
		const header = detectSectionHeader(line);
		if (header?.key === targetKey) {
			return true;
		}
	}
	return false;
}

function detectMultipleIdeasHeuristic(content: string): boolean {
	const normalized = normalizeText(content);
	const hasNumberedIdeas =
		/\b(?:ideia|sugestao)\s*1\b/.test(normalized) && /\b(?:ideia|sugestao)\s*2\b/.test(normalized);
	const hasSecondIdeaPhrase =
		/\b(?:segunda\s+(?:ideia|sugestao)|outra\s+(?:ideia|sugestao)|2a\s+(?:ideia|sugestao))\b/.test(normalized);
	return hasNumberedIdeas || hasSecondIdeaPhrase;
}

const NONSENSE_OR_TROLL_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
	{
		regex: /\b(?:dar|liberar|colocar)\s+(?:op|admin|adm|staff|criativo|gamemode\s*1|gm\s*1)\s+(?:pra|para)\s+(?:todo\s+mundo|todos|mim)\b/,
		reason: "A proposta sugere algo inviável ou sem sentido para o funcionamento justo do servidor.",
	},
	{
		regex: /\b(?:deletar|apagar|fechar|destruir|derrubar)\s+(?:o\s+)?(?:servidor|server|craftsapiens|mapa)\b/,
		reason: "A mensagem parece uma brincadeira ou proposta destrutiva sem sentido como sugestão.",
	},
	{
		regex: /\b(?:liberar|permitir)\s+(?:hack|hacks|x-?ray|cheat|cheats|grief|griefing|dupe|duplicar)\b/,
		reason: "A proposta vai contra princípios básicos de jogo justo e não faz sentido para o servidor.",
	},
	{
		regex: /\b(?:me\s+da|quero|ganhar)\s+(?:vip|sapiens|dinheiro|itens?)\s+(?:de\s+graca|gratis)\b/,
		reason: "Pedidos pessoais de benefícios gratuitos não constituem uma sugestão válida para o servidor.",
	},
	{
		regex: /\b(?:banir|dar\s+ban|da\s+ban|aplica(?:r)?\s+ban|denunciar|reportar)\s+(?:o\s+|a\s+|esse\s+|essa\s+|no\s+|na\s+|um\s+)?(?:jogador|player|cara|mlk|mano)\b/,
		reason: "Denúncias ou pedidos de banimento de jogadores devem ser feitos pelo sistema de denúncias/tickets, não no canal de sugestões.",
	},
	{
		regex: /\b(?:fui\s+banido|me\s+baniram|tomei\s+ban|me\s+desbane|tirar\s+(?:o\s+|meu\s+)?ban|revisao\s+de\s+ban|unban)\b/,
		reason: "Pedidos de desbanimento ou revisão de punição não são sugestões e devem ser tratados em ticket.",
	},
];

const NOISE_WORDS = new Set([
	"kkk", "kkkk", "haha", "hahaha", "rsrs", "asdf", "qwerty", "zxcv", "teste", "test", "bla", "blabla", "lorem", "ipsum",
]);

function checkMakesSenseHeuristic(title: string, content: string, attachmentCount: number): { ok: boolean; reason: string } {
	const cleanContent = content.replace(/https?:\/\/\S+/g, "").trim();
	const combinedTokens = tokenize(`${title} ${cleanContent}`);

	if (combinedTokens.length < 4 && attachmentCount === 0) {
		return {
			ok: false,
			reason: "O texto está curto demais ou sem informações suficientes para entender a ideia.",
		};
	}

	const rawAlpha = normalizeText(`${title} ${cleanContent}`).replace(/[^a-z0-9\s]/g, "");
	const words = rawAlpha.split(/\s+/).filter(Boolean);
	const gibberishWords = words.filter(
		(w) => /(.)\1{3,}/.test(w) || (w.length > 16 && !/[aeiou]/.test(w)) || NOISE_WORDS.has(w),
	);
	if (words.length > 0 && gibberishWords.length / words.length >= 0.35) {
		return {
			ok: false,
			reason: "A mensagem parece conter texto aleatório, brincadeira ou sem nexo claro.",
		};
	}

	for (const pattern of NONSENSE_OR_TROLL_PATTERNS) {
		if (pattern.regex.test(rawAlpha)) {
			return {
				ok: false,
				reason: pattern.reason,
			};
		}
	}

	return { ok: true, reason: "A proposta apresenta texto compreensível e relacionado a uma sugestão." };
}

export function findLexicalMatches(
	input: SuggestionInput,
	existing: ExistingSuggestionRef[],
): LexicalMatch[] {
	const normTitle = normalizeText(input.title);
	const titleTokens = tokenize(input.title);
	const fullTokens = tokenize(`${input.title} ${input.content}`);
	const fullBigrams = buildBigrams(fullTokens);

	const matches: LexicalMatch[] = [];

	for (const ref of existing) {
		const refNormTitle = normalizeText(ref.title);
		const refTitleTokens = tokenize(ref.title);
		const refText = [ref.title, ref.summary || "", ref.content || ""].join(" ").trim();
		const refTokens = tokenize(refText);
		const refBigrams = buildBigrams(refTokens);

		const titleJaccard = jaccardSimilarity(titleTokens, refTitleTokens);
		const titleLev = normalizedLevenshteinRatio(normTitle, refNormTitle);
		const titleScore = Math.max(titleJaccard, titleLev * 0.9);

		const hasBody = Boolean((ref.summary && ref.summary.trim()) || (ref.content && ref.content.trim()));
		const bodyJaccard = hasBody ? jaccardSimilarity(fullTokens, refTokens) : 0;
		const bigramScore = hasBody ? jaccardSimilarity(fullBigrams, refBigrams) : 0;
		const bodyScore = Math.max(bodyJaccard, (bodyJaccard + bigramScore) / 2);

		const score = hasBody
			? 0.45 * titleScore + 0.55 * bodyScore
			: titleScore * 0.85;

		const excerptSource = (ref.summary && ref.summary.trim()) || ref.content || ref.title;
		const excerpt = excerptSource.replace(/\s+/g, " ").trim().slice(0, 280);

		matches.push({
			threadId: ref.threadId,
			title: ref.title,
			score,
			titleScore,
			bodyScore,
			excerpt,
		});
	}

	return matches.sort((a, b) => b.score - a.score);
}

export function analyzeSuggestionRules(
	input: SuggestionInput,
	existing: ExistingSuggestionRef[],
): RuleAnalysisResult {
	const sections = parseTemplateSections(input.title, input.content);
	const normTitle = normalizeText(input.title);
	const titleTokens = tokenize(input.title);
	const tituloValido =
		normTitle.length >= 5 &&
		!GENERIC_TITLES.has(normTitle) &&
		titleTokens.length >= 1;

	const secoesPresentes: string[] = [];
	const secoesFaltando: string[] = [];
	const secoesFracas: string[] = [];

	const requiredKeys: RequiredSectionKey[] = ["introducao", "causas", "solucao", "naPratica"];
	for (const key of requiredKeys) {
		const label = REQUIRED_SECTION_LABELS[key];
		const headerExists = hasHeaderInContent(input.content, key);
		if (!headerExists) {
			secoesFaltando.push(label);
			continue;
		}
		const { meaningful } = isSectionContentMeaningful(sections[key]);
		if (meaningful) {
			secoesPresentes.push(label);
		} else {
			secoesFracas.push(label);
		}
	}

	const segueModelo = tituloValido && secoesFaltando.length === 0 && secoesFracas.length === 0;

	const bodyMeaningfulChars = normalizeText(input.content).replace(/[^a-z0-9]/g, "").length;
	const pareceVaga = bodyMeaningfulChars < 80 || (!segueModelo && bodyMeaningfulChars < 140);
	const multiplasIdeiasSuspeita = detectMultipleIdeasHeuristic(input.content);
	const sentido = checkMakesSenseHeuristic(input.title, input.content, input.attachmentNames.length);

	const rankedMatches = findLexicalMatches(input, existing);
	const topSimilar = rankedMatches.filter((m) => m.score >= 0.25).slice(0, 5);
	const ehRepetidaHeuristica = rankedMatches.some(
		(m) => m.score >= 0.52 || (m.titleScore >= 0.72 && m.bodyScore >= 0.28),
	);

	// Envia os mais similares + alguns recentes para a IA avaliar duplicidade semântica.
	const candidateMap = new Map<string, LexicalMatch>();
	for (const match of rankedMatches.slice(0, 12)) {
		candidateMap.set(match.threadId, match);
	}
	for (const ref of existing.slice(0, 8)) {
		if (!candidateMap.has(ref.threadId)) {
			const match = rankedMatches.find((m) => m.threadId === ref.threadId);
			if (match) {
				candidateMap.set(ref.threadId, match);
			}
		}
	}

	const sugestoesMelhoria: string[] = [];
	if (!tituloValido) {
		sugestoesMelhoria.push("Use um título descritivo que resuma claramente a sua sugestão.");
	}
	if (secoesFaltando.length > 0) {
		sugestoesMelhoria.push(`Inclua todas as seções do modelo: ${secoesFaltando.join(", ")}.`);
	}
	if (secoesFracas.length > 0) {
		sugestoesMelhoria.push(`Detalhe melhor as seções incompletas: ${secoesFracas.join(", ")}.`);
	}
	if (pareceVaga && secoesFaltando.length === 0 && secoesFracas.length === 0) {
		sugestoesMelhoria.push("Explique melhor o porquê da mudança e dê exemplos práticos de uso no jogo.");
	}
	if (multiplasIdeiasSuspeita) {
		sugestoesMelhoria.push("Envie apenas uma ideia por tópico para não misturar assuntos diferentes.");
	}
	if (ehRepetidaHeuristica && topSimilar.length > 0) {
		sugestoesMelhoria.push(`Verifique se sua ideia já não foi proposta em ${topSimilar.slice(0, 2).map((m) => `"${m.title}"`).join(" ou ")}.`);
	}

	return {
		sections,
		tituloValido,
		secoesPresentes,
		secoesFaltando,
		secoesFracas,
		segueModelo,
		pareceVaga,
		multiplasIdeiasSuspeita,
		fazSentidoHeuristica: sentido.ok,
		motivoSentidoHeuristica: sentido.reason,
		similaresLexicais: topSimilar,
		ehRepetidaHeuristica,
		candidatosParaIA: Array.from(candidateMap.values()),
		sugestoesMelhoria,
	};
}
