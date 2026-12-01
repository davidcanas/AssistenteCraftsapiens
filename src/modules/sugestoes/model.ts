import { Schema, model, type Document, type Model } from "mongoose";

export type SugestaoStatus = "aprovada" | "ajustes" | "repetida" | "invalida" | "historico";

export interface SugestaoDoc extends Document {
	threadId: string;
	guildId: string;
	parentId: string;
	authorId: string;
	title: string;
	content: string;
	summary: string;
	status: SugestaoStatus;
	feedbackMessageId: string | null;
	analyzedWithAI: boolean;
	createdAt: Date;
	updatedAt: Date;
}

const sugestaoSchema = new Schema<SugestaoDoc>(
	{
		threadId: { type: String, required: true, unique: true },
		guildId: { type: String, required: true },
		parentId: { type: String, required: true },
		authorId: { type: String, required: true },
		title: { type: String, required: true },
		content: { type: String, default: "" },
		summary: { type: String, default: "" },
		status: {
			type: String,
			required: true,
			enum: ["aprovada", "ajustes", "repetida", "invalida", "historico"],
			default: "ajustes",
		},
		feedbackMessageId: { type: String, default: null },
		analyzedWithAI: { type: Boolean, default: false },
		createdAt: { type: Date, default: () => new Date() },
		updatedAt: { type: Date, default: () => new Date() },
	},
	{ versionKey: false },
);

sugestaoSchema.index({ parentId: 1, createdAt: -1 });
sugestaoSchema.index({ guildId: 1, authorId: 1 });

export const Sugestao: Model<SugestaoDoc> = model<SugestaoDoc>("Sugestao", sugestaoSchema);
