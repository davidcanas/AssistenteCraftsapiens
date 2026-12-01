export {
	DEFAULT_SUGESTOES_FORUM_ID,
	SUGESTAO_MODELO_COPIAR,
	parseSugestoesConfig,
	type SugestoesConfig,
} from "./config";
export { Sugestao, type SugestaoDoc, type SugestaoStatus } from "./model";
export { analyzeSuggestionRules, parseTemplateSections, type RuleAnalysisResult, type SuggestionInput } from "./rules";
export { analyzeSuggestion, type SuggestionVerdict } from "./analyzer";
export {
	getSugestoesConfig,
	handleForumThreadCreate,
	handleForumThreadDelete,
	handleSuggestionInteraction,
	isSuggestionInteraction,
	startSugestoes,
} from "./service";
