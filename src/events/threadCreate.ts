import type { AnyThreadChannel } from "oceanic.js";
import Client from "../structures/Client";
import { handleForumThreadCreate } from "../modules/sugestoes";

export default class ThreadCreate {
	client: Client;

	constructor(client: Client) {
		this.client = client;
	}

	async run(thread: AnyThreadChannel) {
		await handleForumThreadCreate(this.client, thread);
	}
}
