import type { PossiblyUncachedThread } from "oceanic.js";
import Client from "../structures/Client";
import { handleForumThreadDelete } from "../modules/sugestoes";

export default class ThreadDelete {
	client: Client;

	constructor(client: Client) {
		this.client = client;
	}

	async run(thread: PossiblyUncachedThread) {
		await handleForumThreadDelete(this.client, thread);
	}
}
